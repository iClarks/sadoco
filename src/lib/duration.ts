import { getLang, t } from '../i18n'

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
