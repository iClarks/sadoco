import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { start } from './index.mjs'
import { createMemoryKeyStore } from './key-store.mjs'
import { resetLlmInflight, usageFromSse } from './llm.mjs'
import { hashToken, resetRateLimits } from './policy.mjs'
import { isPrivateIp } from './public-url.mjs'
import { createMemoryQuotaStore, quotaDay } from './quota.mjs'
import { decryptSecret, encryptSecret } from './secrets.mjs'
import { SCHEMA_SQL } from './schema.mjs'

const SECRET = '0123456789abcdef-auth-secret'
const DEFAULT_KEY = 'sk-test-default-key-not-real'
const OWN_KEY = 'sk-user-own-key-1234567890'

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const file = path.join(dir, name)
    if (statSync(file).isDirectory()) walk(file, out)
    else out.push(file)
  }
  return out
}

test('stored model keys are encrypted and the default key is absent from the client source', () => {
  const sealed = encryptSecret(OWN_KEY, SECRET, 'user-1:openai')
  assert.equal(sealed.includes(OWN_KEY), false)
  assert.equal(decryptSecret(sealed, SECRET, 'user-1:openai'), OWN_KEY)
  assert.throws(() => decryptSecret(sealed, SECRET, 'user-1:anthropic'))
  assert.equal(isPrivateIp('127.0.0.1'), true)
  assert.equal(isPrivateIp('10.1.2.3'), true)
  assert.equal(isPrivateIp('93.184.216.34'), false)

  const root = new URL('..', import.meta.url)
  const settings = readFileSync(new URL('../src/llm/settings.ts', import.meta.url), 'utf8')
  assert.match(settings, /export const hasSystemKey = false/)
  assert.match(settings, /apiKey: ''/)
  assert.equal(settings.includes('import.meta.env'), false)
  for (const file of walk(new URL('../src', import.meta.url).pathname)) {
    if (!/\.(ts|js|css|html)$/.test(file)) continue
    const text = readFileSync(file, 'utf8')
    assert.equal(text.includes('DEEPSEEK_API_KEY'), false, file)
    assert.equal(text.includes('VITE_DEEPSEEK'), false, file)
    assert.equal(text.includes(DEFAULT_KEY), false, file)
  }
  assert.match(SCHEMA_SQL, /saydoco_quota/)
  assert.match(SCHEMA_SQL, /saydoco_model_keys/)
  assert.doesNotMatch(SCHEMA_SQL, /DROP/i)
  assert.equal(root.pathname.includes('saydoco'), true)
})

test('usage is read from the final SSE chunk', () => {
  const usage = usageFromSse(
    [
      'data: {"choices":[{"delta":{"content":"hi"}}]}',
      '',
      'data: {"choices":[],"usage":{"prompt_tokens":3,"completion_tokens":4,"completion_tokens_details":{"reasoning_tokens":1},"total_tokens":7}}',
      '',
      'data: [DONE]',
      '',
    ].join('\n'),
  )
  assert.equal(usage.total_tokens, 7)
})

function originHeaders(port, extra = {}) {
  return {
    origin: `http://127.0.0.1:${port}`,
    host: `127.0.0.1:${port}`,
    'sec-fetch-site': 'same-origin',
    'content-type': 'application/json',
    ...extra,
  }
}

function cookieFrom(res, name) {
  const all = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : []
  const line = all.find((value) => value.startsWith(`${name}=`))
  if (!line) return ''
  return line.split(';')[0].slice(name.length + 1)
}

