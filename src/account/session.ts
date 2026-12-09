export type SessionUser = { id: string; email: string }

let user: SessionUser | null = null
const listeners = new Set<() => void>()

export const DECKS_CHANGED = 'saydoco-decks-changed'

export function getSessionUser(): SessionUser | null {
  return user
}

export function onSession(fn: () => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

export function setSessionUser(next: SessionUser | null): void {
  user = next
  for (const fn of listeners) fn()
}

export function notifyDecksChanged(): void {
  window.dispatchEvent(new Event(DECKS_CHANGED))
}
