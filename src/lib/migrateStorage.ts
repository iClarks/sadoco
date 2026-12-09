/**
 * Browser storage keys that changed with the product name.
 * The new key wins. When it is absent, the previous key is copied forward
 * and then removed, so clearing the new key cannot resurrect a stale copy.
 * If the copy cannot be written, the previous value is still returned.
 */
export function readMigrated(storage: Storage, key: string, legacyKey: string): string | null {
  const current = storage.getItem(key)
  if (current != null) {
    try {
      storage.removeItem(legacyKey)
    } catch {
      /* the new key stays authoritative */
    }
    return current
  }
  const legacy = storage.getItem(legacyKey)
  if (legacy == null) return null
  try {
    storage.setItem(key, legacy)
    storage.removeItem(legacyKey)
  } catch {
    /* quota or private mode: the caller still receives the previous value */
  }
  return legacy
}

export function writeMigrated(storage: Storage, key: string, legacyKey: string, value: string): void {
  storage.setItem(key, value)
  try {
    storage.removeItem(legacyKey)
  } catch {
    /* the new key already holds the value */
  }
}

export function removeMigrated(storage: Storage, key: string, legacyKey: string): void {
  try {
    storage.removeItem(key)
  } catch {
    /* still try the previous key */
  }
  try {
    storage.removeItem(legacyKey)
  } catch {
    /* ignore */
  }
}
