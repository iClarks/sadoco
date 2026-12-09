import { icons } from '../lib/icons'
import { navigate } from '../router'
import { listDecks } from '../store/db'
import { mountThumb } from '../render/preview'
import { formatDate } from '../lib/dom'
import { escapeHtml } from '../lib/markdown'
import { startGuidedGeneration } from './guided'
import { startPageOutline } from './outline'
import { quickGenerateAndPlay } from './generating'
import { inferIntent, intentFromEditor } from '../llm/intent'
import { loadDraft, clearDraft } from '../lib/draft'
import { loadPendingGen, savePendingGen } from '../lib/pendingGen'
import { durationOptions, slidesForMinutes } from '../lib/duration'
import { getLang, t } from '../i18n'
import { DECKS_CHANGED } from '../account/session'
import { toast } from '../lib/toast'
import type { DeckIntent, DeckPurpose, GenerateOptions, ThemeName } from '../types'

/** Minimal Web Speech API surface (not in lib.dom; prefixed on Chrome/Safari). */
interface SpeechRecLike {
  lang: string
  interimResults: boolean
  maxAlternatives: number
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null
  onend: (() => void) | null
  onerror: ((e: { error?: string }) => void) | null
  start(): void
  stop(): void
}

const EXAMPLE_POOL_ZH = [
  '用一节课讲清楚什么是机器学习',
  '如何培养孩子的阅读习惯',
  '给新员工介绍公司的核心价值观',
  '三分钟看懂碳中和',
  '宋词的美学世界',
  '给团队做一次高效沟通培训',
  '从零开始理解区块链',
  '健康饮食的科学原理',
  '如何做一次打动人心的演讲',
  '中国茶文化入门',
  '给孩子讲讲太阳系',
  '产品经理的需求分析方法',
  '一文读懂个人所得税',
  '职场新人的时间管理',
  '人工智能的发展简史',
  '如何科学地进行力量训练',
  '古希腊哲学的三位巨匠',
  '带你认识常见的心理学效应',
  '公司财报怎么看',
  '给设计师讲讲色彩搭配',
]
const EXAMPLE_POOL_EN = [
  'Explain what machine learning is in one lesson',
  'How to build a reading habit in kids',
  'Onboard new hires to our core values',
  'Understand carbon neutrality in three minutes',
  'An intro to the aesthetics of Song poetry',
  'Run a workshop on effective team communication',
  'Understand blockchain from scratch',
  'The science of healthy eating',
  'How to give a talk that moves people',
  'An introduction to Chinese tea culture',
  'Explain the solar system to kids',
  "A product manager's guide to requirements analysis",
  'Personal income tax, explained simply',
  'Time management for new professionals',
  'A brief history of artificial intelligence',
  'How to train strength the scientific way',
  'Three giants of ancient Greek philosophy',
  'Common psychological effects, explained',
  'How to read a company financial report',
  'A designer’s primer on color pairing',
]
const EXAMPLE_BATCH = 5

function sampleExamples(n: number): string[] {
  const copy = [...(getLang() === 'en' ? EXAMPLE_POOL_EN : EXAMPLE_POOL_ZH)]
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[copy[i], copy[j]] = [copy[j], copy[i]]
  }
  return copy.slice(0, n)
}

const THEME_OPTIONS: Array<{ value: '' | ThemeName; key: string }> = [
  { value: '', key: 'home.theme.auto' },
  { value: 'aurora', key: 'home.theme.aurora' },
  { value: 'ink', key: 'home.theme.ink' },
  { value: 'sunrise', key: 'home.theme.sunrise' },
  { value: 'forest', key: 'home.theme.forest' },
  { value: 'noir', key: 'home.theme.noir' },
  { value: 'sand', key: 'home.theme.sand' },
  { value: 'rose', key: 'home.theme.rose' },
]

const PURPOSE_OPTIONS: Array<{ value: DeckPurpose; key: string }> = [
  { value: 'teach', key: 'purpose.teach' },
  { value: 'explain', key: 'purpose.explain' },
  { value: 'persuade', key: 'purpose.persuade' },
  { value: 'report', key: 'purpose.report' },
  { value: 'story', key: 'purpose.story' },
]

