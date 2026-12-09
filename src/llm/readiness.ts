// How far the user has already prepared, before any slide is written.
// A and B still need a content plan. C keeps their outline. D only slices a script.

import type {
  Clarification,
  ClarifyQuestion,
  ContentPlan,
  DeckIntent,
  GenerateOptions,
  OutlineSlide,
  PlannedPart,
  ReadinessLevel,
  Section,
  Structure,
} from '../types'
import { hasCjk } from '../lib/lang'
import { assignPartBudgets, MAX_PARTS } from '../lib/duration'
import { questionsForIntent, shouldAsk } from './intent'

export interface Readiness {
  level: ReadinessLevel
  /** User headings or script slices, in their order. Empty for A and B. */
  parts: PlannedPart[]
  hasScript: boolean
  hasBrief: boolean
}

const UNDECIDED =
  /不知道(要)?(讲|说|分享)什么|还没想好|没想好(主题|讲什么)?|帮我想|随便(讲|说说)?|what should I (talk|share|present)|don'?t know what (to|I should)/i

/** Same shape as the outline detector in intent.ts, so the two agree. */
const OUTLINE_RE = /^(#{1,3}\s|\d+[.、)]|第.{1,8}[部分章节课]|[-*•]\s)/
const META_LINE = /^(听众|受众|对象|讲给|目标|讲完|学完|不要讲|别讲|必须讲|必讲|重点|audience|goal|must(?:\s+include)?)\s*[:：]/i
const SCRIPT_MARK = /讲稿|逐字稿|发言稿|演讲稿|口播稿|speaker notes?|\bscript\b/i

const OCCASION_Q = {
  zh: '这次是在什么场合讲？',
  en: 'Where will you give this?',
}

function stripMeta(raw: string): string {
  return raw
    .replace(/[，,。！？!?\s]/g, '')
    .replace(/帮我|请你|请|做一份|做个|生成一份|生成|课件|PPT|ppt|分享一下|一次分享|一节课|presentation/gi, '')
    .replace(/a\s*deck|a\s*talk/gi, '')
}

/** True when the topic never names a subject. A single topic word is not this. */
export function topicIsUndecided(topic: string): boolean {
  const raw = topic.trim()
  if (!raw) return true
  if (UNDECIDED.test(raw)) {
    // "我不知道讲什么" leaves only the pronoun. A hint after it ("也许是时间管理") stays.
    const rest = stripMeta(raw.replace(UNDECIDED, ' ')).replace(/^[我你想要吧呢啊]+/, '')
    return rest.length === 0
  }
  return stripMeta(raw).length === 0
}

function linesOf(text: string): string[] {
  return text
    .replace(/[ \t]+(?=\d+[.、)])/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
}

function headingTitle(line: string): string {
  return line
    .replace(/^#{1,3}\s+/, '')
    .replace(/^\d+\s*[.、)]\s*/, '')
    .replace(/^第.{1,8}[部分章节课]\s*/, '')
    .replace(/^[-*•]\s+/, '')
    .trim()
}

function capPlanned(parts: PlannedPart[]): PlannedPart[] {
  const clean = parts
    .map((p) => ({ title: p.title.trim(), body: p.body.trim() }))
    .filter((p) => p.title)
  if (clean.length <= MAX_PARTS) return clean
  const kept = clean.slice(0, MAX_PARTS)
  const extra = clean
    .slice(MAX_PARTS)
    .map((p) => p.title)
    .filter(Boolean)
  const last = kept[kept.length - 1]
  const note = `还包括：${extra.join('、')}`
  last.body = last.body ? `${last.body}\n${note}` : note
  return kept
}

/** Outline headings in order. More than 32 are folded into the last part, not dropped. */
export function extractOutlineParts(text: string): PlannedPart[] {
  const lines = linesOf(text)
  const parts: PlannedPart[] = []
  let cur: PlannedPart | null = null
  const preamble: string[] = []
  for (const line of lines) {
    if (OUTLINE_RE.test(line) && !META_LINE.test(line)) {
      if (cur) parts.push(cur)
      cur = { title: headingTitle(line), body: '' }
      continue
    }
    if (cur) cur.body = cur.body ? `${cur.body}\n${line}` : line
    else preamble.push(line)
  }
  if (cur) parts.push(cur)
  if (preamble.length && parts.length) {
    parts[0].body = `${preamble.join('\n')}\n${parts[0].body}`.trim()
  }
  return capPlanned(parts)
}

function countHeadings(text: string): number {
  return linesOf(text).filter((l) => OUTLINE_RE.test(l) && !META_LINE.test(l)).length
}

export function looksLikeScript(text: string): boolean {
  const body = text.trim()
  if (body.length < 400) return false
  if (SCRIPT_MARK.test(body)) return true
  const prose = linesOf(body).filter((l) => !OUTLINE_RE.test(l) && l.length >= 40)
  const chars = prose.reduce((n, l) => n + l.length, 0)
  return prose.length >= 4 && chars >= 800
}

function hasCoursewareBrief(opts: GenerateOptions): boolean {
  const material = opts.material ?? ''
  const labeledWho = /(?:听众|受众|对象|讲给|audience)\s*[:：]\s*\S{2,}/i.test(material)
  const labeledGoal = /(?:目标|讲完|学完|要达到|goal)\s*[:：]\s*\S{4,}/i.test(material)
  const labeledMust = /(?:必须讲|必讲|重点|must(?:\s+include)?)\s*[:：]\s*\S{2,}/i.test(material)
  if (labeledWho && (labeledGoal || labeledMust)) return true
  const intent = opts.intent
  if (!intent?.audience || !intent.outcome) return false
  return intent.mustInclude.length > 0 || intent.avoid.length > 0
}

function scriptBody(text: string): string {
  return text
    .split('\n')
    .filter((l) => !META_LINE.test(l.trim()) && !/^讲稿\s*[:：]?\s*$/.test(l.trim()))
    .join('\n')
    .trim()
}

export function firstClause(text: string, fallback: string): string {
  const cut = text.replace(/\s+/g, ' ').split(/[。！？!?\n]/)[0]?.trim() ?? ''
  const s = cut || fallback
  return s.length > 36 ? s.slice(0, 36) : s
}

function sentenceChunks(text: string): PlannedPart[] {
  const bits = text
    .split(/(?<=[。！？!?])/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 8)
  if (!bits.length) {
    const body = text.trim()
    return body ? [{ title: firstClause(body, '讲稿'), body }] : []
  }
  const total = bits.join('').length
  const targetParts = Math.min(MAX_PARTS, Math.max(2, Math.ceil(total / 400)))
  const size = Math.max(1, Math.ceil(bits.length / targetParts))
  const out: PlannedPart[] = []
  for (let i = 0; i < bits.length && out.length < MAX_PARTS; i += size) {
    const body = bits.slice(i, i + size).join('')
    out.push({ title: firstClause(body, `第${out.length + 1}段`), body })
  }
  return out
}

function extractScriptParts(text: string): PlannedPart[] {
  // Prefer heading slices when the script is divided; otherwise cut the prose.
  const headed = extractOutlineParts(text)
  const strongCount = linesOf(text).filter(
    (l) => /^(#{1,3}\s|\d+[.、)]|第.{1,8}[部分章节课])/.test(l) && !META_LINE.test(l),
  ).length
  if (strongCount >= 2 && headed.length >= 2) return headed
  const body = scriptBody(text)
  const paras = body
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter((p) => p.length >= 40)
  if (paras.length >= 2) {
    return capPlanned(paras.map((p) => ({ title: firstClause(p, '讲稿'), body: p })))
  }
  return capPlanned(sentenceChunks(body || text))
}

/** A / B / C / D. Outline and script win over "I don't know what to say". */
export function judgeReadiness(topic: string, opts: GenerateOptions = {}): Readiness {
  const material = opts.material?.trim() ?? ''
  const topicText = topic.trim()
  const combined = [topicText, material].filter(Boolean).join('\n\n')
  const outlineSource = countHeadings(material) >= 3 ? material : countHeadings(topicText) >= 3 ? topicText : combined
  const outlineParts = extractOutlineParts(outlineSource)
  const script = looksLikeScript(material) || looksLikeScript(combined)
  const brief = hasCoursewareBrief(opts)
  if (brief && script) {
    const scriptText = looksLikeScript(material) ? material : combined
    return { level: 'D', parts: extractScriptParts(scriptText), hasScript: true, hasBrief: true }
  }
  if (outlineParts.length >= 3) {
    return { level: 'C', parts: outlineParts, hasScript: script, hasBrief: brief }
  }
  if (topicIsUndecided(topicText)) {
    return { level: 'A', parts: [], hasScript: false, hasBrief: brief }
  }
  return { level: 'B', parts: [], hasScript: script, hasBrief: brief }
}

function levelAQuestions(zh: boolean): ClarifyQuestion[] {
  if (zh) {
    return [
      {
        question: OCCASION_Q.zh,
        options: ['团队内部分享', '给客户或外部的人', '培训课或课堂', '还没定，我下面写'],
      },
      {
        gap: 'audience',
        question: '这份课件主要讲给谁听？',
        options: ['同事', '客户或学员', '管理者', '还没定，我下面写'],
      },
      {
        gap: 'focus',
        question: '听众听完，最该带走什么？',
        options: ['一个能照做的方法', '一个判断或决定', '一件必须记住的事', '我下面写明'],
      },
    ]
  }
  return [
    {
      question: OCCASION_Q.en,
      options: ['An internal share', 'A customer or outside audience', 'A class or workshop', "Not sure — I'll write it"],
    },
    {
      gap: 'audience',
      question: 'Who is this deck for?',
      options: ['Teammates', 'Customers or learners', 'Managers', "Not sure — I'll write it"],
    },
    {
      gap: 'focus',
      question: 'What should they walk away with?',
      options: ['A method they can try', 'A decision', 'One thing they must remember', "I'll type it below"],
    },
  ]
}

/** Questions before the content plan. C and D are not asked to invent a topic. */
export function questionsForLevel(topic: string, intent: DeckIntent, level: ReadinessLevel): ClarifyQuestion[] {
  if (level === 'A') return levelAQuestions(hasCjk(topic))
  if (level === 'B' && shouldAsk(intent)) return questionsForIntent(topic, intent)
  return []
}

export function readOccasion(clarifications: Clarification[] | undefined, topic: string): string | undefined {
  const q = hasCjk(topic) ? OCCASION_Q.zh : OCCASION_Q.en
  const answer = clarifications?.find((c) => c.question === q)?.answer.trim()
  return answer || undefined
}

/** The content plan the user confirms before parts are created. C and D copy, they don't rewrite. */
export function draftContentPlan(
  topic: string,
  opts: GenerateOptions,
  readiness: Readiness,
  occasion?: string,
): ContentPlan {
  const intent = opts.intent
  const must = intent?.mustInclude ?? []
  const avoid = intent?.avoid ?? []
  const title = readiness.level === 'A' && topicIsUndecided(topic) ? '' : topic.trim()
  let main = ''
  if (readiness.level === 'C' || readiness.level === 'D') {
    const clip = readiness.level === 'D' ? 500 : 200
    main = readiness.parts
      .map((p, i) => `${i + 1}. ${p.title}${p.body ? `\n${p.body.trim().slice(0, clip)}` : ''}`)
      .join('\n\n')
      .slice(0, 8000)
  } else {
    const lines: string[] = []
    if (occasion) lines.push(`场合：${occasion}`)
    if (intent?.audience) lines.push(`听众：${intent.audience}`)
    if (intent?.outcome) lines.push(`讲完要达到：${intent.outcome}`)
    if (must.length) lines.push(`必须讲到：${must.join('、')}`)
    if (avoid.length) lines.push(`不要讲：${avoid.join('、')}`)
    main = lines.join('\n')
  }
  return {
    title,
    audience: intent?.audience,
    outcome: intent?.outcome,
    mustInclude: [...must],
    avoid: [...avoid],
    mainContent: main,
    parts: readiness.parts.length ? readiness.parts.map((p) => ({ ...p })) : undefined,
  }
}

function clipText(text: string, max: number): string {
  const t = text.replace(/\s+/g, ' ').trim()
  return t.length > max ? t.slice(0, max).trim() : t
}

/** Parts taken from the user's outline or script. No model call, no new catalog. */
export function structureFromUserParts(topic: string, opts: GenerateOptions): Structure | null {
  const plan = opts.contentPlan
  const parts = plan?.parts ?? []
  if ((opts.readiness !== 'C' && opts.readiness !== 'D') || !parts.length) return null
  const capped = capPlanned(parts)
  const sections: Section[] = capped.map((p) => ({
    title: clipText(p.title, 80) || p.title,
    brief: clipText(p.body, 180) || undefined,
    source: p.body.trim().slice(0, 4000) || undefined,
  }))
  const weights = capped.map((p) => Math.max(1, p.body.trim().length || p.title.length))
  const intent = opts.intent
  return {
    understanding: plan?.mainContent || undefined,
    purpose: intent?.purpose,
    audience: plan?.audience || intent?.audience,
    outcome: plan?.outcome || intent?.outcome,
    mustInclude: plan?.mustInclude ?? intent?.mustInclude,
    avoid: plan?.avoid ?? intent?.avoid,
    title: clipText(plan?.title || topic, 80) || topic.slice(0, 40),
    theme: opts.theme ?? 'aurora',
    sections: assignPartBudgets(sections, weights, opts),
  }
}

/** Re-fit pages and minutes after the user edits part text. Titles stay theirs. */
export function reallocateStructure(structure: Structure, opts: GenerateOptions): Structure {
  const weights = structure.sections.map((s) => Math.max(1, (s.source ?? s.brief ?? s.title).length))
  return { ...structure, sections: assignPartBudgets(structure.sections, weights, opts) }
}

/** Page list for a script part: slices of the user's words, not a new outline. */
export function slicePartSlides(sec: Section): OutlineSlide[] {
  const pages = Math.max(1, Math.round(sec.pages ?? 1))
  const text = (sec.source || sec.brief || '').trim()
  const section: OutlineSlide = {
    layout: 'section',
    title: sec.title,
    brief: sec.brief || firstClause(text, sec.title),
  }
  if (pages === 1) return [section]
  const chunks = splitEven(text, pages - 1)
  const rest: OutlineSlide[] = chunks.map((chunk) => ({
    layout: 'bullets',
    title: firstClause(chunk, sec.title),
    brief: chunk || sec.brief || sec.title,
  }))
  return [section, ...rest]
}

function splitEven(text: string, n: number): string[] {
  if (n <= 1) return [text]
  const bits = text
    .split(/(?<=[。！？!?；;\n])/)
    .map((s) => s.trim())
    .filter(Boolean)
  if (bits.length <= 1) {
    if (!text) return Array.from({ length: n }, () => '')
    const size = Math.ceil(text.length / n)
    return Array.from({ length: n }, (_, i) => text.slice(i * size, (i + 1) * size))
  }
  const target = Math.ceil(bits.reduce((sum, bit) => sum + bit.length, 0) / n)
  const out: string[] = []
  let cur = ''
  for (const bit of bits) {
    if (out.length >= n - 1) {
      cur += bit
      continue
    }
    if (cur && cur.length >= target) {
      out.push(cur)
      cur = bit
    } else cur += bit
  }
  if (cur) out.push(cur)
  while (out.length < n) out.push(out[out.length - 1] ?? '')
  return out.slice(0, n)
}
