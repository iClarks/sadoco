import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { createClaudeProvider } from "../claude";
import { getProvider, isMockMode } from "../index";
import { loadRoutingFromEnv, type ModelRouting } from "../types";

const CLAUDE_DEFAULTS = {
  light: "claude-haiku-5-5",
  standard: "claude-sonnet-5-5",
  heavy: "claude-opus-5-5",
};

const schema = z.object({ topic: z.string().min(1) });

const deepseekRouting: ModelRouting = {
  provider: "claude",
  models: { light: "deepseek-chat", standard: "deepseek-chat", heavy: "deepseek-reasoner" },
};

beforeEach(() => {
  delete process.env.ANTHROPIC_BASE_URL;
  delete process.env.ANTHROPIC_WORKSPACE_ID;
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  delete process.env.ANTHROPIC_BASE_URL;
  delete process.env.ANTHROPIC_WORKSPACE_ID;
});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function message(text: string, stopReason = "end_turn") {
  return { stop_reason: stopReason, content: [{ type: "text", text }] };
}

describe("loadRoutingFromEnv", () => {
  it("claude 与 anthropic 共用当前默认模型", () => {
    expect(loadRoutingFromEnv({ LLM_DEFAULT_PROVIDER: "claude" }).models).toEqual(CLAUDE_DEFAULTS);
    expect(loadRoutingFromEnv({ LLM_DEFAULT_PROVIDER: "anthropic" }).models).toEqual(CLAUDE_DEFAULTS);
  });

  it("显式 LLM_MODEL_* 原样进入路由表（deepseek 名的回落在适配层）", () => {
    expect(
      loadRoutingFromEnv({
        LLM_DEFAULT_PROVIDER: "claude",
        LLM_MODEL_LIGHT: "deepseek-chat",
        LLM_MODEL_STANDARD: "claude-sonnet-5",
      }).models,
    ).toEqual({
      light: "deepseek-chat",
      standard: "claude-sonnet-5",
      heavy: CLAUDE_DEFAULTS.heavy,
    });
  });
});

describe("getProvider", () => {
  it("claude / anthropic 且配置了 ANTHROPIC_API_KEY 时选用 Claude", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(getProvider({ LLM_DEFAULT_PROVIDER: "claude", ANTHROPIC_API_KEY: "sk-test" }).name).toBe(
      "claude",
    );
    expect(
      getProvider({ LLM_DEFAULT_PROVIDER: "anthropic", ANTHROPIC_API_KEY: "sk-test" }).name,
    ).toBe("claude");
    expect(isMockMode({ LLM_DEFAULT_PROVIDER: "claude", ANTHROPIC_API_KEY: "sk-test" })).toBe(false);
    expect(warn).not.toHaveBeenCalled();
  });

  it("未配对应 Key 时回落 Mock", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(getProvider({ LLM_DEFAULT_PROVIDER: "claude" }).name).toBe("mock");
    expect(getProvider({ LLM_DEFAULT_PROVIDER: "anthropic" }).name).toBe("mock");
    expect(warn).not.toHaveBeenCalled();
  });

  it("Key 与 LLM_DEFAULT_PROVIDER 不匹配时告警并提到 Anthropic", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(
      getProvider({ LLM_DEFAULT_PROVIDER: "openai", ANTHROPIC_API_KEY: "sk-test" }).name,
    ).toBe("mock");
    expect(warn).toHaveBeenCalledOnce();
    const msg = String(warn.mock.calls[0]?.[0]);
    expect(msg).toContain("claude");
    expect(msg).toContain("anthropic");
    expect(msg).toContain("ANTHROPIC_API_KEY");
  });

  it("deepseek 与 gemini 的选择保持不变", () => {
    expect(getProvider({ LLM_DEFAULT_PROVIDER: "deepseek", DEEPSEEK_API_KEY: "sk" }).name).toBe(
      "deepseek",
    );
    expect(getProvider({ LLM_DEFAULT_PROVIDER: "gemini", GEMINI_API_KEY: "sk" }).name).toBe("gemini");
  });
});

