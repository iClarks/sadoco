import assert from 'node:assert/strict'
import test from 'node:test'
import { clearPendingGen, loadPendingGen, savePendingGen, type PendingGen } from './pendingGen.ts'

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

test('pending generation round-trips topic, mode, and options', () => {
  const storage = memory()
  const pending: PendingGen = {
    mode: 'guided',
    topic: '  用一节课给初二学生讲光合作用  ',
    opts: { theme: 'ink', material: '叶绿体', durationMinutes: 15, tone: '专业严谨' },
  }
  savePendingGen(pending, storage)
  assert.deepEqual(loadPendingGen(storage), {
    mode: 'guided',
    topic: '用一节课给初二学生讲光合作用',
    opts: pending.opts,
  })
})

test('quick mode is stored separately from guided', () => {
  const storage = memory()
  savePendingGen({ mode: 'quick', topic: '碳中和', opts: { quick: true } }, storage)
  assert.equal(loadPendingGen(storage)?.mode, 'quick')
  assert.equal(loadPendingGen(storage)?.opts.quick, true)
})

test('empty topic and corrupt payloads do not come back', () => {
  const storage = memory()
  savePendingGen({ mode: 'guided', topic: '   ', opts: {} }, storage)
  assert.equal(loadPendingGen(storage), null)

  storage.setItem('saydoco.pendingGen.v1', '{not json')
  assert.equal(loadPendingGen(storage), null)

  storage.setItem('saydoco.pendingGen.v1', JSON.stringify({ mode: 'nope', topic: 'x' }))
  assert.equal(loadPendingGen(storage), null)

  storage.setItem('saydoco.pendingGen.v1', JSON.stringify({ mode: 'guided', topic: 12 }))
  assert.equal(loadPendingGen(storage), null)
})

test('a pending generation stored under the previous key is copied forward', () => {
  const storage = memory()
  storage.setItem(
    'sadoco.pendingGen.v1',
    JSON.stringify({ mode: 'quick', topic: '茶', opts: { theme: 'ink' } }),
  )
  assert.deepEqual(loadPendingGen(storage), { mode: 'quick', topic: '茶', opts: { theme: 'ink' } })
  assert.equal(storage.getItem('sadoco.pendingGen.v1'), null)
  assert.equal(loadPendingGen(storage)?.topic, '茶')
})

test('the current pending-generation key wins over the previous key', () => {
  const storage = memory()
  storage.setItem('saydoco.pendingGen.v1', JSON.stringify({ mode: 'guided', topic: '新', opts: {} }))
  storage.setItem('sadoco.pendingGen.v1', JSON.stringify({ mode: 'quick', topic: '旧', opts: {} }))
  assert.equal(loadPendingGen(storage)?.topic, '新')
  assert.equal(storage.getItem('sadoco.pendingGen.v1'), null)
})

test('saving or clearing drops a pending generation left under the previous key', () => {
  const storage = memory()
  storage.setItem('sadoco.pendingGen.v1', JSON.stringify({ mode: 'quick', topic: '旧', opts: {} }))
  savePendingGen({ mode: 'guided', topic: '新', opts: {} }, storage)
  assert.equal(storage.getItem('sadoco.pendingGen.v1'), null)
  assert.equal(loadPendingGen(storage)?.topic, '新')

  storage.setItem('sadoco.pendingGen.v1', JSON.stringify({ mode: 'quick', topic: '又回来了', opts: {} }))
  clearPendingGen(storage)
  assert.equal(storage.getItem('saydoco.pendingGen.v1'), null)
  assert.equal(storage.getItem('sadoco.pendingGen.v1'), null)
  assert.equal(loadPendingGen(storage), null)
})

test('clear removes a saved generation', () => {
  const storage = memory()
  savePendingGen({ mode: 'quick', topic: '茶', opts: {} }, storage)
  clearPendingGen(storage)
  assert.equal(loadPendingGen(storage), null)
})

test('a storage that throws does not surface to the caller', () => {
  const storage = {
    get length() {
      return 0
    },
    clear() {},
    getItem() {
      throw new Error('blocked')
    },
    key() {
      return null
    },
    removeItem() {
      throw new Error('blocked')
    },
    setItem() {
      throw new Error('quota')
    },
  } satisfies Storage
  savePendingGen({ mode: 'guided', topic: '主题', opts: {} }, storage)
  assert.equal(loadPendingGen(storage), null)
  clearPendingGen(storage)
})
