import { applyClarifications, intentFromEditor, prepareOptions } from '../llm/intent'
import { draftContentPlan, judgeReadiness, questionsForLevel, readOccasion, topicIsUndecided } from '../llm/readiness'
import { ensureLlmAccess, getLlmAccess, llmAccessReady } from '../llm/access'
import {
  loadSettings,
  saveSettings,
  isConfigured,
  hasSystemKey,
  hasSystemImageKey,
  freeDeepseekApplies,
  maybeAdoptFreeDefaults,
  type LlmSettings,
  type Provider,
} from '../llm/settings'
import { MODEL_PRESETS, modelChoicesFor, presetFor } from '../llm/models'
import { startStructure } from './structure'
import { readContentPlan, renderContentPlan } from './contentPlan'
import { openKeySheet } from './keySheet'
import { navigate } from '../router'
import { toast } from '../lib/toast'
import { escapeHtml } from '../lib/markdown'
import { savePendingGen, clearPendingGen } from '../lib/pendingGen'
import { t } from '../i18n'
import type { ClarifyQuestion, Clarification, GenerateOptions } from '../types'
import type { Readiness } from '../llm/readiness'

/**
 * The only generation entry. Flow:
 *   1) confirm which model will generate (skipped for the free DeepSeek default)
 *   2) judge readiness A–D; ask only the questions that level still needs
 *   3) confirm the content plan before any parts are created
 *   4) hand off to parts (duration + pages), then the existing page outline
 */
