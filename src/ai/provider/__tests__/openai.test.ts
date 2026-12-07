import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { getProvider, isMockMode } from "../index";
import { createOpenAIProvider } from "../openai";
import { loadRoutingFromEnv, type ModelRouting } from "../types";

const OPENAI_DEFAULTS = {
  light: "gpt-6-luna",
  standard: "gpt-6.2-sol",
  heavy: "gpt-6.2-astra",
};

const schema = z.object({ topic: z.string().min(1) });

const deepseekRouting: ModelRouting = {
  provider: "openai",
  models: { light: "deepseek-chat", standard: "deepseek-chat", heavy: "deepseek-reasoner" },
};

beforeEach(() => {
  delete process.env.OPENAI_BASE_URL;
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  delete process.env.OPENAI_BASE_URL;
});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function completion(content: string) {
  return { choices: [{ message: { content } }] };
}

describe("loadRoutingFromEnv", () => {
  it("openai 使用 2026-12 官方默认模型", () => {
    expect(loadRoutingFromEnv({ LLM_DEFAULT_PROVIDER: "openai" }).models).toEqual(OPENAI_DEFAULTS);
  });

  it("未设置 LLM_DEFAULT_PROVIDER 时仍默认 deepseek", () => {
    expect(loadRoutingFromEnv({}).provider).toBe("deepseek");
    expect(loadRoutingFromEnv({}).models.light).toBe("deepseek-flash");
  });

  it("显式 gpt-* / o* 原样进入路由表（非 OpenAI 名的回落在适配层）", () => {
    expect(
      loadRoutingFromEnv({
        LLM_DEFAULT_PROVIDER: "openai",
        LLM_MODEL_LIGHT: "deepseek-chat",
        LLM_MODEL_STANDARD: "gpt-6.2-sol",
        LLM_MODEL_HEAVY: "o4-mini",
      }).models,
    ).toEqual({
      light: "deepseek-chat",
      standard: "gpt-6.2-sol",
      heavy: "o4-mini",
    });
  });
});

describe("getProvider", () => {
  it("openai 且配置了 OPENAI_API_KEY 时选用 OpenAI", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(getProvider({ LLM_DEFAULT_PROVIDER: "openai", OPENAI_API_KEY: "sk-test" }).name).toBe(
      "openai",
    );
    expect(isMockMode({ LLM_DEFAULT_PROVIDER: "openai", OPENAI_API_KEY: "sk-test" })).toBe(false);
    expect(warn).not.toHaveBeenCalled();
  });

  it("未配 OPENAI_API_KEY 时回落 Mock", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(getProvider({ LLM_DEFAULT_PROVIDER: "openai" }).name).toBe("mock");
    expect(warn).not.toHaveBeenCalled();
  });

  it("未设 LLM_DEFAULT_PROVIDER 时即使有 OPENAI_API_KEY 也不改隐式默认", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(getProvider({ OPENAI_API_KEY: "sk-test" }).name).toBe("mock");
    expect(getProvider({ DEEPSEEK_API_KEY: "sk" }).name).toBe("deepseek");
    expect(warn).toHaveBeenCalledOnce();
    const msg = String(warn.mock.calls[0]?.[0]);
    expect(msg).toContain("openai");
    expect(msg).toContain("OPENAI_API_KEY");
  });

  it("Key 与 LLM_DEFAULT_PROVIDER 不匹配时告警并提到 OpenAI", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(getProvider({ LLM_DEFAULT_PROVIDER: "deepseek", OPENAI_API_KEY: "sk-test" }).name).toBe(
      "mock",
    );
    expect(warn).toHaveBeenCalledOnce();
    const msg = String(warn.mock.calls[0]?.[0]);
    expect(msg).toContain("openai");
    expect(msg).toContain("OPENAI_API_KEY");
    expect(msg).toContain("deepseek");
  });
});

