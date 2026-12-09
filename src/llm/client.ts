import type { DeckSpec, GenerateOptions } from '../types'
import { wholeDeckMaxTokens } from '../lib/duration'
import { buildSystemPrompt, buildUserPrompt } from './prompt'
import { extractJson } from './extractJson'
import { activeConfig, effectiveApiKey, isConfigured, modelRoute, type LlmSettings, type ProviderConfig } from './settings'
import { t } from '../i18n'

export interface GenerateHandlers {
  /** Called on every streamed chunk with the full text so far and the new delta. */
  onToken?: (fullText: string, delta: string) => void
  signal?: AbortSignal
}

const MAX_TOKENS = 16000

/** Generate a deck spec from a one-line topic by streaming from the LLM. */
export async function generateDeckSpec(
  topic: string,
  opts: GenerateOptions,
  settings: LlmSettings,
  handlers: GenerateHandlers = {},
): Promise<DeckSpec> {
  requireKey(settings)
  const text = await streamText(
    buildSystemPrompt(),
    buildUserPrompt(topic, opts),
    settings,
    handlers,
    outputBudget(settings, opts.slideCount),
  )

  const spec = extractJson(text) as DeckSpec
  if (!spec || typeof spec !== 'object' || !Array.isArray(spec.slides) || !spec.slides.length) {
    throw new Error(t('err.invalidDeck'))
  }
  return spec
}

function requireKey(settings: LlmSettings): void {
  if (!isConfigured(settings)) {
    throw new Error(t('err.notConfigured'))
  }
}

/**
 * The active provider config with the *effective* key resolved (the user's own
 * key, or the system DeepSeek fallback). Downstream header builders just read
 * `cfg.apiKey`, so this is where the fallback gets injected.
 */
function resolvedConfig(settings: LlmSettings): ProviderConfig {
  return { ...activeConfig(settings), apiKey: effectiveApiKey(settings) }
}

/* ----------------------------- streaming ----------------------------- */

/** Stream a chat completion and return the full accumulated text. */
export async function streamText(
  system: string,
  user: string,
  settings: LlmSettings,
  handlers: GenerateHandlers = {},
  maxTokens = MAX_TOKENS,
): Promise<string> {
  const route = modelRoute(settings)
  if (route !== 'direct') {
    const extras = providerExtras(settings)
    const res = await proxyFetch(settings, route, system, user, {
      stream: true,
      maxTokens,
      json: !thinkingActive(extras),
      signal: handlers.signal,
    })
    const extract = route === 'account' && settings.provider === 'anthropic' ? anthropicDelta : openaiDelta
    return readSSE(res.body!, handlers, extract)
  }
  const cfg = resolvedConfig(settings)
  const extras = providerExtras(settings)
  return settings.provider === 'anthropic'
    ? streamAnthropic(cfg, system, user, handlers, maxTokens)
    : streamOpenAI(cfg, system, user, handlers, extras, !thinkingActive(extras), maxTokens)
}

/** Quick mode is one call for the whole deck. Only DeepSeek is asked for a
 *  budget above 16k; other hosts keep the historical ceiling. */
function outputBudget(settings: LlmSettings, slideCount?: number): number {
  const cfg = resolvedConfig(settings)
  const allowLong = settings.provider !== 'anthropic' && safeHost(cfg.baseUrl).includes('deepseek')
  return wholeDeckMaxTokens(slideCount, allowLong)
}

/**
 * DeepSeek's reasoning ("thinking") mode does NOT support `response_format:
 * json_object` — forcing it can make the model return an empty answer (all
 * output goes to reasoning), yielding no JSON. So we drop JSON mode when
 * thinking is on; the prompt already demands pure JSON.
 */
function thinkingActive(extras: Record<string, unknown>): boolean {
  const t = extras.thinking as { type?: string } | undefined
  return t?.type === 'enabled'
}

function safeHost(url: string): string {
  try {
    return new URL(url).host.toLowerCase()
  } catch {
    return url.toLowerCase()
  }
}

