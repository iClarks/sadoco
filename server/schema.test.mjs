import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { ensureSchema, resetSchemaCache } from './db.mjs'
import { SCHEMA_SQL, applySchema, legacyRenameSql } from './schema.mjs'

const renameSql = legacyRenameSql()

test('schema creates the renamed tables and does not drop anything', () => {
  assert.match(SCHEMA_SQL, /CREATE TABLE IF NOT EXISTS saydoco_accounts/)
  assert.match(SCHEMA_SQL, /CREATE TABLE IF NOT EXISTS saydoco_sessions/)
  assert.match(SCHEMA_SQL, /CREATE TABLE IF NOT EXISTS saydoco_decks/)
  assert.doesNotMatch(SCHEMA_SQL, /sadoco/i)
  assert.doesNotMatch(SCHEMA_SQL, /DROP/i)
  assert.doesNotMatch(SCHEMA_SQL, /\b(users|decks|otp_codes)\b/)
  assert.doesNotMatch(renameSql, /DROP/i)
  assert.doesNotMatch(renameSql, /\b(users|decks|otp_codes)\b/)
})

test('legacy relations are renamed only when the new name is absent', () => {
  for (const [from, to] of [
    ['sadoco_accounts', 'saydoco_accounts'],
    ['sadoco_sessions', 'saydoco_sessions'],
    ['sadoco_decks', 'saydoco_decks'],
  ]) {
    assert.match(renameSql, new RegExp(`to_regclass\\('${from}'\\) IS NOT NULL AND to_regclass\\('${to}'\\) IS NULL`))
    assert.match(renameSql, new RegExp(`ALTER TABLE ${from} RENAME TO ${to}`))
  }
  assert.match(
    renameSql,
    /to_regclass\('sadoco_sessions'\) IS NULL AND to_regclass\('saydoco_sessions'\) IS NOT NULL/,
  )
  assert.match(renameSql, /ALTER INDEX sadoco_sessions_account_idx RENAME TO saydoco_sessions_account_idx/)
  assert.match(renameSql, /ALTER INDEX sadoco_decks_updated_idx RENAME TO saydoco_decks_updated_idx/)
  assert.match(
    renameSql,
    /ALTER TABLE saydoco_accounts RENAME CONSTRAINT sadoco_accounts_pkey TO saydoco_accounts_pkey/,
  )
  assert.match(
    renameSql,
    /ALTER TABLE saydoco_decks RENAME CONSTRAINT sadoco_decks_account_id_fkey TO saydoco_decks_account_id_fkey/,
  )
})

test('runtime queries do not mention the previous table prefix', () => {
  const db = readFileSync(new URL('./db.mjs', import.meta.url), 'utf8')
  assert.equal(db.toLowerCase().includes('sadoco'), false)
})

test('applySchema renames before creating tables, in one transaction', async () => {
  const queries = []
  const client = {
    async query(sql) {
      queries.push(sql)
      return { rows: [] }
    },
    release() {},
  }
  const pool = {
    async connect() {
      return client
    },
  }
  await applySchema(pool)
  assert.equal(queries[0], 'BEGIN')
  assert.match(queries[1], /pg_advisory_xact_lock\(hashtext\('saydoco_schema'\)\)/)
  assert.match(queries[2], /^DO \$\$/)
  assert.match(queries[3], /CREATE TABLE IF NOT EXISTS saydoco_accounts/)
  assert.equal(queries[4], 'COMMIT')
  assert.match(queries[2], /ALTER TABLE sadoco_accounts RENAME TO saydoco_accounts/)
  assert.doesNotMatch(queries[3], /sadoco/i)
})

test('ensureSchema runs once until it fails', async () => {
  resetSchemaCache()
  let connects = 0
  const pool = {
    async connect() {
      connects += 1
      if (connects === 1) throw new Error('down')
      return {
        async query() {
          return { rows: [] }
        },
        release() {},
      }
    },
  }
  await assert.rejects(() => ensureSchema(pool), /down/)
  await ensureSchema(pool)
  await ensureSchema(pool)
  assert.equal(connects, 2)
  resetSchemaCache()
})
