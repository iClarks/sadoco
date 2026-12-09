import type { Section } from '../types'
import { getLang, t } from '../i18n'

/** Most parts a deck will plan. A longer user outline is kept up to this
 *  count; anything past it is folded into the last part instead of dropped. */
export const MAX_PARTS = 32

// Estimate a slide count from an intended talk length. Teaching decks run at
// roughly one slide per ~1.3 minutes.
const MINUTES_PER_SLIDE = 1.3

/** Shortest deck a chosen length will plan. Five minutes rounds to 4 and is lifted here. */
export const MIN_PLANNED_SLIDES = 5

/**
 * Longest deck a chosen length will plan: a 2-hour talk at the same pace,
 * round(120 / 1.3) = 92. Forty-five minutes is 35 slides, under the previous
 * ceiling of 40, so raising this does not change the 5–45 minute estimates.
 */
export const MAX_PLANNED_SLIDES = 92

/** Output-token floor for a single whole-deck call. Decks of ≤40 slides stay here. */
export const WHOLE_DECK_TOKEN_FLOOR = 16_000

export function slidesForMinutes(minutes: number): number {
  const n = Math.round(minutes / MINUTES_PER_SLIDE)
  return Math.max(MIN_PLANNED_SLIDES, Math.min(MAX_PLANNED_SLIDES, n))
}

/**
 * How many outline pages to keep for one part. Parts planned at or below the
 * historical 14 stay capped there, so a short talk that overshoots does not
 * grow. A longer allocation (a 2-hour talk split across a few parts) is kept
 * up to the whole-deck ceiling instead of being clipped back to 14.
 */
export function partPageLimit(allocated?: number): number {
  const planned = allocated && allocated > 0 ? Math.round(allocated) : 14
  return Math.min(MAX_PLANNED_SLIDES, Math.max(14, planned))
}

/**
 * Token budget for quick mode's single whole-deck call. Plans that fit in the
 * old 40-slide ceiling keep the historical 16k request. Longer plans ask for
 * more only when the provider is known to accept it (DeepSeek, up to 384k);
 * everyone else stays at 16k so a larger max_tokens cannot 400 the call.
 * The guided path does not use this — it generates in small segments.
 */
export function wholeDeckMaxTokens(slideCount: number | undefined, allowLongOutput: boolean): number {
  const pages = slideCount && slideCount > 0 ? slideCount : 0
  if (!allowLongOutput || pages <= 40) return WHOLE_DECK_TOKEN_FLOOR
  return Math.min(64_000, Math.max(WHOLE_DECK_TOKEN_FLOOR, pages * 700))
}

export interface DurationOption {
  value: string // minutes as string; '' = auto
  label: string
}

/** Selectable lengths, in minutes. '' (auto) is added by durationOptions. */
export const DURATION_MINUTES = [5, 10, 15, 20, 30, 45, 60, 90, 120] as const

export function durationLabel(minutes: number, lang: 'zh' | 'en'): string {
  const slides = slidesForMinutes(minutes)
  return lang === 'en'
    ? `~${minutes} min (≈${slides} slides)`
    : `约 ${minutes} 分钟（≈${slides} 页）`
}

/** Duration choices with labels in the current UI language. */
export function durationOptions(): DurationOption[] {
  const lang = getLang() === 'en' ? 'en' : 'zh'
  return [
    { value: '', label: t('tone.auto') },
    ...DURATION_MINUTES.map((m) => ({
      value: String(m),
      label: durationLabel(m, lang),
    })),
  ]
}

/**
 * Split `budget` across weights so the integers sum to `budget`.
 * A zero weight receives nothing while any positive weight remains.
 * `skip` (used when one part's minutes are locked) is left at 0.
 */
