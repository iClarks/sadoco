import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  adoptModelIntent,
  applyClarifications,
  fallbackSections,
  inferIntent,
  intentContract,
  intentFromEditor,
  pinMustInclude,
  prepareOptions,
  questionsForIntent,
  sanitizeIntent,
  sectionsLookGeneric,
  shouldAsk,
} from './intent.ts'
import { contextBlock, buildUserPrompt } from './prompt.ts'
import { segmentUserPrompt, structureUserPrompt } from './planPrompt.ts'
import { normalizeStructure } from './outline.ts'
import { deckIssues, slideIssues } from '../lib/quality.ts'
import { DECK_SCHEMA_GUIDE } from './prompt.ts'
import type { Outline } from '../types.ts'

const lesson = '用一节课给初二学生讲光合作用，重点是实验步骤和对照实验'

describe('inferIntent', () => {
  it('treats a bare topic as under-specified', () => {
    const intent = inferIntent('机器学习')
    assert.equal(intent.purpose, 'explain')
    assert.equal(intent.specificity, 'low')
    assert.equal(intent.audience, undefined)
    assert.deepEqual(intent.gaps, ['audience', 'purpose'])
    assert.equal(shouldAsk(intent), true)
    const qs = questionsForIntent('机器学习', intent)
    assert.equal(qs.length, 2)
    assert.equal(qs[0].gap, 'audience')
    assert.match(qs[0].question, /谁/)
    assert.equal(qs[1].gap, 'purpose')
  })

  it('reads a teaching brief and does not ask again', () => {
    const intent = inferIntent(lesson)
    assert.equal(intent.purpose, 'teach')
    assert.equal(intent.audience, '初二学生')
    assert.ok(intent.mustInclude.includes('实验步骤'))
    assert.ok(intent.mustInclude.includes('对照实验'))
    assert.equal(intent.specificity, 'high')
    assert.equal(shouldAsk(intent), false)
    assert.equal(intent.mentionedMinutes, undefined)
  })

  it('keeps an explicit duration over a number written in the topic', () => {
    const intent = inferIntent('三分钟看懂碳中和', { durationMinutes: 30 })
    assert.equal(intent.mentionedMinutes, undefined)
    assert.equal(intent.purpose, 'explain')
    assert.deepEqual(intent.gaps, ['audience'])
    const ready = prepareOptions('三分钟看懂碳中和', { durationMinutes: 30 })
    assert.equal(ready.durationMinutes, 30)
    assert.equal(ready.slideCount, undefined)
  })

  it('uses a length named in the topic when the control is on auto', () => {
    const ready = prepareOptions('三分钟看懂碳中和', {})
    assert.equal(ready.intent?.mentionedMinutes, 3)
    assert.equal(ready.durationMinutes, 3)
    assert.equal(ready.slideCount, 5)
    assert.equal(ready.language, '中文')
    assert.equal(shouldAsk(ready.intent!), true)
    const qs = questionsForIntent('三分钟看懂碳中和', ready.intent!)
    assert.equal(qs.length, 1)
    assert.equal(qs[0].gap, 'audience')
  })

  it('reads a pitch, including the points that must be said', () => {
    const intent = inferIntent('给投资人的 8 分钟融资路演，必须讲清商业模式和 18 个月 runway')
    assert.equal(intent.purpose, 'persuade')
    assert.equal(intent.audience, '投资人')
    assert.ok(intent.mustInclude.some((p) => p.includes('商业模式')))
    assert.ok(intent.mustInclude.some((p) => p.includes('runway')))
    assert.equal(intent.mentionedMinutes, 8)
    assert.equal(shouldAsk(intent), false)
  })

  it('treats a how-to about reports as an explanation, not a status report', () => {
    const intent = inferIntent('公司财报怎么看')
    assert.equal(intent.purpose, 'explain')
  })

  it('pulls the facts out of a review the user already wrote', () => {
    const intent = inferIntent('Q3 销售复盘：华东下滑 12%，原因是渠道库存，下周要决定是否降价')
    assert.equal(intent.purpose, 'report')
    assert.ok(intent.mustInclude.some((p) => p.includes('12%')))
    assert.ok(intent.mustInclude.some((p) => p.includes('渠道库存')))
    assert.match(intent.outcome ?? '', /降价/)
    assert.equal(intent.specificity, 'high')
    assert.equal(shouldAsk(intent), false)
  })

  it('records what to leave out', () => {
    const intent = inferIntent('用一节课给高中生讲相对论，不要讲数学推导，重点是思想实验')
    assert.equal(intent.audience, '高中生')
    assert.ok(intent.avoid.includes('数学推导'))
    assert.ok(intent.mustInclude.includes('思想实验'))
    assert.equal(shouldAsk(intent), false)
  })

  it('asks in the topic language', () => {
    const kids = inferIntent('Explain the solar system to kids')
    assert.equal(kids.audience?.toLowerCase(), 'kids')
    assert.equal(kids.purpose, 'explain')
    assert.equal(shouldAsk(kids), false)
    const history = inferIntent('A brief history of artificial intelligence')
    assert.equal(history.purpose, 'story')
    assert.equal(shouldAsk(history), true)
    const qs = questionsForIntent('A brief history of artificial intelligence', history)
    assert.match(qs[0].question, /Who/)
    assert.equal(qs[0].question.includes('谁'), false)
  })

  it('asks what a lesson should land on when the topic never says', () => {
    const intent = inferIntent('用一节课给初二学生讲光合作用')
    assert.equal(intent.audience, '初二学生')
    assert.equal(intent.purpose, 'teach')
    assert.equal(intent.specificity, 'medium')
    assert.deepEqual(intent.gaps, ['focus'])
    assert.equal(shouldAsk(intent), true)
  })
})

