import pg from 'pg'
import { resolvePgSsl } from './pg-ssl.mjs'
import { ACCOUNTS, DECKS, MODEL_KEYS, QUOTA, SESSIONS, applySchema } from './schema.mjs'

const { Pool } = pg

export function createPool(env) {
  if (!env.DATABASE_URL) return null
  const ssl = resolvePgSsl(env)
  const config = {
    connectionString: env.DATABASE_URL,
    max: 10,
    connectionTimeoutMillis: 10000,
    idleTimeoutMillis: 30000,
  }
  if (ssl !== undefined) config.ssl = ssl
  return new Pool(config)
}

let schemaTask = null

export function ensureSchema(pool) {
  if (!schemaTask) {
    schemaTask = applySchema(pool).catch((err) => {
      schemaTask = null
      throw err
    })
  }
  return schemaTask
}

export function resetSchemaCache() {
  schemaTask = null
}

export async function createAccount(pool, { id, email, passwordHash }) {
  await pool.query(`INSERT INTO ${ACCOUNTS} (id, email, password_hash) VALUES ($1, $2, $3)`, [
    id,
    email,
    passwordHash,
  ])
}

export async function findAccountByEmail(pool, email) {
  const result = await pool.query(
    `SELECT id, email, password_hash FROM ${ACCOUNTS} WHERE email = $1`,
    [email],
  )
  return result.rows[0] || null
}

export async function createSession(pool, { tokenHash, accountId }) {
  await pool.query(`DELETE FROM ${SESSIONS} WHERE expires_at < now()`)
  await pool.query(
    `INSERT INTO ${SESSIONS} (token_hash, account_id, expires_at)
     VALUES ($1, $2, now() + interval '30 days')`,
    [tokenHash, accountId],
  )
}

export async function deleteSession(pool, tokenHash) {
  await pool.query(`DELETE FROM ${SESSIONS} WHERE token_hash = $1`, [tokenHash])
}

export async function getSession(pool, tokenHash) {
  const result = await pool.query(
    `SELECT a.id, a.email
     FROM ${SESSIONS} s
     JOIN ${ACCOUNTS} a ON a.id = s.account_id
     WHERE s.token_hash = $1 AND s.expires_at > now()`,
    [tokenHash],
  )
  return result.rows[0] || null
}

export async function listDecks(pool, accountId) {
  const result = await pool.query(
    `SELECT document FROM ${DECKS}
     WHERE account_id = $1
     ORDER BY updated_at DESC
     LIMIT 200`,
    [accountId],
  )
  return result.rows.map((row) => row.document)
}

export async function upsertDeck(pool, accountId, deck) {
  await pool.query(
    `INSERT INTO ${DECKS} (account_id, id, title, updated_at, created_at, document)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb)
     ON CONFLICT (account_id, id) DO UPDATE SET
       title = EXCLUDED.title,
       updated_at = EXCLUDED.updated_at,
       created_at = EXCLUDED.created_at,
       document = EXCLUDED.document`,
    [accountId, deck.id, deck.title, deck.updatedAt, deck.createdAt, JSON.stringify(deck)],
  )
}

export async function deleteDeck(pool, accountId, deckId) {
  await pool.query(`DELETE FROM ${DECKS} WHERE account_id = $1 AND id = $2`, [accountId, deckId])
}

export async function getQuotaTokens(pool, subject, quotaDay) {
  const result = await pool.query(
    `SELECT tokens FROM ${QUOTA} WHERE subject = $1 AND quota_day = $2`,
    [subject, quotaDay],
  )
  return result.rows[0] ? Number(result.rows[0].tokens) : 0
}

export async function addQuotaTokens(pool, subject, quotaDay, tokens) {
  const result = await pool.query(
    `INSERT INTO ${QUOTA} (subject, quota_day, tokens)
     VALUES ($1, $2, $3)
     ON CONFLICT (subject, quota_day) DO UPDATE SET
       tokens = ${QUOTA}.tokens + EXCLUDED.tokens,
       updated_at = now()
     RETURNING tokens`,
    [subject, quotaDay, tokens],
  )
  return Number(result.rows[0].tokens)
}

export async function listModelKeys(pool, accountId) {
  const result = await pool.query(
    `SELECT slot, base_url, model, ciphertext, last4 FROM ${MODEL_KEYS} WHERE account_id = $1`,
    [accountId],
  )
  return result.rows
}

export async function getModelKey(pool, accountId, slot) {
  const result = await pool.query(
    `SELECT slot, base_url, model, ciphertext, last4 FROM ${MODEL_KEYS}
     WHERE account_id = $1 AND slot = $2`,
    [accountId, slot],
  )
  return result.rows[0] || null
}

export async function upsertModelKey(pool, row) {
  await pool.query(
    `INSERT INTO ${MODEL_KEYS} (account_id, slot, base_url, model, ciphertext, last4)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (account_id, slot) DO UPDATE SET
       base_url = EXCLUDED.base_url,
       model = EXCLUDED.model,
       ciphertext = EXCLUDED.ciphertext,
       last4 = EXCLUDED.last4,
       updated_at = now()`,
    [row.accountId, row.slot, row.baseUrl, row.model, row.ciphertext, row.last4],
  )
}

export async function deleteModelKey(pool, accountId, slot) {
  await pool.query(`DELETE FROM ${MODEL_KEYS} WHERE account_id = $1 AND slot = $2`, [accountId, slot])
}
