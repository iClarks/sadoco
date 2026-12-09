// After every generation batch has finished, compare the deck with the plan
// the user already confirmed. This never rewrites the deck or the script.
//
// Duration is the share length the user chose, checked against the minutes
// already allocated to the parts. It is not a new timing of the slides, and
// it is not pages × 1.3. A missing script or a script too thin to quote is
// reported as not applicable — those are not passes.

import type { GenerateOptions, Outline, Slide, SlideLayout, Structure } from '../types'
import { looksLikeScript } from '../llm/readiness'

const BODY: ReadonlySet<SlideLayout> = new Set([
  'bullets',
  'two-col',
  'big-number',
  'stats',
  'comparison',
  'timeline',
  'code',
  'image-text',
  'quote',
])

export interface PlanSection {
  title: string
  minutes?: number
  /** The user's own words for this part, when they supplied a script. */
  source?: string
}

export interface ConfirmedPlan {
  sections: PlanSection[]
  /** Undefined when the user left share length on auto. */
  durationMinutes?: number
  mustInclude: string[]
  /**
   * The user's script. Omit it when they did not provide one.
   * An empty string is treated the same as omitted.
   */
  script?: string
}

export type PlanCheckId = 'parts' | 'duration' | 'must' | 'script'
export type PlanCheckStatus = 'pass' | 'fail' | 'na'

export interface PlanCheckItem {
  id: PlanCheckId
  status: PlanCheckStatus
  /** Simplified Chinese. Shown as-is. Does not propose a rewrite. */
  detail: string
}

function norm(s: string | undefined): string {
  return (s ?? '').replace(/\*\*/g, '').replace(/\s+/g, ' ').trim()
}

function fold(s: string): string {
  return s.replace(/\*\*/g, '').replace(/\s+/g, '')
}

function sectionTitles(slides: Slide[]): string[] {
  return slides.filter((s) => s.layout === 'section').map((s) => norm(s.title))
}

function pieces(s: Slide, includeTitle: boolean): string[] {
  const out: string[] = []
  const push = (...xs: Array<string | undefined>) => {
    for (const x of xs) if (x) out.push(x)
  }
  if (includeTitle) push(s.title)
  push(s.subtitle, s.value, s.caption, s.text, s.body, s.code)
  for (const b of s.bullets ?? []) push(b)
  if (s.left) push(s.left.heading, s.left.body, ...(s.left.bullets ?? []))
  if (s.right) push(s.right.heading, s.right.body, ...(s.right.bullets ?? []))
  for (const it of s.items ?? []) push(it.heading, ...(it.points ?? []))
  for (const st of s.steps ?? []) push(st.label, st.text)
  for (const st of s.stats ?? []) push(st.value, st.label)
  return out
}

/** Body copy only. Cover, section titles, and speaker notes do not count. */
function bodyFold(slides: Slide[]): string {
  const chunks: string[] = []
  for (const s of slides) {
    if (!BODY.has(s.layout)) continue
    chunks.push(...pieces(s, true))
  }
  return fold(chunks.join('\n'))
}

function checkParts(slides: Slide[], plan: ConfirmedPlan): PlanCheckItem {
  const expected = plan.sections.map((s) => norm(s.title)).filter(Boolean)
  if (!expected.length) {
    return { id: 'parts', status: 'na', detail: '没有已确认的部分，没法核对是否齐全。' }
  }
  const actual = sectionTitles(slides).filter(Boolean)
  if (expected.length === actual.length && expected.every((title, i) => title === actual[i])) {
    return { id: 'parts', status: 'pass', detail: `确认过的 ${expected.length} 个部分都在，顺序也没变。` }
  }
  const missing = expected.filter((title) => !actual.includes(title))
  const extra = actual.filter((title) => !expected.includes(title))
  const bits: string[] = []
  if (missing.length) bits.push(`少了这些部分：${missing.join('、')}`)
  if (extra.length) bits.push(`多了这些部分：${extra.join('、')}`)
  if (!missing.length && !extra.length) {
    bits.push(`顺序和确认过的不一致。确认的是${expected.join('、')}，生成的是${actual.join('、')}`)
  }
  return { id: 'parts', status: 'fail', detail: `${bits.join('。')}。没有自动改回去。` }
}

function checkDuration(plan: ConfirmedPlan): PlanCheckItem {
  const chosen = plan.durationMinutes
  if (!chosen || chosen <= 0) {
    return { id: 'duration', status: 'na', detail: '你没有指定分享时长，所以没有另定一段时长。' }
  }
  const recorded = plan.sections.map((s) => s.minutes)
  if (!plan.sections.length || recorded.some((n) => typeof n !== 'number')) {
    return { id: 'duration', status: 'na', detail: '各部分没有记下时长，没法核对是不是仍等于你选的分享时长。' }
  }
  const sum = (recorded as number[]).reduce((a, b) => a + b, 0)
  const target = Math.round(chosen)
  if (sum !== target) {
    return {
      id: 'duration',
      status: 'fail',
      detail: `各部分时长加起来是 ${sum} 分钟，你选的分享时长是 ${target} 分钟。没有改这些数字。`,
    }
  }
  return {
    id: 'duration',
    status: 'pass',
    detail: `各部分时长加起来仍是 ${target} 分钟，和你选的分享时长一样。没有按页数另算一段时长。`,
  }
}

