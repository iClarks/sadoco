// Prompt-quality regression harness. Generates (or loads) decks for a fixed
// golden set and scores them mechanically, so a DECK_SCHEMA_GUIDE change can
// be judged by deltas instead of vibes.
//
// Modes:
//   node scripts/eval/run-eval.mjs --local          # sample deck + 6 templates, zero API
//   node scripts/eval/run-eval.mjs                  # golden-set generation (needs env key)
//   node scripts/eval/run-eval.mjs --briefs         # 12 frozen briefs, scored on the written key
//   node scripts/eval/run-eval.mjs --briefs --confirm-key
//                                                   # same briefs, but the key is locked as intent
//                                                   # (what happens after the user edits the home brief)
//   node scripts/eval/run-eval.mjs --mock           # scorer self-test on built-in fixtures
//   ... --baseline scripts/eval/results/<run>/scores.json   # print deltas vs a past run
//   ... --only train-comm,report-q2                 # subset
//   ... --no-render                                 # skip the browser overflow pass
//
// Golden and --briefs both call prepareOptions before generateDeckSpec, the
// same function 快速生成 uses. Intent JSON is written next to each deck.
// Anchor rate is reported as a diagnostic and is not a decision metric.
//
// Real-generation env (BYOK, never committed):
//   EVAL_LLM_BASE=https://api.deepseek.com  EVAL_LLM_KEY=sk-...  EVAL_LLM_MODEL=deepseek-chat
//
// The app pipeline itself (client → extractJson → normalizeDeck) runs inside a
// headless browser against the Vite dev server, so the eval measures exactly
// what the product ships. Playwright module/browser paths are resolved from
// the environment (see resolvePlaywright) for sandbox vs laptop portability.

import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { TOPICS } from './topics.mjs'
import { BRIEFS } from './briefs.mjs'
import { scoreDeck, summarize } from './score.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const args = process.argv.slice(2)
const has = (f) => args.includes(f)
const val = (f) => {
  const i = args.indexOf(f)
  return i >= 0 ? args[i + 1] : undefined
}
const MODE = has('--mock') ? 'mock' : has('--local') ? 'local' : 'golden'
const RENDER = !has('--no-render') && MODE !== 'mock'
const ONLY = val('--only')?.split(',').map((s) => s.trim()).filter(Boolean)
const USE_BRIEFS = has('--briefs')
const CONFIRM_KEY = has('--confirm-key')
const SET = USE_BRIEFS ? BRIEFS : TOPICS
const PORT = Number(process.env.EVAL_PORT || 5177)

for (const k of ['HTTP_PROXY','HTTPS_PROXY','http_proxy','https_proxy','ALL_PROXY','all_proxy','NO_PROXY','no_proxy']) delete process.env[k]