describe('answers become fields, not a note the model can ignore', () => {
  it('stores the audience and a typed must-include', () => {
    const intent = inferIntent('机器学习')
    const questions = questionsForIntent('机器学习', intent)
    const next = applyClarifications(
      intent,
      [
        { question: questions[0].question, answer: '零基础的学生' },
        { question: questions[1].question, answer: '教会一件事，带练习；梯度下降一定要讲' },
      ],
      questions,
    )
    assert.equal(next.audience, '零基础的学生')
    assert.equal(next.purpose, 'teach')
    assert.ok(next.mustInclude.some((p) => p.includes('梯度下降')))
    assert.equal(next.gaps.includes('audience'), false)
  })

  it('does not let the model overwrite a known audience', () => {
    const local = inferIntent(lesson)
    const merged = adoptModelIntent(local, {
      purpose: 'explain',
      audience: '所有人',
      mustInclude: ['光合作用的意义'],
      outcome: '了解光合作用',
    })
    assert.equal(merged.audience, '初二学生')
    assert.equal(merged.purpose, 'teach')
    assert.ok(merged.mustInclude.includes('实验步骤'))
    assert.ok(merged.mustInclude.includes('光合作用的意义'))
  })

  it('lets a confirmed card replace the guess', () => {
    const edited = intentFromEditor(inferIntent(lesson), {
      purpose: 'teach',
      audience: '高一学生',
      outcome: '能独立写出对照实验',
      mustInclude: ['实验步骤'],
      avoid: ['卡尔文循环'],
    })
    assert.equal(edited.audience, '高一学生')
    assert.deepEqual(edited.mustInclude, ['实验步骤'])
    assert.deepEqual(edited.avoid, ['卡尔文循环'])
    assert.equal(edited.specificity, 'high')
    assert.deepEqual(edited.gaps, [])
  })

  it('ignores a model-shaped question that has no gap tag', () => {
    const intent = inferIntent('机器学习')
    const next = applyClarifications(
      intent,
      [{ question: '你希望课件更偏哪一类？', answer: '教会一件事，带练习；梯度下降一定要讲' }],
      [{ question: '你希望课件更偏哪一类？', options: ['甲', '乙', '丙'] }],
    )
    assert.equal(next.purpose, intent.purpose)
    assert.equal(next.outcome, undefined)
    assert.deepEqual(next.mustInclude, intent.mustInclude)
    assert.equal(next.audience, undefined)
  })
})

