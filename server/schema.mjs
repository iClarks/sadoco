// Account tables for this app. The frozen Next.js app already uses `users`,
// `decks`, and `otp_codes` on the same database; those relations are never
// named here and are not dropped or altered.
//
// Installs created before the product rename still have the previous table
// prefix. Those relations are renamed in place only when the new name is
// absent, then CREATE IF NOT EXISTS fills in a fresh database.

const IDENT = /^[a-z_][a-z0-9_]*$/

export function sqlIdent(name) {
  if (!IDENT.test(name)) throw new Error('bad identifier')
  return name
}

export const ACCOUNTS = sqlIdent('saydoco_accounts')
export const SESSIONS = sqlIdent('saydoco_sessions')
export const DECKS = sqlIdent('saydoco_decks')
export const QUOTA = sqlIdent('saydoco_quota')
export const MODEL_KEYS = sqlIdent('saydoco_model_keys')

const LEGACY_TABLES = [
  ['sadoco_accounts', ACCOUNTS],
  ['sadoco_sessions', SESSIONS],
  ['sadoco_decks', DECKS],
]

const LEGACY_INDEXES = [
  ['sadoco_sessions', SESSIONS, 'sadoco_sessions_account_idx', 'saydoco_sessions_account_idx'],
  ['sadoco_decks', DECKS, 'sadoco_decks_updated_idx', 'saydoco_decks_updated_idx'],
]

const LEGACY_CONSTRAINTS = [
  [ACCOUNTS, 'sadoco_accounts_pkey', 'saydoco_accounts_pkey'],
  [ACCOUNTS, 'sadoco_accounts_email_key', 'saydoco_accounts_email_key'],
  [SESSIONS, 'sadoco_sessions_pkey', 'saydoco_sessions_pkey'],
  [SESSIONS, 'sadoco_sessions_account_id_fkey', 'saydoco_sessions_account_id_fkey'],
  [DECKS, 'sadoco_decks_pkey', 'saydoco_decks_pkey'],
  [DECKS, 'sadoco_decks_account_id_fkey', 'saydoco_decks_account_id_fkey'],
]

export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS ${ACCOUNTS} (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS ${SESSIONS} (
  token_hash TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES ${ACCOUNTS}(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS saydoco_sessions_account_idx ON ${SESSIONS} (account_id);
CREATE TABLE IF NOT EXISTS ${DECKS} (
  account_id TEXT NOT NULL REFERENCES ${ACCOUNTS}(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  title TEXT NOT NULL,
  updated_at BIGINT NOT NULL,
  created_at BIGINT NOT NULL,
  document JSONB NOT NULL,
  PRIMARY KEY (account_id, id)
);
CREATE INDEX IF NOT EXISTS saydoco_decks_updated_idx ON ${DECKS} (account_id, updated_at DESC);
CREATE TABLE IF NOT EXISTS ${QUOTA} (
  subject TEXT NOT NULL,
  quota_day TEXT NOT NULL,
  tokens INTEGER NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (subject, quota_day)
);
CREATE TABLE IF NOT EXISTS ${MODEL_KEYS} (
  account_id TEXT NOT NULL REFERENCES ${ACCOUNTS}(id) ON DELETE CASCADE,
  slot TEXT NOT NULL,
  base_url TEXT NOT NULL,
  model TEXT NOT NULL,
  ciphertext TEXT NOT NULL,
  last4 TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, slot)
);
`

function constraintOnTable(table, name) {
  const rel = sqlIdent(table)
  const con = sqlIdent(name)
  return `EXISTS (
      SELECT 1
      FROM pg_constraint c
      JOIN pg_class t ON t.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
      WHERE t.relname = '${rel}'
        AND n.nspname = current_schema()
        AND c.conname = '${con}'
    )`
}

/** Rename previous relations forward. Never drops a table or its rows. */
export function legacyRenameSql() {
  const lines = ['DO $$', 'BEGIN']
  for (const [from, to] of LEGACY_TABLES) {
    const oldName = sqlIdent(from)
    const newName = sqlIdent(to)
    lines.push(
      `  IF to_regclass('${oldName}') IS NOT NULL AND to_regclass('${newName}') IS NULL THEN`,
      `    ALTER TABLE ${oldName} RENAME TO ${newName};`,
      '  END IF;',
    )
  }
  for (const [oldTable, newTable, from, to] of LEGACY_INDEXES) {
    const previousTable = sqlIdent(oldTable)
    const currentTable = sqlIdent(newTable)
    const oldName = sqlIdent(from)
    const newName = sqlIdent(to)
    lines.push(
      `  IF to_regclass('${previousTable}') IS NULL AND to_regclass('${currentTable}') IS NOT NULL`,
      `     AND to_regclass('${oldName}') IS NOT NULL AND to_regclass('${newName}') IS NULL THEN`,
      `    ALTER INDEX ${oldName} RENAME TO ${newName};`,
      '  END IF;',
    )
  }
  for (const [table, from, to] of LEGACY_CONSTRAINTS) {
    const rel = sqlIdent(table)
    const oldName = sqlIdent(from)
    const newName = sqlIdent(to)
    lines.push(
      `  IF to_regclass('${rel}') IS NOT NULL`,
      `     AND ${constraintOnTable(rel, oldName)}`,
      `     AND NOT ${constraintOnTable(rel, newName)} THEN`,
      `    ALTER TABLE ${rel} RENAME CONSTRAINT ${oldName} TO ${newName};`,
      '  END IF;',
    )
  }
  lines.push('END $$;')
  return lines.join('\n')
}

/**
 * Rename legacy relations, then create any table that is still missing.
 * One transaction, so a failed create rolls the renames back.
 */
export async function applySchema(pool) {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await client.query("SELECT pg_advisory_xact_lock(hashtext('saydoco_schema'))")
    await client.query(legacyRenameSql())
    await client.query(SCHEMA_SQL)
    await client.query('COMMIT')
  } catch (err) {
    try {
      await client.query('ROLLBACK')
    } catch {
      /* the connection may already be dead */
    }
    throw err
  } finally {
    client.release()
  }
}