describe("createOpenAIProvider", () => {
  it("走 Chat Completions：Bearer、JSON 模式、deepseek 模型名回落到 OpenAI 默认", async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    vi.stubGlobal("fetch", (url: string, init?: RequestInit) => {
      calls.push({ url, init: init ?? {} });
      return Promise.resolve(jsonResponse(completion('{"topic":"光合作用"}')));
    });

    const provider = createOpenAIProvider("sk-test", deepseekRouting);
    const result = await provider.generateStructured({
      system: "只输出 JSON",
      user: "讲光合作用",
      schema,
      tier: "light",
      mock: { key: "intent", input: { ignored: true } },
    });

    expect(result).toEqual({ topic: "光合作用" });
    expect(provider.name).toBe("openai");
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://api.openai.com/v1/chat/completions");
    const headers = calls[0].init.headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer sk-test");
    const body = JSON.parse(String(calls[0].init.body));
    expect(body.model).toBe("gpt-6-luna");
    expect(body.temperature).toBeUndefined();
    expect(body.response_format).toEqual({ type: "json_object" });
    expect(body.messages).toEqual([
      { role: "system", content: "只输出 JSON" },
      { role: "user", content: "讲光合作用" },
    ]);
    expect(JSON.stringify(body)).not.toContain("ignored");
  });

  it("校验失败时只重试一次，heavy 的 deepseek-* 回落到 gpt-6.2-astra", async () => {
    const bodies: unknown[] = [];
    vi.stubGlobal("fetch", (_url: string, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)));
      const content = bodies.length === 1 ? '{"topic":""}' : '{"topic":"二叉树"}';
      return Promise.resolve(jsonResponse(completion(content)));
    });

    const provider = createOpenAIProvider("sk-test", deepseekRouting);
    const result = await provider.generateStructured({
      system: "只输出 JSON",
      user: "二叉树",
      schema,
      tier: "heavy",
      mock: { key: "intent", input: {} },
    });

    expect(result).toEqual({ topic: "二叉树" });
    expect(bodies).toHaveLength(2);
    const retry = bodies[1] as { model: string; messages: Array<{ role: string; content: string }> };
    expect(retry.model).toBe("gpt-6.2-astra");
    expect(retry.messages[1].content).toContain("二叉树");
    expect(retry.messages[1].content).toContain("只输出符合要求的 JSON");
  });

  it("显式 gpt-* / o* 保留，并遵守 OPENAI_BASE_URL；其它非 OpenAI 名称回落", async () => {
    const seen: Array<{ url: string; model: string }> = [];
    vi.stubGlobal("fetch", (url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { model: string };
      seen.push({ url, model: body.model });
      return Promise.resolve(jsonResponse(completion('{"topic":"函数"}')));
    });

    const provider = createOpenAIProvider(
      "sk-test",
      {
        provider: "openai",
        models: {
          light: "o4-mini",
          standard: "gpt-6.2-sol",
          heavy: "claude-opus-5-5",
        },
      },
      "https://proxy.example/v1/chat/completions",
    );

    await provider.generateStructured({
      system: "只输出 JSON",
      user: "函数",
      schema,
      tier: "standard",
      mock: { key: "intent", input: {} },
    });
    await provider.generateStructured({
      system: "只输出 JSON",
      user: "函数",
      schema,
      tier: "light",
      mock: { key: "intent", input: {} },
    });
    await provider.generateStructured({
      system: "只输出 JSON",
      user: "函数",
      schema,
      tier: "heavy",
      mock: { key: "intent", input: {} },
    });

    expect(seen).toEqual([
      { url: "https://proxy.example/v1/chat/completions", model: "gpt-6.2-sol" },
      { url: "https://proxy.example/v1/chat/completions", model: "o4-mini" },
      { url: "https://proxy.example/v1/chat/completions", model: "gpt-6.2-astra" },
    ]);
  });

  it("两次都不合法时抛出", async () => {
    vi.stubGlobal("fetch", () => Promise.resolve(jsonResponse(completion("不是 JSON"))));
    const provider = createOpenAIProvider("sk-test", deepseekRouting);
    await expect(
      provider.generateStructured({
        system: "只输出 JSON",
        user: "主题",
        schema,
        tier: "light",
        mock: { key: "intent", input: {} },
      }),
    ).rejects.toThrow(/OpenAI 输出解析失败/);
  });
});
