import assert from 'node:assert/strict'
import test from 'node:test'
import { LEGACY_TOMB_KEY, TOMB_KEY, loadTombs, rememberDelete, saveTombs } from './tombstones.ts'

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

test('deletion tombstones move from the previous localStorage key', () => {
  assert.equal(TOMB_KEY, 'saydoco.deletedDecks.v1')
  assert.equal(LEGACY_TOMB_KEY, 'sadoco.deletedDecks.v1')
  const storage = memory()
  storage.setItem('sadoco.deletedDecks.v1', JSON.stringify({ deck_old: 10, ignore: 'x' }))
  assert.deepEqual(loadTombs(storage), { deck_old: 10 })
  assert.equal(storage.getItem(LEGACY_TOMB_KEY), null)
  assert.equal(storage.getItem(TOMB_KEY), JSON.stringify({ deck_old: 10, ignore: 'x' }))
})

test('rememberDelete keeps tombstones that still lived under the previous key', () => {
  const storage = memory()
  storage.setItem(LEGACY_TOMB_KEY, JSON.stringify({ deck_old: 10 }))
  rememberDelete('deck_new', storage, 20)
  assert.equal(storage.getItem(LEGACY_TOMB_KEY), null)
  assert.deepEqual(loadTombs(storage), { deck_old: 10, deck_new: 20 })
})

test('saving tombstones replaces the previous key instead of leaving a second copy', () => {
  const storage = memory()
  storage.setItem(LEGACY_TOMB_KEY, JSON.stringify({ deck_old: 10 }))
  saveTombs({ deck_new: 30 }, storage)
  assert.equal(storage.getItem(LEGACY_TOMB_KEY), null)
  assert.deepEqual(loadTombs(storage), { deck_new: 30 })
})
