import { Readable } from 'node:stream'
import { lookup as dnsLookup } from 'node:dns/promises'
import { ensureSchema } from './db.mjs'
import {
  KEY_SLOTS,
  createMemoryKeyStore,
  createPgKeyStore,
  createPgQuotaStore,
  publicKey,
} from './key-store.mjs'
import {
  VISITOR_COOKIE,
  VISITOR_MAX_AGE,
  cookieDomain,
  hashToken,
  newSessionToken,
  rateLimit,
  readCookie,
  sessionCookie,
  writeAllowed,
} from './policy.mjs'
import { assertPublicHttps } from './public-url.mjs'
import {
  DAILY_TOKEN_LIMIT,
  QUOTA_TIME_ZONE,
  billableTokens,
  createMemoryQuotaStore,
  estimateTokens,
  quotaAllows,
  quotaDay,
} from './quota.mjs'
import { decryptSecret, encryptSecret, scrubSecrets } from './secrets.mjs'

export const DEFAULT_DEEPSEEK_URL = 'https://api.deepseek.com/chat/completions'
export const DEFAULT_DEEPSEEK_MODEL = 'deepseek-v4-pro'
const DEFAULT_MODELS = new Set(['deepseek-v4-pro', 'deepseek-flash', 'deepseek-chat', 'deepseek-reasoner'])
const DEFAULT_MAX_TOKENS = 64_000
const ACCOUNT_MAX_TOKENS = 384_000
const LLM_BODY_LIMIT = 1_500_000

const inflight = new Map()

export function resetLlmInflight() {
  inflight.clear()
}

function acquire(subject) {
  const n = inflight.get(subject) ?? 0
  if (n >= 4) return false
  inflight.set(subject, n + 1)
  return true
}

function release(subject) {
  const n = (inflight.get(subject) ?? 1) - 1
  if (n <= 0) inflight.delete(subject)
  else inflight.set(subject, n)
}

function coded(code) {
  const err = new Error(code)
  err.code = code
  return err
}

export function accountSubject(userId) {
  return `acct:${userId}`
}

export function visitorSubject(token, secret) {
  const pepper = secret && secret.length >= 16 ? secret : 'saydoco-visitor'
  return `anon:${hashToken(token, pepper)}`
}

function issueVisitor(cookieHeader, secret) {
  const existing = readCookie(cookieHeader, VISITOR_COOKIE)
  const token = existing && existing.length >= 20 && existing.length <= 200 ? existing : newSessionToken()
  return { token, issued: token !== existing, subject: visitorSubject(token, secret) }
}

function visitorSetCookie(token, ctx, req) {
  return sessionCookie(token, {
    secure: ctx.secure,
    maxAge: VISITOR_MAX_AGE,
    domain: cookieDomain(req.headers.host, ctx.env),
    name: VISITOR_COOKIE,
  })
}

function cookieHeaders(ctx, req, visitor) {
  const extra = []
  if (visitor.issued) extra.push(['set-cookie', visitorSetCookie(visitor.token, ctx, req)])
  if (ctx.session?.setCookie) extra.push(['set-cookie', ctx.session.setCookie])
  return extra
}

function sendJson(res, status, body, extra = []) {
  res.writeHead(status, [
    ['content-type', 'application/json; charset=utf-8'],
    ['cache-control', 'no-store'],
    ['x-content-type-options', 'nosniff'],
    ...extra,
  ])
  res.end(JSON.stringify(body))
}

async function readBody(req, limit) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > limit) throw coded('too_large')
    chunks.push(chunk)
  }
  if (size === 0) return {}
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw coded('invalid_json')
  }
}

function wantsJson(req) {
  return String(req.headers['content-type'] || '').includes('application/json')
}

export function llmDeps(env, pool, deps = {}) {
  return {
    fetchImpl: deps.fetch ?? globalThis.fetch,
    lookup: deps.lookup ?? dnsLookup,
    quotaStore: deps.quotaStore ?? (pool ? createPgQuotaStore(pool) : createMemoryQuotaStore()),
    keyStore: deps.keyStore ?? (pool ? createPgKeyStore(pool) : createMemoryKeyStore()),
  }
}

function defaultKey(env) {
  return String(env.DEEPSEEK_API_KEY || '').trim()
}

function quotaSubject(user, visitor) {
  return user ? accountSubject(user.id) : visitor.subject
}