const TONE_OPTIONS: Array<{ value: string; key: string }> = [
  { value: '', key: 'tone.auto' },
  { value: '专业严谨', key: 'tone.pro' },
  { value: '轻松活泼', key: 'tone.lively' },
  { value: '学术深入', key: 'tone.academic' },
  { value: '极简克制', key: 'tone.minimal' },
]

export function renderHome(view: HTMLElement): () => void {
  const thumbCleanups: Array<() => void> = []

  view.innerHTML = `
    <div class="hero">
      <div class="hero__kicker">${icons.sparkles} ${t('home.kicker')}</div>
      <p class="hero__motto">${t('home.motto')}</p>
      <h1>${t('home.titlePre')}<span class="grad">${t('home.titleHi')}</span></h1>
      <p>${t('home.subtitle')}</p>
    </div>

    <div class="composer card">
      <div class="composer__inputwrap">
        <textarea class="composer__input" data-topic
          placeholder="${escapeHtml(t('home.placeholder'))}"></textarea>
        <div class="composer__inputtools">
          <button class="btn btn--ghost btn--sm" data-voice hidden type="button" aria-label="${escapeHtml(t('home.voice'))}" title="${escapeHtml(t('home.voice'))}">${icons.mic}</button>
          <button class="btn btn--ghost btn--sm" data-paste hidden type="button" aria-label="${escapeHtml(t('home.paste'))}" title="${escapeHtml(t('home.paste'))}">${icons.clipboard}</button>
        </div>
      </div>
      <details class="composer__material" data-material-box>
        <summary>${icons.note} ${t('home.materialSummary')}</summary>
        <textarea class="composer__input composer__material-input" data-material rows="5" maxlength="8000"
          placeholder="${escapeHtml(t('home.materialPlaceholder'))}"></textarea>
        <div class="composer__material-row">
          <button class="btn btn--ghost btn--sm" data-material-file>${icons.upload} ${t('home.materialUpload')}</button>
          <input type="file" data-material-input accept=".txt,.md,.markdown,.pdf,.docx" hidden>
          <p class="composer__material-hint">${t('home.materialHint')}</p>
        </div>
      </details>
      <details class="composer__brief" data-brief-details>
        <summary>
          <span class="composer__brief-kicker">${t('home.briefLegend')}</span>
          <span class="composer__brief-summary" data-brief-summary></span>
        </summary>
        <div class="composer__brief-row">
          <p class="composer__brief-hint">${t('home.briefHint')}</p>
          <button type="button" class="btn btn--ghost btn--sm" data-brief-reset>${t('home.briefReset')}</button>
        </div>
        <div class="intent-fields composer__brief-fields">
          <label for="brief-purpose"><span>${t('struct.purposeLabel')}</span>
            <select class="select" id="brief-purpose" data-brief-purpose>
              ${PURPOSE_OPTIONS.map((o) => `<option value="${o.value}">${escapeHtml(t(o.key))}</option>`).join('')}
            </select>
          </label>
          <label for="brief-audience"><span>${t('struct.audienceLabel')}</span>
            <input class="input" id="brief-audience" data-brief-audience autocomplete="off" placeholder="${escapeHtml(t('struct.audiencePh'))}">
          </label>
          <label for="brief-must"><span>${t('struct.mustLabel')}</span>
            <input class="input" id="brief-must" data-brief-must autocomplete="off" placeholder="${escapeHtml(t('struct.mustPh'))}">
          </label>
          <label for="brief-avoid"><span>${t('home.avoidLabel')}</span>
            <input class="input" id="brief-avoid" data-brief-avoid autocomplete="off" placeholder="${escapeHtml(t('home.avoidPh'))}">
          </label>
        </div>
      </details>
      <div class="composer__controls">
        <div class="composer__actions">
          <button class="btn btn--primary" data-quick title="${escapeHtml(t('home.quickHint'))}">${icons.sparkles} ${t('home.quick')}</button>
        </div>
        <div class="composer__options">
          <label class="field"><span>${t('home.field.theme')}</span>
            <select class="select" data-theme>
              ${THEME_OPTIONS.map((o) => `<option value="${o.value}">${escapeHtml(t(o.key))}</option>`).join('')}
            </select>
          </label>
          <label class="field"><span>${t('home.field.duration')}</span>
            <select class="select" data-duration>
              ${durationOptions().map((o) => `<option value="${o.value}">${escapeHtml(o.label)}</option>`).join('')}
            </select>
          </label>
          <label class="field"><span>${t('home.field.tone')}</span>
            <select class="select" data-tone>
              ${TONE_OPTIONS.map((o) => `<option value="${escapeHtml(o.value)}">${escapeHtml(t(o.key))}</option>`).join('')}
            </select>
          </label>
        </div>
      </div>
      <div class="composer__secondary">
        <button class="btn btn--ghost btn--sm" type="button" data-sample>${icons.play} ${t('home.sample')}</button>
        <button class="btn btn--ghost btn--sm" type="button" data-templates title="${escapeHtml(t('home.templatesHint'))}">${icons.library} ${t('home.templates')}</button>
        <button class="btn btn--ghost btn--sm" type="button" data-generate title="${escapeHtml(t('home.customHint'))}">${icons.settings} ${t('home.custom')}</button>
      </div>
    </div>

    <div class="examples">
      <div class="examples__head">
        <span class="examples__label">${t('home.examplesLabel')}</span>
        <button class="btn btn--ghost btn--sm" data-shuffle>${icons.refresh} ${t('home.shuffle')}</button>
      </div>
      <div class="chips" data-examples></div>
    </div>

    <div data-recent></div>
  `

  const topicEl = view.querySelector<HTMLTextAreaElement>('[data-topic]')!
  const materialEl = view.querySelector<HTMLTextAreaElement>('[data-material]')!
  const materialBox = view.querySelector<HTMLDetailsElement>('[data-material-box]')!
  const themeEl = view.querySelector<HTMLSelectElement>('[data-theme]')!
  const durationEl = view.querySelector<HTMLSelectElement>('[data-duration]')!
  const toneEl = view.querySelector<HTMLSelectElement>('[data-tone]')!
  const briefDetails = view.querySelector<HTMLDetailsElement>('[data-brief-details]')!
  const briefSummaryEl = view.querySelector<HTMLElement>('[data-brief-summary]')!
  const briefPurposeEl = view.querySelector<HTMLSelectElement>('[data-brief-purpose]')!
  const briefAudienceEl = view.querySelector<HTMLInputElement>('[data-brief-audience]')!
  const briefMustEl = view.querySelector<HTMLInputElement>('[data-brief-must]')!
  const briefAvoidEl = view.querySelector<HTMLInputElement>('[data-brief-avoid]')!
  // The brief stays collapsed at every width so the topic field and the
  // primary button remain on the first screen. An empty topic hides it.
  const placeBrief = () => {
    const hasTopic = topicEl.value.trim().length > 0
    briefDetails.hidden = !hasTopic
    if (!hasTopic) briefDetails.open = false
  }
  // Dirty means "don't overwrite the fields while the user is editing them".
  // A value that still matches inferIntent is not locked, so one-click quick
  // and step-by-step keep today's behavior when the guess is ignored.
  let briefDirty = false

  const listSep = () => (getLang() === 'en' ? ', ' : '、')
  const splitList = (raw: string): string[] =>
    raw
      .split(/[、,，;；]/)
      .map((s) => s.trim())
      .filter(Boolean)

  const purposeName = (purpose: string) => {
    const key = PURPOSE_OPTIONS.find((o) => o.value === purpose)?.key ?? 'purpose.explain'
    return t(key)
  }

  const writeSummary = () => {
    const purpose = purposeName(briefPurposeEl.value)
    const who = briefAudienceEl.value.trim() || t('home.briefNoAudience')
    const must = splitList(briefMustEl.value).join(listSep()) || t('home.briefNoMust')
    const avoid = splitList(briefAvoidEl.value)
    const tail = avoid.length ? `${t('home.avoidLabel')} ${avoid.join(listSep())}` : ''
    briefSummaryEl.textContent = [purpose, who, must, tail].filter(Boolean).join(' · ')
  }

  const paintBrief = (intent: DeckIntent) => {
    briefPurposeEl.value = intent.purpose
    briefAudienceEl.value = intent.audience ?? ''
    briefMustEl.value = intent.mustInclude.join(listSep())
    briefAvoidEl.value = intent.avoid.join(listSep())
    writeSummary()
  }

  const guessedIntent = (): DeckIntent | undefined => {
    const topic = topicEl.value.trim()
    if (!topic) return undefined
    const minutes = durationEl.value ? Number(durationEl.value) : undefined
    return inferIntent(topic, {
      material: materialEl.value.trim() || undefined,
      durationMinutes: minutes,
    })
  }

  const syncBriefFromTopic = () => {
    if (briefDirty) return
    paintBrief(
      guessedIntent() ?? { purpose: 'explain', mustInclude: [], avoid: [], specificity: 'low', gaps: [] },
    )
  }

  const briefDiverges = (): boolean => {
    const guessed = guessedIntent()
    const sep = '\u0001'
    const current = {
      purpose: briefPurposeEl.value,
      audience: briefAudienceEl.value.trim(),
      must: splitList(briefMustEl.value).join(sep),
      avoid: splitList(briefAvoidEl.value).join(sep),
    }
    if (!guessed) {
      return current.purpose !== 'explain' || !!current.audience || !!current.must || !!current.avoid
    }
    return (
      current.purpose !== guessed.purpose ||
      current.audience !== (guessed.audience ?? '') ||
      current.must !== guessed.mustInclude.join(sep) ||
      current.avoid !== guessed.avoid.join(sep)
    )
  }

  // Unfinished outline-wizard draft → offer to resume where the user left off.
  const draft = loadDraft()
  if (draft) {
    const note = document.createElement('div')
    note.className = 'draft-note card'
    note.innerHTML = `
      <div class="draft-note__text">
        <b>${t('home.draftTitle')}</b>
        <span>${escapeHtml(draft.structure.title || draft.topic)}</span>
      </div>
      <div class="draft-note__actions">
        <button class="btn btn--primary btn--sm" data-draft-resume>${t('home.draftResume')}</button>
        <button class="btn btn--ghost btn--sm" data-draft-discard>${t('home.draftDiscard')}</button>
      </div>`
    view.querySelector('.hero')!.after(note)
    note.querySelector('[data-draft-resume]')!.addEventListener('click', () => {
      startPageOutline(draft.topic, draft.opts, draft.structure, {
        results: draft.results,
        step: draft.step,
      })
    })
    note.querySelector('[data-draft-discard]')!.addEventListener('click', () => {
      clearDraft()
      note.remove()
    })
  }

  const collectOptions = (): GenerateOptions => {
    const minutes = durationEl.value ? Number(durationEl.value) : undefined
    const base: GenerateOptions = {
      theme: (themeEl.value || undefined) as ThemeName | undefined,
      durationMinutes: minutes,
      slideCount: minutes ? slidesForMinutes(minutes) : undefined,
      tone: toneEl.value || undefined,
      material: materialEl.value.trim() || undefined,
    }
    if (!briefDiverges()) return base
    return {
      ...base,
      audience: briefAudienceEl.value.trim() || undefined,
      intent: intentFromEditor(guessedIntent(), {
        purpose: briefPurposeEl.value as DeckPurpose,
        audience: briefAudienceEl.value.trim(),
        mustInclude: splitList(briefMustEl.value),
        avoid: splitList(briefAvoidEl.value),
      }),
    }
  }

  const rememberPending = () => {
    const pending = loadPendingGen()
    if (!pending) return
    const topic = topicEl.value.trim()
    if (!topic) return
    savePendingGen({ mode: pending.mode, topic, opts: collectOptions() })
  }

  const pendingOnArrival = loadPendingGen()
  if (pendingOnArrival) {
    topicEl.value = pendingOnArrival.topic
    const o = pendingOnArrival.opts
    if (o.material) {
      materialEl.value = o.material
      materialBox.open = true
    }
    if (o.theme && [...themeEl.options].some((opt) => opt.value === o.theme)) themeEl.value = o.theme
    if (o.tone && [...toneEl.options].some((opt) => opt.value === o.tone)) toneEl.value = o.tone
    if (o.durationMinutes) {
      const v = String(o.durationMinutes)
      if ([...durationEl.options].some((opt) => opt.value === v)) durationEl.value = v
    }
  }

  topicEl.addEventListener('input', () => {
    placeBrief()
    syncBriefFromTopic()
    rememberPending()
  })
  materialEl.addEventListener('input', () => {
    syncBriefFromTopic()
    rememberPending()
  })
  for (const el of [briefPurposeEl, briefAudienceEl, briefMustEl, briefAvoidEl]) {
    const mark = () => {
      briefDirty = true
      writeSummary()
      rememberPending()
    }
    el.addEventListener('input', mark)
    el.addEventListener('change', mark)
  }
  for (const el of [themeEl, durationEl, toneEl]) el.addEventListener('change', rememberPending)
  placeBrief()
  view.querySelector('[data-brief-reset]')!.addEventListener('click', () => {
    briefDirty = false
    syncBriefFromTopic()
    rememberPending()
  })
  syncBriefFromTopic()
  if (pendingOnArrival?.opts.intent || pendingOnArrival?.opts.audience) {
    if (pendingOnArrival.opts.intent) paintBrief(pendingOnArrival.opts.intent)
    else if (pendingOnArrival.opts.audience) {
      briefAudienceEl.value = pendingOnArrival.opts.audience
      writeSummary()
    }
    if (briefDiverges()) briefDirty = true
  }

  const submit = () => startGuidedGeneration(topicEl.value, collectOptions())
  const quick = () => quickGenerateAndPlay(topicEl.value, collectOptions())

  view.querySelector('[data-generate]')!.addEventListener('click', submit)
  view.querySelector('[data-quick]')!.addEventListener('click', quick)
  view.querySelector('[data-sample]')!.addEventListener('click', () => navigate('#/play/sample'))
  view.querySelector('[data-templates]')!.addEventListener('click', () => navigate('#/templates'))
  topicEl.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') quick()
  })
  const examplesEl = view.querySelector<HTMLElement>('[data-examples]')!
  const renderChips = () => {
    examplesEl.innerHTML = sampleExamples(EXAMPLE_BATCH)
      .map((e) => `<button class="chip" data-example="${escapeHtml(e)}">${escapeHtml(e)}</button>`)
      .join('')
  }
  renderChips()
  examplesEl.addEventListener('click', (e) => {
    const chip = (e.target as HTMLElement).closest<HTMLElement>('[data-example]')
    if (!chip) return
    topicEl.value = chip.dataset.example ?? ''
    briefDirty = false
    placeBrief()
    syncBriefFromTopic()
    rememberPending()
    topicEl.focus()
  })
  view.querySelector('[data-shuffle]')!.addEventListener('click', renderChips)

  // Voice input — typing is the biggest friction on phones; speaking the topic
  // beats it. Hidden when the (prefixed) Web Speech API is absent.
  const w = window as unknown as Record<string, unknown>
  const SR = (w.SpeechRecognition ?? w.webkitSpeechRecognition) as (new () => SpeechRecLike) | undefined
  const voiceBtn = view.querySelector<HTMLButtonElement>('[data-voice]')!
  let rec: SpeechRecLike | null = null
  if (SR) {
    voiceBtn.hidden = false
    voiceBtn.addEventListener('click', () => {
      if (rec) {
        rec.stop() // second tap ends the take; onend clears state
        return
      }
      const r = new SR()
      r.lang = getLang() === 'zh' ? 'zh-CN' : 'en-US'
      r.interimResults = false
      r.maxAlternatives = 1
      r.onresult = (e) => {
        let heard = ''
        for (let i = 0; i < e.results.length; i++) heard += e.results[i][0]?.transcript ?? ''
        heard = heard.trim()
        if (!heard) return
        const cur = topicEl.value.trim()
        topicEl.value = cur ? `${cur} ${heard}` : heard
        syncBriefFromTopic()
        rememberPending()
      }
      r.onend = () => {
        rec = null
        voiceBtn.classList.remove('listening')
        topicEl.focus()
      }
      r.onerror = (e) => {
        // 'aborted' = user stopped it; 'no-speech' = silence — neither is worth a toast.
        if (e.error !== 'aborted' && e.error !== 'no-speech') toast(t('home.voiceFailed'))
      }
      try {
        r.start()
        rec = r
        voiceBtn.classList.add('listening')
      } catch {
        toast(t('home.voiceFailed'))
      }
    })
  }

  // File → material: .txt/.md read directly, .pdf/.docx parsed on-device
  // (lazy-loaded parsers, see lib/extractText). Appends into the box; the
  // 8000-char cap is enforced by the textarea's maxlength.
  const fileBtn = view.querySelector<HTMLButtonElement>('[data-material-file]')!
  const fileInput = view.querySelector<HTMLInputElement>('[data-material-input]')!
  fileBtn.addEventListener('click', () => fileInput.click())
  fileInput.addEventListener('change', () => {
    const file = fileInput.files?.[0]
    fileInput.value = '' // same file re-selectable
    if (!file) return
    fileBtn.disabled = true
    const label = fileBtn.innerHTML
    fileBtn.textContent = t('home.materialParsing')
    void import('../lib/extractText')
      .then(({ extractFileText }) => extractFileText(file))
      .then((text) => {
        const cur = materialEl.value.trim()
        const merged = cur ? `${cur}\n\n${text}` : text
        materialEl.value = merged.slice(0, 8000)
        syncBriefFromTopic()
        rememberPending()
        if (merged.length > 8000) toast(t('home.materialTruncated'))
        else toast(t('home.materialParsed').replace('{n}', String(text.length)))
        materialEl.focus()
      })
      .catch((err: Error) => toast(err.message || t('home.materialParseFailed')))
      .finally(() => {
        fileBtn.disabled = false
        fileBtn.innerHTML = label
      })
  })

  // One-tap paste — the mobile path is “copy from a chat → drop it here”.
  // With the material box open, that's where pasted content belongs.
  const pasteBtn = view.querySelector<HTMLButtonElement>('[data-paste]')!
  if (typeof navigator.clipboard?.readText === 'function') {
    pasteBtn.hidden = false
    pasteBtn.addEventListener('click', () => {
      navigator.clipboard
        .readText()
        .then((text) => {
          const got = text.trim()
          if (!got) {
            toast(t('home.pasteEmpty'))
            return
          }
          const target = materialBox.open ? materialEl : topicEl
          const cur = target.value.trim()
          target.value = cur ? `${cur}${target === materialEl ? '\n' : ' '}${got}` : got
          syncBriefFromTopic()
          rememberPending()
          target.focus()
        })
        .catch(() => toast(t('home.pasteFailed'))) // permission denied / insecure context
    })
  }

  // Recent decks strip.
  const recentEl = view.querySelector<HTMLElement>('[data-recent]')!
  const paintRecent = () => {
    listDecks()
      .then((decks) => {
        thumbCleanups.forEach((fn) => fn())
        thumbCleanups.length = 0
        if (!decks.length) {
          recentEl.innerHTML = ''
          return
        }
        const recent = decks.slice(0, 4)
        recentEl.innerHTML = `
          <div class="section-head">
            <h2>${t('home.recent')}</h2>
            <a href="#/library">${t('home.viewAll')}</a>
          </div>
          <div class="deck-grid" data-grid></div>`
        const grid = recentEl.querySelector<HTMLElement>('[data-grid]')!
        for (const deck of recent) {
          const card = document.createElement('div')
          card.className = 'deck-card'
          card.tabIndex = 0
          card.setAttribute('role', 'link')
          card.setAttribute('aria-label', deck.title)
          card.innerHTML = `
            <div class="thumb"></div>
            <div class="deck-card__body">
              <div class="deck-card__title">${escapeHtml(deck.title)}</div>
              <div class="deck-card__meta"><span>${deck.slides.length} ${t('unit.pages')} · ${formatDate(deck.createdAt)}</span></div>
            </div>`
          const openDeck = () => navigate(`#/play/${deck.id}`)
          card.addEventListener('click', openDeck)
          card.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault()
              openDeck()
            }
          })
          grid.appendChild(card)
          thumbCleanups.push(mountThumb(card.querySelector<HTMLElement>('.thumb')!, deck))
        }
      })
      .catch(() => {
        /* ignore — recent strip is non-critical */
      })
  }
  paintRecent()
  const onDecks = () => paintRecent()
  window.addEventListener(DECKS_CHANGED, onDecks)

  return () => {
    window.removeEventListener(DECKS_CHANGED, onDecks)
    rec?.stop()
    thumbCleanups.forEach((fn) => fn())
  }
}
