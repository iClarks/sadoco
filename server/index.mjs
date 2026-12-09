import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  createAccount,
  createPool,
  createSession,
  deleteDeck,
  deleteSession,
  ensureSchema,
  findAccountByEmail,
  getSession,
  listDecks,
  upsertDeck,
} from './db.mjs'
import { hashPassword, verifyPassword } from './password.mjs'
import {
  LEGACY_SESSION_COOKIE,
  SESSION_COOKIE,
  SESSION_MAX_AGE,
  clearSessionCookies,
  clientKey,
  cookieDomain,
  cookiesAreSecure,
  hashToken,
  newSessionToken,
  normalizeEmail,
  parseDeck,
  rateLimit,
  readCookie,
  readSessionToken,
  sessionCookie,
  validDeckId,
  validEmail,
  validPassword,
  writeAllowed,
} from './policy.mjs'
import { handleLlmApi, llmDeps } from './llm.mjs'
import { serveStatic } from './static.mjs'

const AUTH_BODY_LIMIT = 32 * 1024
const DECK_BODY_LIMIT = 8 * 1024 * 1024

let dummyHashPromise = null

function dummyHash() {
  if (!dummyHashPromise) dummyHashPromise = hashPassword('not-a-real-password')
  return dummyHashPromise
}

function sendJson(res, status, body, extra = []) {
  const payload = JSON.stringify(body)
  res.writeHead(status, [
    ['content-type', 'application/json; charset=utf-8'],
    ['cache-control', 'no-store'],
    ['x-content-type-options', 'nosniff'],
    ...extra,
  ])
  res.end(payload)
}

async function readJson(req, limit) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > limit) {
      const err = new Error('too_large')
      err.code = 'too_large'
      throw err
    }
    chunks.push(chunk)
  }
  if (size === 0) return {}
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    const err = new Error('invalid_json')
    err.code = 'invalid_json'
    throw err
  }
}

function wantsJson(req) {
  return String(req.headers['content-type'] || '').includes('application/json')
}

/**
 * Static Vite app plus email/password accounts and deck sync.
 * Listens on PORT (Railway injects it). Production AUTH_URL is
 * https://saydoco.com. www.saydoco.com shares that session cookie.
 */
export function start(env = process.env, deps = {}) {
  const pool = Object.prototype.hasOwnProperty.call(deps, 'pool') ? deps.pool : createPool(env)
  const secret = (env.AUTH_SECRET || '').trim()
  const secure = cookiesAreSecure(env)
  if (pool) {
    ensureSchema(pool).catch((err) => {
      console.error('database schema failed', err.code || err.message)
    })
  } else {
    console.error('DATABASE_URL is not set; registration and deck sync are disabled')
  }
  if (secret.length < 16) {
    console.error('AUTH_SECRET is missing or shorter than 16 characters; sign-in is disabled')
  }
  if (!String(env.DEEPSEEK_API_KEY || '').trim()) {
    console.error('DEEPSEEK_API_KEY is not set; free generation is disabled')
  }
  const llm = llmDeps(env, pool, deps)

  const server = createServer((req, res) => {
    handle(req, res, { pool, secret, secure, env, ...llm }).catch((err) => {
      const code = err.code === 'too_large' ? 'too_large' : err.code === 'invalid_json' ? 'invalid_json' : 'failed'
      const status = code === 'too_large' ? 413 : code === 'invalid_json' ? 400 : 500
      console.error('request failed', code, err.code && err.code !== code ? err.code : '')
      if (!res.headersSent) sendJson(res, status, { error: code === 'failed' ? 'failed' : code })
    })
  })

  const port = Number(env.PORT ?? 8080)
  const host = env.HOST || '0.0.0.0'
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, host, () => {
      const address = server.address()
      const shown = address && typeof address === 'object' ? address.port : port
      console.log(`saydoco listening on ${host}:${shown}`)
      resolve(server)
    })
  })
}