export async function statusBody(user, visitor, ctx) {
  const configured = defaultKey(ctx.env).length > 0
  const day = quotaDay()
  let used = 0
  if (configured) {
    try {
      used = await ctx.quotaStore.get(quotaSubject(user, visitor), day)
    } catch (err) {
      console.error('quota read failed', err.code || 'failed')
      used = 0
    }
  }
  const accountKeys = { anthropic: null, openai: null }
  if (user) {
    try {
      const rows = await ctx.keyStore.list(user.id)
      for (const row of rows) {
        if (KEY_SLOTS.includes(row.slot)) accountKeys[row.slot] = publicKey(row)
      }
    } catch (err) {
      console.error('key list failed', err.code || 'failed')
    }
  }
  const view = quotaAllows(used)
  return {
    defaultDeepseek: configured,
    defaultModel: DEFAULT_DEEPSEEK_MODEL,
    authenticated: Boolean(user),
    quota: configured
      ? {
          limit: view.limit,
          used: view.used,
          remaining: view.remaining,
          day,
          timeZone: QUOTA_TIME_ZONE,
        }
      : null,
    accountKeys,
  }
}

function safeModel(value) {
  if (typeof value !== 'string') return ''
  const model = value.trim()
  if (!/^[A-Za-z0-9_.:/@+-]{1,120}$/.test(model)) return ''
  return model
}

function clampTokens(value, max) {
  const n = Number(value)
  if (!Number.isFinite(n)) return undefined
  return Math.max(1, Math.min(max, Math.round(n)))
}

function sanitizeMessages(messages) {
  if (!Array.isArray(messages) || messages.length < 1 || messages.length > 48) throw coded('invalid_request')
  let chars = 0
  const out = []
  for (const message of messages) {
    if (!message || typeof message !== 'object') throw coded('invalid_request')
    const role = message.role
    if (role !== 'system' && role !== 'user' && role !== 'assistant') throw coded('invalid_request')
    if (typeof message.content !== 'string') throw coded('invalid_request')
    chars += message.content.length
    if (chars > 500_000) throw coded('too_large')
    out.push({ role, content: message.content })
  }
  return out
}

function deepseekHost(url) {
  try {
    return new URL(url).hostname.toLowerCase().includes('deepseek')
  } catch {
    return String(url || '').toLowerCase().includes('deepseek')
  }
}

function openaiPayload(body, { maxCap, includeUsage, allowThinking }) {
  const payload = {
    model: safeModel(body.model) || DEFAULT_DEEPSEEK_MODEL,
    messages: sanitizeMessages(body.messages),
    stream: body.stream === true,
  }
  const maxTokens = clampTokens(body.max_tokens, maxCap)
  const maxCompletion = clampTokens(body.max_completion_tokens, maxCap)
  if (maxTokens) payload.max_tokens = maxTokens
  if (maxCompletion) payload.max_completion_tokens = maxCompletion
  if (body.response_format && body.response_format.type === 'json_object') {
    payload.response_format = { type: 'json_object' }
  }
  if (allowThinking && body.thinking && (body.thinking.type === 'enabled' || body.thinking.type === 'disabled')) {
    payload.thinking = { type: body.thinking.type }
  }
  if (
    allowThinking &&
    (body.reasoning_effort === 'low' || body.reasoning_effort === 'medium' || body.reasoning_effort === 'high')
  ) {
    payload.reasoning_effort = body.reasoning_effort
  }
  if (payload.stream && includeUsage) payload.stream_options = { include_usage: true }
  return payload
}

function anthropicPayload(body) {
  const payload = {
    model: safeModel(body.model),
    max_tokens: clampTokens(body.max_tokens, ACCOUNT_MAX_TOKENS) || 16_000,
    stream: body.stream === true,
    messages: sanitizeMessages(body.messages),
  }
  if (!payload.model) throw coded('invalid_model')
  if (typeof body.system === 'string') {
    if (body.system.length > 200_000) throw coded('too_large')
    if (body.system) payload.system = body.system
  }
  return payload
}

export function usageFromSse(text) {
  let usage = null
  for (const line of String(text || '').split('\n')) {
    const trimmed = line.trim()
    if (!trimmed.startsWith('data:')) continue
    const payload = trimmed.slice(5).trim()
    if (!payload || payload === '[DONE]') continue
    try {
      const data = JSON.parse(payload)
      if (data && typeof data.usage === 'object' && data.usage) usage = data.usage
    } catch {
      /* keep scanning */
    }
  }
  return usage
}

function usageFromJson(text) {
  try {
    const data = JSON.parse(text)
    return data && typeof data.usage === 'object' && data.usage ? data.usage : null
  } catch {
    return null
  }
}

