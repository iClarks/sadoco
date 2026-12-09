import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { OutlineSlide } from '../types.ts'
import {
  batchTokenBudget,
  batchesForSections,
  DEFAULT_PAGES_PER_BATCH,
  pagesPerBatch,
  splitOutlineSegments,
} from './batchPlan.ts'

describe('pages per batch follow the model', () => {
  it('keeps 8 as the default for an unknown model and lets known models differ', () => {
    assert.equal(pagesPerBatch('my-private-model', 'https://example.com'), DEFAULT_PAGES_PER_BATCH)
    assert.equal(pagesPerBatch('claude-haiku-4-5', 'https://api.anthropic.com'), 7)
    assert.equal(pagesPerBatch('deepseek-v4-pro', 'https://api.deepseek.com'), 12)
    assert.equal(pagesPerBatch('deepseek-flash', 'https://api.deepseek.com'), 12)
    assert.ok(pagesPerBatch('deepseek-v4-pro', 'https://api.deepseek.com') > DEFAULT_PAGES_PER_BATCH)
    assert.ok(pagesPerBatch('claude-haiku-4-5', 'https://api.anthropic.com') < DEFAULT_PAGES_PER_BATCH)
  })

  it('sizes the token request from the batch, inside the model ceiling', () => {
    assert.equal(batchTokenBudget(12, 'deepseek-v4-pro', 'https://api.deepseek.com'), 10_800)
    assert.equal(batchTokenBudget(8, 'my-private-model', 'https://example.com'), 8_000)
    assert.ok(batchTokenBudget(7, 'claude-haiku-4-5', 'https://api.anthropic.com') <= 8_000)
  })
})

describe('batches do not cross parts', () => {
  it('splits a long part and keeps the next part in its own calls', () => {
    const slides: OutlineSlide[] = [{ layout: 'cover', title: '' }]
    for (let i = 0; i < 10; i++) {
      slides.push({ layout: i === 0 ? 'section' : 'bullets', title: '甲', brief: '甲的要点' })
    }
    for (let i = 0; i < 4; i++) {
      slides.push({ layout: i === 0 ? 'section' : 'bullets', title: '乙', brief: '乙的要点' })
    }
    slides.push({ layout: 'end', title: '' })
    const segments = splitOutlineSegments({ slides }, 8)
    for (const seg of segments) {
      assert.ok(seg.filter((s) => s.layout === 'section').length <= 1)
      const names = new Set(seg.filter((s) => s.layout !== 'cover' && s.layout !== 'end').map((s) => s.title))
      assert.equal(names.has('甲') && names.has('乙'), false)
    }
    assert.ok(segments.filter((seg) => seg.some((s) => s.title === '甲')).length >= 2)
    assert.equal(segments.some((seg) => seg.length === 1 && seg[0].layout === 'cover'), false)
    assert.equal(segments.some((seg) => seg.length === 1 && seg[0].layout === 'end'), false)
  })

  it('previews the same rule from part page counts', () => {
    const batches = batchesForSections(
      [
        { title: '甲', brief: '甲的要点', pages: 10 },
        { title: '乙', brief: '乙的要点', pages: 4 },
      ],
      8,
    )
    assert.ok(batches.length >= 3)
    const joined = batches.map((b) => `${b.partTitle}:${b.pageFrom}-${b.pageTo}:${b.mainContent}`).join('\n')
    assert.match(joined, /甲/)
    assert.match(joined, /乙/)
    assert.match(joined, /甲的要点/)
  })
})