/* ------------------------------ fixtures ------------------------------ */
// Scorer self-test: one clean deck, one violation-laden deck. Expected hits
// are asserted so a scorer regression fails loudly.
const GOOD_DECK = {
  title: '好课件', theme: 'aurora',
  slides: [
    { layout: 'cover', title: '好课件', subtitle: '副标题', imageQuery: 'city skyline' },
    { layout: 'section', title: '第一部分', imageQuery: 'forest path' },
    { layout: 'bullets', title: '要点页', imageQuery: 'team meeting room', note: '这一页我们重点看三个结论，第一个结论来自 2024 年的真实数据。', bullets: ['转化率在三个月内提升了 18%', '获客成本下降 12% 且持续走低', '**留存**是下阶段唯一的主战场'] },
    { layout: 'big-number', value: '42%', caption: '来自年报的增速', imageQuery: 'mountain sunrise', note: '这个数字说明市场远没有饱和，我们再看它的构成。' },
    { layout: 'section', title: '第二部分', imageQuery: 'ocean waves' },
    { layout: 'timeline', title: '路线图', imageQuery: 'road horizon', note: '四步走，每一步都有明确的验收标准，大家记住第二步最容易被低估。', steps: [{ label: '调研', text: '两周内完成 30 个访谈' }, { label: '试点', text: '选 2 个城市小规模验证' }, { label: '推广', text: '按 ROI 排序逐城铺开' }] },
    { layout: 'end', title: '谢谢观看', imageQuery: 'starry night sky' },
  ],
}
const BAD_DECK = {
  title: '坏课件', theme: 'aurora',
  slides: [
    { layout: 'bullets', title: '这是一个远远超过二十个字上限的超长页面标题示例文本', bullets: ['短', '效率'], imageQuery: '城市天际线' },
    { layout: 'bullets', title: '页二', bullets: ['提升效率', '加强管理', '优化流程', '赋能业务', '促进增长', '深化改革'], imageQuery: 'city skyline' },
    { layout: 'bullets', title: '页三', bullets: ['**加粗没有闭合的要点', '第二条', '第三条'], imageQuery: 'city skyline' },
    { layout: 'image-text', title: '长文页', body: '这一段说明文字被刻意写得非常非常长，远远超过图文页大约九十个字的容量上限，还在继续写，继续写，塞进更多没有信息量的句子，让它一定超过一百一十个字符的宽容线，再补一句凑数的话让它彻底超标，然后再来一句确保万无一失的凑数长句压轴收尾。' },
  ],
}
const MOCK_EXPECT = [
  ['bad 首页不是 cover', (s) => s.bad.structureIssues.some((x) => x.includes('cover'))],
  ['bad 连续 bullets>2', (s) => s.bad.structureIssues.some((x) => x.includes('连续 bullets'))],
  ['bad 标题超长被抓', (s) => s.bad.capViolations.some((x) => x.includes('标题'))],
  ['bad bullets 超条数被抓', (s) => s.bad.capViolations.some((x) => x.includes('bullets 条数'))],
  ['bad body 超长被抓', (s) => s.bad.capViolations.some((x) => x.includes('body 长度'))],
  ['bad 非英文 imageQuery 被抓', (s) => s.bad.nonEnglishQuery >= 1],
  ['bad 重复 imageQuery 被抓', (s) => s.bad.dupQueries >= 1],
  ['bad 不配平的 ** 被抓', (s) => s.bad.unbalancedBold >= 1],
  ['bad 具体性低于 good', (s) => s.bad.anchorRate < s.good.anchorRate],
  ['good 结构零问题', (s) => s.good.structureIssues.length === 0],
  ['good 容量零违规', (s) => s.good.capViolationCount === 0],
  ['good 讲稿覆盖率=1', (s) => s.good.noteCoverage === 1],
  ['good 必讲全中', (s) => s.good.mustIncludeRate === 1 && s.good.mustIncludeMisses.length === 0],
  ['good 排除零违规', (s) => s.good.avoidViolations === 0],
  ['bad 必讲未中且排除被写进正文', (s) => s.bad.mustIncludeRate === 0 && s.bad.avoidViolations >= 1],
  ['40 字要点不再算超长', (s) => !s.longBullet.capViolations.some((x) => x.includes('bullet 长度'))],
  ['49 字要点仍算超长', (s) => s.tooLongBullet.capViolations.some((x) => x.includes('bullet 长度'))],
  ['teach 没练习记用途不符', (s) => s.teach.purposeMismatch === true && s.teach.purposeNotes.some((x) => x.includes('练习'))],
  ['report 以定义为首章记用途不符', (s) => s.report.purposeMismatch === true],
  ['persuade 没有请求记用途不符', (s) => s.persuade.purposeMismatch === true],
  ['explain 不做用途启发式', (s) => s.explain.purposeMismatch === null],
]

/* --------------------------- infra helpers ---------------------------- */
async function resolvePlaywright() {
  const candidates = [process.env.PLAYWRIGHT_MODULE, 'playwright', '/opt/node22/lib/node_modules/playwright/index.js'].filter(Boolean)
  for (const c of candidates) {
    try { return (await import(c)).default ?? (await import(c)) } catch { /* next */ }
  }
  throw new Error('playwright 不可用：npm i -D playwright 或设 PLAYWRIGHT_MODULE 指向其入口')
}

function chromiumPath() {
  return process.env.PW_CHROME || '/opt/pw-browsers/chromium-1194/chrome-linux/chrome'
}

async function withServer(fn) {
  // Reuse an already-running dev server on the port, else spawn one.
  const url = `http://localhost:${PORT}`
  const up = await fetch(url).then((r) => r.ok).catch(() => false)
  let child = null
  if (!up) {
    child = spawn('npx', ['vite', '--port', String(PORT), '--strictPort'], { cwd: ROOT, stdio: 'ignore', detached: false })
    const deadline = Date.now() + 30000
    while (Date.now() < deadline) {
      if (await fetch(url).then((r) => r.ok).catch(() => false)) break
      await new Promise((r) => setTimeout(r, 400))
    }
  }
  try {
    return await fn(url)
  } finally {
    child?.kill()
  }
}