function createScrubber(secrets) {
  const needles = secrets.filter((secret) => typeof secret === 'string' && secret.length >= 8)
  const keep = needles.reduce((max, secret) => Math.max(max, secret.length - 1), 0)
  let tail = ''
  return {
    push(text) {
      let combined = tail + text
      for (const needle of needles) combined = combined.split(needle).join('[redacted]')
      if (!keep) return combined
      tail = combined.slice(-keep)
      return combined.slice(0, -keep)
    },
    flush() {
      const rest = tail
      tail = ''
      return rest
    },
  }
}

function jsonResult(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  })
}

async function charge(quotaStore, subject, day, tokens) {
  const amount = Math.max(1, Math.round(tokens) || 1)
  await quotaStore.add(subject, day, amount)
  return amount
}

function tokensFor(usage, inputBlob, outputBlob) {
  const billed = billableTokens(usage)
  if (billed > 0) return billed
  return Math.max(1, estimateTokens(inputBlob) + estimateTokens(outputBlob))
}

function linkSignal(signal, ms) {
  const ac = new AbortController()
  const timer = setTimeout(() => ac.abort(), ms)
  const onAbort = () => ac.abort()
  if (signal) {
    if (signal.aborted) ac.abort()
    else signal.addEventListener('abort', onAbort, { once: true })
  }
  const finish = () => {
    clearTimeout(timer)
    if (signal) signal.removeEventListener('abort', onAbort)
  }
  ac.signal.addEventListener('abort', finish, { once: true })
  return { signal: ac.signal, finish }
}

async function callUpstream({ url, headers, payload, secrets, signal, fetchImpl, chargeUsage, quotaStore, subject, day }) {
  const linked = linkSignal(signal, 300_000)
  let upstream
  try {
    upstream = await fetchImpl(url, {
      method: 'POST',
      redirect: 'manual',
      signal: linked.signal,
      headers,
      body: JSON.stringify(payload),
    })
  } catch (err) {
    linked.finish()
    if (err?.name === 'AbortError') throw err
    console.error('llm upstream failed', err?.name || 'failed')
    return jsonResult(502, { error: 'upstream' })
  }
  if (upstream.status >= 300 && upstream.status < 400) {
    linked.finish()
    return jsonResult(502, { error: 'upstream' })
  }
  const inputBlob = JSON.stringify(payload.messages || payload)
  if (!upstream.ok) {
    const text = scrubSecrets(await upstream.text(), secrets).slice(0, 300)
    linked.finish()
    return jsonResult(upstream.status, { error: 'upstream', detail: text })
  }
  if (!payload.stream) {
    const text = await upstream.text()
    linked.finish()
    if (chargeUsage) {
      await charge(quotaStore, subject, day, tokensFor(usageFromJson(text), inputBlob, text))
    }
    return new Response(scrubSecrets(text, secrets), {
      status: 200,
      headers: { 'content-type': 'application/json; charset=utf-8' },
    })
  }
  const scrubber = createScrubber(secrets)
  const encoder = new TextEncoder()
  const decoder = new TextDecoder()
  let raw = ''
  const stream = new ReadableStream({
    async start(controller) {
      const reader = upstream.body?.getReader()
      try {
        if (!reader) throw coded('upstream')
        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          const piece = decoder.decode(value, { stream: true })
          raw += piece
          const cleaned = scrubber.push(piece)
          if (cleaned) controller.enqueue(encoder.encode(cleaned))
        }
        const tail = scrubber.flush()
        if (tail) controller.enqueue(encoder.encode(tail))
      } catch (err) {
        if (err?.name !== 'AbortError') console.error('llm stream failed', err?.code || err?.name || 'failed')
      } finally {
        try {
          reader?.releaseLock()
        } catch {
          /* already released */
        }
        if (chargeUsage) {
          try {
            await charge(quotaStore, subject, day, tokensFor(usageFromSse(raw), inputBlob, raw))
          } catch (err) {
            console.error('quota write failed', err.code || 'failed')
          }
        }
        try {
          controller.close()
        } catch {
          /* the client already went away */
        }
        linked.finish()
      }
    },
  })
  return new Response(stream, {
    status: 200,
    headers: { 'content-type': 'text/event-stream; charset=utf-8', 'x-accel-buffering': 'no' },
  })
}

