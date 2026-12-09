import { readMigrated, writeMigrated } from '../lib/migrateStorage'

export const TOMB_KEY = 'saydoco.deletedDecks.v1'
/** Previous localStorage key. Copied forward when TOMB_KEY is absent. */
export const LEGACY_TOMB_KEY = 'sadoco.deletedDecks.v1'

export type Tombs = Record<string, number>

export function loadTombs(storage: Storage = localStorage): Tombs {
  try {
    const raw = readMigrated(storage, TOMB_KEY, LEGACY_TOMB_KEY)
    const parsed = raw ? (JSON.parse(raw) as unknown) : {}
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const out: Tombs = {}
    for (const [id, ts] of Object.entries(parsed)) {
      if (typeof ts === 'number') out[id] = ts
    }
    return out
  } catch {
    return {}
  }
}

export function saveTombs(tombs: Tombs, storage: Storage = localStorage): void {
  writeMigrated(storage, TOMB_KEY, LEGACY_TOMB_KEY, JSON.stringify(tombs))
}

export function clearTombstone(id: string, storage: Storage = localStorage): void {
  const tombs = loadTombs(storage)
  if (!(id in tombs)) return
  delete tombs[id]
  saveTombs(tombs, storage)
}

export function rememberDelete(id: string, storage: Storage = localStorage, now = Date.now()): void {
  const tombs = loadTombs(storage)
  tombs[id] = now
  saveTombs(tombs, storage)
}
