import assert from 'node:assert/strict'
import { once } from 'node:events'
import test from 'node:test'
import { hashPassword, verifyPassword } from './password.mjs'
import {
  clearSessionCookies,
  cookieDomain,
  hashToken,
  parseDeck,
  readSessionToken,
  resetRateLimits,
  sessionCookie,
  validDeckId,
  writeAllowed,
} from './policy.mjs'
import { resolvePgSsl } from './pg-ssl.mjs'
import { resetSchemaCache } from './db.mjs'
import { start } from './index.mjs'
import { readFileSync } from 'node:fs'

test('password hash verifies and rejects a wrong password', async () => {
  const hash = await hashPassword('correct-horse')
  assert.equal(await verifyPassword('correct-horse', hash), true)
  assert.equal(await verifyPassword('wrong-horse', hash), false)
  assert.equal(await verifyPassword('correct-horse', 'scrypt$1$2$3$bad'), false)
})

test('session cookie is shared by saydoco.com and www, and stays HttpOnly', () => {
  const env = { AUTH_URL: 'https://saydoco.com' }
  assert.equal(cookieDomain('saydoco.com', env), 'saydoco.com')
  assert.equal(cookieDomain('www.saydoco.com', env), 'saydoco.com')
  assert.equal(cookieDomain('v1.saydoco.com', env), '')
  assert.equal(cookieDomain('localhost:5173', { AUTH_URL: 'http://localhost:5173' }), '')
  const secure = sessionCookie('abc', { secure: true, maxAge: 10, domain: 'saydoco.com' })
  assert.match(secure, /^saydoco_session=abc/)
  assert.doesNotMatch(secure, /sadoco_session/)
  assert.match(secure, /HttpOnly/)
  assert.match(secure, /SameSite=Lax/)
  assert.match(secure, /Secure/)
  assert.match(secure, /Domain=saydoco.com/)
  const local = sessionCookie('abc', { secure: false, maxAge: 10, domain: '' })
  assert.doesNotMatch(local, /Secure/)
  assert.doesNotMatch(local, /Domain=/)
  const clearing = clearSessionCookies({ secure: true, domain: 'saydoco.com' })
  assert.equal(clearing.length, 2)
  assert.match(clearing[0], /^saydoco_session=/)
  assert.match(clearing[1], /^sadoco_session=/)
  assert.match(clearing[0], /Max-Age=0/)
  assert.match(clearing[1], /Max-Age=0/)
})

test('the previous session cookie is accepted only when the new cookie is absent', () => {
  assert.deepEqual(readSessionToken(''), { token: '', fromLegacy: false })
  assert.deepEqual(readSessionToken('sadoco_session=legacy-token'), { token: 'legacy-token', fromLegacy: true })
  assert.deepEqual(readSessionToken('saydoco_session=new-token'), { token: 'new-token', fromLegacy: false })
  assert.deepEqual(readSessionToken('sadoco_session=legacy-token; saydoco_session=new-token'), {
    token: 'new-token',
    fromLegacy: false,
  })
})

test('login writes must be same-origin for apex and www', () => {
  assert.equal(
    writeAllowed({ origin: 'https://saydoco.com', host: 'saydoco.com', 'sec-fetch-site': 'same-origin' }),
    true,
  )
  assert.equal(
    writeAllowed({ origin: 'https://www.saydoco.com', host: 'www.saydoco.com', 'sec-fetch-site': 'same-origin' }),
    true,
  )
  assert.equal(
    writeAllowed({ origin: 'https://v1.saydoco.com', host: 'saydoco.com', 'sec-fetch-site': 'same-site' }),
    false,
  )
  assert.equal(
    writeAllowed({ origin: 'https://saydoco.com', host: 'www.saydoco.com', 'sec-fetch-site': 'same-site' }),
    false,
  )
  assert.equal(
    writeAllowed({ origin: 'http://localhost:5173', host: 'localhost:5173', 'sec-fetch-site': 'same-origin' }),
    true,
  )
  assert.equal(writeAllowed({ host: 'saydoco.com' }), false)
})

test('deck ids stay in a safe alphabet', () => {
  assert.equal(validDeckId('3f1c2a40-1111-4111-8111-111111111111'), true)
  assert.equal(validDeckId('../etc/passwd'), false)
  assert.equal(parseDeck({ id: 'deck_1', title: '  Hello ', slides: [{}], updatedAt: 5, createdAt: 4 }, 'deck_1')?.title, 'Hello')
  assert.equal(parseDeck({ id: 'other', title: 'Hello', slides: [{}] }, 'deck_1'), null)
})

test('pg ssl follows the connection string or PGSSL', () => {
  assert.equal(resolvePgSsl({ DATABASE_URL: 'postgres://db/saydoco?sslmode=require' }), undefined)
  assert.deepEqual(resolvePgSsl({ DATABASE_URL: 'postgres://db/saydoco', PGSSL: 'no-verify' }), {
    rejectUnauthorized: false,
  })
  assert.equal(resolvePgSsl({ DATABASE_URL: 'postgres://db/saydoco' }), undefined)
})

