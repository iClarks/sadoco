/**
 * LLM HTTP：超时与响应体积上限。短信渠道已有 AbortSignal.timeout；
 * 模型请求此前无限等待，上游挂起会占住 Node 请求直到进程被拖死。
 */
import type { ModelTier } from "./types";

const DEFAULT_MS: Record<ModelTier, number> = {
  light: 30_000,
  standard: 60_000,
  heavy: 120_000,
};

/** 单次模型 HTTP 响应正文上限（结构化 JSON，不是课件文件）。 */
export const LLM_RESPONSE_MAX_BYTES = 2 * 1024 * 1024;

export function llmTimeoutMs(tier: ModelTier): number {
  const raw = Number(process.env.LLM_TIMEOUT_MS);
  if (Number.isFinite(raw) && raw > 0) return raw;
  return DEFAULT_MS[tier];
}

function isTimeout(e: unknown): boolean {
  return e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError");
}

export async function readTextLimited(res: Response, maxBytes: number): Promise<string> {
  const declared = res.headers.get("content-length");
  if (declared !== null) {
    const n = Number(declared);
    if (Number.isFinite(n) && n > maxBytes) {
      await res.body?.cancel().catch(() => {});
      throw new Error(`模型响应超过 ${maxBytes} 字节`);
    }
  }
  const reader = res.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value?.byteLength) continue;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new Error(`模型响应超过 ${maxBytes} 字节`);
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(out);
}

export async function postLlm(
  url: string,
  apiKey: string,
  body: unknown,
  tier: ModelTier,
  extraHeaders?: Record<string, string>,
): Promise<{ ok: boolean; status: number; text: string }> {
  const timeoutMs = llmTimeoutMs(tier);
  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
        ...extraHeaders,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (e) {
    if (isTimeout(e)) throw new Error(`模型请求超时（${timeoutMs}ms）`);
    throw e;
  }
  if (!res.ok) {
    await res.body?.cancel().catch(() => {});
    return { ok: false, status: res.status, text: "" };
  }
  const text = await readTextLimited(res, LLM_RESPONSE_MAX_BYTES);
  return { ok: true, status: res.status, text };
}