async function executeChat(body, user, visitor, ctx, signal) {
  const route = body?.route
  if (route !== 'default' && route !== 'account') throw coded('invalid_request')
  const day = quotaDay()
  if (route === 'default') {
    const key = defaultKey(ctx.env)
    if (!key) return jsonResult(503, { error: 'default_unavailable' })
    const subject = quotaSubject(user, visitor)
    if (!rateLimit(`llm:${subject}`, 60, 10 * 60 * 1000)) return jsonResult(429, { error: 'rate_limited' })
    const used = await ctx.quotaStore.get(subject, day)
    const gate = quotaAllows(used)
    if (!gate.allowed) {
      return jsonResult(429, {
        error: 'quota_exceeded',
        limit: gate.limit,
        used: gate.used,
        remaining: 0,
      })
    }
    if (!acquire(subject)) return jsonResult(429, { error: 'rate_limited' })
    try {
      const model = DEFAULT_MODELS.has(safeModel(body.model)) ? safeModel(body.model) : DEFAULT_DEEPSEEK_MODEL
      const payload = openaiPayload({ ...body, model }, { maxCap: DEFAULT_MAX_TOKENS, includeUsage: true, allowThinking: true })
      return await callUpstream({
        url: DEFAULT_DEEPSEEK_URL,
        headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
        payload,
        secrets: [key],
        signal,
        fetchImpl: ctx.fetchImpl,
        chargeUsage: true,
        quotaStore: ctx.quotaStore,
        subject,
        day,
      })
    } finally {
      release(subject)
    }
  }

  if (!user) return jsonResult(401, { error: 'unauthorized' })
  if (!ctx.secret || ctx.secret.length < 16) return jsonResult(503, { error: 'unavailable' })
  if (!rateLimit(`llm-own:${user.id}`, 120, 10 * 60 * 1000)) return jsonResult(429, { error: 'rate_limited' })
  const slot = body.slot
  if (!KEY_SLOTS.includes(slot)) throw coded('invalid_slot')
  const record = await ctx.keyStore.get(user.id, slot)
  if (!record) return jsonResult(404, { error: 'no_saved_key' })
  let apiKey = ''
  try {
    apiKey = decryptSecret(record.ciphertext, ctx.secret, `${user.id}:${slot}`)
  } catch (err) {
    console.error('stored key unreadable', err.code || 'failed')
    return jsonResult(500, { error: 'failed' })
  }
  const base = await assertPublicHttps(record.baseUrl, ctx.lookup)
  const endpoint = `${base.origin}${base.pathname}`.replace(/\/+$/, '')
  const thinking = deepseekHost(endpoint)
  const model = safeModel(body.model) || record.model
  const payload =
    slot === 'anthropic'
      ? anthropicPayload({ ...body, model })
      : openaiPayload({ ...body, model }, { maxCap: ACCOUNT_MAX_TOKENS, includeUsage: thinking, allowThinking: thinking })
  const url = slot === 'anthropic' ? `${endpoint}/v1/messages` : `${endpoint}/chat/completions`
  const headers =
    slot === 'anthropic'
      ? { 'content-type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' }
      : { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` }
  return callUpstream({
    url,
    headers,
    payload,
    secrets: [apiKey, defaultKey(ctx.env)],
    signal,
    fetchImpl: ctx.fetchImpl,
    chargeUsage: false,
    quotaStore: ctx.quotaStore,
    subject: accountSubject(user.id),
    day,
  })
}

async function saveAccountKey(body, user, ctx) {
  if (!user) return { status: 401, body: { error: 'unauthorized' } }
  if (!ctx.pool && !ctx.keyStore) return { status: 503, body: { error: 'unavailable' } }
  if (!ctx.secret || ctx.secret.length < 16) return { status: 503, body: { error: 'unavailable' } }
  const slot = body?.slot
  if (!KEY_SLOTS.includes(slot)) return { status: 400, body: { error: 'invalid_slot' } }
  if (body.clear === true) {
    await ctx.keyStore.remove(user.id, slot)
    return { status: 200, body: { ok: true, key: null } }
  }
  const baseUrl = typeof body.baseUrl === 'string' ? body.baseUrl.trim() : ''
  const model = safeModel(body.model)
  if (!baseUrl || baseUrl.length > 300 || !model) return { status: 400, body: { error: 'invalid_model' } }
  await assertPublicHttps(baseUrl, ctx.lookup)
  const existing = await ctx.keyStore.get(user.id, slot)
  let apiKey = typeof body.apiKey === 'string' ? body.apiKey.trim() : ''
  if (!apiKey) {
    if (!existing) return { status: 400, body: { error: 'invalid_key' } }
    apiKey = decryptSecret(existing.ciphertext, ctx.secret, `${user.id}:${slot}`)
  }
  if (apiKey.length < 8 || apiKey.length > 400 || /[\r\n]/.test(apiKey)) {
    return { status: 400, body: { error: 'invalid_key' } }
  }
  const record = {
    baseUrl,
    model,
    ciphertext: encryptSecret(apiKey, ctx.secret, `${user.id}:${slot}`),
    last4: apiKey.slice(-4),
  }
  if (record.ciphertext.includes(apiKey)) throw coded('failed')
  await ctx.keyStore.put(user.id, slot, record)
  return { status: 200, body: { ok: true, key: publicKey(record) } }
}

async function writeUpstream(res, response, extra) {
  const headers = [
    ['cache-control', 'no-store'],
    ['x-content-type-options', 'nosniff'],
    ...extra,
  ]
  const type = response.headers.get('content-type')
  if (type) headers.push(['content-type', type])
  const accel = response.headers.get('x-accel-buffering')
  if (accel) headers.push(['x-accel-buffering', accel])
  res.writeHead(response.status, headers)
  if (!response.body) {
    res.end()
    return
  }
  await new Promise((resolve, reject) => {
    const nodeStream = Readable.fromWeb(response.body)
    nodeStream.on('error', reject)
    res.on('error', reject)
    res.on('finish', resolve)
    nodeStream.pipe(res)
  })
}

export async function handleLlmApi(req, res, pathname, ctx) {
  if (ctx.pool) await ensureSchema(ctx.pool)
  const user = ctx.session?.user || null
  const visitor = issueVisitor(req.headers.cookie, ctx.secret)
  const cookies = cookieHeaders(ctx, req, visitor)

  if (pathname === '/api/llm/status' && req.method === 'GET') {
    sendJson(res, 200, await statusBody(user, visitor, ctx), cookies)
    return
  }
  if (pathname === '/api/account/keys' && req.method === 'GET') {
    if (!user) {
      sendJson(res, 401, { error: 'unauthorized' }, cookies)
      return
    }
    const body = await statusBody(user, visitor, ctx)
    sendJson(res, 200, { accountKeys: body.accountKeys }, cookies)
    return
  }
  if (req.method !== 'POST' && !(pathname === '/api/account/keys' && req.method === 'PUT')) {
    sendJson(res, pathname === '/api/llm/chat' || pathname === '/api/account/keys' ? 405 : 404, { error: 'method_not_allowed' }, cookies)
    return
  }
  if (!writeAllowed(req.headers)) {
    sendJson(res, 403, { error: 'forbidden' }, cookies)
    return
  }
  if (!wantsJson(req)) {
    sendJson(res, 415, { error: 'invalid_json' }, cookies)
    return
  }
  const body = await readBody(req, LLM_BODY_LIMIT)
  if (pathname === '/api/account/keys' && req.method === 'PUT') {
    try {
      const saved = await saveAccountKey(body, user, ctx)
      sendJson(res, saved.status, saved.body, cookies)
    } catch (err) {
      const code = err?.code
      const status = code === 'invalid_url' || code === 'invalid_key' || code === 'invalid_model' ? 400 : 500
      if (status === 500) console.error('key save failed', err?.code || 'failed')
      sendJson(res, status, { error: status === 500 ? 'failed' : code }, cookies)
    }
    return
  }
  if (pathname !== '/api/llm/chat') {
    sendJson(res, 404, { error: 'not_found' }, cookies)
    return
  }
  const ac = new AbortController()
  // `res` close fires when the client goes away. Abort only if we did not finish.
  const onClose = () => {
    if (!res.writableEnded) ac.abort()
  }
  res.on('close', onClose)
  try {
    const response = await executeChat(body, user, visitor, ctx, ac.signal)
    await writeUpstream(res, response, cookies)
  } catch (err) {
    if (err?.name === 'AbortError' || res.headersSent) return
    const code = err?.code
    const status =
      code === 'too_large'
        ? 413
        : code === 'invalid_json' ||
            code === 'invalid_request' ||
            code === 'invalid_slot' ||
            code === 'invalid_model' ||
            code === 'invalid_url' ||
            code === 'invalid_key'
          ? 400
          : 500
    console.error('llm request failed', status === 500 ? 'failed' : code)
    sendJson(res, status, { error: status === 500 ? 'failed' : code }, cookies)
  } finally {
    res.off('close', onClose)
  }
}

export { DAILY_TOKEN_LIMIT }
