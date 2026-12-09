/** Daily free-tier accounting. The calendar day is Beijing time (Asia/Shanghai, UTC+8, no DST). */

export const QUOTA_TIME_ZONE = 'Asia/Shanghai'
export const DAILY_TOKEN_LIMIT = 100_000

export function quotaDay(now = new Date(), timeZone = QUOTA_TIME_ZONE) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now)
  const pick = (type) => parts.find((part) => part.type === type)?.value ?? ''
  return `${pick('year')}-${pick('month')}-${pick('day')}`
}

function nonNeg(value) {
  const n = Number(value)
  if (!Number.isFinite(n) || n <= 0) return 0
  return Math.round(n)
}

/**
 * Input + output + reasoning, without counting reasoning twice when the
 * provider already folded it into completion/output tokens (DeepSeek and
 * OpenAI report reasoning_tokens as a subset of completion_tokens).
 * If reasoning is reported separately and is larger than the output count,
 * the extra is added. The provider total is a floor, never a reason to drop
 * a higher explicit sum.
 */
export function billableTokens(usage) {
  if (!usage || typeof usage !== 'object') return 0
  const prompt = nonNeg(usage.prompt_tokens)
  const completion = nonNeg(usage.completion_tokens)
  const input = nonNeg(usage.input_tokens) || prompt
  const output = nonNeg(usage.output_tokens) || completion
  const details = usage.completion_tokens_details
  const reasoning = nonNeg(
    (details && typeof details === 'object' ? details.reasoning_tokens : 0) ||
      usage.reasoning_tokens ||
      usage.thinking_tokens,
  )
  const extraReasoning = Math.max(0, reasoning - output)
  const summed = input + output + extraReasoning
  const total = nonNeg(usage.total_tokens)
  return Math.max(summed, total)
}

/** Rough token estimate when a provider omits usage. CJK is about one token per character. */
export function estimateTokens(text) {
  const value = String(text || '')
  if (!value) return 0
  let n = 0
  for (const ch of value) n += /[\u3400-\u9fff]/.test(ch) ? 1 : 0.25
  return Math.ceil(n)
}

export function quotaAllows(used, limit = DAILY_TOKEN_LIMIT) {
  const safe = Number.isFinite(used) && used > 0 ? used : 0
  return {
    allowed: safe < limit,
    used: safe,
    limit,
    remaining: Math.max(0, limit - safe),
  }
}

export function createMemoryQuotaStore() {
  const rows = new Map()
  const keyOf = (subject, day) => `${subject}\n${day}`
  return {
    async get(subject, day) {
      return rows.get(keyOf(subject, day)) ?? 0
    },
    async add(subject, day, tokens) {
      const add = nonNeg(tokens)
      const key = keyOf(subject, day)
      const next = (rows.get(key) ?? 0) + add
      rows.set(key, next)
      return next
    },
    snapshot() {
      return [...rows.entries()].map(([key, tokens]) => ({ key, tokens }))
    },
  }
}
