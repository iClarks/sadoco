import assert from 'node:assert/strict'
import { once } from 'node:events'
import test from 'node:test'
import { hashPassword, verifyPassword } from './password.mjs'
import {
  cookieDomain,
  parseDeck,
  resetRateLimits,
  sessionCookie,
  validDeckId,
  writeAllowed,
} from './policy.mjs'
import { resolvePgSsl } from './pg-ssl.mjs'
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
  assert.match(secure, /HttpOnly/)
  assert.match(secure, /SameSite=Lax/)
  assert.match(secure, /Secure/)
  assert.match(secure, /Domain=saydoco.com/)
  const local = sessionCookie('abc', { secure: false, maxAge: 10, domain: '' })
  assert.doesNotMatch(local, /Secure/)
  assert.doesNotMatch(local, /Domain=/)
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
