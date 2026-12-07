import { afterEach, describe, expect, it, vi } from "vitest";
import { postLlm, readTextLimited } from "../http";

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
});
