// User prompts for the three planning calls (structure → one part → one
// segment). Kept separate from the LLM client so the fidelity rules can be
// tested without a network or a DOM.

import type { GenerateOptions, Outline, OutlineSlide, Structure } from '../types'
import { contextBlock, DECK_SCHEMA_GUIDE } from './prompt'

export const STRUCTURE_SYSTEM = `你是课件结构规划专家。这是**第一步**：规划用户心中那份课件的整体结构（分成哪几个部分），供用户确认后再细化每一页。你不是在给这个主题配一份标准目录。

严格只输出一个 JSON 对象，不要解释或代码块标记：
{ "understanding": "用用户的口吻复述：讲给谁、讲完要达到什么、和别人的同类课件有什么不同",
  "purpose": "teach|persuade|report|story|explain",
  "audience": "听众，沿用用户的说法",
  "outcome": "讲完听众能做什么、决定什么或记住什么",
  "mustInclude": ["用户点名要讲的点，原词保留"],
  "title": "课件标题", "subtitle": "副标题",
  "theme": "aurora|ink|sunrise|forest|noir|sand|rose",
  "sections": [ { "title": "部分标题", "brief": "这一部分要让听众得到的具体结论或能力（一句话）", "pages": 4 } ] }

规则：
1. understanding 要让用户觉得「这就是我想要的」，点出听众、目的和取舍。禁止「全面介绍 XX」「帮助听众了解 XX 的重要性」这种放在任何主题上都成立的句子。
2. 若用户消息里已有「课件意图」：purpose / audience / mustInclude 以它为准，可以写得更锋利，不能改写成更大更空的范围，也不能丢掉必讲点。
3. sections 是走向 outcome 的路径，不是教材目录。brief 写这一部分的结论、做法或证据，不要写「介绍…/分析…/探讨…」。
4. 每个必讲点都要在某个 section 的 title 或 brief 里用原词出现。
5. 禁止用这些当部分标题，除非用户自己就这么说：背景与概念、核心内容、应用与小结、引言、概述、总结与展望、未来展望、Introduction、Overview、Summary。
6. 弧线按用途走，不要每种课件都套成课堂：
   - teach：目标 → 够用的讲解 → 做法与例子 → 练习或带走
   - explain：钩子 → 机制 → 一个贯穿例子 → 误区与一句带走（不要硬加练习）
   - persuade：对方的问题 → 方案 → 证据与请求
   - report：结论 → 依据 → 下一步（不要从定义讲起）
   - story：场景 → 转折 → 和听众的关系
7. 部分数量与分享时长匹配：短（≤10 分钟）2~3 个；中（约 15~20 分钟）3~5 个；较长（约 30~45 分钟）5~7 个；长（约 60 分钟）6~10 个；超长（约 90~120 分钟）8~16 个。用户提纲有几段就保留几段，最多 32 段；超出的并进最后一段的 brief，不要丢掉后面的条目。不要为了凑成 8 段把两小时塞进超长部分。pages 含该部分的分隔页，各部分 pages 之和约等于期望页数减 2。页数是篇幅估计，不要反过来改写用户已经选定的分享时长。
8. title/subtitle 用用户的角度，不要换成更「像课件」的空泛标题。theme 依气质选择（科技/商业→aurora 或 noir；人文/教育→ink、sunrise 或 sand；自然/健康→forest；情感/创意/营销→rose）。
9. 语言与主题一致。
10. 若有参考素材且其中已有提纲：sections 沿用素材的划分与顺序，保留后面的段落，不要另起目录。必讲点仍要落在某一部分。
11. 若标明准备程度 D，或素材是完整讲稿：sections 只是讲稿的切分，brief 用讲稿原句，不要新增讲稿里没有的主张。`

export const PART_SYSTEM = `你是课件逐页规划专家。下面是用户已经确认的意图和整份结构，以及**当前要细化的一个部分**。只为这一个部分写逐页大纲。不要写其他部分，不要写封面(cover)或结束页(end)。

严格只输出一个 JSON 对象，不要解释或代码块标记：
{ "slides": [ { "layout": "版式", "title": "页标题", "brief": "这一页要讲的那句具体的话" } ] }

版式(layout)取值：section / bullets / two-col / big-number / stats / quote / comparison / timeline / code / image-text

规则：
1. 按给定页数生成。第 1 页 layout=section，标题用该部分标题。
2. brief 必须是这一页要成立的结论、步骤、例子或证据本身，禁止「介绍概念」「进行分析」「总结要点」这种目录句。
3. 属于这一部分的必讲点，必须原词出现在某一页的 title 或 brief 里。不要用一个更泛的说法替换它，也不要换成另一个名企案例。
4. 版式跟内容走：步骤/做法→timeline；取舍→comparison；正反→two-col；用户给了真实数字→big-number 或 stats；没有可靠数字就不要用 big-number / quote。不要连续超过 2 页 bullets。不为了好看硬凑金句页。
5. 若给出了前面部分已确认的页面：不重复它们的点和例子，术语保持一致。
6. 语言与主题一致。
7. 若这一部分给出了用户原文（source）：标题保持原文，brief 必须能在原文中找到，不要改写成另一套说法。`