describe("createClaudeProvider", () => {
  it("走 Messages API：无 temperature，deepseek 模型名回落到 Claude 默认", async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    vi.stubGlobal("fetch", (url: string, init?: RequestInit) => {
      calls.push({ url, init: init ?? {} });
      return Promise.resolve(
        jsonResponse({
          stop_reason: "end_turn",
          content: [
            { type: "thinking", thinking: "先想一下" },
            { type: "text", text: "```json\n{\"topic\":\"光合作用\"}\n```" },
          ],
        }),
      );
    });

    const provider = createClaudeProvider("sk-test", deepseekRouting);
    const result = await provider.generateStructured({
      system: "只输出 JSON",
      user: "讲光合作用",
      schema,
      tier: "light",
      mock: { key: "intent", input: {} },
    });

    expect(result).toEqual({ topic: "光合作用" });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://api.anthropic.com/v1/messages");
    const headers = calls[0].init.headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer sk-test");
    expect(headers["x-api-key"]).toBeUndefined();
    expect(headers["anthropic-workspace-id"]).toBeUndefined();
    expect(headers["anthropic-version"]).toBe("2026-10-21");
    const body = JSON.parse(String(calls[0].init.body));
    expect(body.model).toBe("claude-haiku-5-5");
    expect(body.max_tokens).toBeGreaterThan(0);
    expect(body.temperature).toBeUndefined();
    expect(body.response_format).toBeUndefined();
    expect(body.system).toBe("只输出 JSON");
    expect(body.messages).toEqual([{ role: "user", content: "讲光合作用" }]);
  });

  it("配置了合法的 ANTHROPIC_WORKSPACE_ID 时带上工作区头", async () => {
    let headers: Record<string, string> | undefined;
    vi.stubGlobal("fetch", (_url: string, init?: RequestInit) => {
      headers = init?.headers as Record<string, string>;
      return Promise.resolve(jsonResponse(message('{"topic":"函数"}')));
    });

    const provider = createClaudeProvider("sk-test", deepseekRouting, undefined, "wrkspc_01AbCdEfGhJkLmNp");
    await provider.generateStructured({
      system: "只输出 JSON",
      user: "函数",
      schema,
      tier: "light",
      mock: { key: "intent", input: {} },
    });
    expect(headers?.["anthropic-workspace-id"]).toBe("wrkspc_01AbCdEfGhJkLmNp");
    expect(headers?.["x-api-key"]).toBeUndefined();
  });

  it("工作区 ID 格式不对时不发请求", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const provider = createClaudeProvider("sk-test", deepseekRouting, undefined, "workspace-1\nX-Injected: 1");
    await expect(
      provider.generateStructured({
        system: "只输出 JSON",
        user: "函数",
        schema,
        tier: "light",
        mock: { key: "intent", input: {} },
      }),
    ).rejects.toThrow(/wrkspc_/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("显式 claude-* 模型名保留，并遵守 ANTHROPIC_BASE_URL", async () => {
    let seen: { url: string; model: string } | undefined;
    vi.stubGlobal("fetch", (url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      seen = { url, model: body.model };
      return Promise.resolve(jsonResponse(message('{"topic":"函数"}')));
    });

    const provider = createClaudeProvider(
      "sk-test",
      {
        provider: "anthropic",
        models: {
          light: "claude-haiku-5-5",
          standard: "claude-sonnet-5",
          heavy: "claude-opus-5-5",
        },
      },
      "https://proxy.example/v1/messages",
    );
    await provider.generateStructured({
      system: "只输出 JSON",
      user: "函数",
      schema,
      tier: "standard",
      mock: { key: "intent", input: {} },
    });
    expect(seen).toEqual({ url: "https://proxy.example/v1/messages", model: "claude-sonnet-5" });
  });

  it("校验失败时只重试一次，并带上错误", async () => {
    const bodies: unknown[] = [];
    vi.stubGlobal("fetch", (_url: string, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)));
      const text = bodies.length === 1 ? '{"topic":""}' : '{"topic":"二叉树"}';
      return Promise.resolve(jsonResponse(message(text)));
    });

    const provider = createClaudeProvider("sk-test", deepseekRouting);
    const result = await provider.generateStructured({
      system: "只输出 JSON",
      user: "二叉树",
      schema,
      tier: "heavy",
      mock: { key: "intent", input: {} },
    });
    expect(result).toEqual({ topic: "二叉树" });
    expect(bodies).toHaveLength(2);
    const retry = bodies[1] as { messages: Array<{ content: string }>; model: string };
    expect(retry.model).toBe("claude-opus-5-5");
    expect(retry.messages[0].content).toContain("二叉树");
    expect(retry.messages[0].content).toContain("只输出符合要求的 JSON");
  });

  it("输出被截断时，下一次请求提高 max_tokens", async () => {
    const caps: number[] = [];
    vi.stubGlobal("fetch", (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { max_tokens: number };
      caps.push(body.max_tokens);
      if (caps.length === 1) return Promise.resolve(jsonResponse(message("{\"topic\":", "max_tokens")));
      return Promise.resolve(jsonResponse(message('{"topic":"细胞"}')));
    });

    const provider = createClaudeProvider("sk-test", deepseekRouting);
    await expect(
      provider.generateStructured({
        system: "只输出 JSON",
        user: "细胞",
        schema,
        tier: "light",
        mock: { key: "intent", input: {} },
      }),
    ).resolves.toEqual({ topic: "细胞" });
    expect(caps[1]).toBeGreaterThan(caps[0]);
  });

  it("两次都不合法时抛出", async () => {
    vi.stubGlobal("fetch", () => Promise.resolve(jsonResponse(message("不是 JSON"))));
    const provider = createClaudeProvider("sk-test", deepseekRouting);
    await expect(
      provider.generateStructured({
        system: "只输出 JSON",
        user: "主题",
        schema,
        tier: "light",
        mock: { key: "intent", input: {} },
      }),
    ).rejects.toThrow(/Claude 输出解析失败/);
  });
});