/* ----------------------- deck acquisition (browser) -------------------- */
async function collectDecks(page, base) {
  if (MODE === 'local') {
    await page.goto(base + '/#/', { waitUntil: 'networkidle' })
    const decks = await page.evaluate(async () => {
      const { getSampleDeck } = await import('/src/sample.ts')
      const { TEMPLATES, instantiateTemplate } = await import('/src/templates.ts')
      const out = { sample: getSampleDeck() }
      for (const t of TEMPLATES) out[`tpl-${t.slug}`] = instantiateTemplate(t, `eval-${t.slug}`)
      return JSON.parse(JSON.stringify(out))
    })
    return { decks, intents: {} }
  }
  // golden: real generation through the app's own quick pipeline.
  const cfg = {
    base: process.env.EVAL_LLM_BASE || 'https://api.deepseek.com',
    key: process.env.EVAL_LLM_KEY || '',
    model: process.env.EVAL_LLM_MODEL || 'deepseek-chat',
  }
  if (!cfg.key) throw new Error('golden 模式需要 EVAL_LLM_KEY（以及可选 EVAL_LLM_BASE / EVAL_LLM_MODEL）')
  await page.goto(base + '/#/', { waitUntil: 'networkidle' })
  await page.evaluate((c) => {
    localStorage.setItem('ppt2html.settings.v1', JSON.stringify({
      provider: 'openai',
      anthropic: { baseUrl: 'https://api.anthropic.com', apiKey: '', model: 'claude-opus-5-5' },
      openai: { baseUrl: c.base, apiKey: c.key, model: c.model },
      thinking: false,
      images: { enabled: false, mode: 'abstract', abstractStyle: 'auto', unsplashKey: '', pexelsKey: '', pixabayKey: '' },
    }))
  }, cfg)
  const topics = SET.filter((t) => !ONLY || ONLY.includes(t.id))
  const decks = {}
  const intents = {}
  for (const t of topics) {
    process.stdout.write(`  生成 ${t.id} … `)
    try {
      const got = await page.evaluate(async ({ topic, opts, key, confirmKey }) => {
        const { generateDeckSpec } = await import('/src/llm/client.ts')
        const { loadSettings } = await import('/src/llm/settings.ts')
        const { normalizeDeck } = await import('/src/render/normalize.ts')
        const { prepareOptions } = await import('/src/llm/intent.ts')
        // Same entry as 快速生成: prepareOptions attaches the brief before the one call.
        let next = { ...(opts ?? {}), quick: true }
        if (confirmKey && key) {
          next = {
            ...next,
            audience: key.audience,
            intent: {
              purpose: key.purpose,
              audience: key.audience,
              outcome: key.outcome,
              mustInclude: key.mustInclude ?? [],
              avoid: key.avoid ?? [],
              specificity: 'high',
              gaps: [],
            },
          }
        }
        const prepared = prepareOptions(topic, next)
        const spec = await generateDeckSpec(topic, prepared, loadSettings())
        const deck = normalizeDeck(spec, { prompt: topic })
        return JSON.parse(JSON.stringify({ deck, intent: prepared.intent ?? null }))
      }, { topic: t.topic, opts: t.opts ?? {}, key: t.key ?? null, confirmKey: CONFIRM_KEY })
      decks[t.id] = got.deck
      intents[t.id] = got.intent
      console.log(`${got.deck.slides.length} 页`)
    } catch (e) {
      console.log(`失败：${String(e).slice(0, 160)}`)
    }
  }
  return { decks, intents }
}

