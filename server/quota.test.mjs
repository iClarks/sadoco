import assert from 'node:assert/strict'
import test from 'node:test'
import { DAILY_TOKEN_LIMIT, billableTokens, createMemoryQuotaStore, estimateTokens, quotaAllows, quotaDay } from './quota.mjs'

test('quota day rolls over at Beijing midnight', () => {
  assert.equal(quotaDay(new Date('2026-12-09T15:59:59.000Z')), '2026-12-09')
  assert.equal(quotaDay(new Date('2026-12-09T16:00:00.000Z')), '2026-12-10')
  assert.equal(quotaDay(new Date('2026-06-01T00:00:00.000Z')), '2026-06-01')
})

test('billable tokens include reasoning without counting it twice', () => {
  assert.equal(
    billableTokens({
      prompt_tokens: 100,
      completion_tokens: 80,
      total_tokens: 180,
      completion_tokens_details: { reasoning_tokens: 60 },
    }),
    180,
  )
  assert.equal(
    billableTokens({ prompt_tokens: 100, completion_tokens: 20, reasoning_tokens: 60, total_tokens: 120 }),
    160,
  )
  assert.equal(billableTokens({ input_tokens: 10, output_tokens: 5 }), 15)
  assert.equal(billableTokens(null), 0)
  assert.equal(estimateTokens('你好'), 2)
  assert.equal(estimateTokens('abcd'), 1)
})

test('quota store accumulates per subject and day, and blocks at the daily limit', async () => {
  const store = createMemoryQuotaStore()
  assert.equal(DAILY_TOKEN_LIMIT, 100_000)
  assert.deepEqual(quotaAllows(0), { allowed: true, used: 0, limit: 100_000, remaining: 100_000 })
  await store.add('anon:a', '2026-12-09', 40_000)
  await store.add('anon:a', '2026-12-09', 60_000)
  assert.equal(await store.get('anon:a', '2026-12-09'), 100_000)
  assert.equal(quotaAllows(await store.get('anon:a', '2026-12-09')).allowed, false)
  assert.equal(await store.get('anon:a', '2026-12-10'), 0)
  assert.equal(quotaAllows(await store.get('anon:a', '2026-12-10')).allowed, true)
  assert.equal(await store.get('acct:other', '2026-12-09'), 0)
})