export const SEGMENT_SYSTEM = `${DECK_SCHEMA_GUIDE}

现在你在为一份**用户已确认大纲**的课件生成其中一段连续的页面。大纲的 brief 就是用户要的那一页，不是写作灵感。
- 只输出一个 JSON 对象：{ "slides": [ SlideObject, ... ] }，只含本段页面，按给定顺序。
- 每页的 layout 与 title 照大纲执行，不要增删或重排。
- brief 里的事实、步骤、对比双方、必讲点必须出现在该页正文里，不能换成另一个例子，不能改成更泛的说法。
- 与前文保持连贯：沿用术语，不重复已讲过的内容。
- 若要求详实，体现在例子更完整、note 更能念——页数不变。
- 没有可靠出处的数字和名言不要写。必讲点本身就是这一页的具体性，不必再外加一个无关案例。`

export function structureUserPrompt(
  topic: string,
  opts: GenerateOptions,
  current?: Structure,
  instruction?: string,
): string {
  const currentJson = current
    ? JSON.stringify({
        understanding: current.understanding,
        purpose: current.purpose,
        audience: current.audience,
        outcome: current.outcome,
        mustInclude: current.mustInclude,
        title: current.title,
        subtitle: current.subtitle,
        sections: current.sections,
      })
    : ''
  return (
    `${contextBlock(topic, opts)}\n\n` +
    (currentJson ? `当前结构（用户可能已改过，在此基础上调整，不要另起一份通用目录）：${currentJson}\n\n` : '') +
    (instruction ? `用户对结构的调整要求：${instruction}\n\n` : '') +
    `请输出整体结构 JSON（只列部分，不展开到每一页）。只输出 JSON。`
  )
}

export function partUserPrompt(
  topic: string,
  opts: GenerateOptions,
  structure: Structure,
  index: number,
  pages: number,
  confirmed?: OutlineSlide[],
  instruction?: string,
): string {
  const sec = structure.sections[index]
  const overview = {
    title: structure.title,
    understanding: structure.understanding,
    sections: structure.sections.map((s, i) => ({
      n: i + 1,
      title: s.title,
      brief: s.brief,
    })),
  }
  const prior = (confirmed ?? []).map((s) => ({ layout: s.layout, title: s.title, brief: s.brief }))
  const must = structure.mustInclude?.length ? structure.mustInclude.join('、') : opts.intent?.mustInclude.join('、')
  return (
    `${contextBlock(topic, opts)}\n\n` +
    `整份结构（标题和 brief 都有效，保持连贯）：${JSON.stringify(overview)}\n\n` +
    (prior.length ? `前面部分已确认的页面（不要重复其中的点和例子）：${JSON.stringify(prior)}\n\n` : '') +
    `当前要细化的部分（第 ${index + 1}/${structure.sections.length} 个）：${JSON.stringify(sec)}\n\n` +
    (sec?.source
      ? `这一部分的用户原文在 source 里。页面标题和 brief 必须来自这段原文，不要改写成另一套说法。\n\n`
      : '') +
    (must ? `全篇必讲点：${must}。与本部分相关的，必须原词写入某一页的 title 或 brief；无关的不要硬塞。\n\n` : '') +
    (instruction ? `用户对这一部分的调整要求：${instruction}\n\n` : '') +
    `请只输出这一部分的 slides JSON，共约 ${pages} 页，第 1 页为 section 分隔页（标题：${sec?.title ?? ''}）。只输出 JSON。`
  )
}

export function segmentUserPrompt(
  topic: string,
  opts: GenerateOptions,
  outline: Outline,
  segments: OutlineSlide[][],
  segIndex: number,
  priorTitles: string[],
): string {
  const seg = segments[segIndex]
  const start = segments.slice(0, segIndex).reduce((n, s) => n + s.length, 0)
  const prior = outline.slides.slice(0, start).map((s) => ({ title: s.title, brief: s.brief }))
  return (
    `${contextBlock(topic, opts)}\n\n` +
    `课件标题：《${outline.title}》${outline.subtitle ? `（${outline.subtitle}）` : ''}，theme=${outline.theme}\n` +
    `整份大纲（brief 与 title 同样有效）：${JSON.stringify(
      outline.slides.map((s, n) => ({ n: n + 1, layout: s.layout, title: s.title, brief: s.brief })),
    )}\n\n` +
    (prior.length ? `前面页面已确认的要点：${JSON.stringify(prior)}\n\n` : '') +
    (priorTitles.length ? `前文已生成页面的标题：${JSON.stringify(priorTitles)}\n\n` : '') +
    `本段要生成的页面（第 ${segIndex + 1}/${segments.length} 段，共 ${seg.length} 页）：${JSON.stringify(seg)}\n\n` +
    `请输出本段的 {"slides":[...]} JSON，共 ${seg.length} 页。每页 layout/title 与上面一致，正文必须覆盖该页 brief 里的事实和必讲点。只输出 JSON。`
  )
}
