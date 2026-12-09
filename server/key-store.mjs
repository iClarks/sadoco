import { addQuotaTokens, deleteModelKey, getModelKey, getQuotaTokens, listModelKeys, upsertModelKey } from './db.mjs'

export const KEY_SLOTS = ['anthropic', 'openai']

export function createMemoryQuotaStoreFromDb(pool) {
  return {
    async get(subject, day) {
      return getQuotaTokens(pool, subject, day)
    },
    async add(subject, day, tokens) {
      return addQuotaTokens(pool, subject, day, tokens)
    },
  }
}

export function createMemoryKeyStore() {
  const rows = new Map()
  const keyOf = (accountId, slot) => `${accountId}\n${slot}`
  return {
    async get(accountId, slot) {
      return rows.get(keyOf(accountId, slot)) ?? null
    },
    async put(accountId, slot, record) {
      rows.set(keyOf(accountId, slot), { ...record })
    },
    async remove(accountId, slot) {
      rows.delete(keyOf(accountId, slot))
    },
    async list(accountId) {
      const out = []
      for (const [key, record] of rows) {
        if (!key.startsWith(`${accountId}\n`)) continue
        out.push({ slot: key.slice(accountId.length + 1), ...record })
      }
      return out
    },
  }
}

export function createPgKeyStore(pool) {
  return {
    async get(accountId, slot) {
      const row = await getModelKey(pool, accountId, slot)
      if (!row) return null
      return {
        baseUrl: row.base_url,
        model: row.model,
        ciphertext: row.ciphertext,
        last4: row.last4,
      }
    },
    async put(accountId, slot, record) {
      await upsertModelKey(pool, {
        accountId,
        slot,
        baseUrl: record.baseUrl,
        model: record.model,
        ciphertext: record.ciphertext,
        last4: record.last4,
      })
    },
    async remove(accountId, slot) {
      await deleteModelKey(pool, accountId, slot)
    },
    async list(accountId) {
      const rows = await listModelKeys(pool, accountId)
      return rows.map((row) => ({
        slot: row.slot,
        baseUrl: row.base_url,
        model: row.model,
        ciphertext: row.ciphertext,
        last4: row.last4,
      }))
    },
  }
}

export function createPgQuotaStore(pool) {
  return createMemoryQuotaStoreFromDb(pool)
}

export function publicKey(record) {
  if (!record) return null
  return {
    baseUrl: record.baseUrl,
    model: record.model,
    last4: record.last4,
  }
}
