import {
  type DeckIntent,
  type DeckPurpose,
  type GenerateOptions,
  type Outline,
  type OutlineSlide,
  type Section,
  type SlideLayout,
  type Structure,
  type ThemeName,
  LAYOUTS,
  THEMES,
} from '../types'
import type { LlmSettings } from './settings'
import { streamText, type GenerateHandlers } from './client'
import { extractJson } from './extractJson'
import {
  PART_SYSTEM,
  SEGMENT_SYSTEM,
  STRUCTURE_SYSTEM,
  partUserPrompt,
  segmentUserPrompt,
  structureUserPrompt,
} from './planPrompt'
import { PURPOSES, adoptModelIntent, fallbackSections, pinMustInclude, restatement, sectionsLookGeneric } from './intent'
import { MAX_PLANNED_SLIDES, partPageLimit, slidesForMinutes } from '../lib/duration'
import { deckIsCjk } from '../lib/lang'
import { sliceMaterial, SLICE_THRESHOLD } from '../lib/materialSlice'

const LAYOUT_SET = new Set<string>(LAYOUTS)
const THEME_SET = new Set<string>(THEMES)

/**
 * Long pasted material gets sliced down to the blocks relevant to the part /
 * segment being generated (lexical overlap with `query`). Structure planning
 * keeps the full text — it must see an embedded outline's overall shape.
 */
function sliceOptsFor(opts: GenerateOptions, query: string): GenerateOptions {
  const mat = opts.material?.trim()
  if (!mat || mat.length <= SLICE_THRESHOLD) return opts
  return {
    ...opts,
    material: sliceMaterial(mat, query, undefined, { mustInclude: opts.intent?.mustInclude }),
  }
}

function asStr(v: unknown): string {
  return typeof v === 'string' ? v.trim() : ''
}
function asObj(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' ? (v as Record<string, unknown>) : {}
}
function coerceLayout(v: unknown, fallback: SlideLayout = 'bullets'): SlideLayout {
  return typeof v === 'string' && LAYOUT_SET.has(v) ? (v as SlideLayout) : fallback
}
function coerceTheme(v: unknown, hint?: ThemeName): ThemeName {
  return typeof v === 'string' && THEME_SET.has(v) ? (v as ThemeName) : hint ?? 'aurora'
}

/**
 * Run an LLM call and parse its JSON, retrying a few times on parse failure —
 * models (esp. DeepSeek in thinking mode) occasionally return an empty or
 * non-JSON answer; a retry almost always recovers. Aborts are not retried.
 */
async function genJson(run: () => Promise<string>, attempts = 3): Promise<unknown> {
  let lastErr: unknown
  for (let i = 0; i < attempts; i++) {
    try {
      return extractJson(await run())
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') throw e
      lastErr = e
    }
  }
  throw lastErr
}

/* ------------------------- step 1: overall structure ------------------------- */

export async function generateStructure(
  topic: string,
  opts: GenerateOptions,
  settings: LlmSettings,
  handlers: GenerateHandlers = {},
  /** Re-plan on top of the user's current (possibly edited) structure. */
  current?: Structure,
  instruction?: string,
): Promise<Structure> {
  const user = structureUserPrompt(topic, opts, current, instruction)
  // Streamed so thinking-heavy models don't leave the user on a bare spinner.
  const raw = await genJson(() => streamText(STRUCTURE_SYSTEM, user, settings, handlers))
  return normalizeStructure(raw, topic, opts)
}

/** Distribute `budget` pages across parts by weight, each ≥1, summing exactly. */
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

function readModelIntent(raw: Record<string, unknown>): Partial<DeckIntent> {
  const purposeRaw = asStr(raw.purpose)
  const purpose = (PURPOSES as readonly string[]).includes(purposeRaw) ? (purposeRaw as DeckPurpose) : undefined
  const must = Array.isArray(raw.mustInclude)
    ? raw.mustInclude.map((x) => asStr(x)).filter(Boolean)
    : []
  const avoid = Array.isArray(raw.avoid) ? raw.avoid.map((x) => asStr(x)).filter(Boolean) : []
  return {
    purpose,
    audience: asStr(raw.audience) || undefined,
    outcome: asStr(raw.outcome) || undefined,
    mustInclude: must,
    avoid,
  }
}

