import type { ClarifyQuestion, GenerateOptions } from '../types'
import type { LlmSettings } from './settings'
import { requestText } from './client'
import { extractJson } from './extractJson'
import { intentContract } from './intent'

const CLARIFY_SYSTEM = `你是课件需求分析助手。用户心中的课件可能还没说清。下面会给出已经从主题里读出的意图，以及仍不确定的缺口。

只问仍会改变整份课件的缺口，最多 2 个；已经知道的听众、用途、必讲点、时长、语气、配色不要再问。
若主题已经具体到可以直接规划结构，或缺口为空，输出 {"questions":[]}。
每个问题给 3~4 个简短选项，让用户在几种**真正不同**的课件里选择，而不是「要不要讲得全面一点」这种会把课件拉回综述的问题。
用户已提供参考素材时，绝不要再问有没有素材；素材已足够时返回空数组。
问题与选项使用与主题相同的语言，口语化、简短。

严格只输出一个 JSON 对象，不要任何解释或代码块标记：
{ "questions": [ { "question": "问题文本", "options": ["选项1", "选项2", "选项3"] } ] }`

function buildClarifyUser(topic: string, opts: GenerateOptions): string {
  const lines = [`主题：${topic}`]
  if (opts.intent) {
    lines.push('', intentContract(opts.intent))
    lines.push('', `仍不确定、值得问的缺口：${opts.intent.gaps.length ? opts.intent.gaps.join('、') : '（无，应返回空数组）'}`)
  }
  if (opts.audience) lines.push(`已知受众：${opts.audience}`)
  // An excerpt is enough for question-picking; the full text rides with the
  // generation prompts (contextBlock), not here.
  if (opts.material?.trim()) {
    lines.push(`用户已提供参考素材（节选）：\n"""\n${opts.material.trim().slice(0, 2000)}\n"""`)
  }
  lines.push('', '请只为上面的缺口输出问题 JSON；没有缺口就输出 {"questions":[]}。只输出 JSON。')
  return lines.join('\n')
}

/** Ask the model for a few clarifying questions about the gaps still open. */
export async function generateClarifyingQuestions(
  topic: string,
  opts: GenerateOptions,
  settings: LlmSettings,
  signal?: AbortSignal,
): Promise<ClarifyQuestion[]> {
  const text = await requestText(CLARIFY_SYSTEM, buildClarifyUser(topic, opts), settings, {
    signal,
    maxTokens: 640,
  })
  const parsed = extractJson(text) as { questions?: unknown }
  const raw = Array.isArray(parsed.questions) ? parsed.questions : []

  const questions: ClarifyQuestion[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const o = item as Record<string, unknown>
    const question = typeof o.question === 'string' ? o.question.trim() : ''
    if (!question) continue
    const options = Array.isArray(o.options)
      ? o.options.map((x) => (typeof x === 'string' ? x.trim() : '')).filter(Boolean).slice(0, 4)
      : undefined
    questions.push({ question, options: options?.length ? options : undefined })
    if (questions.length >= 2) break
  }
  return questions
}
