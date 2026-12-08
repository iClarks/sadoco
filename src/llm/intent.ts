// Intent brief: read the deck the user already has in mind out of the topic,
// the options, and (later) their answers — then keep that brief intact.
//
// The old pipeline treated "intent" as an optional one-liner the model was
// free to paraphrase into a generic course. This module is deterministic on
// purpose: no model call, so a specific topic can skip questions, a vague
// one asks only the hole that would change the deck, and every later prompt
// can be tested for whether it still carries the brief.

import type {
  Clarification,
  ClarifyQuestion,
  DeckIntent,
  DeckPurpose,
  GenerateOptions,
  IntentGap,
  Section,
} from '../types'
import { hasCjk } from '../lib/lang'
import { slidesForMinutes } from '../lib/duration'

export const PURPOSES: readonly DeckPurpose[] = ['teach', 'persuade', 'report', 'story', 'explain']

const CLIP_AUDIENCE = 40
const CLIP_POINT = 40
const CLIP_OUTCOME = 80

function clip(s: string, max: number): string {
  const t = s.replace(/\s+/g, ' ').trim()
  return t.length > max ? t.slice(0, max).trim() : t
}

function uniq(items: string[]): string[] {
  const out: string[] = []
  for (const raw of items) {
    const s = clip(raw, CLIP_POINT)
    if (s.length < 2) continue
    if (out.some((x) => x === s || x.includes(s) || s.includes(x))) continue
    out.push(s)
  }
  return out
}

/** Split a user phrase into separate points on commas / 和 / and. */
export function splitPoints(raw: string): string[] {
  // `\b` does not fall between Chinese characters, so list-joiners are rewritten
  // to commas first. A joiner only splits when both sides are real phrases,
  // which keeps words like 和平 intact.
  const normalized = raw.replace(
    /([^\s,，、;；]{2,})\s*(?:和|与)\s*([^\s,，、;；]{2,})/g,
    '$1、$2',
  )
  return uniq(
    normalized
      .split(/\s*(?:、|,|，|;|；|\band\b)\s*/i)
      .map((s) => s.replace(/^(了|的|是|清|到)\s*/, '').trim()),
  )
}

