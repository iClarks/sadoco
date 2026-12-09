import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { Slide } from '../types.ts'
import { checkConfirmedPlan, confirmedPlanFrom, type ConfirmedPlan } from './planCheck.ts'

function slide(partial: Partial<Slide> & Pick<Slide, 'layout'>): Slide {
  return partial
}

const planned: ConfirmedPlan = {
  durationMinutes: 120,
  sections: [
    { title: '开户', minutes: 60, source: '开户时必须双人复核并且留下凭证。' },
    { title: '说明结果', minutes: 60, source: '第二步要当面说明结果，耗时 15 分钟。' },
  ],
  mustInclude: ['双人复核'],
  script: '开户时必须双人复核并且留下凭证。第二步要当面说明结果，耗时 15 分钟。',
}

function keptSlides(): Slide[] {
  return [
    slide({ layout: 'cover', title: '入职' }),
    slide({ layout: 'section', title: '开户' }),
    slide({
      layout: 'bullets',
      title: '怎么开户',
      bullets: ['开户时必须双人复核并且留下凭证。', '这一步不能省。'],
    }),
    slide({ layout: 'section', title: '说明结果' }),
    slide({
      layout: 'bullets',
      title: '怎么说',
      bullets: ['第二步要当面说明结果，耗时 15 分钟。'],
    }),
    slide({ layout: 'end', title: '谢谢' }),
  ]
}

describe('check against the confirmed plan', () => {
  it('passes all four checks when the deck still matches the plan', () => {
    const items = checkConfirmedPlan(keptSlides(), planned)
    assert.deepEqual(
      items.map((item) => item.id),
      ['parts', 'duration', 'must', 'script'],
    )
    assert.deepEqual(
      items.map((item) => item.status),
      ['pass', 'pass', 'pass', 'pass'],
    )
    assert.match(items[0].detail, /2 个部分都在/)
    assert.match(items[1].detail, /120 分钟/)
    assert.match(items[2].detail, /双人复核/)
    assert.match(items[3].detail, /原话还在/)
  })

  it('fails parts when a confirmed part is missing, extra, or reordered', () => {
    const missing = checkConfirmedPlan(
      [slide({ layout: 'section', title: '开户' }), slide({ layout: 'bullets', title: '只有前半', bullets: ['开户时必须双人复核并且留下凭证。'] })],
      planned,
    )
    assert.equal(missing[0].status, 'fail')
    assert.match(missing[0].detail, /说明结果/)
    assert.match(missing[0].detail, /没有自动改回去/)

    const extra = checkConfirmedPlan(
      [
        ...keptSlides(),
        slide({ layout: 'section', title: '临时加的一节' }),
      ],
      planned,
    )
    assert.equal(extra[0].status, 'fail')
    assert.match(extra[0].detail, /临时加的一节/)

    const reordered = checkConfirmedPlan(
      [
        slide({ layout: 'section', title: '说明结果' }),
        slide({ layout: 'section', title: '开户' }),
      ],
      { ...planned, script: undefined, mustInclude: [] },
    )
    assert.equal(reordered[0].status, 'fail')
    assert.match(reordered[0].detail, /顺序/)
  })

  it('fails duration when part minutes no longer sum to the chosen share length', () => {
    const items = checkConfirmedPlan(keptSlides(), {
      ...planned,
      sections: [
        { title: '开户', minutes: 40 },
        { title: '说明结果', minutes: 40 },
      ],
    })
    assert.equal(items[1].status, 'fail')
    assert.match(items[1].detail, /80 分钟/)
    assert.match(items[1].detail, /120 分钟/)
    assert.match(items[1].detail, /没有改这些数字/)
  })

  it('does not invent a share duration when the user did not choose one', () => {
    const items = checkConfirmedPlan(keptSlides(), { ...planned, durationMinutes: undefined })
    assert.equal(items[1].status, 'na')
    assert.match(items[1].detail, /没有指定分享时长/)
  })

  it('says duration cannot be checked when parts have no recorded minutes', () => {
    const items = checkConfirmedPlan(keptSlides(), {
      ...planned,
      sections: [
        { title: '开户' },
        { title: '说明结果', minutes: 120 },
      ],
    })
    assert.equal(items[1].status, 'na')
    assert.match(items[1].detail, /没有记下时长/)
  })

  it('fails must-include when the point is only on the cover or a section title', () => {
    const slides = [
      slide({ layout: 'cover', title: '双人复核' }),
      slide({ layout: 'section', title: '开户' }),
      slide({ layout: 'bullets', title: '怎么开户', bullets: ['先准备材料。'] }),
      slide({ layout: 'section', title: '说明结果' }),
      slide({ layout: 'bullets', title: '怎么说', bullets: ['第二步要当面说明结果，耗时 15 分钟。'] }),
    ]
    const items = checkConfirmedPlan(slides, planned)
    assert.equal(items[2].status, 'fail')
    assert.match(items[2].detail, /双人复核/)
    assert.match(items[2].detail, /没有替你改写/)
  })

  it('does not pretend to check must-include points the user never named', () => {
    const items = checkConfirmedPlan(keptSlides(), { ...planned, mustInclude: [] })
    assert.equal(items[2].status, 'na')
    assert.match(items[2].detail, /没有必讲点/)
  })

  it('fails the script check when the body is a different telling, even if the section title quotes it', () => {
    const slides = [
      slide({ layout: 'section', title: '开户时必须双人复核并且留下凭证' }),
      slide({ layout: 'bullets', title: '另一套说法', bullets: ['办理业务要注意合规和体验。'] }),
      slide({ layout: 'section', title: '说明结果' }),
      slide({ layout: 'bullets', title: '另一套说法', bullets: ['沟通要及时。'] }),
    ]
    const items = checkConfirmedPlan(slides, {
      ...planned,
      sections: [
        { title: '开户时必须双人复核并且留下凭证', minutes: 60 },
        { title: '说明结果', minutes: 60 },
      ],
    })
    assert.equal(items[3].status, 'fail')
    assert.match(items[3].detail, /没有改你的讲稿/)
  })

  it('fails the script check when a number from the script is gone', () => {
    const slides = [
      slide({ layout: 'section', title: '开户' }),
      slide({ layout: 'bullets', bullets: ['开户时必须双人复核并且留下凭证。'] }),
      slide({ layout: 'section', title: '说明结果' }),
      slide({ layout: 'bullets', bullets: ['第二步要当面说明结果，耗时一会儿。'] }),
    ]
    const items = checkConfirmedPlan(slides, planned)
    assert.equal(items[3].status, 'fail')
    assert.match(items[3].detail, /15/)
  })

  it('does not check script rewrite when the user did not provide a script', () => {
    const items = checkConfirmedPlan(keptSlides(), { ...planned, script: undefined })
    assert.equal(items[3].status, 'na')
    assert.match(items[3].detail, /没有提供讲稿/)
  })

  it('does not claim a thin script was checked', () => {
    const items = checkConfirmedPlan(keptSlides(), { ...planned, script: '好。' })
    assert.equal(items[3].status, 'na')
    assert.match(items[3].detail, /没法可靠判断/)
  })
})

