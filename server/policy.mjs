import { createHash, randomBytes } from 'node:crypto'

/** Distinct from the frozen Next.js app's Auth.js cookie. */
export const SESSION_COOKIE = 'saydoco_session'
/** Previous cookie. Still accepted until it expires; a valid one is copied onto SESSION_COOKIE. */
export const LEGACY_SESSION_COOKIE = 'sadoco_session'
export const SESSION_MAX_AGE = 60 * 60 * 24 * 30
/** Anonymous daily-quota identity. HttpOnly, so page scripts cannot read or rotate it. */
export const VISITOR_COOKIE = 'saydoco_vid'
export const VISITOR_MAX_AGE = 60 * 60 * 24 * 400

const buckets = new Map()

export function cookiesAreSecure(env) {
  const raw = env.AUTH_URL || ''
  try {
    return new URL(raw).protocol === 'https:'
  } catch {
    return env.NODE_ENV === 'production'
  }
}

/** Apex hostname from AUTH_URL. Production is saydoco.com. */
export function apexHost(env) {
  try {
    let host = new URL(env.AUTH_URL || '').hostname.toLowerCase()
    if (host.startsWith('www.')) host = host.slice(4)
    return host
  } catch {
    return ''
  }
}

/**
 * Share the session between saydoco.com and www.saydoco.com.
 * Other hosts (localhost, *.up.railway.app, v1.saydoco.com) stay host-only.
 * v1 is the frozen Next.js app and is not a login target for this server.
 */
export function cookieDomain(hostHeader, env) {
  const apex = apexHost(env)
  if (!apex || apex === 'localhost' || apex.endsWith('.localhost')) return ''
  const host = String(hostHeader || '')
    .split(',')[0]
    .trim()
    .toLowerCase()
    .replace(/:\d+$/, '')
  if (host === apex || host === `www.${apex}`) return apex
  return ''
}

/** HttpOnly session cookie. `domain` is set only for the apex/www pair. */
export function sessionCookie(token, { secure, maxAge, domain, name = SESSION_COOKIE }) {
  const parts = [
    `${name}=${encodeURIComponent(token)}`,
    'HttpOnly',
    'Path=/',
    'SameSite=Lax',
    `Max-Age=${maxAge}`,
  ]
  if (domain) parts.push(`Domain=${domain}`)
  if (secure) parts.push('Secure')
  return parts.join('; ')
}

/** Expire the current cookie and the previous name. Logout must clear both. */
export function clearSessionCookies({ secure, domain }) {
  return [SESSION_COOKIE, LEGACY_SESSION_COOKIE].map((name) =>
    sessionCookie('', { secure, maxAge: 0, domain, name }),
  )
}

/**
 * Prefer the current cookie. When it is absent, the previous name still
 * authenticates. `fromLegacy` means the response should write SESSION_COOKIE.
 */
export function readSessionToken(header) {
  const current = readCookie(header, SESSION_COOKIE)
  if (current) return { token: current, fromLegacy: false }
  const legacy = readCookie(header, LEGACY_SESSION_COOKIE)
  if (legacy) return { token: legacy, fromLegacy: true }
  return { token: '', fromLegacy: false }
}

export function readCookie(header, name) {
  if (!header) return ''
  for (const part of String(header).split(';')) {
    const eq = part.indexOf('=')
    if (eq === -1) continue
    const key = part.slice(0, eq).trim()
    if (key !== name) continue
    try {
      return decodeURIComponent(part.slice(eq + 1).trim())
    } catch {
      return ''
    }
  }
  return ''
}

export function newSessionToken() {
  return randomBytes(32).toString('base64url')
}

/** Peppered hash so a database leak does not reveal usable cookies. */
export function hashToken(token, secret) {
  return createHash('sha256').update(String(secret)).update('.').update(String(token)).digest('hex')
}

export function normalizeEmail(value) {
  return String(value || '').trim().toLowerCase()
}

export function validEmail(email) {
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
}

export function validPassword(password) {
  return typeof password === 'string' && password.length >= 8 && password.length <= 200
}

export function validDeckId(id) {
  return typeof id === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(id)
}

/** Structural check before a deck is stored. Returns null when rejected. */
export function parseDeck(body, id) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null
  if (!validDeckId(id) || body.id !== id) return null
  if (typeof body.title !== 'string') return null
  const title = body.title.trim()
  if (!title || title.length > 500) return null
  if (!Array.isArray(body.slides) || body.slides.length < 1 || body.slides.length > 400) return null
  const updatedAt = typeof body.updatedAt === 'number' && Number.isFinite(body.updatedAt) ? body.updatedAt : Date.now()
  const createdAt = typeof body.createdAt === 'number' && Number.isFinite(body.createdAt) ? body.createdAt : updatedAt
  return { ...body, id, title, updatedAt, createdAt }
}

/**
 * Mutations must come from this host. Same-site requests from saydoco.com
 * (the apex app) are rejected: SameSite=Lax would still attach this host's
 * cookie to a same-site POST from a sibling subdomain.
 */
export function writeAllowed(headers) {
  const fetchSite = header(headers, 'sec-fetch-site')
  if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none') return false
  const origin = header(headers, 'origin')
  const host = header(headers, 'host').split(',')[0].trim().toLowerCase()
  if (!origin || !host) return false
  let parsed
  try {
    parsed = new URL(origin)
  } catch {
    return false
  }
  return parsed.host.toLowerCase() === host
}

export function clientKey(headers) {
  const xff = header(headers, 'x-forwarded-for')
  const ip = xff ? xff.split(',')[0].trim() : ''
  return ip || 'local'
}

/** Sliding window. Returns false when `key` is over `limit` in `windowMs`. */
export function rateLimit(key, limit, windowMs, now = Date.now()) {
  const prev = buckets.get(key) || []
  const fresh = prev.filter((t) => now - t < windowMs)
  if (fresh.length >= limit) {
    buckets.set(key, fresh)
    return false
  }
  fresh.push(now)
  buckets.set(key, fresh)
  if (buckets.size > 5000) {
    for (const [k, times] of buckets) {
      if (!times.some((t) => now - t < windowMs)) buckets.delete(k)
    }
  }
  return true
}

export function resetRateLimits() {
  buckets.clear()
}

function header(headers, name) {
  if (!headers) return ''
  const value = headers[name] ?? headers[name.toLowerCase()]
  return value == null ? '' : String(value)
}
