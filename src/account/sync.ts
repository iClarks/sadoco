import { sanitizeDeck } from '../render/normalize'
import { listDecks, saveDeck, setDeckHooks } from '../store/db'
import { toast } from '../lib/toast'
import { t } from '../i18n'
import type { Deck } from '../types'
import { apiDeleteDeck, apiListDecks, apiPutDeck } from './client'
import { getSessionUser, notifyDecksChanged } from './session'

const TOMB = 'sadoco.deletedDecks.v1'
type Tombs = Record<string, number>

function loadTombs(): Tombs {
  try {
    const raw = localStorage.getItem(TOMB)
    const parsed = raw ? (JSON.parse(raw) as unknown) : {}
    if (!parsed || typeof parsed !== 'object') return {}
    const out: Tombs = {}
    for (const [id, ts] of Object.entries(parsed)) {
      if (typeof ts === 'number') out[id] = ts
    }
    return out
  } catch {
    return {}
  }
}

function saveTombs(tombs: Tombs): void {
  localStorage.setItem(TOMB, JSON.stringify(tombs))
}

function clearTombstone(id: string): void {
  const tombs = loadTombs()
  if (!(id in tombs)) return
  delete tombs[id]
  saveTombs(tombs)
}

function rememberDelete(id: string): void {
  const tombs = loadTombs()
  tombs[id] = Date.now()
  saveTombs(tombs)
}

let inflight: Promise<boolean> | null = null

/** Push local saves/deletes when a session exists. IndexedDB remains the guest store. */
export function bindDeckSync(): void {
  setDeckHooks({
    onSave(deck) {
      clearTombstone(deck.id)
      if (!getSessionUser()) return
      void apiPutDeck(deck).catch(() => toast(t('auth.syncFailed')))
    },
    onDelete(id) {
      rememberDelete(id)
      if (!getSessionUser()) return
      void apiDeleteDeck(id).catch(() => toast(t('auth.syncFailed')))
    },
    onImport(decks) {
      for (const deck of decks) clearTombstone(deck.id)
      if (!getSessionUser()) return
      void Promise.all(decks.map((deck) => apiPutDeck(deck))).catch(() => toast(t('auth.syncFailed')))
    },
  })
}

/** Pull the account library and push newer local decks. Safe to call when logged out. */
export async function syncNow(): Promise<boolean> {
  if (!getSessionUser()) return true
  if (inflight) return inflight
  inflight = doSync().finally(() => {
    inflight = null
  })
  return inflight
}

async function doSync(): Promise<boolean> {
  let ok = true
  try {
    const remote = new Map<string, Deck>()
    const now = Date.now()
    for (const item of await apiListDecks()) {
      const deck = sanitizeDeck(item, { allowMaterial: true, now })
      if (deck) remote.set(deck.id, deck)
    }
    const localById = new Map((await listDecks()).map((deck) => [deck.id, deck]))
    const tombs = loadTombs()

    for (const [id, deletedAt] of Object.entries(tombs)) {
      if (localById.has(id)) {
        delete tombs[id]
        continue
      }
      const serverDeck = remote.get(id)
      if (!serverDeck) {
        delete tombs[id]
        continue
      }
      if (serverDeck.updatedAt > deletedAt) {
        delete tombs[id]
        continue
      }
      try {
        await apiDeleteDeck(id)
      } catch {
        ok = false
      }
      remote.delete(id)
    }
    saveTombs(tombs)

    for (const deck of localById.values()) {
      if (tombs[deck.id]) continue
      const serverDeck = remote.get(deck.id)
      if (!serverDeck || deck.updatedAt > serverDeck.updatedAt) {
        try {
          await apiPutDeck(deck)
        } catch {
          ok = false
        }
      }
    }

    for (const deck of remote.values()) {
      if (tombs[deck.id]) continue
      const here = localById.get(deck.id)
      if (!here || deck.updatedAt > here.updatedAt) await saveDeck(deck, { sync: false })
    }
  } catch {
    ok = false
  }
  notifyDecksChanged()
  if (!ok) toast(t('auth.syncFailed'))
  return ok
}