/* ---------------------- overflow render pass (browser) ----------------- */
// Renders every page at the logical 1280×720 canvas and runs the app's own
// fitSlide: pages that needed shrinking are real overflow pressure the
// capacity limits failed to prevent.
async function renderPass(page, decks) {
  return page.evaluate(async (all) => {
    const { renderSlideInner } = await import('/src/render/layouts.ts')
    const { fitSlide } = await import('/src/render/fit.ts')
    await import('/src/render/preview.ts') // side effect: themes.css + slides.css
    await document.fonts.ready
    const host = document.createElement('div')
    host.style.cssText = 'position:fixed;left:-99999px;top:0;'
    document.body.appendChild(host)
    const out = {}
    for (const [id, deck] of Object.entries(all)) {
      let shrunk = 0
      let floored = 0
      for (const slide of deck.slides) {
        host.innerHTML = `<div class="player theme-${deck.theme}" style="width:1280px;height:720px;position:relative">` +
          `<div class="reveal deck"><div class="slides" style="width:1280px;height:720px">` +
          `<section class="deck-slide" style="position:absolute;inset:0;display:block;width:1280px;height:720px">${renderSlideInner(slide)}</section>` +
          `</div></div></div>`
        const sec = host.querySelector('section')
        fitSlide(sec)
        const tf = sec.querySelector('.s')?.style.transform ?? ''
        const m = /scale\(([\d.]+)\)/.exec(tf)
        if (m) {
          shrunk++
          if (Number(m[1]) <= 0.41) floored++
        }
      }
      out[id] = { pagesShrunk: shrunk, pagesAtFloor: floored, pages: deck.slides.length }
    }
    host.remove()
    return out
  }, decks)
}

/* ------------------------------- report -------------------------------- */
function fmt(v) {
  return v === null || v === undefined ? '—' : v
}

function buildReport(meta, scored, summary, renderStats, baseline) {
  const L = []
  const setNote = meta.briefs ? ' · 冻结 brief 集' : ''
  const confirmNote = meta.confirmKey ? ' · 已确认 brief' : ''
  L.push(`# 课件质量评测报告`, '', `- 模式：${meta.mode}${setNote}${confirmNote}${meta.model ? ` · 模型：${meta.model}` : ''}`, `- 时间：${meta.at}`, `- 课件数：${summary.decks}`, '')
  L.push('决策指标看必讲命中、排除违规、用途不符，以及容量/结构这两道回归护栏。锚点率只作诊断，不作为优化目标。', '')
  L.push('## 总览', '', '| 指标 | 值 |', '|---|---|')
  const S = [
    ['平均页数', summary.meanPages, 'meanPages'],
    ['结构问题总数', summary.structureIssueTotal, 'structureIssueTotal'],
    ['容量违规总数', summary.capViolationTotal, 'capViolationTotal'],
    ['必讲命中率(均值)', fmt(summary.meanMustIncludeRate), 'meanMustIncludeRate'],
    ['排除违规总数', summary.avoidViolationTotal, 'avoidViolationTotal'],
    ['用途不符课件数', summary.purposeMismatchTotal, 'purposeMismatchTotal'],
    ['观点句率-代理(均值)', summary.meanSentenceBulletRate, 'meanSentenceBulletRate'],
    ['版式多样性(均值)', summary.meanDistinctLayouts, 'meanDistinctLayouts'],
    ['bullets 页占比(均值)', summary.meanBulletsShare, 'meanBulletsShare'],
    ['缺 imageQuery 总数', summary.missingQueryTotal, 'missingQueryTotal'],
    ['重复 imageQuery 总数', summary.dupQueryTotal, 'dupQueryTotal'],
    ['讲稿覆盖率(均值)', summary.meanNoteCoverage, 'meanNoteCoverage'],
    ['不配平 ** 总数', summary.unbalancedBoldTotal, 'unbalancedBoldTotal'],
    ['语言错配总数', summary.langMismatchTotal, 'langMismatchTotal'],
  ]
  for (const [k, v] of S) L.push(`| ${k} | ${v} |`)
  L.push('', '## 诊断（不作为取舍）', '', '| 指标 | 值 |', '|---|---|', `| 锚点率(均值) | ${summary.meanAnchorRate} |`)
  if (renderStats) {
    const shrunk = Object.values(renderStats).reduce((a, r) => a + r.pagesShrunk, 0)
    const floor = Object.values(renderStats).reduce((a, r) => a + r.pagesAtFloor, 0)
    const total = Object.values(renderStats).reduce((a, r) => a + r.pages, 0)
    L.push(`| 实测需缩放页 | ${shrunk}/${total} |`, `| 缩到 0.4 下限页 | ${floor} |`)
  }
  if (baseline) {
    L.push('', '## 对比基线', '', '| 指标 | 基线 | 本次 | Δ |', '|---|---|---|---|')
    for (const [k, v, key] of S) {
      const b = baseline.summary?.[key]
      if (b === undefined || b === null || v === '—') continue
      const d = +(v - b).toFixed(2)
      L.push(`| ${k} | ${b} | ${v} | ${d > 0 ? '+' : ''}${d} |`)
    }
    const bAnchor = baseline.summary?.meanAnchorRate
    if (bAnchor !== undefined) {
      const d = +(summary.meanAnchorRate - bAnchor).toFixed(2)
      L.push(`| 锚点率(诊断) | ${bAnchor} | ${summary.meanAnchorRate} | ${d > 0 ? '+' : ''}${d} |`)
    }
  }
  L.push('', '## 逐课件', '', '| 课件 | 页数 | 结构 | 容量 | 必讲命中 | 排除违规 | 用途 | 锚点(诊断) | 观点句率 | 讲稿 |' + (renderStats ? ' 需缩放 |' : ''), '|---|---|---|---|---|---|---|---|---|---|' + (renderStats ? '---|' : ''))
  for (const [id, r] of Object.entries(scored)) {
    const hit = r.mustIncludeRate === null || r.mustIncludeRate === undefined ? '—' : `${r.mustIncludeHits}/${r.mustIncludeTotal}`
    const avoid = r.avoidViolations === null || r.avoidViolations === undefined ? '—' : r.avoidViolations
    const purpose = r.purposeMismatch === null || r.purposeMismatch === undefined ? '—' : r.purposeMismatch ? '不符' : '✓'
    L.push(`| ${id} | ${r.pages} | ${r.structureIssues.length ? '⚠' + r.structureIssues.length : '✓'} | ${r.capViolationCount} | ${hit} | ${avoid} | ${purpose} | ${r.anchorRate} | ${r.sentenceBulletRate} | ${r.noteCoverage} |` + (renderStats ? ` ${renderStats[id]?.pagesShrunk ?? '-'}/${r.pages} |` : ''))
  }
  const issues = Object.entries(scored).flatMap(([id, r]) => [
    ...r.structureIssues.map((x) => `- ${id}: ${x}`),
    ...r.capViolations.map((x) => `- ${id}: ${x}`),
    ...(r.mustIncludeMisses ?? []).map((x) => `- ${id}: 必讲未中「${x}」`),
    ...(r.avoidHits ?? []).map((x) => `- ${id}: 排除项被写进课件「${x}」`),
    ...(r.purposeNotes ?? []).map((x) => `- ${id}: ${x}`),
  ])
  if (issues.length) L.push('', '## 违规明细', '', ...issues)
  return L.join('\n')
}