export function normalizeStructure(raw: unknown, topic: string, opts: GenerateOptions): Structure {
  const o = asObj(raw)
  const rawSecs = Array.isArray(o.sections) ? o.sections : []
  const local = opts.intent ?? { purpose: 'explain' as const, mustInclude: [], avoid: [], specificity: 'medium' as const, gaps: [] }
  const intent = adoptModelIntent(local, readModelIntent(o))
  const zh = deckIsCjk({ title: topic })

  const sections: Section[] = []
  const weights: number[] = []
  for (const item of rawSecs) {
    const s = asObj(item)
    const title = asStr(s.title)
    const brief = asStr(s.brief) || undefined
    if (!title && !brief) continue
    const p = typeof s.pages === 'number' && s.pages > 0 ? Math.round(s.pages) : 0
    weights.push(p || 1)
    sections.push({ title: title || (brief as string), brief: title ? brief : undefined })
    if (sections.length >= 8) break
  }
  if (!sections.length || sectionsLookGeneric(sections)) {
    sections.length = 0
    weights.length = 0
    for (const s of fallbackSections(intent, topic, zh)) {
      sections.push(s)
      weights.push(1)
    }
  }
  const pinned = pinMustInclude(sections, intent, zh)
  sections.splice(0, sections.length, ...pinned)

  // Allocate a page budget per part (reserving cover + end). Each part ≥2 pages.
  const target = opts.slideCount ?? (opts.durationMinutes ? slidesForMinutes(opts.durationMinutes) : 10)
  const budget = Math.max(sections.length * 2, target - 2)
  const alloc = allocatePages(weights, budget)
  sections.forEach((s, i) => (s.pages = Math.max(2, alloc[i] ?? 2)))

  const title = asStr(o.title) || topic.slice(0, 40)
  return {
    understanding: restatement(intent, topic, asStr(o.understanding) || undefined, zh),
    purpose: intent.purpose,
    audience: intent.audience,
    outcome: intent.outcome,
    mustInclude: intent.mustInclude,
    avoid: intent.avoid,
    title,
    subtitle: asStr(o.subtitle) || undefined,
    theme: coerceTheme(o.theme, opts.theme),
    sections,
  }
}

/* --------------- step 2: detail ONE part at a time (streamed) --------------- */

/** Generate (streaming) the pages for a single confirmed part. */
export async function generatePartPages(
  topic: string,
  opts: GenerateOptions,
  structure: Structure,
  index: number,
  settings: LlmSettings,
  handlers: GenerateHandlers = {},
  instruction?: string,
  /** Already-confirmed pages of earlier parts, so this part can stay coherent
      with them (no repeated topics, consistent terminology). */
  confirmed?: OutlineSlide[],
): Promise<OutlineSlide[]> {
  const sec = structure.sections[index]
  const pages = sec?.pages ?? 3
  const user = partUserPrompt(
    topic,
    sliceOptsFor(opts, `${sec?.title ?? ''} ${sec?.brief ?? ''} ${topic}`),
    structure,
    index,
    pages,
    confirmed,
    instruction,
  )

  const raw = await genJson(() => streamText(PART_SYSTEM, user, settings, handlers))
  return normalizePartSlides(raw, sec)
}

function normalizePartSlides(raw: unknown, sec?: Section): OutlineSlide[] {
  const o = asObj(raw)
  const rawSlides = Array.isArray(o.slides) ? o.slides : []
  const out: OutlineSlide[] = []
  for (const item of rawSlides) {
    const s = asObj(item)
    const layout = coerceLayout(s.layout)
    if (layout === 'cover' || layout === 'end') continue // not allowed inside a part
    const title = asStr(s.title)
    const brief = asStr(s.brief) || undefined
    if (!title && !brief) continue
    out.push({ layout, title, brief })
    // Cap at the part's own allocation once that allocation exceeds the
    // historical 14, so a 2-hour plan is not flattened back to a short talk.
    if (out.length >= partPageLimit(sec?.pages)) break
  }
  // Ensure the part opens with its section-divider page.
  if (!out.length || out[0].layout !== 'section') {
    out.unshift({ layout: 'section', title: sec?.title ?? '', brief: sec?.brief })
  }
  return out
}

/** Concatenate confirmed groups (cover + parts + end) into a final outline. */
export function assembleOutline(structure: Structure, groups: OutlineSlide[][]): Outline {
  const slides = groups.flat()
  return normalizeOutline(
    { title: structure.title, subtitle: structure.subtitle, theme: structure.theme, slides },
    structure.title,
    structure.theme,
  )
}