test('default DeepSeek is proxied, quota-capped, and never returned to the client', async () => {
  resetRateLimits()
  resetLlmInflight()
  const quota = createMemoryQuotaStore()
  const calls = []
  const server = await start(
    {
      PORT: '0',
      HOST: '127.0.0.1',
      AUTH_URL: 'http://127.0.0.1',
      NODE_ENV: 'test',
      AUTH_SECRET: SECRET,
      DEEPSEEK_API_KEY: DEFAULT_KEY,
    },
    {
      pool: null,
      quotaStore: quota,
      fetch: async (url, init) => {
        calls.push({ url: String(url), init })
        const payload = JSON.parse(init.body)
        if (payload.stream) {
          const sse = [
            'data: {"choices":[{"delta":{"content":"hello"}}]}',
            '',
            `data: {"choices":[],"usage":{"prompt_tokens":20,"completion_tokens":30,"completion_tokens_details":{"reasoning_tokens":10},"total_tokens":50}}`,
            '',
            'data: [DONE]',
            '',
          ].join('\n')
          return new Response(sse, { status: 200, headers: { 'content-type': 'text/event-stream' } })
        }
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: `echo ${DEFAULT_KEY}` } }],
            usage: { prompt_tokens: 40_000, completion_tokens: 20_000, total_tokens: 60_000 },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      },
    },
  )
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  const base = `http://127.0.0.1:${address.port}`
  try {
    const status = await fetch(`${base}/api/llm/status`)
    const statusText = await status.text()
    assert.equal(status.status, 200)
    assert.equal(statusText.includes(DEFAULT_KEY), false)
    assert.equal(JSON.parse(statusText).defaultDeepseek, true)
    const vid = decodeURIComponent(cookieFrom(status, 'saydoco_vid'))
    assert.ok(vid.length >= 20)

    const first = await fetch(`${base}/api/llm/chat`, {
      method: 'POST',
      headers: { ...originHeaders(address.port), cookie: `saydoco_vid=${encodeURIComponent(vid)}` },
      body: JSON.stringify({
        route: 'default',
        baseUrl: 'https://evil.example/steal',
        apiKey: 'sk-client-should-be-ignored',
        model: 'deepseek-v4-pro',
        messages: [{ role: 'user', content: 'hello' }],
      }),
    })
    const firstText = await first.text()
    assert.equal(first.status, 200)
    assert.equal(firstText.includes(DEFAULT_KEY), false)
    assert.match(firstText, /\[redacted\]/)
    assert.equal(calls.length, 1)
    assert.equal(calls[0].url, 'https://api.deepseek.com/chat/completions')
    assert.equal(calls[0].init.headers.authorization, `Bearer ${DEFAULT_KEY}`)
    assert.equal(JSON.parse(calls[0].init.body).model, 'deepseek-v4-pro')
    assert.equal(quota.snapshot().reduce((sum, row) => sum + row.tokens, 0), 60_000)

    const second = await fetch(`${base}/api/llm/chat`, {
      method: 'POST',
      headers: { ...originHeaders(address.port), cookie: `saydoco_vid=${encodeURIComponent(vid)}` },
      body: JSON.stringify({
        route: 'default',
        stream: true,
        model: 'not-a-real-model',
        messages: [
          { role: 'system', content: 'sys' },
          { role: 'user', content: 'hi' },
        ],
      }),
    })
    const secondText = await second.text()
    assert.equal(second.status, 200)
    assert.match(secondText, /hello/)
    assert.equal(JSON.parse(calls[1].init.body).model, 'deepseek-v4-pro')
    assert.equal(quota.snapshot().reduce((sum, row) => sum + row.tokens, 0), 60_050)

    await quota.add(quota.snapshot()[0].key.split('\n')[0], quotaDay(), 100_000)
    const blocked = await fetch(`${base}/api/llm/chat`, {
      method: 'POST',
      headers: { ...originHeaders(address.port), cookie: `saydoco_vid=${encodeURIComponent(vid)}` },
      body: JSON.stringify({
        route: 'default',
        messages: [{ role: 'user', content: 'more' }],
      }),
    })
    const blockedBody = await blocked.json()
    assert.equal(blocked.status, 429)
    assert.equal(blockedBody.error, 'quota_exceeded')
    assert.equal(calls.length, 2)
  } finally {
    server.close()
    await once(server, 'close')
  }
})

test('a saved account key is proxied with no quota and is not returned', async () => {
  resetRateLimits()
  resetLlmInflight()
  const quota = createMemoryQuotaStore()
  const keys = createMemoryKeyStore()
  const calls = []
  const sessions = new Map()
  const token = 'account-session-token-value'
  sessions.set(hashToken(token, SECRET), { id: 'user-1', email: 'a@b.co' })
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
      if (String(sql).includes('saydoco_sessions')) {
        const row = sessions.get(params[0])
        return { rows: row ? [row] : [] }
      }
      return { rows: [] }
    },
  }
  const server = await start(
    {
      PORT: '0',
      HOST: '127.0.0.1',
      AUTH_URL: 'http://127.0.0.1',
      NODE_ENV: 'test',
      AUTH_SECRET: SECRET,
      DEEPSEEK_API_KEY: DEFAULT_KEY,
    },
    {
      pool,
      quotaStore: quota,
      keyStore: keys,
      lookup: async () => [{ address: '93.184.216.34', family: 4 }],
      fetch: async (url, init) => {
        calls.push({ url: String(url), authorization: init.headers.authorization, apiKey: init.headers['x-api-key'] })
        return new Response(JSON.stringify({ choices: [{ message: { content: 'owned' } }], usage: { total_tokens: 99999 } }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      },
    },
  )
  const address = server.address()
  const base = `http://127.0.0.1:${address.port}`
  const headers = {
    ...originHeaders(address.port),
    cookie: `saydoco_session=${token}`,
  }
  try {
    await quota.add('acct:user-1', quotaDay(), 100_000)
    const saved = await fetch(`${base}/api/account/keys`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({
        slot: 'openai',
        apiKey: OWN_KEY,
        baseUrl: 'https://api.example.com/v1',
        model: 'gpt-test',
      }),
    })
    const savedText = await saved.text()
    assert.equal(saved.status, 200, savedText)
    assert.equal(savedText.includes(OWN_KEY), false)
    assert.equal(savedText.includes(DEFAULT_KEY), false)
    const savedBody = JSON.parse(savedText)
    assert.equal(savedBody.key.last4, OWN_KEY.slice(-4))
    const stored = await keys.list('user-1')
    assert.equal(stored.length, 1)
    assert.equal(JSON.stringify(stored).includes(OWN_KEY), false)

    const chat = await fetch(`${base}/api/llm/chat`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        route: 'account',
        slot: 'openai',
        model: 'gpt-test',
        messages: [{ role: 'user', content: 'use mine' }],
      }),
    })
    const chatText = await chat.text()
    assert.equal(chat.status, 200, chatText)
    assert.equal(chatText.includes(OWN_KEY), false)
    assert.equal(chatText.includes(DEFAULT_KEY), false)
    assert.equal(calls.length, 1)
    assert.equal(calls[0].url, 'https://api.example.com/v1/chat/completions')
    assert.equal(calls[0].authorization, `Bearer ${OWN_KEY}`)
    assert.equal(await quota.get('acct:user-1', quotaDay()), 100_000)

    const blocked = await fetch(`${base}/api/account/keys`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({
        slot: 'openai',
        apiKey: OWN_KEY,
        baseUrl: 'http://127.0.0.1/v1',
        model: 'gpt-test',
      }),
    })
    assert.equal(blocked.status, 400)
    assert.equal((await blocked.json()).error, 'invalid_url')
  } finally {
    server.close()
    await once(server, 'close')
  }
})