export function startGuidedGeneration(topic: string, opts: GenerateOptions): void {
  if (!llmAccessReady()) {
    void ensureLlmAccess().then(() => startGuidedGeneration(topic, opts))
    return
  }
  maybeAdoptFreeDefaults()
  const trimmed = topic.trim()
  if (!trimmed) {
    toast(t('err.noTopic'))
    return
  }
  // The one-shot flag is eval-only. This entry always plans first.
  const rest: GenerateOptions = { ...opts }
  delete rest.quick
  opts = prepareOptions(trimmed, rest)
  const readiness: Readiness = judgeReadiness(trimmed, opts)
  opts = { ...opts, readiness: readiness.level }
  const initial = loadSettings()
  if (!isConfigured(initial) && !usable(initial, 'anthropic') && !usable(initial, 'openai')) {
    savePendingGen({ mode: 'guided', topic: trimmed, opts })
    openKeySheet(() => startGuidedGeneration(trimmed, opts))
    return
  }

  const el = document.createElement('div')
  el.className = 'overlay'
  // Scroll region and the action dock are siblings so the dock stays on
  // screen when the options are taller than a phone sheet.
  el.innerHTML = `<div class="clarify card"><div class="clarify__scroll" data-scroll></div><div class="clarify__actions" data-dock></div></div>`
  document.body.appendChild(el)
  const scroll = el.querySelector<HTMLElement>('[data-scroll]')!
  const dock = el.querySelector<HTMLElement>('[data-dock]')!
  const close = () => {
    el.remove()
  }
  let lastQuestions: ClarifyQuestion[] = []

  /* ----------------------------- step 1: model ----------------------------- */

  const showModel = () => {
    const draft = loadSettings()
    // Default to a provider that's actually usable (own key, or the system
    // DeepSeek fallback). Keep the saved one if it works; otherwise switch.
    if (!usable(draft, draft.provider)) {
      const other: Provider = draft.provider === 'anthropic' ? 'openai' : 'anthropic'
      if (usable(draft, other)) draft.provider = other
    }

    scroll.innerHTML = `
      <div class="clarify__head">
        <h2>${t('guided.pickModel')}</h2>
        <p>${t('guided.pickModelSub').replace('{topic}', escapeHtml(trimmed))}</p>
        ${getLlmAccess().defaultDeepseek ? `<p class="clarify__hint">${t('guided.freeHint')}</p>` : hasSystemKey ? `<p class="clarify__hint">${t('guided.systemKeyHint')}</p>` : ''}
      </div>
      <div class="modelpick">
        <div class="modelpick__row">
          <span class="modelpick__label">${t('guided.service')}</span>
          <div class="seg" data-seg>
            <button type="button" data-provider="anthropic">Claude</button>
            <button type="button" data-provider="openai">${t('guided.openaiCompat')}</button>
          </div>
        </div>
        <div class="modelpick__row">
          <span class="modelpick__label">${t('guided.preset')}</span>
          <div class="chips modelpick__presets" data-presets>
            ${MODEL_PRESETS.map((p, i) => `<button type="button" class="chip" data-preset="${i}">${p.label}</button>`).join('')}
          </div>
        </div>
        <div class="modelpick__row">
          <span class="modelpick__label">${t('guided.model')}</span>
          <select class="select modelpick__model" data-model></select>
        </div>
        <div class="modelpick__row" data-think-row hidden>
          <span class="modelpick__label">${t('guided.thinking')}</span>
          <label class="switch"><input type="checkbox" data-thinking><span>${t('guided.thinkingLabel')}</span></label>
        </div>
        <div class="modelpick__row">
          <span class="modelpick__label">${t('guided.bg')}</span>
          <label class="switch"><input type="checkbox" data-bg-enabled><span>${t('guided.bgLabel')}</span></label>
        </div>
        <div class="modelpick__note" data-bg-note></div>
        <div class="modelpick__note" data-note></div>
      </div>`
    dock.innerHTML = `
        <button class="btn btn--ghost" type="button" data-settings>${t('guided.moreSettings')}</button>
        <div class="clarify__actions-right">
          <button class="btn btn--ghost" type="button" data-cancel>${t('common.cancel')}</button>
          <button class="btn btn--primary" type="button" data-go>${t('guided.start')}</button>
        </div>`

    const segBtns = scroll.querySelectorAll<HTMLButtonElement>('[data-provider]')
    const modelSel = scroll.querySelector<HTMLSelectElement>('[data-model]')!
    const noteEl = scroll.querySelector<HTMLElement>('[data-note]')!
    const goBtn = dock.querySelector<HTMLButtonElement>('[data-go]')!
    const thinkRow = scroll.querySelector<HTMLElement>('[data-think-row]')!
    const thinkBox = scroll.querySelector<HTMLInputElement>('[data-thinking]')!
    const bgBox = scroll.querySelector<HTMLInputElement>('[data-bg-enabled]')!
    const bgNote = scroll.querySelector<HTMLElement>('[data-bg-note]')!

    const paintBg = () => {
      bgBox.checked = draft.images.enabled
      const hasImgKey = draft.images.unsplashKey.trim() || draft.images.pexelsKey.trim()
      bgNote.style.display = draft.images.enabled ? '' : 'none'
      bgNote.innerHTML = hasImgKey
        ? t('guided.bgNote.own')
        : hasSystemImageKey
          ? t('guided.bgNote.system')
          : t('guided.bgNote.openverse')
    }

    const paint = () => {
      const cfg = draft[draft.provider]
      const ownKey = cfg.apiKey.trim().length > 0
      const ready = isConfigured(draft)
      const systemCovers = freeDeepseekApplies(draft)
      const accountCovers = ready && !ownKey && !systemCovers
      segBtns.forEach((b) => b.classList.toggle('active', b.dataset.provider === draft.provider))

      // Thinking-mode toggle only applies to DeepSeek V4 endpoints.
      const isDeepseek = draft.provider === 'openai' && cfg.baseUrl.toLowerCase().includes('deepseek')
      thinkRow.hidden = !isDeepseek
      thinkBox.checked = draft.thinking

      const activePreset = presetFor(draft.provider, cfg.baseUrl)
      scroll.querySelectorAll<HTMLElement>('[data-preset]').forEach((chip) => {
        chip.classList.toggle('active', MODEL_PRESETS[Number(chip.dataset.preset)] === activePreset)
      })

      const choices = modelChoicesFor(draft.provider, cfg.baseUrl, cfg.model)
      if (!cfg.model || !choices.includes(cfg.model)) cfg.model = choices[0]
      modelSel.innerHTML = choices
        .map((m) => `<option value="${escapeHtml(m)}"${m === cfg.model ? ' selected' : ''}>${escapeHtml(m)}</option>`)
        .join('')

      noteEl.textContent = ready
        ? systemCovers
          ? t('guided.willUseSystem').replace('{model}', cfg.model)
          : accountCovers
            ? t('guided.willUseAccount').replace('{model}', cfg.model)
            : t('guided.willUse').replace('{host}', hostOf(cfg.baseUrl)).replace('{model}', cfg.model)
        : t('guided.warnNoKey')
      noteEl.classList.toggle('modelpick__note--warn', !ready)
      goBtn.disabled = !ready
      paintBg()
    }

    segBtns.forEach((b) =>
      b.addEventListener('click', () => {
        draft.provider = b.dataset.provider as Provider
        paint()
      }),
    )
    scroll.querySelector('[data-presets]')!.addEventListener('click', (e) => {
      const chip = (e.target as HTMLElement).closest<HTMLElement>('[data-preset]')
      if (!chip) return
      const p = MODEL_PRESETS[Number(chip.dataset.preset)]
      draft.provider = p.provider
      draft[p.provider].baseUrl = p.baseUrl
      draft[p.provider].model = p.models[0]
      paint()
    })
    modelSel.addEventListener('change', () => (draft[draft.provider].model = modelSel.value))
    thinkBox.addEventListener('change', () => (draft.thinking = thinkBox.checked))
    bgBox.addEventListener('change', () => {
      draft.images.enabled = bgBox.checked
      paintBg()
    })

    dock.querySelector('[data-settings]')!.addEventListener('click', () => {
      // Persist the service they just picked so Settings opens on that
      // provider, and remember the topic so they can come back to this step.
      saveSettings(draft)
      savePendingGen({ mode: 'guided', topic: trimmed, opts })
      close()
      navigate('#/settings')
    })
    dock.querySelector('[data-cancel]')!.addEventListener('click', close)
    goBtn.addEventListener('click', () => {
      if (!isConfigured(draft)) {
        toast(t('err.noKeyShort'))
        return
      }
      saveSettings(draft)
      clearPendingGen()
      goQuestions()
    })

    paint()
  }

  /* ----------------------- step 2: content plan --------------------------- */

  const showContentPlan = () => {
    const occasion = readOccasion(opts.clarifications, trimmed)
    const plan = draftContentPlan(trimmed, opts, readiness, occasion)
    scroll.innerHTML = renderContentPlan(plan, readiness.level, opts.durationMinutes)
    dock.innerHTML = `
        <button class="btn btn--ghost" type="button" data-back>${t('common.prevStep')}</button>
        <div class="clarify__actions-right">
          <button class="btn btn--ghost" type="button" data-cancel>${t('common.cancel')}</button>
          <button class="btn btn--primary" type="button" data-go>${t('plan.confirm')}</button>
        </div>`
    dock.querySelector('[data-back]')!.addEventListener('click', () => {
      if (lastQuestions.length) showQuestions(lastQuestions)
      else showModel()
    })
    dock.querySelector('[data-cancel]')!.addEventListener('click', close)
    dock.querySelector('[data-go]')!.addEventListener('click', () => {
      const edited = readContentPlan(scroll, plan)
      const titleInput = scroll.querySelector<HTMLInputElement>('[data-plan-title]')
      if (topicIsUndecided(edited.title)) {
        titleInput?.setAttribute('aria-invalid', 'true')
        toast(t('plan.needTitle'))
        titleInput?.focus()
        return
      }
      titleInput?.removeAttribute('aria-invalid')
      const intent = intentFromEditor(opts.intent, {
        purpose: opts.intent?.purpose,
        audience: edited.audience ?? '',
        outcome: edited.outcome ?? '',
        mustInclude: edited.mustInclude,
        avoid: edited.avoid,
      })
      const next: GenerateOptions = {
        ...opts,
        readiness: readiness.level,
        contentPlan: edited,
        understanding: edited.mainContent,
        audience: edited.audience,
        intent,
      }
      delete next.quick
      clearPendingGen()
      close()
      startStructure(edited.title, next)
    })
  }

  /* --------------------------- step 2: questions --------------------------- */

  const goQuestions = () => {
    clearPendingGen()
    const questions = opts.intent ? questionsForLevel(trimmed, opts.intent, readiness.level) : []
    if (!questions.length) {
      showContentPlan()
      return
    }
    lastQuestions = questions
    showQuestions(questions)
  }

  const showQuestions = (questions: ClarifyQuestion[]) => {
    scroll.innerHTML = `
      <div class="clarify__head">
        <h2>${t('guided.qTitle')}</h2>
        <p>${t('guided.qSub')}</p>
      </div>
      <div class="clarify__list">
        ${questions.map(renderQuestion).join('')}
      </div>`
    dock.innerHTML = `
        <button class="btn btn--ghost" type="button" data-back>${t('common.prevStep')}</button>
        <button class="btn btn--ghost" type="button" data-skip>${t('guided.skipToStructure')}</button>
        <div class="clarify__actions-right">
          <button class="btn btn--ghost" type="button" data-cancel>${t('common.cancel')}</button>
          <button class="btn btn--primary" type="button" data-go>${t('common.next')}</button>
        </div>`

    const list = scroll.querySelector<HTMLElement>('.clarify__list')!
    list.addEventListener('click', (e) => {
      const chip = (e.target as HTMLElement).closest<HTMLElement>('[data-opt]')
      if (chip) chip.classList.toggle('active')
    })

    dock.querySelector('[data-back]')!.addEventListener('click', showModel)
    dock.querySelector('[data-cancel]')!.addEventListener('click', close)
    dock.querySelector('[data-skip]')!.addEventListener('click', () => {
      showContentPlan()
    })
    dock.querySelector('[data-go]')!.addEventListener('click', () => {
      const clarifications = collectAnswers(scroll, questions)
      const intent = opts.intent ? applyClarifications(opts.intent, clarifications, questions) : opts.intent
      opts = { ...opts, clarifications, intent }
      showContentPlan()
    })
  }

  // System-key users still on the default DeepSeek go straight to the
  // questions — forcing a provider/model screen on someone who never
  // configured anything is the flow's biggest first-step drop-off. The
  // questions screen's ← back button still reaches the model step.
  if (freeDeepseekApplies(loadSettings())) {
    goQuestions()
  } else {
    showModel()
  }
}

