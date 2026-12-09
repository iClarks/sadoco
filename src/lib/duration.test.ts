import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { contextBlock } from '../llm/prompt.ts'
import { prepareOptions } from '../llm/intent.ts'
import { assembleOutline, normalizeStructure } from '../llm/outline.ts'
import type { OutlineSlide } from '../types.ts'
import {
  allocateByWeight,
  DURATION_MINUTES,
  durationLabel,
  durationOptions,
  MAX_PARTS,
  partPageLimit,
  rebalanceMinutes,
  slidesForMinutes,
  wholeDeckMaxTokens,
  WHOLE_DECK_TOKEN_FLOOR,
} from './duration.ts'

/** Page counts the 5–45 minute choices planned before the ceiling moved. */
const HISTORICAL: Record<number, number> = {
  5: 5,
  10: 8,
  15: 12,
  20: 15,
  30: 23,
  45: 35,
}

describe('slidesForMinutes', () => {
  it('keeps the 5–45 minute page estimates', () => {
    for (const [minutes, pages] of Object.entries(HISTORICAL)) {
      assert.equal(slidesForMinutes(Number(minutes)), pages)
    }
  })

  it('gives 60, 90 and 120 minutes distinct, longer plans', () => {
    assert.equal(slidesForMinutes(60), 46)
    assert.equal(slidesForMinutes(90), 69)
    assert.equal(slidesForMinutes(120), 92)
    assert.ok(slidesForMinutes(45) < slidesForMinutes(60))
    assert.ok(slidesForMinutes(60) < slidesForMinutes(90))
    assert.ok(slidesForMinutes(90) < slidesForMinutes(120))
  })
})

describe('duration choices', () => {
  it('keeps auto and the short lengths, and adds steps up to 2 hours', () => {
    assert.deepEqual(
      durationOptions().map((o) => o.value),
      ['', ...DURATION_MINUTES.map(String)],
    )
    assert.deepEqual([...DURATION_MINUTES], [5, 10, 15, 20, 30, 45, 60, 90, 120])
  })

  it('labels 120 minutes in Chinese and English with the planned page count', () => {
    assert.equal(durationLabel(120, 'zh'), '约 120 分钟（≈92 页）')
    assert.equal(durationLabel(120, 'en'), '~120 min (≈92 slides)')
    assert.equal(durationLabel(45, 'zh'), '约 45 分钟（≈35 页）')
    assert.equal(durationLabel(45, 'en'), '~45 min (≈35 slides)')
    for (const m of DURATION_MINUTES) {
      const opt = durationOptions().find((o) => o.value === String(m))
      assert.ok(opt)
      assert.ok(opt.label.includes(String(m)))
      assert.ok(opt.label.includes(String(slidesForMinutes(m))))
    }
  })
})

describe('a longer choice survives planning', () => {
  it('keeps an explicit 2-hour choice over a shorter length written in the topic', () => {
    const ready = prepareOptions('三分钟看懂碳中和', {
      durationMinutes: 120,
      slideCount: slidesForMinutes(120),
    })
    assert.equal(ready.durationMinutes, 120)
    assert.equal(ready.slideCount, 92)
    assert.equal(ready.intent?.mentionedMinutes, undefined)
    const block = contextBlock('三分钟看懂碳中和', ready)
    assert.match(block, /分享时长：约 120 分钟/)
    assert.match(block, /期望页数：约 92 页/)
  })

  it('plans 92 slides when the topic itself says 120 minutes', () => {
    const ready = prepareOptions('新员工入职培训，120分钟', {})
    assert.equal(ready.durationMinutes, 120)
    assert.equal(ready.slideCount, 92)
  })

  it('allocates more pages as the talk gets longer', () => {
    const raw = {
      title: '入职',
      sections: [
        { title: '先记住这一句', brief: '第一天要完成的一件事' },
        { title: '证据', brief: '用一个真实例子说明' },
        { title: '做法', brief: '按这个顺序做' },
        { title: '带走', brief: '离开时能独立完成的一步' },
        { title: '问答', brief: '把没讲清的点补上' },
      ],
    }
    const contentPages = (minutes: number) => {
      const structure = normalizeStructure(raw, '入职培训', {
        durationMinutes: minutes,
        slideCount: slidesForMinutes(minutes),
      })
      return structure.sections.reduce((sum, s) => sum + (s.pages ?? 0), 0)
    }
    assert.equal(contentPages(45), 33)
    assert.equal(contentPages(60), 44)
    assert.equal(contentPages(90), 67)
    assert.equal(contentPages(120), 90)
  })

  it('does not cut a 90- or 120-minute outline back to 60 slides', () => {
    const outlineOf = (n: number) => {
      const slides: OutlineSlide[] = Array.from({ length: n }, (_, i) => ({
        layout: i === 0 ? 'cover' : i === n - 1 ? 'end' : 'bullets',
        title: `第 ${i + 1} 页`,
      }))
      return assembleOutline({ title: '长分享', theme: 'ink', sections: [] }, [slides])
    }
    assert.equal(outlineOf(slidesForMinutes(90)).slides.length, 69)
    assert.equal(outlineOf(slidesForMinutes(120)).slides.length, 92)
  })

  it('still trims a short part that overshoots, and keeps a long part’s allocation', () => {
    assert.equal(partPageLimit(undefined), 14)
    assert.equal(partPageLimit(8), 14)
    assert.equal(partPageLimit(18), 18)
    assert.equal(partPageLimit(30), 30)
    assert.equal(partPageLimit(200), 92)
  })
})

