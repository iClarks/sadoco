// Local-only counters for the part-outline decision. Nothing leaves the
// browser: no analytics endpoint, no account field. Read with
// localStorage['ppt2html.editCounters.v1'] when deciding whether reviewers
// actually edit page briefs before prose.

const KEY = 'ppt2html.editCounters.v1'

export type EditCounterName =
  | 'structureFieldsChanged'
  | 'partBriefsEdited'
  | 'prefetchDiscarded'
  | 'refineClicks'
  | 'rewriteClicks'

export type EditCounters = Partial<Record<EditCounterName, number>>

export function readEditCounters(): EditCounters {
  try {
    if (typeof localStorage === 'undefined') return {}
    const raw = localStorage.getItem(KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object') return {}
    return parsed as EditCounters
  } catch {
    return {}
  }
}

export function bumpEditCounter(name: EditCounterName): void {
  try {
    if (typeof localStorage === 'undefined') return
    const cur = readEditCounters()
    cur[name] = (cur[name] ?? 0) + 1
    localStorage.setItem(KEY, JSON.stringify(cur))
  } catch {
    /* private mode / blocked storage — the counter is optional */
  }
}
