import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { BRIEFS, digitMismatchMaterial } from '../../scripts/eval/briefs.mjs'
import { inferIntent, prepareOptions } from '../llm/intent.ts'
import { sliceMaterial } from './materialSlice.ts'

describe('sliceMaterial pins facts the section title does not share', () => {
  const material = digitMismatchMaterial()

  it('is long enough that a lexical slice would drop the trailing statistic', () => {
    assert.ok(material.length > 3000)
    const sliced = sliceMaterial(material, '渠道预算')
    assert.match(sliced, /17\.4%/)
    assert.match(sliced, /尺寸偏差/)
    assert.ok(sliced.length <= 3000)
  })

  it('keeps a must-include block that has no digit and no lexical overlap', () => {
    const sliced = sliceMaterial(material, '渠道预算', 3000, { mustInclude: ['对照实验'] })
    assert.match(sliced, /对照实验/)
    assert.match(sliced, /17\.4%/)
  })

  it('still prefers overlap once pinned blocks are in', () => {
    const sliced = sliceMaterial(material, '渠道预算')
    assert.match(sliced, /渠道预算/)
  })
})

describe('frozen briefs', () => {
  it('has the protocol mix', () => {
    assert.equal(BRIEFS.length, 12)
    const ids = BRIEFS.map((b) => b.id)
    assert.equal(new Set(ids).size, 12)
    for (const b of BRIEFS) {
      assert.equal(b.key.mustInclude.length, 3)
      assert.equal(b.key.avoid.length, 1)
      assert.ok(b.key.pageBand.min < b.key.pageBand.max)
    }
  })

  it('reads the specific briefs the way the home guess does', () => {
    const photosyn = BRIEFS.find((b) => b.id === 'spec-photosyn')!
    const intent = inferIntent(photosyn.topic, photosyn.opts)
    assert.equal(intent.purpose, 'teach')
    assert.equal(intent.audience, '初二学生')
    for (const item of photosyn.key.mustInclude) assert.ok(intent.mustInclude.some((p) => p.includes(item)))
    assert.equal(intent.mustInclude.some((p) => /不要|卡尔文/.test(p)), false)
    assert.ok(intent.avoid.includes('卡尔文循环'))

    const pitch = BRIEFS.find((b) => b.id === 'spec-pitch')!
    const pitchIntent = inferIntent(pitch.topic)
    assert.equal(pitchIntent.purpose, 'persuade')
    assert.equal(pitchIntent.audience, '投资人')
    assert.ok(pitchIntent.mustInclude.some((p) => p.includes('商业模式')))
    assert.ok(pitchIntent.mustInclude.some((p) => p.includes('获客成本')))
    assert.ok(pitchIntent.avoid.includes('技术架构'))

    const onboard = BRIEFS.find((b) => b.id === 'en-onboard')!
    const en = inferIntent(onboard.topic)
    assert.equal(en.purpose, 'teach')
    assert.match(en.audience ?? '', /new hires/i)
    assert.ok(en.mustInclude.some((p) => /ownership/i.test(p)))
    assert.ok(en.mustInclude.some((p) => /candor/i.test(p)))
    assert.ok(en.mustInclude.some((p) => /customer trust/i.test(p)))
    assert.ok(en.avoid.some((p) => /stock options/i.test(p)))
  })

  it('leaves the vague pitch as an explanation until someone edits the brief', () => {
    const brief = BRIEFS.find((b) => b.id === 'vague-pitch')!
    const intent = inferIntent(brief.topic)
    assert.equal(intent.purpose, 'explain')
    assert.equal(brief.key.purpose, 'persuade')
    assert.equal(/路演|提案|pitch/i.test(brief.topic), false)
  })

  it('locks a confirmed key in front of the guess', () => {
    const brief = BRIEFS.find((b) => b.id === 'vague-ml')!
    const ready = prepareOptions(brief.topic, {
      intent: {
        purpose: brief.key.purpose,
        audience: brief.key.audience,
        mustInclude: brief.key.mustInclude,
        avoid: brief.key.avoid,
        specificity: 'high',
        gaps: [],
      },
    })
    assert.deepEqual(ready.intent?.mustInclude, brief.key.mustInclude)
    assert.deepEqual(ready.intent?.avoid, brief.key.avoid)
    assert.equal(ready.intent?.audience, brief.key.audience)
  })
})
