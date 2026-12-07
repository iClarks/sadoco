import { describe, expect, it } from "vitest";
import { PayloadTooLargeError, readJson, readLimitedBytes } from "../http-body";

describe("readLimitedBytes / readJson", () => {
  it("解析未超限的 JSON", async () => {
    const req = new Request("http://localhost/x", {
      method: "POST",
      body: JSON.stringify({ a: 1 }),
    });
    await expect(readJson(req, 1000)).resolves.toEqual({ a: 1 });
  });

  it("Content-Length 超过上限时拒绝", async () => {
    const req = new Request("http://localhost/x", {
      method: "POST",
      body: "x".repeat(80),
    });
    await expect(readLimitedBytes(req, 10)).rejects.toBeInstanceOf(PayloadTooLargeError);
  });

  it("没有 Content-Length 的流也会在字节上限处停", async () => {
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("a".repeat(80)));
        controller.close();
      },
    });
    const req = new Request("http://localhost/x", {
      method: "POST",
      body: stream,
      duplex: "half",
    } as RequestInit);
    await expect(readLimitedBytes(req, 20)).rejects.toBeInstanceOf(PayloadTooLargeError);
  });
});
