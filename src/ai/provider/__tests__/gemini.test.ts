import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { createGeminiProvider } from "../gemini";
import { loadRoutingFromEnv, type ModelRouting } from "../types";

const GEMINI_DEFAULTS = {
  light: "gemini-3.5-flash-lite",
  standard: "gemini-3.6-flash",
  heavy: "gemini-3.8-flash",
};

const schema = z.object({ topic: z.string().min(1) });

const retiredRouting: ModelRouting = {
  provider: "gemini",
  models: {
    light: "gemini-2.5-flash-lite",
    standard: "gemini-2.5-flash",
    heavy: "gemini-2.5-pro",
  },
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function completion(content: string) {
  return { choices: [{ finish_reason: "stop", message: { content } }] };
}

describe("loadRoutingFromEnv", () => {
  it("gemini 使用当前 v1beta 默认模型，而不是已停用的 2.5", () => {
    expect(loadRoutingFromEnv({ LLM_DEFAULT_PROVIDER: "gemini" }).models).toEqual(GEMINI_DEFAULTS);
  });
});

describe("createGeminiProvider", () => {
  it("gemini-2.5-* 与 deepseek-* 按档位换成当前默认，并留出思考 token 的输出预算", async () => {
    const bodies: Array<{ model: string; max_tokens: number }> = [];
    vi.stubGlobal("fetch", (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { model: string; max_tokens: number };
      bodies.push({ model: body.model, max_tokens: body.max_tokens });
      return Promise.resolve(jsonResponse(completion('{"topic":"光合作用"}')));
    });

    const provider = createGeminiProvider("sk-test", {
      provider: "gemini",
      models: {
        light: "deepseek-chat",
        standard: "gemini-2.5-flash",
        heavy: "gemini-1.5-pro",
      },
    });

    await expect(
      provider.generateStructured({
        system: "只输出 JSON",
        user: "讲光合作用",
        schema,
        tier: "light",
        mock: { key: "intent", input: {} },
      }),
    ).resolves.toEqual({ topic: "光合作用" });
    await provider.generateStructured({
      system: "只输出 JSON",
      user: "大纲",
      schema,
      tier: "standard",
      mock: { key: "outline", input: {} },
    });
    await provider.generateStructured({
      system: "只输出 JSON",
      user: "全文",
      schema,
      tier: "heavy",
      mock: { key: "section", input: {} },
    });

    expect(bodies.map((b) => b.model)).toEqual([
      GEMINI_DEFAULTS.light,
      GEMINI_DEFAULTS.standard,
      GEMINI_DEFAULTS.heavy,
    ]);
    // 思考计入 max_tokens。64 会把 3.5/3.6 Flash 的正文挤空；65536 是这三档模型的输出上限。
    expect(bodies.every((b) => b.max_tokens >= 65_536)).toBe(true);
  });

  it("显式的 gemini-3* 原样保留（含已转到 3.6 的 gemini-3.5-flash）", async () => {
    const models: string[] = [];
    vi.stubGlobal("fetch", (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { model: string };
      models.push(body.model);
      return Promise.resolve(jsonResponse(completion('{"topic":"函数"}')));
    });

    const provider = createGeminiProvider("sk-test", {
      provider: "gemini",
      models: {
        light: "  gemini-3.8-flash  ",
        standard: "gemini-3.5-flash",
        heavy: "gemini-3.6-flash",
      },
    });
    for (const tier of ["light", "standard", "heavy"] as const) {
      await provider.generateStructured({
        system: "只输出 JSON",
        user: tier,
        schema,
        tier,
        mock: { key: "intent", input: {} },
      });
    }
    expect(models).toEqual(["gemini-3.8-flash", "gemini-3.5-flash", "gemini-3.6-flash"]);
  });

  it("校验失败时只重试一次，retired 2.5 名称在两次请求里都换成当前默认", async () => {
    const bodies: Array<{ model: string; max_tokens: number; user: string }> = [];
    vi.stubGlobal("fetch", (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as {
        model: string;
        max_tokens: number;
        messages: Array<{ content: string }>;
      };
      bodies.push({
        model: body.model,
        max_tokens: body.max_tokens,
        user: body.messages[1]?.content ?? "",
      });
      const content = bodies.length === 1 ? '{"topic":""}' : '{"topic":"二叉树"}';
      return Promise.resolve(jsonResponse(completion(content)));
    });

    const provider = createGeminiProvider("sk-test", retiredRouting);
    await expect(
      provider.generateStructured({
        system: "只输出 JSON",
        user: "二叉树",
        schema,
        tier: "standard",
        mock: { key: "intent", input: {} },
      }),
    ).resolves.toEqual({ topic: "二叉树" });

    expect(bodies).toHaveLength(2);
    expect(bodies.every((b) => b.model === "gemini-3.6-flash")).toBe(true);
    expect(bodies.every((b) => b.max_tokens === 65_536)).toBe(true);
    expect(bodies[1].user).toContain("二叉树");
    expect(bodies[1].user).toContain("只输出符合要求的 JSON");
  });
});
