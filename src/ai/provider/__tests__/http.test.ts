import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { createDeepSeekProvider } from "../deepseek";
import {
  formatLlmHttpFailure,
  isRetryableLlmStatus,
  llmHttpShouldThrow,
  postLlm,
  readTextLimited,
  summarizeProviderError,
} from "../http";

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.LLM_TIMEOUT_MS;
});

describe("LLM HTTP", () => {
  it("上游挂起时按超时中断，而不是一直等", async () => {
    process.env.LLM_TIMEOUT_MS = "40";
    vi.stubGlobal(
      "fetch",
      (_url: string, init?: RequestInit) =>
        new Promise((_resolve, reject) => {
          const signal = init?.signal;
          if (!signal) return;
          if (signal.aborted) {
            reject(signal.reason);
            return;
          }
          signal.addEventListener("abort", () => reject(signal.reason));
        }),
    );
    await expect(postLlm("https://example.test/v1", "key", { ping: true }, "light")).rejects.toThrow(
      /超时/,
    );
  });

  it("响应正文超过上限时拒绝", async () => {
    const res = new Response("x".repeat(50));
    await expect(readTextLimited(res, 10)).rejects.toThrow(/超过/);
  });

  it("非 2xx 时保留上游 error.message，而不是丢掉正文", async () => {
    vi.stubGlobal(
      "fetch",
      () =>
        new Response(
          JSON.stringify({
            error: { message: "This API key is not scoped to a workspace, so this request must include the header." },
          }),
          { status: 400, headers: { "Content-Type": "application/json" } },
        ),
    );
    const posted = await postLlm("https://example.test/v1", "key", { ping: true }, "light");
    expect(posted.ok).toBe(false);
    expect(posted.status).toBe(400);
    expect(posted.text).toContain("not scoped to a workspace");
    expect(formatLlmHttpFailure(posted.status, posted.text)).toContain("HTTP 400");
  });

  it("400 不重试，503 再试一次", async () => {
    const schema = z.object({ topic: z.string().min(1) });
    const routing = {
      provider: "deepseek",
      models: { light: "deepseek-flash", standard: "deepseek-flash", heavy: "deepseek-v4-pro" },
    } as const;

    let denied = 0;
    vi.stubGlobal("fetch", () => {
      denied += 1;
      return Promise.resolve(
        new Response(JSON.stringify({ error: { message: "Model Not Exist" } }), { status: 400 }),
      );
    });
    await expect(
      createDeepSeekProvider("sk", routing).generateStructured({
        system: "只输出 JSON",
        user: "细胞",
        schema,
        tier: "light",
        mock: { key: "intent", input: {} },
      }),
    ).rejects.toThrow(/Model Not Exist/);
    expect(denied).toBe(1);
    expect(isRetryableLlmStatus(400)).toBe(false);
    expect(llmHttpShouldThrow(400, 0, 2)).toBe(true);

    let calls = 0;
    vi.stubGlobal("fetch", () => {
      calls += 1;
      if (calls === 1) return Promise.resolve(new Response("upstream down", { status: 503 }));
      return Promise.resolve(
        new Response(JSON.stringify({ choices: [{ message: { content: '{"topic":"细胞"}' } }] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
    });
    await expect(
      createDeepSeekProvider("sk", routing).generateStructured({
        system: "只输出 JSON",
        user: "细胞",
        schema,
        tier: "light",
        mock: { key: "intent", input: {} },
      }),
    ).resolves.toEqual({ topic: "细胞" });
    expect(calls).toBe(2);
    expect(isRetryableLlmStatus(503)).toBe(true);
    expect(summarizeProviderError("  plain   failure \n")).toBe("plain failure");
  });
});