test('client source does not read build-time API key env vars', () => {
  const settings = readFileSync(new URL('../src/llm/settings.ts', import.meta.url), 'utf8')
  assert.equal(settings.includes('import.meta.env'), false)
})

test('health and guest session work without a database', async () => {
  resetRateLimits()
  const server = await start({
    PORT: '0',
    HOST: '127.0.0.1',
    AUTH_URL: 'http://127.0.0.1',
    NODE_ENV: 'test',
  })
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  const base = `http://127.0.0.1:${address.port}`
  try {
    const health = await fetch(`${base}/health`)
    assert.equal(health.status, 200)
    assert.deepEqual(await health.json(), { status: 'ok' })

    const me = await fetch(`${base}/api/auth/me`)
    assert.equal(me.status, 200)
    assert.deepEqual(await me.json(), { user: null })

    const blocked = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://saydoco.com', host: 'v1.saydoco.com' },
      body: JSON.stringify({ email: 'a@b.co', password: 'whatever1' }),
    })
    assert.equal(blocked.status, 403)

    const unavailable = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: `http://127.0.0.1:${address.port}`,
        host: `127.0.0.1:${address.port}`,
        'sec-fetch-site': 'same-origin',
      },
      body: JSON.stringify({ email: 'a@b.co', password: 'whatever1' }),
    })
    assert.equal(unavailable.status, 503)
    assert.deepEqual(await unavailable.json(), { error: 'unavailable' })
  } finally {
    server.close()
    await once(server, 'close')
  }
})

test('a previous session cookie still signs the user in and is copied to the new name', async () => {
  resetRateLimits()
  resetSchemaCache()
  const secret = '0123456789abcdef'
  const token = 'legacy-token'
  const tokenHash = hashToken(token, secret)
  const deleted = []
  const pool = {
    async connect() {
      return {
        async query() {
          return { rows: [] }
        },
        release() {},
      }
    },
    async query(sql, params) {
      if (String(sql).includes('DELETE FROM saydoco_sessions') && params) deleted.push(params[0])
      if (String(sql).includes('FROM saydoco_sessions') && params && params[0] === tokenHash) {
        return { rows: [{ id: 'acct-1', email: 'a@b.co' }] }
      }
      return { rows: [] }
    },
  }
  const server = await start(
    { PORT: '0', HOST: '127.0.0.1', AUTH_URL: 'http://127.0.0.1', AUTH_SECRET: secret, NODE_ENV: 'test' },
    { pool },
  )
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  const base = `http://127.0.0.1:${address.port}`
  const origin = { origin: base, host: `127.0.0.1:${address.port}`, 'sec-fetch-site': 'same-origin' }
  try {
    const me = await fetch(`${base}/api/auth/me`, { headers: { cookie: 'sadoco_session=legacy-token' } })
    assert.equal(me.status, 200)
    assert.deepEqual(await me.json(), { user: { id: 'acct-1', email: 'a@b.co' } })
    const setCookies = me.headers.getSetCookie()
    assert.equal(setCookies.length, 1)
    assert.match(setCookies[0], /^saydoco_session=legacy-token/)
    assert.match(setCookies[0], /HttpOnly/)
    assert.doesNotMatch(setCookies[0], /sadoco_session/)

    const current = await fetch(`${base}/api/auth/me`, { headers: { cookie: 'saydoco_session=legacy-token' } })
    assert.deepEqual(await current.json(), { user: { id: 'acct-1', email: 'a@b.co' } })
    assert.equal(current.headers.getSetCookie().length, 0)

    const shadowed = await fetch(`${base}/api/auth/me`, {
      headers: { cookie: 'saydoco_session=other-token; sadoco_session=legacy-token' },
    })
    assert.deepEqual(await shadowed.json(), { user: null })

    const decks = await fetch(`${base}/api/decks`, { headers: { cookie: 'sadoco_session=legacy-token' } })
    assert.equal(decks.status, 200)
    assert.deepEqual(await decks.json(), { decks: [] })
    assert.match(decks.headers.getSetCookie()[0] || '', /^saydoco_session=legacy-token/)

    const logout = await fetch(`${base}/api/auth/logout`, {
      method: 'POST',
      headers: { ...origin, cookie: 'sadoco_session=legacy-token' },
    })
    assert.equal(logout.status, 200)
    const cleared = logout.headers.getSetCookie()
    assert.ok(cleared.some((value) => value.startsWith('saydoco_session=') && value.includes('Max-Age=0')))
    assert.ok(cleared.some((value) => value.startsWith('sadoco_session=') && value.includes('Max-Age=0')))
    assert.ok(deleted.includes(tokenHash))
  } finally {
    resetSchemaCache()
    server.close()
    await once(server, 'close')
  }
})