/**
 * Explicit output-token limit for OpenAI-compatible endpoints. Without one,
 * providers apply a small default that silently truncates a long deck's JSON
 * mid-stream — the whole generation then fails. DeepSeek V4 (0813) allows up
 * to 384K output tokens on the official API (api-docs.deepseek.com, Models &
 * Pricing); the old 8192 cap belonged to V3-era models and starved quick-mode
 * (single whole-deck call) decks on the free system-key path. Newer OpenAI
 * models (o-series, gpt-5 and gpt-6 families) reject `max_tokens` and want
 * `max_completion_tokens` instead.
 */
const DEEPSEEK_MAX_OUTPUT = 384_000
function tokenLimit(cfg: ProviderConfig, want: number): Record<string, number> {
  if (safeHost(cfg.baseUrl).includes('deepseek')) return { max_tokens: Math.min(want, DEEPSEEK_MAX_OUTPUT) }
  if (/^(o\d|gpt-[56])/i.test(cfg.model.trim())) return { max_completion_tokens: want }
  return { max_tokens: want }
}

/**
 * Provider-specific extra request-body fields. Currently: DeepSeek V4 thinking
 * mode (`thinking: {type}`, plus reasoning_effort when enabled). Only sent to
 * DeepSeek endpoints so other OpenAI-compatible services don't reject it.
 */
function providerExtras(settings: LlmSettings): Record<string, unknown> {
  if (settings.provider !== 'openai') return {}
  if (!safeHost(settings.openai.baseUrl).includes('deepseek')) return {}
  return settings.thinking
    ? { thinking: { type: 'enabled' }, reasoning_effort: 'high' }
    : { thinking: { type: 'disabled' } }
}

async function streamAnthropic(
  cfg: ProviderConfig,
  system: string,
  user: string,
  handlers: GenerateHandlers,
  maxTokens: number,
): Promise<string> {
  const res = await doFetch(joinUrl(cfg.baseUrl, '/v1/messages'), {
    method: 'POST',
    signal: handlers.signal,
    headers: anthropicHeaders(cfg),
    body: JSON.stringify({
      model: cfg.model,
      max_tokens: maxTokens,
      stream: true,
      system,
      messages: [{ role: 'user', content: user }],
    }),
  })
  if (!res.ok || !res.body) throw await httpError(res)
  return readSSE(res.body, handlers, (data) => {
    const d = data as { type?: string; delta?: { type?: string; text?: string } }
    if (d.type === 'content_block_delta' && d.delta?.type === 'text_delta') {
      return d.delta.text ?? ''
    }
    return ''
  })
}

async function streamOpenAI(
  cfg: ProviderConfig,
  system: string,
  user: string,
  handlers: GenerateHandlers,
  extras: Record<string, unknown> = {},
  jsonMode = true,
  maxTokens = MAX_TOKENS,
): Promise<string> {
  const res = await doFetch(joinUrl(cfg.baseUrl, '/chat/completions'), {
    method: 'POST',
    signal: handlers.signal,
    headers: openaiHeaders(cfg),
    body: JSON.stringify({
      model: cfg.model,
      stream: true,
      ...tokenLimit(cfg, maxTokens),
      ...(jsonMode ? { response_format: { type: 'json_object' } } : {}),
      ...extras,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
    }),
  })
  if (!res.ok || !res.body) throw await httpError(res)
  return readSSE(res.body, handlers, (data) => {
    const d = data as { choices?: Array<{ delta?: { content?: string } }> }
    const delta = d.choices?.[0]?.delta?.content
    return typeof delta === 'string' ? delta : ''
  })
}

/* --------------------------- non-streaming --------------------------- */

