import type { GenerateOptions } from '../types'

const KEY = 'sadoco.pendingGen.v1'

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
    const raw = store(storage).getItem(KEY)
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
    store(storage).setItem(
      KEY,
      JSON.stringify({ mode: pending.mode, topic, opts: pending.opts ?? {} }),
    )
  } catch {
    /* private mode / quota — the in-memory form still has the topic until navigation */
  }
}

export function clearPendingGen(storage?: Storage): void {
  try {
    store(storage).removeItem(KEY)
  } catch {
    /* ignore */
  }
}