function normalizeOutline(raw: unknown, topic: string, themeHint?: ThemeName): Outline {
  const o = asObj(raw)
  const rawSlides = Array.isArray(o.slides) ? o.slides : []

  const slides: OutlineSlide[] = []
  for (const item of rawSlides) {
    const s = asObj(item)
    const layout = coerceLayout(s.layout)
    const title = asStr(s.title)
    const brief = asStr(s.brief) || undefined
    if (!title && !brief && layout !== 'end') continue
    slides.push({ layout, title, brief })
    if (slides.length >= MAX_PLANNED_SLIDES) break
  }

  const title = asStr(o.title) || slides.find((s) => s.layout === 'cover')?.title || topic.slice(0, 40)
  if (!slides.some((s) => s.layout === 'cover')) {
    slides.unshift({ layout: 'cover', title })
  }
  if (!slides.length || slides[slides.length - 1].layout !== 'end') {
    slides.push({ layout: 'end', title: deckIsCjk({ title, slides }) ? '谢谢观看' : 'Thank You' })
  }

  return {
    title,
    subtitle: asStr(o.subtitle) || undefined,
    theme: coerceTheme(o.theme, themeHint),
    slides,
  }
}

/* ----------------------- deck from confirmed page outline ----------------------- */
// The final pass runs SEGMENTED: one LLM call per 环节-sized chunk. A single
// monolithic call for a 20+ page deck runs into provider output caps and
// spreads quality thin across pages; segments keep every call small, allow
// per-segment retry without redoing finished pages, and enable live per-slide
// previews while streaming.

/** Split outline slides into generation segments: a new segment starts at each
    section divider (the cover rides with the first chunk); oversized segments
    are chunked so a single call never nears provider output caps. */
export function splitOutlineSegments(outline: Outline): OutlineSlide[][] {
  const MAX = 8
  const segs: OutlineSlide[][] = []
  let cur: OutlineSlide[] = []
  for (const s of outline.slides) {
    if (s.layout === 'section' && cur.length) {
      segs.push(cur)
      cur = []
    }
    cur.push(s)
    if (cur.length >= MAX) {
      segs.push(cur)
      cur = []
    }
  }
  if (cur.length) segs.push(cur)
  return segs
}

/**
 * Incremental parser: the complete top-level objects inside `"slides": [ … ` of
 * a (possibly still-streaming) JSON text. Lets the UI reveal each page as soon
 * as its JSON closes, long before the segment finishes.
 */
export function completeSlides(text: string): unknown[] {
  const key = text.indexOf('"slides"')
  const arr = key >= 0 ? text.indexOf('[', key) : -1
  if (arr < 0) return []
  const out: unknown[] = []
  let inStr = false
  let esc = false
  let depth = 0
  let start = -1
  for (let i = arr + 1; i < text.length; i++) {
    const c = text[i]
    if (esc) {
      esc = false
      continue
    }
    if (inStr) {
      if (c === '\\') esc = true
      else if (c === '"') inStr = false
      continue
    }
    if (c === '"') {
      inStr = true
      continue
    }
    if (c === '{') {
      if (!depth) start = i
      depth++
    } else if (c === '}') {
      depth--
      if (!depth && start >= 0) {
        try {
          out.push(JSON.parse(text.slice(start, i + 1)))
        } catch {
          /* malformed object — skip it, later ones may still parse */
        }
        start = -1
      }
    } else if (c === ']' && !depth) {
      break
    }
  }
  return out
}

/**
 * Generate ONE segment's slides (streamed). Returns raw slide objects aligned
 * to the segment's outline: the layout is pinned per page, missing pages are
 * padded from the outline entry (so a confirmed page is never lost) and extras
 * are dropped.
 */
export async function generateSegmentSlides(
  topic: string,
  opts: GenerateOptions,
  outline: Outline,
  segments: OutlineSlide[][],
  segIndex: number,
  /** Titles of pages already generated in earlier segments (for coherence). */
  priorTitles: string[],
  settings: LlmSettings,
  handlers: GenerateHandlers = {},
): Promise<Array<Record<string, unknown>>> {
  const seg = segments[segIndex]
  const segQuery = seg.map((s) => `${s.title} ${s.brief ?? ''}`).join(' ')
  const user = segmentUserPrompt(
    topic,
    sliceOptsFor(opts, `${segQuery} ${topic}`),
    outline,
    segments,
    segIndex,
    priorTitles,
  )

  const raw = await genJson(() => streamText(SEGMENT_SYSTEM, user, settings, handlers))
  const o = asObj(raw)
  const rawSlides = (Array.isArray(o.slides) ? o.slides : []).map(asObj)

  const out: Array<Record<string, unknown>> = []
  for (let k = 0; k < seg.length; k++) {
    const cand = rawSlides[k]
    if (cand && Object.keys(cand).length) {
      cand.layout = seg[k].layout
      if (!asStr(cand.title) && seg[k].title) cand.title = seg[k].title
      out.push(cand)
    } else {
      // Model dropped this page — keep the confirmed outline's skeleton.
      out.push({
        layout: seg[k].layout,
        title: seg[k].title,
        ...(seg[k].brief ? { bullets: [seg[k].brief] } : {}),
      })
    }
  }
  return out
}
