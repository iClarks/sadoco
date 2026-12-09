import assert from 'node:assert/strict'
import test from 'node:test'
import { readMigrated, removeMigrated, writeMigrated } from './migrateStorage.ts'

function memory(): Storage {
  const m = new Map<string, string>()
  return {
    get length() {
      return m.size
    },
    clear: () => m.clear(),
    getItem: (k) => (m.has(k) ? m.get(k)! : null),
    key: (i) => [...m.keys()][i] ?? null,
    removeItem: (k) => {
      m.delete(k)
    },
    setItem: (k, v) => {
      m.set(k, v)
    },
  }
}

test('readMigrated copies the previous key and then removes it', () => {
  const storage = memory()
  storage.setItem('old', 'kept')
  assert.equal(readMigrated(storage, 'new', 'old'), 'kept')
  assert.equal(storage.getItem('new'), 'kept')
  assert.equal(storage.getItem('old'), null)
  assert.equal(readMigrated(storage, 'new', 'old'), 'kept')
})

test('readMigrated keeps the previous value when the copy cannot be stored', () => {
  const storage = memory()
  storage.setItem('old', 'kept')
  storage.setItem = () => {
    throw new Error('quota')
  }
  assert.equal(readMigrated(storage, 'new', 'old'), 'kept')
  assert.equal(storage.getItem('old'), 'kept')
  assert.equal(storage.getItem('new'), null)
})

test('writeMigrated and removeMigrated leave only the new key', () => {
  const storage = memory()
  storage.setItem('old', 'stale')
  writeMigrated(storage, 'new', 'old', 'fresh')
  assert.equal(storage.getItem('new'), 'fresh')
  assert.equal(storage.getItem('old'), null)
  storage.setItem('old', 'again')
  removeMigrated(storage, 'new', 'old')
  assert.equal(storage.getItem('new'), null)
  assert.equal(storage.getItem('old'), null)
})