function hostOf(url: string): string {
  try {
    return new URL(url).host
  } catch {
    return url
  }
}

/** Is provider `p` usable — its own key set, or the system fallback covers it? */
function usable(s: LlmSettings, p: Provider): boolean {
  return isConfigured({ ...s, provider: p })
}

function renderQuestion(q: ClarifyQuestion, i: number): string {
  const chips = (q.options ?? [])
    .map((o) => `<button type="button" class="chip" data-opt>${escapeHtml(o)}</button>`)
    .join('')
  return `
    <div class="clarify__q" data-q="${i}">
      <div class="clarify__qtext">${escapeHtml(q.question)}</div>
      ${chips ? `<div class="chips">${chips}</div>` : ''}
      <input class="input clarify__custom" data-custom placeholder="${escapeHtml(t('guided.qCustom'))}">
    </div>`
}

function collectAnswers(root: HTMLElement, questions: ClarifyQuestion[]): Clarification[] {
  const out: Clarification[] = []
  root.querySelectorAll<HTMLElement>('.clarify__q').forEach((qEl) => {
    const idx = Number(qEl.dataset.q)
    const question = questions[idx]?.question
    if (!question) return
    const picked = Array.from(qEl.querySelectorAll<HTMLElement>('[data-opt].active')).map((c) =>
      (c.textContent ?? '').trim(),
    )
    const custom = qEl.querySelector<HTMLInputElement>('[data-custom]')?.value.trim()
    const parts = [...picked, custom].filter(Boolean) as string[]
    if (parts.length) out.push({ question, answer: parts.join('；') })
  })
  return out
}