/** One-shot chat completion (no streaming). Returns the response text. */
export async function requestText(
  system: string,
  user: string,
  settings: LlmSettings,
  opts: { signal?: AbortSignal; maxTokens?: number; json?: boolean } = {},
): Promise<string> {
  requireKey(settings)
  const route = modelRoute(settings)
  const extras = providerExtras(settings)
  const maxTokens = opts.maxTokens ?? 1024
  if (route !== 'direct') {
    const res = await proxyFetch(settings, route, system, user, {
      stream: false,
      maxTokens,
      json: (opts.json ?? true) && !thinkingActive(extras),
      signal: opts.signal,
      floor: settings.provider === 'openai' || route === 'default',
    })
    const data = (await res.json()) as {
      content?: Array<{ type?: string; text?: string }>
      choices?: Array<{ message?: { content?: string } }>
    }
    if (route === 'account' && settings.provider === 'anthropic') {
      return (data.content ?? [])
        .filter((b) => b.type === 'text' && typeof b.text === 'string')
        .map((b) => b.text)
        .join('')
    }
    return data.choices?.[0]?.message?.content ?? ''
  }
  const cfg = resolvedConfig(settings)
  return settings.provider === 'anthropic'
    ? requestAnthropic(cfg, system, user, maxTokens, opts.signal)
    : requestOpenAI(cfg, system, user, maxTokens, (opts.json ?? true) && !thinkingActive(extras), opts.signal, extras)
}

async function requestAnthropic(
  cfg: ProviderConfig,
  system: string,
  user: string,
  maxTokens: number,
  signal?: AbortSignal,
): Promise<string> {
  const res = await doFetch(joinUrl(cfg.baseUrl, '/v1/messages'), {
    method: 'POST',
    signal,
    headers: anthropicHeaders(cfg),
    body: JSON.stringify({
      model: cfg.model,
      max_tokens: maxTokens,
      system,
      messages: [{ role: 'user', content: user }],
    }),
  })
  if (!res.ok) throw await httpError(res)
  const data = (await res.json()) as { content?: Array<{ type?: string; text?: string }> }
  return (data.content ?? [])
    .filter((b) => b.type === 'text' && typeof b.text === 'string')
    .map((b) => b.text)
    .join('')
}

async function requestOpenAI(
  cfg: ProviderConfig,
  system: string,
  user: string,
  maxTokens: number,
  json: boolean,
  signal?: AbortSignal,
  extras: Record<string, unknown> = {},
): Promise<string> {
  const res = await doFetch(joinUrl(cfg.baseUrl, '/chat/completions'), {
    method: 'POST',
    signal,
    headers: openaiHeaders(cfg),
    body: JSON.stringify({
      model: cfg.model,
      // Floor at 2K: these one-shot calls previously ran on the provider default
      // (≥4K) — a lower explicit cap must not introduce new truncation.
      ...tokenLimit(cfg, Math.max(maxTokens, 2048)),
      ...(json ? { response_format: { type: 'json_object' } } : {}),
      ...extras,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
    }),
  })
  if (!res.ok) throw await httpError(res)
  const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> }
  return data.choices?.[0]?.message?.content ?? ''
}

/* ------------------------------ helpers ------------------------------ */

function anthropicDelta(data: unknown): string {
  const d = data as { type?: string; delta?: { type?: string; text?: string } }
  if (d.type === 'content_block_delta' && d.delta?.type === 'text_delta') return d.delta.text ?? ''
  return ''
}

function openaiDelta(data: unknown): string {
  const d = data as { choices?: Array<{ delta?: { content?: string } }> }
  const delta = d.choices?.[0]?.delta?.content
  return typeof delta === 'string' ? delta : ''
}

