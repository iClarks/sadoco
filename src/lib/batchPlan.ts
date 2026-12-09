// How a confirmed deck is split into model calls. Batches never cross a part.
// Page count follows the chosen model's output budget; 8 is only the default
// for a model we don't recognize.

import type { OutlineSlide } from '../types'

/** Historical segment size, kept for models whose output budget we don't know. */
export const DEFAULT_PAGES_PER_BATCH = 8

/** Output tokens one written slide is assumed to take, including margin. */
export const TOKENS_PER_PAGE = 900

/**
 * Output-token ceiling we will actually spend on one call.
 * `null` means "unknown" — callers keep the 8-page default instead of guessing.
 */
export function modelOutputCeiling(model: string, baseUrl = ''): number | null {
  const id = `${model} ${baseUrl}`.toLowerCase()
  if (id.includes('deepseek')) {
    // Flash-class models get a smaller ceiling than V4 pro.
    if (id.includes('flash')) return 16_000
    return 32_000
  }
  if (/haiku|flash-lite|ministral-3b|ministral-8b|gpt-oss-20b|\bmini\b|\blite\b/.test(id)) return 8_000
  if (/opus|sonnet|fable|gpt-[56]|gemini|grok|qwen|kimi|glm-|ernie|mistral-large|gpt-oss-120b/.test(id)) {
    return 16_000
  }
  return null
}

/** How many slides this model should write in one call. Never a single global cap of 8. */
export function pagesPerBatch(model: string, baseUrl = ''): number {
  const ceiling = modelOutputCeiling(model, baseUrl)
  if (ceiling == null) return DEFAULT_PAGES_PER_BATCH
  const fitted = Math.floor((ceiling * 0.8) / TOKENS_PER_PAGE)
  return Math.max(4, Math.min(12, fitted))
}

/** Token request for one batch, capped by that model's ceiling. */
export function batchTokenBudget(pages: number, model: string, baseUrl = ''): number {
  const ceiling = modelOutputCeiling(model, baseUrl) ?? 16_000
  const want = Math.max(8_000, Math.max(1, pages) * TOKENS_PER_PAGE)
  return Math.min(ceiling, want)
}

/** Split outline slides into generation batches. A section divider starts a new batch. */
export function splitOutlineSegments(outline: { slides: OutlineSlide[] }, maxPages = DEFAULT_PAGES_PER_BATCH): OutlineSlide[][] {
  const MAX = Math.max(1, Math.round(maxPages) || DEFAULT_PAGES_PER_BATCH)
  const segs: OutlineSlide[][] = []
  let cur: OutlineSlide[] = []
  for (const s of outline.slides) {
    // A section starts a new batch, except the cover rides with the first part.
    if (s.layout === 'section' && cur.length && !cur.every((x) => x.layout === 'cover')) {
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
  // A leftover closing slide is not its own call.
  if (segs.length >= 2 && segs[segs.length - 1].every((s) => s.layout === 'end')) {
    const end = segs.pop()
    if (end) segs[segs.length - 1].push(...end)
  }
  return segs
}

export interface GenerationBatch {
  /** 1-based call number. */
  index: number
  partTitle: string
  /** 1-based page numbers in the whole deck, inclusive. */
  pageFrom: number
  pageTo: number
  mainContent: string
}

/** Label each batch with its part, page range, and the main content of that call. */
export function describeBatches(segments: OutlineSlide[][]): GenerationBatch[] {
  let page = 1
  let partTitle = ''
  return segments.map((seg, i) => {
    const section = seg.find((s) => s.layout === 'section')
    if (section?.title) partTitle = section.title
    const pageFrom = page
    page += seg.length
    const bits: string[] = []
    for (const s of seg) {
      if (s.layout === 'cover' || s.layout === 'end') continue
      const bit = (s.brief || s.title || '').trim()
      if (bit && !bits.includes(bit)) bits.push(bit)
      if (bits.length >= 2) break
    }
    const main = bits.join('；') || partTitle
    return {
      index: i + 1,
      partTitle: partTitle || seg[0]?.title || '',
      pageFrom,
      pageTo: page - 1,
      mainContent: main.length > 90 ? `${main.slice(0, 90)}…` : main,
    }
  })
}

export interface BatchSection {
  title: string
  brief?: string
  pages?: number
}

/**
 * Preview the batch plan from confirmed parts, before page titles exist.
 * The cover rides with the first batch and the closing slide with the last,
 * matching `splitOutlineSegments`.
 */
export function batchesForSections(sections: BatchSection[], perBatch: number): GenerationBatch[] {
  const slides: OutlineSlide[] = [{ layout: 'cover', title: '' }]
  for (const sec of sections) {
    const n = Math.max(1, Math.round(sec.pages && sec.pages > 0 ? sec.pages : 1))
    for (let i = 0; i < n; i++) {
      slides.push({
        layout: i === 0 ? 'section' : 'bullets',
        title: sec.title,
        brief: sec.brief,
      })
    }
  }
  slides.push({ layout: 'end', title: '' })
  return describeBatches(splitOutlineSegments({ slides }, perBatch))
}