describe('building the plan that gets checked', () => {
  it('keeps a level D script and ignores an outline that is not a script', () => {
    const script = `听众：新员工\n目标：讲完能独立完成开户\n\n${'开户时必须双人复核并且留下凭证。'.repeat(8)}`
    const withScript = confirmedPlanFrom(
      {
        mustInclude: ['双人复核'],
        sections: [
          { title: '开户', minutes: 120, source: '开户时必须双人复核并且留下凭证。'.repeat(4) },
        ],
      },
      { slides: [{ layout: 'section', title: '开户' }] },
      { readiness: 'D', durationMinutes: 120, material: script },
    )
    assert.equal(withScript.durationMinutes, 120)
    assert.equal(withScript.sections[0].minutes, 120)
    assert.ok(withScript.script?.includes('双人复核'))

    const outlineOnly = confirmedPlanFrom(
      { mustInclude: [], sections: [{ title: '开户', minutes: 10 }] },
      { slides: [{ layout: 'section', title: '开户' }] },
      { readiness: 'C', durationMinutes: 10, material: '1. 开户\n2. 复核\n3. 结束' },
    )
    assert.equal(outlineOnly.script, undefined)
  })

  it('uses a section title the user edited on the outline after confirming the parts', () => {
    const plan = confirmedPlanFrom(
      { mustInclude: [], sections: [{ title: '旧标题', minutes: 10 }] },
      { slides: [{ layout: 'section', title: '用户改过的标题' }] },
      { durationMinutes: 10 },
    )
    assert.equal(plan.sections[0].title, '用户改过的标题')
    assert.equal(plan.sections[0].minutes, 10)
  })
})