async function proxyFetch(
  settings: LlmSettings,
  route: 'account' | 'default',
  system: string,
  user: string,
  opts: { stream: boolean; maxTokens: number; json: boolean; signal?: AbortSignal; floor?: boolean },
): Promise<Response> {
  const extras = providerExtras(settings)
  const cfg: ProviderConfig =
    route === 'default'
      ? { ...activeConfig(settings), baseUrl: 'https://api.deepseek.com', apiKey: '' }
      : { ...activeConfig(settings), apiKey: '' }
  const openai = route === 'default' || settings.provider === 'openai'
  const limit = tokenLimit(cfg, opts.floor ? Math.max(opts.maxTokens, 2048) : opts.maxTokens)
  const body: Record<string, unknown> = openai
    ? {
        route,
        slot: 'openai',
        stream: opts.stream,
        model: cfg.model,
        ...limit,
        ...(opts.json ? { response_format: { type: 'json_object' } } : {}),
        ...extras,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
      }
    : {
        route: 'account',
        slot: 'anthropic',
        stream: opts.stream,
        model: cfg.model,
        max_tokens: opts.maxTokens,
        system,
        messages: [{ role: 'user', content: user }],
      }
  const res = await doFetch('/api/llm/chat', {
    method: 'POST',
    credentials: 'same-origin',
    signal: opts.signal,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!res.ok || !res.body) throw await proxyHttpError(res)
  return res
}

async function proxyHttpError(res: Response): Promise<Error> {
  const text = await res.text().catch(() => '')
  let code = ''
  try {
    const data = JSON.parse(text) as { error?: unknown }
    if (typeof data.error === 'string') code = data.error
  } catch {
    /* fall through to the generic HTTP message */
  }
  if (code === 'quota_exceeded') return new Error(t('err.quotaExceeded'))
  if (code === 'default_unavailable') return new Error(t('err.defaultUnavailable'))
  return httpError(new Response(text, { status: res.status, statusText: res.statusText }))
}

function anthropicHeaders(cfg: ProviderConfig): Record<string, string> {
  return {
    'content-type': 'application/json',
    'x-api-key': cfg.apiKey.trim(),
    'anthropic-version': '2023-06-01',
    'anthropic-dangerous-direct-browser-access': 'true',
  }
}

function openaiHeaders(cfg: ProviderConfig): Record<string, string> {
  return {
    'content-type': 'application/json',
    authorization: `Bearer ${cfg.apiKey.trim()}`,
  }
}

/** Parse an SSE byte stream, accumulating text via `extract` per data event. */
async function readSSE(
  body: ReadableStream<Uint8Array>,
  handlers: GenerateHandlers,
  extract: (data: unknown) => string,
): Promise<string> {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let full = ''

  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })

      let nl: number
      while ((nl = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, nl).trim()
        buffer = buffer.slice(nl + 1)
        if (!line.startsWith('data:')) continue

        const payload = line.slice(5).trim()
        if (!payload) continue
        if (payload === '[DONE]') return full

        let data: unknown
        try {
          data = JSON.parse(payload)
        } catch {
          continue
        }

        if ((data as { type?: string }).type === 'error') {
          const msg = (data as { error?: { message?: string } }).error?.message
          throw new Error(msg || t('err.modelError'))
        }

        const delta = extract(data)
        if (delta) {
          full += delta
          handlers.onToken?.(full, delta)
        }
      }
    }
  } finally {
    reader.releaseLock()
  }

  return full
}

function joinUrl(base: string, path: string): string {
  return base.replace(/\/+$/, '') + path
}

/**
 * `fetch` that turns a network-level failure ("Failed to fetch" TypeError) into
 * an actionable message. This fires when the request never gets an HTTP response
 * — flaky network, a blocked endpoint, or (commonly) a very slow model whose
 * non-streaming request outlasts the connection timeout. AbortErrors (user
 * cancel) are re-thrown untouched so callers can detect them.
 */
async function doFetch(url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(url, init)
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') throw e
    // Being offline is a different problem from "the endpoint rejected us" —
    // don't send the user off to re-enter keys or find a VPN.
    if (typeof navigator !== 'undefined' && navigator.onLine === false) throw new Error(t('err.offline'))
    throw new Error(t('err.network'))
  }
}

async function httpError(res: Response): Promise<Error> {
  let detail = res.statusText
  try {
    const text = await res.text()
    try {
      detail = (JSON.parse(text) as { error?: { message?: string } }).error?.message ?? text
    } catch {
      detail = text
    }
  } catch {
    /* keep statusText */
  }
  // Lead with what the user can DO about it; the raw detail follows, shortened.
  const s = res.status
  const advice =
    s === 401 || s === 403
      ? t('err.http401')
      : s === 404
        ? t('err.http404')
        : s === 429
          ? t('err.http429')
          : s >= 500
            ? t('err.http5xx')
            : ''
  const raw = detail.trim() ? `（${detail.slice(0, 160)}）` : ''
  return new Error(t('err.httpPrefix').replace('{status}', String(s)) + (advice ? advice + raw : detail.slice(0, 300)))
}
