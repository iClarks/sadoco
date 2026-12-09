// Runtime knowledge of the server-side default model and account keys.
// The default API key itself never arrives here.

export interface SavedKeyMeta {
  baseUrl: string
  model: string
  last4: string
}

export interface LlmQuota {
  limit: number
  used: number
  remaining: number
  day: string
  timeZone: string
}

export interface LlmAccess {
  defaultDeepseek: boolean
  defaultModel: string
  authenticated: boolean
  quota: LlmQuota | null
  saved: { anthropic: SavedKeyMeta | null; openai: SavedKeyMeta | null }
}

const EMPTY: LlmAccess = {
  defaultDeepseek: false,
  defaultModel: 'deepseek-v4-pro',
  authenticated: false,
  quota: null,
  saved: { anthropic: null, openai: null },
}

let access: LlmAccess = EMPTY
let ready = false
let inflight: Promise<LlmAccess> | null = null

export function getLlmAccess(): LlmAccess {
  return access
}

export function llmAccessReady(): boolean {
  return ready
}

export function accountKeySaved(provider: 'anthropic' | 'openai'): boolean {
  return Boolean(access.saved[provider])
}

function asMeta(value: unknown): SavedKeyMeta | null {
  if (!value || typeof value !== 'object') return null
  const row = value as Record<string, unknown>
  if (typeof row.baseUrl !== 'string' || typeof row.model !== 'string' || typeof row.last4 !== 'string') return null
  if (!row.baseUrl || !row.model || !row.last4) return null
  return { baseUrl: row.baseUrl, model: row.model, last4: row.last4 }
}

function asQuota(value: unknown): LlmQuota | null {
  if (!value || typeof value !== 'object') return null
  const row = value as Record<string, unknown>
  if (typeof row.limit !== 'number' || typeof row.used !== 'number' || typeof row.remaining !== 'number') return null
  return {
    limit: row.limit,
    used: row.used,
    remaining: row.remaining,
    day: typeof row.day === 'string' ? row.day : '',
    timeZone: typeof row.timeZone === 'string' ? row.timeZone : 'Asia/Shanghai',
  }
}

export function refreshLlmAccess(): Promise<LlmAccess> {
  if (inflight) return inflight
  inflight = (async () => {
    try {
      const res = await fetch('/api/llm/status', { credentials: 'same-origin', cache: 'no-store' })
      if (!res.ok) return access
      const data = (await res.json()) as Record<string, unknown>
      const keys = data.accountKeys && typeof data.accountKeys === 'object' ? (data.accountKeys as Record<string, unknown>) : {}
      access = {
        defaultDeepseek: data.defaultDeepseek === true,
        defaultModel: typeof data.defaultModel === 'string' && data.defaultModel ? data.defaultModel : EMPTY.defaultModel,
        authenticated: data.authenticated === true,
        quota: asQuota(data.quota),
        saved: { anthropic: asMeta(keys.anthropic), openai: asMeta(keys.openai) },
      }
      return access
    } catch {
      return access
    } finally {
      ready = true
      inflight = null
    }
  })()
  return inflight
}

export function ensureLlmAccess(): Promise<void> {
  if (ready) return Promise.resolve()
  return refreshLlmAccess().then(() => undefined)
}
