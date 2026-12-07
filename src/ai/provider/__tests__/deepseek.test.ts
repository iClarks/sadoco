import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { createDeepSeekProvider, deepseekModelFor } from "../deepseek";
import { loadRoutingFromEnv, type ModelRouting } from "../types";

const schema = z.object({ topic: z.string().min(1) });

const retiredRouting: ModelRouting = {
  provider: "deepseek",
  models: { light: "deepseek-chat", standard: "deepseek-v4-flash", heavy: "deepseek-reasoner" },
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

describe("loadRoutingFromEnv", () => {
  it("未配置时使用 deepseek-flash / deepseek-v4-pro，而不是已停用的 deepseek-chat", () => {
    expect(loadRoutingFromEnv({ LLM_DEFAULT_PROVIDER: "deepseek" }).models).toEqual({
      light: "deepseek-flash",
      standard: "deepseek-flash",
      heavy: "deepseek-v4-pro",
    });
    expect(loadRoutingFromEnv({}).models.heavy).toBe("deepseek-v4-pro");
  });
});

describe("deepseekModelFor", () => {
  it("退役名字按档位回落，当前名字和未知的 deepseek-* 原样保留", () => {
    expect(deepseekModelFor("light", retiredRouting)).toBe("deepseek-flash");
    expect(deepseekModelFor("standard", retiredRouting)).toBe("deepseek-flash");
    expect(deepseekModelFor("heavy", retiredRouting)).toBe("deepseek-v4-pro");
    const explicit: ModelRouting = {
      provider: "deepseek",
      models: { light: "deepseek-v4-pro", standard: "deepseek-flash", heavy: "deepseek-v5-custom" },
    };
    expect(deepseekModelFor("light", explicit)).toBe("deepseek-v4-pro");
    expect(deepseekModelFor("heavy", explicit)).toBe("deepseek-v5-custom");
  });
});

describe("createDeepSeekProvider", () => {
  it("结构化请求关闭思考，并带上该档位的 max_tokens", async () => {
    let body: Record<string, unknown> | undefined;
    vi.stubGlobal("fetch", (_url: string, init?: RequestInit) => {
      body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return Promise.resolve(jsonResponse({ choices: [{ message: { content: '{"topic":"光合作用"}' } }] }));
    });

    await createDeepSeekProvider("sk", retiredRouting).generateStructured({
      system: "只输出 JSON",
      user: "讲光合作用",
      schema,
      tier: "light",
      mock: { key: "intent", input: {} },
    });

    expect(body?.model).toBe("deepseek-flash");
    expect(body?.max_tokens).toBe(8192);
    expect(body?.thinking).toEqual({ type: "disabled" });
    expect(body?.response_format).toEqual({ type: "json_object" });
  });

  it("输出被截断时，下一次请求提高 max_tokens", async () => {
    const caps: number[] = [];
    vi.stubGlobal("fetch", (_url: string, init?: RequestInit) => {
      const parsed = JSON.parse(String(init?.body)) as { max_tokens: number };
      caps.push(parsed.max_tokens);
      if (caps.length === 1) {
        return Promise.resolve(
          jsonResponse({ choices: [{ finish_reason: "length", message: { content: '{"topic":' } }] }),
        );
      }
      return Promise.resolve(jsonResponse({ choices: [{ message: { content: '{"topic":"细胞"}' } }] }));
    });

    await expect(
      createDeepSeekProvider("sk", retiredRouting).generateStructured({
        system: "只输出 JSON",
        user: "细胞",
        schema,
        tier: "heavy",
        mock: { key: "section", input: {} },
      }),
    ).resolves.toEqual({ topic: "细胞" });
    expect(caps[0]).toBe(32_768);
    expect(caps[1]).toBeGreaterThan(caps[0]);
  });
});