describe('prompts stay faithful', () => {
  it('puts the brief where every generation path can see it', () => {
    const opts = prepareOptions(lesson, {})
    const block = contextBlock(lesson, opts)
    assert.match(block, /课件意图·硬约束/)
    assert.match(block, /初二学生/)
    assert.match(block, /实验步骤/)
    assert.match(block, /对照实验/)
    assert.match(block, /禁止「放在同类主题上也能用」/)
    const quick = buildUserPrompt(lesson, { ...opts, quick: true })
    assert.match(quick, /快速生成/)
    assert.match(quick, /不要面面俱到的综述/)
  })

  it('keeps slide briefs in the segment prompt', () => {
    const opts = prepareOptions(lesson, {})
    const outline: Outline = {
      title: '光合作用',
      theme: 'forest',
      slides: [
        { layout: 'cover', title: '光合作用' },
        { layout: 'section', title: '实验', brief: '对照实验怎么设' },
        { layout: 'timeline', title: '实验步骤', brief: '必须讲到实验步骤：遮光、对照、观察' },
      ],
    }
    const prompt = segmentUserPrompt(lesson, opts, outline, [outline.slides], 0, [])
    assert.match(prompt, /遮光、对照、观察/)
    assert.match(prompt, /实验步骤/)
    assert.match(prompt, /初二学生/)
  })

  it('sends the confirmed brief back when the structure is re-planned', () => {
    const opts = prepareOptions(lesson, {})
    const prompt = structureUserPrompt(lesson, opts, {
      title: '光合作用实验',
      theme: 'forest',
      purpose: 'teach',
      audience: '初二学生',
      mustInclude: ['实验步骤'],
      sections: [{ title: '只讲够用的关键', brief: '实验步骤' }],
    })
    assert.match(prompt, /实验步骤/)
    assert.match(prompt, /不要另起一份通用目录/)
  })
})

describe('generic structures are replaced', () => {
  it('does not keep a textbook table of contents', () => {
    const opts = prepareOptions(lesson, {})
    const structure = normalizeStructure(
      {
        understanding: '全面介绍光合作用的重要性',
        title: '光合作用',
        sections: [
          { title: '背景与概念', brief: '介绍概念' },
          { title: '核心内容', brief: '分析原理' },
          { title: '应用与小结', brief: '总结展望' },
        ],
      },
      lesson,
      opts,
    )
    assert.equal(sectionsLookGeneric(structure.sections), false)
    const blob = structure.sections.map((s) => `${s.title} ${s.brief ?? ''}`).join('\n')
    assert.equal(/背景与概念|核心内容|应用与小结/.test(blob), false)
    assert.match(blob, /实验步骤/)
    assert.equal(structure.audience, '初二学生')
    assert.equal(structure.purpose, 'teach')
    assert.match(structure.understanding ?? '', /初二学生/)
    assert.match(structure.understanding ?? '', /实验步骤/)
    assert.equal(/重要性/.test(structure.understanding ?? ''), false)
  })

  it('pins a dropped must-include onto a real part', () => {
    const intent = inferIntent(lesson)
    const pinned = pinMustInclude(
      [
        { title: '学完要能做什么', brief: '能说清现象' },
        { title: '课堂活动', brief: '观察叶片' },
      ],
      intent,
      true,
    )
    assert.match(pinned[1].brief ?? '', /实验步骤/)
    assert.match(pinned[1].brief ?? '', /对照实验/)
  })

  it('uses an English arc for an English topic', () => {
    const intent = inferIntent('A brief history of artificial intelligence')
    const sections = fallbackSections(intent, 'A brief history of artificial intelligence', false)
    assert.match(sections[0].title, /scene/i)
    assert.equal(/背景/.test(sections.map((s) => s.title).join('')), false)
  })
})