async function handle(req, res, ctx) {
  const url = new URL(req.url || '/', 'http://localhost')
  const pathname = url.pathname
  if (pathname === '/health' || pathname === '/health/') {
    sendJson(res, 200, { status: 'ok' })
    return
  }
  if (pathname.startsWith('/api/')) {
    await handleApi(req, res, pathname, ctx)
    return
  }
  await serveStatic(req, res, pathname)
}

async function handleApi(req, res, pathname, ctx) {
  if (pathname === '/api/auth/me' && req.method === 'GET') {
    const session = await currentUser(req, ctx)
    const extra = session.setCookie ? [['set-cookie', session.setCookie]] : []
    sendJson(res, 200, { user: session.user }, extra)
    return
  }

  if (req.method === 'POST' && (pathname === '/api/auth/register' || pathname === '/api/auth/login')) {
    if (!writeAllowed(req.headers)) {
      sendJson(res, 403, { error: 'forbidden' })
      return
    }
    if (!authReady(ctx)) {
      sendJson(res, 503, { error: 'unavailable' })
      return
    }
    if (!wantsJson(req)) {
      sendJson(res, 415, { error: 'invalid_json' })
      return
    }
    const body = await readJson(req, AUTH_BODY_LIMIT)
    const email = normalizeEmail(body.email)
    const password = body.password
    const ip = clientKey(req.headers)
    if (pathname === '/api/auth/register') {
      if (!rateLimit(`register:${ip}`, 5, 60 * 60 * 1000)) {
        sendJson(res, 429, { error: 'rate_limited' })
        return
      }
      if (!validEmail(email)) {
        sendJson(res, 400, { error: 'invalid_email' })
        return
      }
      if (!validPassword(password)) {
        sendJson(res, 400, { error: 'weak_password' })
        return
      }
      const passwordHash = await hashPassword(password)
      const id = randomUUID()
      try {
        await ensureSchema(ctx.pool)
        await createAccount(ctx.pool, { id, email, passwordHash })
      } catch (err) {
        if (err.code === '23505') {
          sendJson(res, 409, { error: 'email_taken' })
          return
        }
        throw err
      }
      const user = { id, email }
      sendJson(res, 201, { user }, [await sessionHeader(ctx, req, user)])
      return
    }

    if (!rateLimit(`login:${email || ip}`, 8, 15 * 60 * 1000) || !rateLimit(`login-ip:${ip}`, 30, 15 * 60 * 1000)) {
      sendJson(res, 429, { error: 'rate_limited' })
      return
    }
    await ensureSchema(ctx.pool)
    const account = validEmail(email) ? await findAccountByEmail(ctx.pool, email) : null
    const ok = account
      ? await verifyPassword(String(password || ''), account.password_hash)
      : await verifyPassword(String(password || ''), await dummyHash()).then(() => false)
    if (!account || !ok) {
      sendJson(res, 401, { error: 'invalid_credentials' })
      return
    }
    const user = { id: account.id, email: account.email }
    sendJson(res, 200, { user }, [await sessionHeader(ctx, req, user)])
    return
  }

  if (pathname === '/api/auth/logout' && req.method === 'POST') {
    if (!writeAllowed(req.headers)) {
      sendJson(res, 403, { error: 'forbidden' })
      return
    }
    if (authReady(ctx)) {
      await ensureSchema(ctx.pool)
      const seen = new Set()
      for (const name of [SESSION_COOKIE, LEGACY_SESSION_COOKIE]) {
        const token = readCookie(req.headers.cookie, name)
        if (!token || seen.has(token)) continue
        seen.add(token)
        await deleteSession(ctx.pool, hashToken(token, ctx.secret))
      }
    }
    const clearing = clearSessionCookies({
      secure: ctx.secure,
      domain: cookieDomain(req.headers.host, ctx.env),
    }).map((value) => ['set-cookie', value])
    sendJson(res, 200, { ok: true }, clearing)
    return
  }

  if (pathname === '/api/llm/status' || pathname === '/api/llm/chat' || pathname === '/api/account/keys') {
    const session = await currentUser(req, ctx)
    await handleLlmApi(req, res, pathname, { ...ctx, session })
    return
  }

  const deckMatch = pathname.match(/^\/api\/decks(?:\/([^/]+))?$/)
  if (!deckMatch) {
    sendJson(res, 404, { error: 'not_found' })
    return
  }
  if (!authReady(ctx)) {
    sendJson(res, 503, { error: 'unavailable' })
    return
  }
  const session = await currentUser(req, ctx)
  if (!session.user) {
    sendJson(res, 401, { error: 'unauthorized' })
    return
  }
  const user = session.user
  const extra = session.setCookie ? [['set-cookie', session.setCookie]] : []
  const reply = (status, body) => sendJson(res, status, body, extra)
  await ensureSchema(ctx.pool)
  const deckId = deckMatch[1] ? decodeURIComponent(deckMatch[1]) : ''

  if (!deckId && req.method === 'GET') {
    reply(200, { decks: await listDecks(ctx.pool, user.id) })
    return
  }
  if (!validDeckId(deckId)) {
    reply(400, { error: 'invalid_deck' })
    return
  }
  if (req.method === 'PUT') {
    if (!writeAllowed(req.headers)) {
      reply(403, { error: 'forbidden' })
      return
    }
    if (!wantsJson(req)) {
      reply(415, { error: 'invalid_json' })
      return
    }
    const body = await readJson(req, DECK_BODY_LIMIT)
    const deck = parseDeck(body, deckId)
    if (!deck) {
      reply(400, { error: 'invalid_deck' })
      return
    }
    await upsertDeck(ctx.pool, user.id, deck)
    reply(200, { ok: true })
    return
  }
  if (req.method === 'DELETE') {
    if (!writeAllowed(req.headers)) {
      reply(403, { error: 'forbidden' })
      return
    }
    await deleteDeck(ctx.pool, user.id, deckId)
    reply(200, { ok: true })
    return
  }
  reply(405, { error: 'method_not_allowed' })
}

