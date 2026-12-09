import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { contextBlock } from './prompt.ts'
import {
  draftContentPlan,
  extractOutlineParts,
  judgeReadiness,
  slicePartSlides,
  structureFromUserParts,
  topicIsUndecided,
} from './readiness.ts'
import { slidesForMinutes } from '../lib/duration.ts'

const OUTLINE = ['1. 先记住这一句', '2. 用一个例子说明', '3. 按这个顺序做', '4. 离开时能带走'].join('\n')

describe('readiness A–D', () => {
  it('treats an unnamed request as A and a topic word as B', () => {
    assert.equal(topicIsUndecided('做个课件'), true)
    assert.equal(topicIsUndecided('我不知道讲什么'), true)
    assert.equal(topicIsUndecided('机器学习'), false)
    assert.equal(topicIsUndecided('用一节课讲清楚什么是机器学习'), false)
    assert.equal(judgeReadiness('做个课件', {}).level, 'A')
    assert.equal(judgeReadiness('机器学习', {}).level, 'B')
    assert.equal(judgeReadiness('用一节课讲清楚什么是机器学习', {}).level, 'B')
  })

  it('keeps an outline in order, including one longer than eight sections', () => {
    const judged = judgeReadiness('碳中和', { material: OUTLINE })
    assert.equal(judged.level, 'C')
    assert.deepEqual(
      judged.parts.map((p) => p.title),
      ['先记住这一句', '用一个例子说明', '按这个顺序做', '离开时能带走'],
    )
    const long = Array.from({ length: 10 }, (_, i) => `${i + 1}. 条目${i + 1}`).join('\n')
    const ten = judgeReadiness('长课', { material: long })
    assert.equal(ten.level, 'C')
    assert.equal(ten.parts.length, 10)
    assert.equal(ten.parts[9].title, '条目10')

    const forty = Array.from({ length: 40 }, (_, i) => `${i + 1}. 条目${i + 1}`).join('\n')
    const parts = extractOutlineParts(forty)
    assert.equal(parts.length, 32)
    assert.match(parts[31].body, /条目33/)
    assert.match(parts[31].body, /条目40/)
  })

  it('does not call an outline "I don\'t know what to share"', () => {
    assert.equal(judgeReadiness('我不知道讲什么', { material: OUTLINE }).level, 'C')
  })

  it('treats a full brief plus a script as D and only slices that script', () => {
    const script = [
      '听众：新员工',
      '目标：讲完能独立完成开户',
      '必须讲：双人复核',
      '',
      '讲稿：',
      '各位新员工，开户时必须双人复核。'.repeat(30),
    ].join('\n')
    const judged = judgeReadiness('入职', { material: script })
    assert.equal(judged.level, 'D')
    assert.ok(judged.parts.length >= 1)
    assert.ok(judged.parts.some((p) => p.body.includes('双人复核')))
    const labelsOnly = '听众：新员工\n目标：讲完能独立完成开户\n必须讲：双人复核'
    assert.notEqual(judgeReadiness('入职', { material: labelsOnly }).level, 'D')
  })
})

describe('content plan and parts for C and D', () => {
  it('copies the outline into the plan and allocates minutes that sum to the share', () => {
    const readiness = judgeReadiness('碳中和', { material: OUTLINE })
    const plan = draftContentPlan('碳中和', {}, readiness)
    assert.match(plan.mainContent, /先记住这一句/)
    assert.doesNotMatch(plan.mainContent, /背景与概念/)
    const structure = structureFromUserParts('碳中和', {
      readiness: 'C',
      durationMinutes: 120,
      slideCount: slidesForMinutes(120),
      contentPlan: plan,
    })
    assert.ok(structure)
    assert.deepEqual(
      structure.sections.map((s) => s.title),
      ['先记住这一句', '用一个例子说明', '按这个顺序做', '离开时能带走'],
    )
    assert.equal(
      structure.sections.reduce((sum, s) => sum + (s.minutes ?? 0), 0),
      120,
    )
    assert.ok(structure.sections.every((s) => (s.pages ?? 0) >= 2))
  })

  it('slices a script part into the user\'s own sentences', () => {
    const text = '开户第一步是双人复核。第二步是留下凭证。第三步是告诉客户结果。'
    const slides = slicePartSlides({ title: '开户', brief: '开户', source: text, pages: 3 })
    assert.equal(slides.length, 3)
    assert.equal(slides[0].layout, 'section')
    assert.match(slides.map((s) => s.brief ?? '').join(''), /双人复核/)
    assert.match(slides.map((s) => s.brief ?? '').join(''), /留下凭证/)
    assert.doesNotMatch(slides.map((s) => `${s.title} ${s.brief ?? ''}`).join('\n'), /背景与概念/)
  })

  it('puts the readiness rule into the generation prompt', () => {
    const block = contextBlock('入职', {
      readiness: 'D',
      contentPlan: {
        title: '入职',
        mustInclude: ['双人复核'],
        avoid: [],
        mainContent: '开户时必须双人复核。',
      },
    })
    assert.match(block, /准备程度 D/)
    assert.match(block, /不要改写成另一套说法/)
    assert.match(block, /双人复核/)
    const outline = contextBlock('碳中和', { readiness: 'C' })
    assert.match(outline, /不要另起一份目录/)
  })
})
