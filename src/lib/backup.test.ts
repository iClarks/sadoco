import assert from 'node:assert/strict'
import test from 'node:test'
import { backupFilename, backupPayload, parseBackupFile } from './backup.ts'

const deck = {
  id: 'deck_1',
  title: '光合作用',
  theme: 'ink',
  slides: [{ layout: 'cover', title: '光合作用' }],
  createdAt: 1,
  updatedAt: 2,
}

function fileOf(data: unknown): File {
  return new File([JSON.stringify(data)], 'backup.json', { type: 'application/json' })
}

test('backup filenames and the app label use the current product id', () => {
  assert.equal(backupFilename(Date.UTC(2026, 6, 5, 1, 2, 3)), 'saydoco-backup-2026-07-05.json')
  const payload = backupPayload([], Date.UTC(2026, 6, 5, 1, 2, 3))
  assert.equal(payload.app, 'saydoco')
  assert.equal(payload.version, 1)
  assert.equal(payload.exportedAt, '2026-07-05T01:02:03.000Z')
})

test('restore accepts a backup exported with the current app id', async () => {
  const decks = await parseBackupFile(fileOf({ app: 'saydoco', version: 1, decks: [deck] }))
  assert.equal(decks.length, 1)
  assert.equal(decks[0].title, '光合作用')
  assert.equal(decks[0].id, 'deck_1')
})

test('restore still accepts a backup whose app id is the previous spelling', async () => {
  const decks = await parseBackupFile(
    fileOf({ app: 'sadoco', version: 1, exportedAt: '2026-07-01T00:00:00.000Z', decks: [deck] }),
  )
  assert.equal(decks.length, 1)
  assert.equal(decks[0].title, '光合作用')
  assert.equal(decks[0].updatedAt, 2)
})

test('restore still accepts a bare array of decks', async () => {
  const decks = await parseBackupFile(fileOf([deck]))
  assert.equal(decks[0].id, 'deck_1')
})