function checkMust(slides: Slide[], plan: ConfirmedPlan): PlanCheckItem {
  const points = plan.mustInclude.map((s) => norm(s)).filter((s) => s.length >= 2)
  if (!points.length) {
    return { id: 'must', status: 'na', detail: '没有必讲点，所以不检查这一项。' }
  }
  const blob = bodyFold(slides)
  const missing = points.filter((item) => !blob.includes(fold(item)))
  if (missing.length) {
    return {
      id: 'must',
      status: 'fail',
      detail: `这些必讲点没有出现在正文里：${missing.join('、')}。没有替你改写。`,
    }
  }
  return { id: 'must', status: 'pass', detail: `这些必讲点都还在正文里：${points.join('、')}。` }
}

const SCRIPT_META = /^(听众|受众|对象|讲给|目标|讲完|学完|不要讲|别讲|必须讲|必讲|重点|讲稿)\s*[:：]?/

function scriptSentences(script: string): string[] {
  return script
    .split(/[。！？!?\n]/)
    .map((s) => s.trim())
    .filter((s) => fold(s).length >= 8 && !SCRIPT_META.test(s))
}

function scriptNumbers(script: string): string[] {
  const found = script.match(/\d+(?:\.\d+)?%?/g) ?? []
  const out: string[] = []
  for (const n of found) {
    if (n.length < 2 && !n.includes('%') && !n.includes('.')) continue
    if (!out.includes(n)) out.push(n)
  }
  return out
}

function sampleEven<T>(items: T[], n: number): T[] {
  if (items.length <= n) return items
  const out: T[] = []
  for (let i = 0; i < n; i++) out.push(items[Math.round((i * (items.length - 1)) / (n - 1))])
  return out
}

function checkScript(slides: Slide[], plan: ConfirmedPlan): PlanCheckItem {
  const script = plan.script?.trim() ?? ''
  if (!script) {
    return { id: 'script', status: 'na', detail: '你没有提供讲稿，所以不检查是否被改写。' }
  }
  const sentences = sampleEven(scriptSentences(script), 8)
  const numbers = scriptNumbers(script)
  if (!sentences.length && !numbers.length) {
    return { id: 'script', status: 'na', detail: '讲稿里没有够长的原句或数字，没法可靠判断是否被改写。' }
  }
  const blob = bodyFold(slides)
  const missingNumbers = numbers.filter((n) => !blob.includes(n))
  const missingSentences = sentences.filter((s) => {
    const folded = fold(s)
    const needle = folded.slice(0, Math.min(12, folded.length))
    return !blob.includes(needle)
  })
  const kept = sentences.length - missingSentences.length
  const sentencesOk = sentences.length === 0 || kept * 2 >= sentences.length
  if (missingNumbers.length || !sentencesOk) {
    const bits: string[] = []
    if (missingNumbers.length) bits.push(`讲稿里的这些数字没有出现在正文：${missingNumbers.join('、')}`)
    if (!sentencesOk) {
      const shown = missingSentences.slice(0, 3).map((s) => (s.length > 24 ? `${s.slice(0, 24)}…` : s))
      bits.push(`这些讲稿原句没有出现在正文里：${shown.join('；')}`)
    }
    return { id: 'script', status: 'fail', detail: `${bits.join('。')}。没有改你的讲稿，只是标出来。` }
  }
  const numberNote = numbers.length ? '，讲稿里的数字也都在' : ''
  const sentenceNote = sentences.length ? `抽到的 ${kept} 句讲稿原话还在正文里` : '讲稿里的数字都还在正文里'
  return { id: 'script', status: 'pass', detail: `${sentenceNote}${numberNote}。` }
}

/** Four checks, always in the SOP order. Does not modify the slides or the plan. */
export function checkConfirmedPlan(slides: Slide[], plan: ConfirmedPlan): PlanCheckItem[] {
  return [checkParts(slides, plan), checkDuration(plan), checkMust(slides, plan), checkScript(slides, plan)]
}

/**
 * The plan to check after generation. Part titles follow the outline when the
 * user edited a section page after confirming the parts; minutes stay the
 * confirmed allocation. A script is included only when this deck actually has one.
 */
export function confirmedPlanFrom(
  structure: Pick<Structure, 'sections' | 'mustInclude'> | undefined,
  outline: Pick<Outline, 'slides'>,
  opts: GenerateOptions,
): ConfirmedPlan {
  const outlineParts = outline.slides.filter((s) => s.layout === 'section')
  const sections: PlanSection[] = structure
    ? structure.sections.map((sec, i) => ({
        title:
          outlineParts.length === structure.sections.length
            ? norm(outlineParts[i]?.title) || norm(sec.title)
            : norm(sec.title),
        minutes: sec.minutes,
        source: sec.source,
      }))
    : outlineParts.map((s) => ({ title: norm(s.title) }))

  const mustInclude = structure
    ? (structure.mustInclude ?? [])
    : opts.contentPlan
      ? opts.contentPlan.mustInclude
      : (opts.intent?.mustInclude ?? [])

  const sources = sections.map((s) => s.source?.trim() ?? '').filter(Boolean)
  const joined = sources.join('\n')
  const material = opts.material?.trim() ?? ''
  let script: string | undefined
  // Level D already means the user gave a script. Use the slice we kept, then
  // the original material. Other levels are checked only when the text itself
  // reads as a script — a short outline must not be treated as one.
  if (opts.readiness === 'D') {
    script = joined || material || undefined
  } else if (looksLikeScript(material)) {
    script = material
  } else if (looksLikeScript(joined)) {
    script = joined
  }

  return {
    sections,
    durationMinutes: opts.durationMinutes,
    mustInclude,
    script,
  }
}
