import { openDB, type DBSchema, type IDBPDatabase } from 'idb'
import type { Deck } from '../types'

interface DeckDB extends DBSchema {
  decks: {
    key: string
    value: Deck
    indexes: { 'by-updated': number }
  }
}

type SyncOpts = { sync?: boolean }

type DeckSyncHooks = {
  onSave?: (deck: Deck) => void
  onDelete?: (id: string) => void
  onImport?: (decks: Deck[]) => void
}

const hooks: DeckSyncHooks = {}

export function setDeckHooks(next: DeckSyncHooks): void {
  hooks.onSave = next.onSave
  hooks.onDelete = next.onDelete
  hooks.onImport = next.onImport
}

function notify(fn: (() => void) | undefined): void {
  try {
    fn?.()
  } catch (err) {
    console.error(err)
  }
}

let dbPromise: Promise<IDBPDatabase<DeckDB>> | null = null

function db(): Promise<IDBPDatabase<DeckDB>> {
  if (!dbPromise) {
    dbPromise = openDB<DeckDB>('ppt2html', 1, {
      upgrade(database) {
        const store = database.createObjectStore('decks', { keyPath: 'id' })
        store.createIndex('by-updated', 'updatedAt')
      },
    }).catch((err: unknown) => {
      // A transient open failure (blocked upgrade, private-mode quirk) must not
      // be memoized — it used to poison every later read and write for the
      // lifetime of the page.
      dbPromise = null
      throw err
    })
  }
  return dbPromise
}

export async function saveDeck(deck: Deck, opts?: SyncOpts): Promise<void> {
  await (await db()).put('decks', deck)
  if (opts?.sync !== false) notify(() => hooks.onSave?.(deck))
}

export async function getDeck(id: string): Promise<Deck | undefined> {
  return (await db()).get('decks', id)
}

/** All decks, newest first. */
export async function listDecks(): Promise<Deck[]> {
  const all = await (await db()).getAllFromIndex('decks', 'by-updated')
  return all.reverse()
}

export async function deleteDeck(id: string, opts?: SyncOpts): Promise<void> {
  await (await db()).delete('decks', id)
  if (opts?.sync !== false) notify(() => hooks.onDelete?.(id))
}

/**
 * Bulk-insert decks from a backup file (put = insert or overwrite by id, so
 * restoring is idempotent). Skips anything that isn't deck-shaped. Returns the
 * number actually written.
 */
export async function importDecks(decks: Deck[], opts?: SyncOpts): Promise<number> {
  const database = await db()
  const tx = database.transaction('decks', 'readwrite')
  const written: Deck[] = []
  for (const d of decks) {
    if (d && typeof d.id === 'string' && typeof d.title === 'string' && Array.isArray(d.slides) && d.slides.length) {
      await tx.store.put(d)
      written.push(d)
    }
  }
  await tx.done
  if (opts?.sync !== false && written.length) notify(() => hooks.onImport?.(written))
  return written.length
}

/** Save a copy of a deck under a new id/title. Returns the new deck. */
export async function duplicateDeck(id: string): Promise<Deck | undefined> {
  const src = await getDeck(id)
  if (!src) return undefined
  const now = Date.now()
  const copy: Deck = {
    ...structuredClone(src),
    id: crypto.randomUUID(),
    title: `${src.title}（副本）`,
    createdAt: now,
    updatedAt: now,
  }
  await saveDeck(copy)
  return copy
}