describe('part minutes stay on the chosen share duration', () => {
  it('sums part minutes to the share duration without changing page estimates', () => {
    const raw = {
      title: '入职',
      sections: Array.from({ length: 5 }, (_, i) => ({ title: `部分${i + 1}`, brief: `要点${i + 1}` })),
    }
    const structure = normalizeStructure(raw, '入职培训', {
      durationMinutes: 120,
      slideCount: slidesForMinutes(120),
    })
    assert.equal(
      structure.sections.reduce((sum, s) => sum + (s.minutes ?? 0), 0),
      120,
    )
    assert.equal(
      structure.sections.reduce((sum, s) => sum + (s.pages ?? 0), 0),
      90,
    )
  })

  it('keeps every section of a long outline up to the part cap, and folds the tail', () => {
    const raw = {
      title: '长课',
      sections: Array.from({ length: 10 }, (_, i) => ({ title: `条目${i + 1}`, brief: `内容${i + 1}` })),
    }
    const ten = normalizeStructure(raw, '两小时分享', {
      durationMinutes: 120,
      slideCount: slidesForMinutes(120),
    })
    assert.equal(ten.sections.length, 10)
    assert.equal(ten.sections[0].title, '条目1')
    assert.equal(ten.sections[9].title, '条目10')
    assert.equal(
      ten.sections.reduce((sum, s) => sum + (s.minutes ?? 0), 0),
      120,
    )

    const long = {
      title: '更长',
      sections: Array.from({ length: MAX_PARTS + 2 }, (_, i) => ({ title: `条目${i + 1}`, brief: '原文' })),
    }
    const capped = normalizeStructure(long, '提纲很长', { durationMinutes: 120, slideCount: 92 })
    assert.equal(capped.sections.length, MAX_PARTS)
    assert.equal(capped.sections[0].title, '条目1')
    assert.match(capped.sections[MAX_PARTS - 1].brief ?? '', new RegExp(`条目${MAX_PARTS + 1}`))
    assert.match(capped.sections[MAX_PARTS - 1].brief ?? '', new RegExp(`条目${MAX_PARTS + 2}`))
    assert.equal(
      capped.sections.reduce((sum, s) => sum + (s.minutes ?? 0), 0),
      120,
    )
  })

  it('rebalance keeps one edited part and still sums to the share duration', () => {
    assert.equal(allocateByWeight([1, 1, 1, 1, 1], 120).reduce((a, b) => a + b, 0), 120)
    const next = rebalanceMinutes([24, 24, 24, 24, 24], 0, 40, 120)
    assert.equal(next[0], 40)
    assert.equal(next.reduce((a, b) => a + b, 0), 120)
    assert.equal(next.length, 5)
  })
})

describe('quick-mode token budget', () => {
  it('leaves decks inside the old 40-slide ceiling on the 16k request', () => {
    assert.equal(wholeDeckMaxTokens(slidesForMinutes(45), true), WHOLE_DECK_TOKEN_FLOOR)
    assert.equal(wholeDeckMaxTokens(slidesForMinutes(120), false), WHOLE_DECK_TOKEN_FLOOR)
  })

  it('asks DeepSeek for more room once the plan passes 40 slides', () => {
    assert.equal(wholeDeckMaxTokens(46, true), 32_200)
    assert.equal(wholeDeckMaxTokens(69, true), 48_300)
    assert.equal(wholeDeckMaxTokens(92, true), 64_000)
  })
})