function distribute(weights: number[], budget: number, skip = -1): number[] {
  const n = weights.length
  const alloc = Array(n).fill(0)
  const total = Math.max(0, Math.round(budget))
  if (!n || total <= 0) return alloc
  const open: number[] = []
  for (let i = 0; i < n; i++) if (i !== skip) open.push(i)
  if (!open.length) return alloc
  const safe = open.map((i) => Math.max(0, weights[i] || 0))
  const sum = safe.reduce((a, b) => a + b, 0)
  if (sum <= 0) {
    const base = Math.floor(total / open.length)
    let left = total - base * open.length
    open.forEach((i, k) => {
      alloc[i] = base + (k < left ? 1 : 0)
    })
    return alloc
  }
  const exact = safe.map((w) => (total * w) / sum)
  const floors = exact.map((x) => Math.floor(x))
  let left = total - floors.reduce((a, b) => a + b, 0)
  const order = exact
    .map((x, k) => ({ k, frac: x - Math.floor(x) }))
    .sort((a, b) => b.frac - a.frac || a.k - b.k)
  const extra = new Set<number>()
  for (const item of order) {
    if (left <= 0) break
    extra.add(item.k)
    left--
  }
  open.forEach((i, k) => {
    alloc[i] = floors[k] + (extra.has(k) ? 1 : 0)
  })
  return alloc
}

/** Integer shares that sum exactly to `budget`. */
export function allocateByWeight(weights: number[], budget: number): number[] {
  return distribute(weights, budget, -1)
}

/**
 * Put `nextValue` on `index` and spread the rest of `total` across the other
 * parts, keeping their relative sizes. The result sums to `total`.
 */
export function rebalanceMinutes(current: number[], index: number, nextValue: number, total: number): number[] {
  const n = current.length
  if (!n) return []
  const share = Math.max(0, Math.round(total))
  const want = Math.max(0, Math.min(share, Math.round(Number.isFinite(nextValue) ? nextValue : 0)))
  const weights = current.map((v) => (Number.isFinite(v) && v > 0 ? v : 0))
  const rest = distribute(weights, share - want, index)
  rest[index] = want
  return rest
}

/** Historical page split: each part ≥1, sum equals `budget` when that is possible. */
function allocatePages(weights: number[], budget: number): number[] {
  const n = weights.length
  if (!n) return []
  const wsum = weights.reduce((a, b) => a + b, 0) || n
  const alloc = weights.map((w) => Math.max(1, Math.round((budget * w) / wsum)))
  let cur = alloc.reduce((a, b) => a + b, 0)
  while (cur > budget) {
    let mi = -1
    for (let i = 0; i < n; i++) if (alloc[i] > 1 && (mi < 0 || alloc[i] > alloc[mi])) mi = i
    if (mi < 0) break
    alloc[mi]--
    cur--
  }
  while (cur < budget) {
    let mi = 0
    for (let i = 1; i < n; i++) if (alloc[i] > alloc[mi]) mi = i
    alloc[mi]++
    cur++
  }
  return alloc
}

/**
 * Page counts use the existing 1.3 min/page estimate. When the user chose a
 * share duration, part minutes are a separate allocation that sums to it.
 * Changing pages later does not recalculate those minutes.
 */
export function assignPartBudgets(
  sections: Section[],
  weights: number[],
  opts: { slideCount?: number; durationMinutes?: number },
): Section[] {
  if (!sections.length) return []
  const w = sections.map((_, i) => (weights[i] && weights[i] > 0 ? weights[i] : 1))
  const target =
    opts.slideCount && opts.slideCount > 0
      ? opts.slideCount
      : opts.durationMinutes
        ? slidesForMinutes(opts.durationMinutes)
        : 10
  const budget = Math.max(sections.length * 2, target - 2)
  const alloc = allocatePages(w, budget)
  const mins =
    opts.durationMinutes && opts.durationMinutes > 0
      ? allocateByWeight(w, Math.round(opts.durationMinutes))
      : undefined
  return sections.map((s, i) => {
    const next: Section = { ...s, pages: Math.max(2, alloc[i] ?? 2) }
    if (mins) next.minutes = mins[i] ?? 0
    return next
  })
}
