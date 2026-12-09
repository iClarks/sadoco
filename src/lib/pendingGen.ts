import type { GenerateOptions } from '../types'
import { readMigrated, removeMigrated, writeMigrated } from './migrateStorage'

const KEY = 'saydoco.pendingGen.v1'
/** Previous sessionStorage key. Copied forward when KEY is absent. */
const LEGACY_KEY = 'sadoco.pendingGen.v1'

export type PendingMode = 'guided' | 'quick'

/** A generation the user started but could not finish because model setup
 *  (no API key, or “more settings”) took them away from the form. */
export interface PendingGen {
  mode: PendingMode
  topic: string
  opts: GenerateOptions
}

function store(storage?: Storage): Storage {
  return storage ?? sessionStorage
}

export function loadPendingGen(storage?: Storage): PendingGen | null {
  try {
    const raw = readMigrated(store(storage), KEY, LEGACY_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<PendingGen>
    if (parsed.mode !== 'guided' && parsed.mode !== 'quick') return null
    if (typeof parsed.topic !== 'string') return null
    const topic = parsed.topic.trim()
    if (!topic) return null
    const opts = parsed.opts && typeof parsed.opts === 'object' ? parsed.opts : {}
    return { mode: parsed.mode, topic, opts }
  } catch {
    return null
  }
}

export function savePendingGen(pending: PendingGen, storage?: Storage): void {
  const topic = pending.topic.trim()
  if (!topic) return
  if (pending.mode !== 'guided' && pending.mode !== 'quick') return
  try {
    writeMigrated(
      store(storage),
      KEY,
      LEGACY_KEY,
      JSON.stringify({ mode: pending.mode, topic, opts: pending.opts ?? {} }),
    )
  } catch {
    /* private mode / quota — the in-memory form still has the topic until navigation */
  }
}

export function clearPendingGen(storage?: Storage): void {
  try {
    removeMigrated(store(storage), KEY, LEGACY_KEY)
  } catch {
    /* ignore */
  }
}