/* --------------------------------- main -------------------------------- */
async function main() {
  const at = new Date().toISOString()
  if (MODE === 'mock') {
    // The good fixture is a deliberate 7-pager — score it against its own
    // target so the 8~14 default-range rule doesn't flag the fixture itself.
    const bulletsOf = (n) => {
      const line = '观'.repeat(n)
      return {
        title: '长度',
        slides: [
          { layout: 'cover', title: '长度' },
          { layout: 'bullets', title: '要点页', bullets: [line, line, line], note: '这一页把判断句写完整，用来核对字数上限有没有把句子砍成标签。' },
          { layout: 'end', title: '结束' },
        ],
      }
    }
    const teach = {
      title: '课',
      slides: [
        { layout: 'cover', title: '课' },
        { layout: 'section', title: '原理' },
        { layout: 'bullets', title: '机制', bullets: ['叶绿体把光能转成化学能', '过程分两步发生', '氧气是副产品'], note: '先问学生看见了什么，再讲叶绿体在哪里工作，最后让他们复述副产品是什么。' },
        { layout: 'end', title: '结束' },
      ],
    }
    const report = {
      title: '增长',
      slides: [
        { layout: 'cover', title: '增长' },
        { layout: 'section', title: '什么是增长' },
        { layout: 'bullets', title: '定义', bullets: ['增长是用户变多', '也可以是收入变多', '两者不要混为一谈'], note: '这一页只是把定义说清楚，结论放到后面再讲，先对齐词。' },
        { layout: 'end', title: '结束' },
      ],
    }
    const pitch = {
      title: '方案',
      slides: [
        { layout: 'cover', title: '方案' },
        { layout: 'bullets', title: '替换报表', bullets: ['自建报表维护成本高', 'SaaS 按月开通', '数据仍留在客户这边'], note: '先讲对方现在的麻烦，再讲方案本身，证据用他们自己的维护成本。' },
        { layout: 'end', title: '结束' },
      ],
    }
    const scored = {
      good: scoreDeck(GOOD_DECK, { expectPages: 7, mustInclude: ['18%', '留存'], avoid: ['量子'] }),
      bad: scoreDeck(BAD_DECK, { mustInclude: ['不存在的必讲点'], avoid: ['效率'] }),
      longBullet: scoreDeck(bulletsOf(40)),
      tooLongBullet: scoreDeck(bulletsOf(49)),
      teach: scoreDeck(teach, { purpose: 'teach' }),
      report: scoreDeck(report, { purpose: 'report' }),
      persuade: scoreDeck(pitch, { purpose: 'persuade' }),
      explain: scoreDeck(GOOD_DECK, { expectPages: 7, purpose: 'explain' }),
    }
    let fail = 0
    for (const [name, check] of MOCK_EXPECT) {
      const okk = check(scored)
      console.log(`  ${okk ? '✓' : '✗'} ${name}`)
      if (!okk) fail++
    }
    console.log(`\nmock 自测：${MOCK_EXPECT.length - fail}/${MOCK_EXPECT.length} 通过`)
    process.exit(fail ? 1 : 0)
  }

  const pw = await resolvePlaywright()
  const decks = {}
  const intents = {}
  let renderStats = null
  await withServer(async (base) => {
    const browser = await pw.chromium.launch({ executablePath: chromiumPath(), args: ['--no-proxy-server'] })
    const page = await (await browser.newContext()).newPage()
    const got = await collectDecks(page, base)
    Object.assign(decks, got.decks)
    Object.assign(intents, got.intents)
    if (RENDER && Object.keys(decks).length) renderStats = await renderPass(page, decks)
    await browser.close()
  })

  const metaById = Object.fromEntries(SET.map((t) => [t.id, t]))
  const scored = Object.fromEntries(Object.entries(decks).map(([id, d]) => {
    const meta = metaById[id]
    const key = meta?.key
    const inferred = intents[id]
    const useKey = !!(key && (key.mustInclude?.length || key.avoid?.length || key.purpose))
    return [id, scoreDeck(d, {
      expectPages: meta?.opts?.slideCount,
      pageBand: useKey ? key.pageBand : undefined,
      mustInclude: useKey ? key.mustInclude : inferred?.mustInclude,
      avoid: useKey ? key.avoid : inferred?.avoid,
      purpose: useKey ? key.purpose : inferred?.purpose,
      briefSource: useKey ? (CONFIRM_KEY ? 'confirmed-key' : 'key') : inferred ? 'inferred' : undefined,
    })]
  }))
  const summary = summarize(scored)
  const baselinePath = val('--baseline')
  const baseline = baselinePath && existsSync(baselinePath) ? JSON.parse(readFileSync(baselinePath, 'utf8')) : null
  const meta = {
    mode: MODE,
    at,
    briefs: USE_BRIEFS || undefined,
    confirmKey: CONFIRM_KEY || undefined,
    model: MODE === 'golden' ? (process.env.EVAL_LLM_MODEL || 'deepseek-chat') : undefined,
  }

  const dir = path.join(ROOT, 'scripts/eval/results', `${at.replace(/[:.]/g, '-')}-${MODE}${USE_BRIEFS ? '-briefs' : ''}`)
  mkdirSync(path.join(dir, 'decks'), { recursive: true })
  for (const [id, d] of Object.entries(decks)) {
    writeFileSync(path.join(dir, 'decks', `${id}.json`), JSON.stringify(d, null, 2))
    if (intents[id]) writeFileSync(path.join(dir, 'decks', `${id}.intent.json`), JSON.stringify(intents[id], null, 2))
  }
  writeFileSync(path.join(dir, 'scores.json'), JSON.stringify({ meta, summary, scored, renderStats, intents }, null, 2))
  const report = buildReport(meta, scored, summary, renderStats, baseline)
  writeFileSync(path.join(dir, 'report.md'), report)
  console.log(report)
  console.log(`\n结果目录：${path.relative(ROOT, dir)}`)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
