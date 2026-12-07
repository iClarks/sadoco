import pg from 'pg'
import { resolvePgSsl } from './pg-ssl.mjs'

const { Pool } = pg

// New tables only. The apex Next.js app already uses `users`, `decks`, and
// `otp_codes` on this database; those schemas are left untouched.
const SCHEMA = `
CREATE TABLE IF NOT EXISTS sadoco_accounts (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS sadoco_sessions (
  token_hash TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES sadoco_accounts(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sadoco_sessions_account_idx ON sadoco_sessions (account_id);
CREATE TABLE IF NOT EXISTS sadoco_decks (
  account_id TEXT NOT NULL REFERENCES sadoco_accounts(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  title TEXT NOT NULL,
  updated_at BIGINT NOT NULL,
  created_at BIGINT NOT NULL,
  document JSONB NOT NULL,
  PRIMARY KEY (account_id, id)
);
CREATE INDEX IF NOT EXISTS sadoco_decks_updated_idx ON sadoco_decks (account_id, updated_at DESC);
`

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
    schemaTask = pool.query(SCHEMA).catch((err) => {
      schemaTask = null
      throw err
    })
  }
  return schemaTask
}

export async function createAccount(pool, { id, email, passwordHash }) {
  await pool.query('INSERT INTO sadoco_accounts (id, email, password_hash) VALUES ($1, $2, $3)', [
    id,
    email,
    passwordHash,
  ])
}

export async function findAccountByEmail(pool, email) {
  const result = await pool.query(
    'SELECT id, email, password_hash FROM sadoco_accounts WHERE email = $1',
    [email],
  )
  return result.rows[0] || null
}

export async function createSession(pool, { tokenHash, accountId }) {
  await pool.query('DELETE FROM sadoco_sessions WHERE expires_at < now()')
  await pool.query(
    `INSERT INTO sadoco_sessions (token_hash, account_id, expires_at)
     VALUES ($1, $2, now() + interval '30 days')`,
    [tokenHash, accountId],
  )
}

export async function deleteSession(pool, tokenHash) {
  await pool.query('DELETE FROM sadoco_sessions WHERE token_hash = $1', [tokenHash])
}

export async function getSession(pool, tokenHash) {
  const result = await pool.query(
    `SELECT a.id, a.email
     FROM sadoco_sessions s
     JOIN sadoco_accounts a ON a.id = s.account_id
     WHERE s.token_hash = $1 AND s.expires_at > now()`,
    [tokenHash],
  )
  return result.rows[0] || null
}

export async function listDecks(pool, accountId) {
  const result = await pool.query(
    `SELECT document FROM sadoco_decks
     WHERE account_id = $1
     ORDER BY updated_at DESC
     LIMIT 200`,
    [accountId],
  )
  return result.rows.map((row) => row.document)
}

export async function upsertDeck(pool, accountId, deck) {
  await pool.query(
    `INSERT INTO sadoco_decks (account_id, id, title, updated_at, created_at, document)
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
  await pool.query('DELETE FROM sadoco_decks WHERE account_id = $1 AND id = $2', [accountId, deckId])
}
