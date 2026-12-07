/**
 * 读取请求体并设上限。App Router 的 route handler 不会替我们限制体积，
 * `req.json()` / `req.formData()` 会把整个 body 缓冲进内存。
 * Content-Length 可缺失或与真实流不一致，所以按实际读到的字节数截断。
 */

export class PayloadTooLargeError extends Error {
  constructor() {
    super("payload too large");
    this.name = "PayloadTooLargeError";
  }
}

/** 各 JSON 路由的体积上限。导入走字节上限（pptx），不走 JSON。 */
export const JSON_LIMIT = {
  otp: 4 * 1024,
  sentence: 16 * 1024,
  intent: 32 * 1024,
  generate: 1024 * 1024,
  refine: 2 * 1024 * 1024,
  /** 编辑器会整份回存；导入上限 100 页，给足文本但挡住上百 MB 的 JSON。 */
  deck: 12 * 1024 * 1024,
  coursePlan: 16 * 1024,
  courseScene: 64 * 1024,
  courseSave: 512 * 1024,
  quiz: 1024,
  import: 26 * 1024 * 1024,
} as const;

export async function readLimitedBytes(req: Request, maxBytes: number): Promise<Uint8Array> {
  const declared = req.headers.get("content-length");
  if (declared !== null) {
    const n = Number(declared);
    if (!Number.isFinite(n) || n < 0 || n > maxBytes) throw new PayloadTooLargeError();
  }

  const reader = req.body?.getReader();
  if (!reader) return new Uint8Array();

  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value?.byteLength) continue;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new PayloadTooLargeError();
    }
    chunks.push(value);
  }

  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

export async function readJson(req: Request, maxBytes: number): Promise<unknown> {
  const bytes = await readLimitedBytes(req, maxBytes);
  const text = new TextDecoder().decode(bytes);
  return JSON.parse(text);
}