describe('later checks do not demand a fake number', () => {
  it('does not demand a numeral the user never supplied', () => {
    const issues = slideIssues({
      layout: 'bullets',
      title: '光合作用的意义',
      bullets: ['光合作用非常重要', '它提升了效率', '我们要加强认识'],
      note: '这一页介绍光合作用的重要性，强调它很重要，提醒听众认真听。',
    })
    assert.equal(issues.some((x) => x.includes('具体锚点') || x.includes('数字')), false)
  })

  it('accepts a full judgment sentence inside the new bullet cap', () => {
    const sentence = '短视频把用户平均注意力压进了八秒，页面必须从这一秒写起，不能再砍成标签'
    assert.ok(sentence.length <= 48)
    assert.ok(sentence.length > 28)
    const issues = slideIssues({
      layout: 'bullets',
      title: '注意力',
      bullets: [sentence, '封面三秒内必须出现主语', '一条只讲一个判断'],
      note: '先念出那句八秒的判断，再问听众自己的封面是不是也在抢这三秒。',
    })
    assert.equal(issues.some((x) => x.includes('字上限')), false)
  })

  it('flags a deck that dropped a must-include, even when the cover mentions it', () => {
    const intent = inferIntent(lesson)
    const found = deckIssues({
      id: 't',
      title: '光合作用',
      prompt: '光合作用',
      theme: 'forest',
      createdAt: 0,
      updatedAt: 0,
      slides: [
        { layout: 'cover', title: '实验步骤与对照实验' },
        {
          layout: 'bullets',
          title: '光合作用的意义',
          bullets: ['光合作用非常重要', '它提升了效率', '我们要加强认识'],
          note: '这一页介绍光合作用的重要性，强调它很重要，提醒听众认真听。',
        },
        { layout: 'end', title: '谢谢' },
      ],
      intent,
    })
    const blob = found.flatMap((f) => f.issues).join('\n')
    assert.match(blob, /实验步骤/)
    assert.match(blob, /对照实验/)
    assert.equal(/具体锚点/.test(blob), false)
  })

  it('does not flag a must-include that already sits in the body', () => {
    const intent = inferIntent(lesson)
    const found = deckIssues({
      id: 't',
      title: '光合作用',
      prompt: '光合作用',
      theme: 'forest',
      createdAt: 0,
      updatedAt: 0,
      slides: [
        { layout: 'cover', title: '光合作用' },
        {
          layout: 'timeline',
          title: '实验步骤',
          steps: [
            { label: '遮光', text: '实验步骤从遮光开始' },
            { label: '对照', text: '对照实验同时做' },
            { label: '观察', text: '看叶片颜色' },
          ],
          note: '先让学生说出他们准备怎么遮光，再带他们做对照实验，最后问谁的叶子变了。',
        },
        { layout: 'end', title: '谢谢' },
      ],
      intent,
    })
    const blob = found.flatMap((f) => f.issues).join('\n')
    assert.equal(/必讲点/.test(blob), false)
  })
})

describe('the schema guide stopped fighting the brief', () => {
  it('does not ask for a memory-page quota, and lets a judgment sentence fit', () => {
    assert.equal(DECK_SCHEMA_GUIDE.includes('记忆点'), false)
    assert.match(DECK_SCHEMA_GUIDE, /每条 ≤ 48 字/)
    assert.match(DECK_SCHEMA_GUIDE, /不要为了凑锚点发明用户没给的数/)
  })
})

describe('sanitizeIntent', () => {
  it('drops a share payload that is not a brief', () => {
    assert.equal(sanitizeIntent(null), undefined)
    assert.equal(sanitizeIntent({ purpose: 'nope', audience: 'x' }), undefined)
    const kept = sanitizeIntent({
      purpose: 'teach',
      audience: '  初二学生  ',
      mustInclude: ['实验步骤', 3, ''],
      specificity: 'high',
      gaps: ['audience', 'nope'],
    })
    assert.equal(kept?.audience, '初二学生')
    assert.deepEqual(kept?.mustInclude, ['实验步骤'])
    assert.deepEqual(kept?.gaps, ['audience'])
  })
})