function authReady(ctx) {
  return Boolean(ctx.pool) && ctx.secret.length >= 16
}

async function currentUser(req, ctx) {
  if (!authReady(ctx)) return { user: null, setCookie: '' }
  const read = readSessionToken(req.headers.cookie)
  if (!read.token) return { user: null, setCookie: '' }
  try {
    await ensureSchema(ctx.pool)
    const row = await getSession(ctx.pool, hashToken(read.token, ctx.secret))
    if (!row) return { user: null, setCookie: '' }
    const setCookie = read.fromLegacy
      ? sessionCookie(read.token, {
          secure: ctx.secure,
          maxAge: SESSION_MAX_AGE,
          domain: cookieDomain(req.headers.host, ctx.env),
        })
      : ''
    return { user: { id: row.id, email: row.email }, setCookie }
  } catch (err) {
    console.error('session lookup failed', err.code || err.message)
    return { user: null, setCookie: '' }
  }
}

function setCookie(ctx, req, token, maxAge) {
  return sessionCookie(token, {
    secure: ctx.secure,
    maxAge,
    domain: cookieDomain(req.headers.host, ctx.env),
  })
}

async function sessionHeader(ctx, req, user) {
  const token = newSessionToken()
  await createSession(ctx.pool, { tokenHash: hashToken(token, ctx.secret), accountId: user.id })
  return ['set-cookie', setCookie(ctx, req, token, SESSION_MAX_AGE)]
}

const invoked = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (invoked) {
  const server = await start(process.env)
  const close = () => {
    server.close(() => process.exit(0))
  }
  process.on('SIGTERM', close)
  process.on('SIGINT', close)
}