function materialIsOutline(material: string | undefined): boolean {
  if (!material) return false
  const lines = material.split('\n').map((l) => l.trim()).filter(Boolean)
  const headed = lines.filter((l) => /^(#{1,3}\s|\d+[.、)]|第.{1,8}[部分章节课]|[-*•]\s)/.test(l)).length
  return headed >= 3
}

/** Minutes written into the topic ("三分钟", "8 min"). 一节课 is a format, not a clock. */
export function minutesMentioned(topic: string): number | undefined {
  const text = topic.trim()
  if (/半小时|half an hour/i.test(text)) return 30
  if (/一刻钟/i.test(text)) return 15
  if (/(一小时|1\s*小时|an hour|one hour)/i.test(text) && !/半小时/.test(text)) return 60
  const m = text.match(/(\d+|[一二两三四五六七八九十]{1,3})\s*(?:分钟|min(?:ute)?s?)/i)
  if (!m) return undefined
  const n = parseCount(m[1])
  if (!n || n > 180) return undefined
  return n
}

function parseCount(raw: string): number | undefined {
  if (/^\d+$/.test(raw)) return Number(raw)
  const map: Record<string, number> = { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 }
  if (raw === '十') return 10
  if (raw.length === 2 && raw[0] === '十') return 10 + (map[raw[1]] ?? 0)
  if (raw.length === 2 && raw[1] === '十') return (map[raw[0]] ?? 0) * 10
  if (raw.length === 3 && raw[1] === '十') return (map[raw[0]] ?? 0) * 10 + (map[raw[2]] ?? 0)
  return map[raw]
}

const AUDIENCE_ROLE_ZH =
  /(零基础(?:的)?(?:学生|学员|新人)?|初[一二三](?:年级)?(?:学生)?|高[一二三](?:年级)?(?:学生)?|小学生|中学生|大学生|幼儿园(?:小朋友)?|新员工|管理者|决策者|投资人|客户|家长|设计师|工程师|销售)/

function extractAudience(topic: string): string | undefined {
  const zhPatterns = [
    /讲给\s*([^，,。；;\n]{2,18})/,
    /面向\s*([^，,。；;\n]{2,18})/,
    /给\s*([^，,。；;\n给]{2,16}?)\s*(?:讲讲|讲解|讲|上|做|培训|介绍|说明|的)/,
  ]
  for (const re of zhPatterns) {
    const m = topic.match(re)
    if (m?.[1]) {
      const got = cleanAudience(m[1])
      if (got) return got
    }
  }
  const role = topic.match(AUDIENCE_ROLE_ZH)
  if (role) return cleanAudience(role[1])
  if (/孩子/.test(topic)) return '孩子'

  const to = topic.match(/\bto\s+(kids|children|students?|beginners?|managers?|investors?|new hires?|designers?|engineers?)\b/i)
  if (to) return to[1]
  const forWhom = topic.match(
    /\bfor\s+((?:the\s+)?(?:kids|children|students?|beginners?|managers?|investors?|new hires?|designers?|engineers?|[a-z][a-z -]{2,28}?))(?=\s*(?:,|\.|$|who|that))/i,
  )
  if (forWhom) return cleanAudience(forWhom[1])
  const roleEn = topic.match(/\b(new hires?|beginners?|kids|children|students?|managers?|investors?|designers?)\b/i)
  if (roleEn) return roleEn[1]
  return undefined
}

function cleanAudience(raw: string): string | undefined {
  let s = raw.replace(/[，,。；;：:\s]+$/g, '').replace(/^(的|一些)/, '').trim()
  s = s.replace(/(们|的人)$/g, (m) => (m === '们' ? '' : m))
  s = s.replace(/的$/g, '')
  if (s.length < 2 || s.length > 24) return undefined
  if (/讲|介绍|分钟|min/i.test(s)) return undefined
  return s
}

interface PurposeRead {
  purpose: DeckPurpose
  confident: boolean
}

function detectPurpose(topic: string): PurposeRead {
  const t = topic
  // "怎么看财报" is a how-to, not a quarterly report. How-to wording wins.
  const howTo = /怎么|如何|看懂|什么是|how to|explain/i.test(t)
  if (!howTo && /复盘|周报|月报|季报|年报|工作汇报|述职|retrospective|post-?mortem|status report/i.test(t)) {
    return { purpose: 'report', confident: true }
  }
  if (!howTo && /路演|提案|融资|销售方案|说服|报价|招标|\bpitch\b|investor deck|sales pitch/i.test(t)) {
    return { purpose: 'persuade', confident: true }
  }
  if (/简史|发展史|的故事|故事会|history of|the story of/i.test(t)) {
    return { purpose: 'story', confident: true }
  }
  if (/一节课|培训|课堂|教案|工作坊|教会|教学|课程|入职|新员工|workshop|training|onboard|\bteach\b|\blesson\b/i.test(t)) {
    return { purpose: 'teach', confident: true }
  }
  if (/什么是|看懂|入门|如何|怎么|讲清楚|讲讲|explain|how to|understand|intro(?:duction)? to|primer|guide to|explained/i.test(t)) {
    return { purpose: 'explain', confident: true }
  }
  return { purpose: 'explain', confident: false }
}

/** A must-include clause often runs into the exclusion ("重点是甲，不要讲乙"). Cut before the exclusion. */
function beforeExclusion(raw: string): string {
  return raw.split(/(?:不要讲|不要包含|不要提到|别讲|别提|跳过|don't\s+(?:cover|mention)|avoid\b)/i)[0]
}

function extractMustInclude(topic: string): string[] {
  const out: string[] = []
  const zh = topic.match(
    /(?:重点(?:是|讲|放在)|一定要(?:讲|包含|覆盖)?|必须(?:讲清|讲|包含|覆盖|提到)|务必(?:讲|包含)|不要漏(?:掉)?)\s*[:：]?\s*([^。；;\n]+)/,
  )
  if (zh?.[1]) out.push(...splitPoints(beforeExclusion(zh[1])))
  const en = topic.match(/(?:focus on|must (?:cover|include)|be sure to (?:cover|include)|don't forget(?: to cover)?)\s+([^.;\n]+)/i)
  if (en?.[1]) out.push(...splitPoints(beforeExclusion(en[1])))
  return uniq(out)
}

function extractAvoid(topic: string): string[] {
  const out: string[] = []
  const zh = topic.match(/(?:不要讲|别讲|不要包含|别提|不要提到|跳过)\s*[:：]?\s*([^。；,，\n]+)/)
  if (zh?.[1]) out.push(...splitPoints(zh[1]))
  const en = topic.match(/(?:don't (?:cover|mention)|avoid(?: mentioning)?|without)\s+([^.;\n]+)/i)
  if (en?.[1]) out.push(...splitPoints(en[1]))
  return uniq(out)
}

function extractOutcome(topic: string): string | undefined {
  const zh = topic.match(/(?:讲完|学完|听完)(?:之后|以后|后)?[，,]?\s*(?:要|能|可以|应该)?\s*([^。；\n]{4,48})/)
  if (zh?.[1]) return clip(zh[1], CLIP_OUTCOME)
  const en = topic.match(/(?:so that|so they can|the goal is to)\s+([^.]{4,80})/i)
  if (en?.[1]) return clip(en[1], CLIP_OUTCOME)
  return undefined
}

/** Facts hiding in the topic after the title clause: "华东下滑 12%", "原因是渠道库存". */
function impliedPoints(topic: string): { points: string[]; outcome?: string } {
  const parts = topic
    .split(/[，,。；;\n]/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 4 && s.length <= CLIP_POINT)
  const points: string[] = []
  let outcome: string | undefined
  // The opening clause is the title. Facts start after the first break,
  // or after a colon that introduces them ("复盘：华东下滑").
  const colon = topic.split(/[:：]/)
  const rest = colon.length > 1 ? colon.slice(1).join('：') : parts.slice(1).join('，')
  const clauses = rest
    .split(/[，,。；;\n]/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 4 && s.length <= CLIP_POINT)
  for (const clause of clauses) {
    if (clauseIsDuration(clause)) continue
    if (/决定是否|要决定|下一步/.test(clause)) {
      outcome = outcome || clip(clause, CLIP_OUTCOME)
      points.push(clause)
      continue
    }
    if (/\d/.test(clause) || /原因是|因为|结论是|问题是|必须|重点/.test(clause) || /\b(because|due to|decide)\b/i.test(clause)) {
      points.push(clause)
    }
  }
  return { points: uniq(points), outcome }
}

function clauseIsDuration(clause: string): boolean {
  if (!/分钟|min/i.test(clause)) return false
  const stripped = clause.replace(/\d+\s*(?:分钟|min(?:ute)?s?)/gi, '').replace(/[约大概左右个的\s]/g, '')
  return stripped.length < 8
}

function focusAlreadyNamed(topic: string): boolean {
  return /什么是|看懂|如何|怎么|入门|讲清楚|讲讲|explain|how to|understand|intro|guide to|primer|explained/i.test(topic)
}

/**
 * Read a brief from the topic and the controls the user already set.
 * Does not invent an audience. A bare noun stays low-specificity.
 */
export function inferIntent(topic: string, opts: GenerateOptions = {}): DeckIntent {
  const text = topic.trim()
  const purposeRead = detectPurpose(text)
  const audience = extractAudience(text) || clip(opts.audience ?? '', CLIP_AUDIENCE) || undefined
  const explicit = extractMustInclude(text)
  const implied = impliedPoints(text)
  const mustInclude = uniq([...explicit, ...implied.points]).slice(0, 8)
  const avoid = extractAvoid(text)
  const outcome = extractOutcome(text) || implied.outcome
  const mentionedMinutes = opts.durationMinutes ? undefined : minutesMentioned(text)
  const outline = materialIsOutline(opts.material)
  const longMaterial = (opts.material?.trim().length ?? 0) > 400

  let score = 0
  if (audience) score += 2
  if (purposeRead.confident && purposeRead.purpose !== 'explain') score += 2
  else if (purposeRead.confident) score += 1
  if (mustInclude.length) score += 2
  if (outcome) score += 1
  if (avoid.length) score += 1
  if (mentionedMinutes || opts.durationMinutes) score += 1
  if (longMaterial) score += 1
  if (outline) score += 2

  const rich =
    outline ||
    (!!audience && mustInclude.length > 0) ||
    (purposeRead.confident && purposeRead.purpose !== 'explain' && mustInclude.length >= 2) ||
    (!!audience && !!outcome && purposeRead.confident)

  const specificity: DeckIntent['specificity'] = rich ? 'high' : score >= 2 ? 'medium' : 'low'

  const gaps: IntentGap[] = []
  if (!audience) gaps.push('audience')
  if (!purposeRead.confident) gaps.push('purpose')
  const hasFocus = mustInclude.length > 0 || !!outcome || focusAlreadyNamed(text)
  if (!hasFocus && purposeRead.purpose === 'teach') gaps.push('focus')
  else if (!hasFocus && purposeRead.purpose === 'explain' && text.length <= 12) gaps.push('focus')

  return {
    purpose: purposeRead.purpose,
    audience,
    outcome,
    mustInclude,
    avoid,
    mentionedMinutes,
    specificity,
    gaps: gaps.slice(0, 2),
  }
}

/** High-specificity topics go straight to structure; the card there is still editable. */
export function shouldAsk(intent: DeckIntent): boolean {
  return intent.specificity !== 'high' && intent.gaps.length > 0
}

const PURPOSE_FROM_ANSWER: Array<[RegExp, DeckPurpose]> = [
  [/教会|培训|课堂|练习|lesson|teach|workshop/i, 'teach'],
  [/说服|提案|路演|pitch|decide|decision/i, 'persuade'],
  [/汇报|复盘|结论|report/i, 'report'],
  [/故事|历史|story|history/i, 'story'],
  [/讲明白|解释|概念|explain|concept/i, 'explain'],
]

export function purposeFromAnswer(answer: string): DeckPurpose | undefined {
  for (const [re, purpose] of PURPOSE_FROM_ANSWER) {
    if (re.test(answer)) return purpose
  }
  return undefined
}

function audienceQuestion(purpose: DeckPurpose, zh: boolean): ClarifyQuestion {
  if (zh) {
    const options: Record<DeckPurpose, string[]> = {
      teach: ['零基础的学生', '有一些基础的学员', '内部同事', '管理者'],
      persuade: ['需要做决定的人', '客户', '投资人', '内部同事'],
      report: ['直属上级', '管理层', '跨部门同事', '客户'],
      story: ['普通听众', '学生', '爱好者', '同事'],
      explain: ['完全不了解的人', '有一些基础', '同行', '孩子或家人'],
    }
    return { gap: 'audience', question: '这份课件主要讲给谁听？', options: options[purpose] }
  }
  const options: Record<DeckPurpose, string[]> = {
    teach: ['Complete beginners', 'People with some background', 'Teammates', 'Managers'],
    persuade: ['A decision-maker', 'A customer', 'Investors', 'Teammates'],
    report: ['My manager', 'Leadership', 'Another team', 'A customer'],
    story: ['A general audience', 'Students', 'Enthusiasts', 'Teammates'],
    explain: ['People new to this', 'People with some background', 'Peers', 'Kids or family'],
  }
  return { gap: 'audience', question: 'Who is this deck for?', options: options[purpose] }
}

function purposeQuestion(zh: boolean): ClarifyQuestion {
  return zh
    ? {
        gap: 'purpose',
        question: '你更想要哪种课件？',
        options: ['教会一件事，带练习', '把概念讲明白就好', '说服对方做决定', '汇报结论和下一步'],
      }
    : {
        gap: 'purpose',
        question: 'What kind of deck do you want?',
        options: ['A lesson, with practice', 'A clear explanation', 'A pitch that asks for a decision', 'A report: finding, then next step'],
      }
}

function focusQuestion(purpose: DeckPurpose, zh: boolean): ClarifyQuestion {
  if (zh) {
    const options =
      purpose === 'teach'
        ? ['一个能当场照做的方法', '把原理讲透', '用一个案例贯穿', '我会在下面写明重点']
        : ['讲清它是怎么运作的', '用一个例子贯穿', '只讲最常被问到的那一点', '我会在下面写明重点']
    return { gap: 'focus', question: '听众听完，最该带走什么？', options }
  }
  return {
    gap: 'focus',
    question: 'What should they walk away with?',
    options:
      purpose === 'teach'
        ? ['A method they can try immediately', 'The mechanism, properly', 'One case, all the way through', "I'll type the must-include points"]
        : ['How it actually works', 'One example, all the way through', 'The single question people ask', "I'll type the must-include points"],
  }
}

/** Immediate questions for the holes we already know about. Not the generic pair. */
export function questionsForIntent(topic: string, intent: DeckIntent): ClarifyQuestion[] {
  const zh = hasCjk(topic)
  const out: ClarifyQuestion[] = []
  for (const gap of intent.gaps) {
    if (gap === 'audience') out.push(audienceQuestion(intent.purpose, zh))
    else if (gap === 'purpose') out.push(purposeQuestion(zh))
    else out.push(focusQuestion(intent.purpose, zh))
  }
  return out.slice(0, 2)
}

/**
 * Fold answers into the brief. Chip text becomes audience / purpose / outcome;
 * a typed note that isn't one of the canned chips becomes a must-include point.
 */
export function applyClarifications(
  intent: DeckIntent,
  answers: Clarification[],
  questions: ClarifyQuestion[],
): DeckIntent {
  const next: DeckIntent = {
    ...intent,
    mustInclude: [...intent.mustInclude],
    avoid: [...intent.avoid],
    gaps: [...intent.gaps],
  }
  const before = next.mustInclude.length
  for (const a of answers) {
    const answer = a.answer.trim()
    if (!answer) continue
    const question = questions.find((q) => q.question === a.question)
    const gap = question?.gap
    const canned = new Set((question?.options ?? []).map((o) => o.trim()))
    // A model-shaped question omits `gap` and used to file the first free
    // answer as outcome (or as another must-include). Ignore it. Local
    // questions always carry the gap they fill.
    if (!gap) {
      if (/谁|who is|whom|audience/i.test(a.question) && !next.audience) {
        next.audience = clip(answer, CLIP_AUDIENCE)
      } else {
        continue
      }
    } else if (gap === 'audience') {
      // The chip is the audience. A typed note beside it is still a must-include.
      const picked = answer.split(/[；;]/).map((s) => s.trim()).filter((s) => canned.has(s))
      next.audience = clip(picked[0] || answer, CLIP_AUDIENCE)
    } else if (gap === 'purpose') {
      next.purpose = purposeFromAnswer(answer) ?? next.purpose
    } else if (gap === 'focus') {
      if (!next.outcome) next.outcome = clip(answer, CLIP_OUTCOME)
    }
    // Every question has a free-text field. Text that isn't a chip is a point
    // the user insisted on, whichever question they typed it under.
    for (const part of answer.split(/[；;]/).map((s) => s.trim()).filter(Boolean)) {
      if (part.length < 8 || canned.has(part)) continue
      next.mustInclude = uniq([...next.mustInclude, part])
    }
  }
  next.gaps = next.gaps.filter((g) => {
    if (g === 'audience') return !next.audience
    if (g === 'purpose') return false
    if (g === 'focus') return !next.outcome && next.mustInclude.length === before
    return true
  })
  if ((next.audience || next.outcome || next.mustInclude.length > before) && next.specificity === 'low') {
    next.specificity = 'medium'
  }
  return next
}

/** The model may fill blanks. It may not replace an audience or a must-include the user already gave. */
export function adoptModelIntent(local: DeckIntent, model: Partial<DeckIntent> | undefined): DeckIntent {
  if (!model) return local
  const modelPurpose = model.purpose && PURPOSES.includes(model.purpose) ? model.purpose : undefined
  const purpose = local.gaps.includes('purpose') && modelPurpose ? modelPurpose : local.purpose
  const audience = local.audience || (model.audience ? clip(model.audience, CLIP_AUDIENCE) : undefined)
  const outcome = local.outcome || (model.outcome ? clip(model.outcome, CLIP_OUTCOME) : undefined)
  const mustInclude = uniq([...local.mustInclude, ...(model.mustInclude ?? [])]).slice(0, 8)
  const avoid = uniq([...local.avoid, ...(model.avoid ?? [])]).slice(0, 6)
  return { ...local, purpose, audience, outcome, mustInclude, avoid }
}

/** The structure card is what the user confirmed. Their edits replace the guess. */
export function intentFromEditor(
  prev: DeckIntent | undefined,
  fields: { purpose?: DeckPurpose; audience?: string; outcome?: string; mustInclude?: string[]; avoid?: string[] },
): DeckIntent {
  const base: DeckIntent = prev ?? {
    purpose: 'explain',
    mustInclude: [],
    avoid: [],
    specificity: 'medium',
    gaps: [],
  }
  return {
    ...base,
    purpose: fields.purpose && PURPOSES.includes(fields.purpose) ? fields.purpose : base.purpose,
    audience: fields.audience ? clip(fields.audience, CLIP_AUDIENCE) : undefined,
    outcome: fields.outcome ? clip(fields.outcome, CLIP_OUTCOME) : undefined,
    mustInclude: uniq(fields.mustInclude ?? []).slice(0, 8),
    avoid: fields.avoid !== undefined ? uniq(fields.avoid).slice(0, 6) : base.avoid,
    gaps: [],
    specificity: 'high',
  }
}

/**
 * Attach the brief, and when the topic names a length the duration control
 * left blank, use that length. An explicit duration always wins.
 */
export function prepareOptions(topic: string, opts: GenerateOptions): GenerateOptions {
  const inferred = inferIntent(topic, opts)
  const locked = opts.intent
  const intent =
    locked && locked.specificity === 'high' && locked.gaps.length === 0
      ? {
          ...inferred,
          ...locked,
          mustInclude: locked.mustInclude,
          avoid: locked.avoid.length ? locked.avoid : inferred.avoid,
          mentionedMinutes: locked.mentionedMinutes ?? inferred.mentionedMinutes,
        }
      : adoptModelIntent(inferred, locked)
  const next: GenerateOptions = { ...opts, intent }
  if (!next.durationMinutes && intent.mentionedMinutes) {
    next.durationMinutes = intent.mentionedMinutes
    if (!next.slideCount) next.slideCount = slidesForMinutes(intent.mentionedMinutes)
  }
  if (!next.audience && intent.audience) next.audience = intent.audience
  if (!next.language) next.language = hasCjk(topic) ? '中文' : 'English'
  return next
}

export function purposeArc(purpose: DeckPurpose): string {
  switch (purpose) {
    case 'teach':
      return '学习目标 → 只保留达成目标所必需的讲解 → 做法 → 例子 → 练习或迁移 → 带走'
    case 'persuade':
      return '对方的问题 → 洞察 → 方案 → 证据 → 明确请求'
    case 'report':
      return '结论先行 → 依据 → 对听众的含义 → 下一步'
    case 'story':
      return '场景 → 转折 → 这件事对听众为什么重要'
    default:
      return '钩子 → 核心机制 → 一个贯穿例子 → 常见误区 → 一句话带走'
  }
}

export function purposeLabel(purpose: DeckPurpose): string {
  switch (purpose) {
    case 'teach':
      return '教学（教会一件事，不是百科）'
    case 'persuade':
      return '说服（提案 / 路演，要有明确请求）'
    case 'report':
      return '汇报（结论先行，不要从「什么是」讲起）'
    case 'story':
      return '叙事（场景和转折，不要写成综述）'
    default:
      return '讲解（把一件事讲明白，不要硬加课堂练习）'
  }
}

const GENERIC_UNDERSTANDING =
  /全面介绍|的重要性|帮助.{0,6}了解|让听众了解|了解.{0,12}的意义|overview of|introduction to|importance of/i

/**
 * The one-line "my understanding" the user sees. A cliché from the model
 * ("全面介绍…的重要性") is replaced with the brief we actually parsed.
 */
export function restatement(intent: DeckIntent, topic: string, model: string | undefined, zh: boolean): string | undefined {
  if (model && !GENERIC_UNDERSTANDING.test(model)) return model
  const subject = clip(topic, 28)
  if (zh) {
    const who = intent.audience ? `讲给${intent.audience}` : ''
    const goal = intent.outcome ? `${who ? '，' : ''}讲完要达到：${intent.outcome}` : ''
    const must = intent.mustInclude.length ? `${who || goal ? '，' : ''}必须讲到${intent.mustInclude.join('、')}` : ''
    const line = `${who}${goal}${must}`
    return line ? `${subject}：${line}` : model || subject
  }
  const who = intent.audience ? `For ${intent.audience}` : ''
  const goal = intent.outcome ? `${who ? '. ' : ''}After this: ${intent.outcome}` : ''
  const must = intent.mustInclude.length ? `${who || goal ? '. ' : ''}Must include ${intent.mustInclude.join(', ')}` : ''
  const line = `${who}${goal}${must}`
  return line ? `${subject}. ${line}` : model || subject
}

/** The block every generation prompt must include, verbatim enough to test. */
export function intentContract(intent: DeckIntent | undefined): string {
  if (!intent) return ''
  const lines: string[] = ['【课件意图·硬约束】', `用途：${purposeLabel(intent.purpose)}。结构弧线：${purposeArc(intent.purpose)}。`]
  if (intent.audience) {
    lines.push(`听众：${intent.audience}。用词、例子和难度都对准他们，不要改写成「通用读者」或「所有人」。`)
  } else {
    lines.push('听众：用户没有指定。按主题选定最可能的一类听众并在全篇保持一致，不要写成谁都能看的综述。')
  }
  if (intent.outcome) lines.push(`讲完要达到：${intent.outcome}`)
  if (intent.mustInclude.length) {
    lines.push('必须出现在某一页正文里的点（不能只在封面或目录提一句，不能被别的例子替换）：')
    for (const item of intent.mustInclude) lines.push(`- ${item}`)
  }
  if (intent.avoid.length) lines.push(`不要写：${intent.avoid.join('、')}`)
  if (intent.mentionedMinutes) lines.push(`篇幅：主题里写了约 ${intent.mentionedMinutes} 分钟，页数服从这个时长。`)
  lines.push('禁止「放在同类主题上也能用」的页：重要性、意义、未来展望、空泛总结。除非上面的必讲点明确要求。')
  lines.push('具体性优先用上面的必讲点和用户素材。没有可靠数字时用听众能照做的例子，不要编造统计，也不要塞无关的名企案例。')
  return lines.join('\n')
}

const GENERIC_TITLE =
  /^(背景与概念|核心内容|应用与小结|应用与总结|引言|概述|总结与展望|未来展望|总结|introduction|overview|background|summary|key takeaways|conclusion)$/i

export function sectionsLookGeneric(sections: Array<Pick<Section, 'title'>>): boolean {
  if (sections.length < 2) return false
  const hits = sections.filter((s) => GENERIC_TITLE.test(s.title.trim())).length
  return hits >= 2
}

/** Purpose-shaped parts used when the model falls back to a textbook contents page. */
export function fallbackSections(intent: DeckIntent, topic: string, zh = hasCjk(topic)): Section[] {
  const focus = intent.mustInclude[0] || intent.outcome || clip(topic, 24)
  const covered = intent.mustInclude.slice(0, 3).join(zh ? '、' : ', ')
  if (!zh) {
    switch (intent.purpose) {
      case 'teach':
        return [
          { title: 'What they can do after', brief: intent.outcome || `A visible goal aimed at ${focus}` },
          { title: 'Only what the goal needs', brief: covered || focus },
          { title: 'Try it, then take it', brief: 'One example they can attempt, plus the line they leave with' },
        ]
      case 'persuade':
        return [
          { title: 'Their problem', brief: intent.audience ? `What ${intent.audience} already feels` : focus },
          { title: 'The proposal', brief: focus },
          { title: 'Proof and the ask', brief: intent.outcome || 'The evidence, then one clear request' },
        ]
      case 'report':
        return [
          { title: 'The finding', brief: intent.outcome || focus },
          { title: 'The evidence', brief: covered || 'The facts that support the finding' },
          { title: 'What we do next', brief: 'The decision or the action' },
        ]
      case 'story':
        return [
          { title: 'The scene', brief: focus },
          { title: 'The turn', brief: intent.mustInclude[1] || 'Where it changes' },
          { title: 'Why it matters here', brief: intent.outcome || 'What this audience should take from it' },
        ]
      default:
        return [
          { title: 'The hook', brief: focus },
          { title: 'How it actually works', brief: covered || 'One example that carries the mechanism' },
          { title: 'The mix-up, and one line', brief: intent.outcome || 'The usual misunderstanding, then the line to remember' },
        ]
    }
  }
  switch (intent.purpose) {
    case 'teach':
      return [
        { title: '学完要能做什么', brief: intent.outcome || `对准「${focus}」写出可观察的目标` },
        { title: '只讲够用的关键', brief: covered || focus },
        { title: '练一次再带走', brief: '一个听众能当场做的例子，外加一句带走' },
      ]
    case 'persuade':
      return [
        { title: '对方现在的问题', brief: intent.audience ? `${intent.audience}真正在意的问题` : focus },
        { title: '方案本身', brief: focus },
        { title: '证据与请求', brief: intent.outcome || '用事实支撑，并给出一个明确请求' },
      ]
    case 'report':
      return [
        { title: '结论', brief: intent.outcome || focus },
        { title: '依据', brief: covered || '支撑结论的事实' },
        { title: '下一步', brief: '要做的决定或行动' },
      ]
    case 'story':
      return [
        { title: '场景', brief: focus },
        { title: '转折', brief: intent.mustInclude[1] || '事情在这里发生变化' },
        { title: '为什么跟听众有关', brief: intent.outcome || '这件事对这份听众意味着什么' },
      ]
    default:
      return [
        { title: '先抓住这件事', brief: focus },
        { title: '它实际怎么运作', brief: covered || '用一个贯穿的例子讲清机制' },
        { title: '误区与一句带走', brief: intent.outcome || '常见误解，以及听完能记住的一句话' },
      ]
  }
}

/**
 * If a planned part never names a must-include point, pin the missing ones
 * onto the part most likely to own them (the middle), so later pages cannot
 * "cover the topic" and drop the point.
 */
export function pinMustInclude(sections: Section[], intent: DeckIntent, zh = true): Section[] {
  if (!intent.mustInclude.length || !sections.length) return sections
  const blob = (s: Section) => `${s.title}\n${s.brief ?? ''}`
  const missing = intent.mustInclude.filter((item) => !sections.some((s) => blob(s).includes(item)))
  if (!missing.length) return sections
  const copy = sections.map((s) => ({ ...s }))
  const target = copy[Math.min(copy.length - 1, 1)]
  const extra = missing.join(zh ? '、' : ', ')
  const tag = zh ? `必须讲到：${extra}` : `Must cover: ${extra}`
  target.brief = target.brief ? `${target.brief}；${tag}` : tag
  return copy
}

export function sanitizeIntent(raw: unknown): DeckIntent | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const o = raw as Record<string, unknown>
  const purpose = typeof o.purpose === 'string' && (PURPOSES as readonly string[]).includes(o.purpose)
    ? (o.purpose as DeckPurpose)
    : undefined
  if (!purpose) return undefined
  const str = (v: unknown, max: number) => (typeof v === 'string' ? clip(v, max) : '')
  const list = (v: unknown, n: number) =>
    Array.isArray(v) ? uniq(v.filter((x): x is string => typeof x === 'string')).slice(0, n) : []
  const specificity = o.specificity === 'low' || o.specificity === 'medium' || o.specificity === 'high' ? o.specificity : 'medium'
  const gaps = Array.isArray(o.gaps)
    ? o.gaps.filter((g): g is IntentGap => g === 'audience' || g === 'purpose' || g === 'focus').slice(0, 2)
    : []
  const minutes = typeof o.mentionedMinutes === 'number' && o.mentionedMinutes > 0 && o.mentionedMinutes <= 180
    ? Math.round(o.mentionedMinutes)
    : undefined
  return {
    purpose,
    audience: str(o.audience, CLIP_AUDIENCE) || undefined,
    outcome: str(o.outcome, CLIP_OUTCOME) || undefined,
    mustInclude: list(o.mustInclude, 8),
    avoid: list(o.avoid, 6),
    mentionedMinutes: minutes,
    specificity,
    gaps,
  }
}
