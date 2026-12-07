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

/** 408 / 429 / 5xx 值得再试一次。400 这类参数错误重试不会变成功。 */
export function isRetryableLlmStatus(status: number): boolean {
  return status === 408 || status === 429 || status >= 500;
}

export function llmHttpShouldThrow(status: number, attempt: number, maxAttempts: number): boolean {
  return !isRetryableLlmStatus(status) || attempt >= maxAttempts - 1;
}

/**
 * 从上游错误正文里取出一句可读原因，供服务端日志使用。
 * 调用方不得把这段文字返回给浏览器。
 */
export function summarizeProviderError(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  let message = trimmed;
  try {
    const parsed = JSON.parse(trimmed) as {
      error?: { message?: unknown } | string;
      message?: unknown;
    };
    if (typeof parsed.error === "string") message = parsed.error;
    else if (parsed.error && typeof parsed.error === "object" && typeof parsed.error.message === "string") {
      message = parsed.error.message;
    } else if (typeof parsed.message === "string") message = parsed.message;
  } catch {
    // 非 JSON：用原文的压缩形式。
  }
  return message.replace(/\s+/g, " ").slice(0, 240);
}

export function formatLlmHttpFailure(status: number, detail: string): string {
  const msg = detail.trim();
  return msg ? `HTTP ${status}：${msg}` : `HTTP ${status}`;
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
    let detail = "";
    try {
      detail = summarizeProviderError(await readTextLimited(res, 8 * 1024));
    } catch {
      detail = "";
    }
    return { ok: false, status: res.status, text: detail };
  }
  const text = await readTextLimited(res, LLM_RESPONSE_MAX_BYTES);
  return { ok: true, status: res.status, text };
}
