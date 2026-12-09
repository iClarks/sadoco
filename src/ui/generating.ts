import { splitOutlineSegments, generateSegmentSlides, completeSlides } from '../llm/outline'
import { generateDeckSpec } from '../llm/client'
import { ensureLlmAccess, llmAccessReady } from '../llm/access'
import { loadSettings, isConfigured, activeConfig, maybeAdoptFreeDefaults, newDeckBranding } from '../llm/settings'
import { normalizeDeck, normalizeSlide } from '../render/normalize'
import { MATERIAL_MAX_CHARS } from '../llm/prompt'
import { prepareOptions, sanitizeIntent } from '../llm/intent'
import { mountSlidePreview } from '../render/preview'
import { saveDeck } from '../store/db'
import { openKeySheet } from './keySheet'
import { navigate } from '../router'
import { toast } from '../lib/toast'
import { escapeHtml } from '../lib/markdown'
import { clearDraft } from '../lib/draft'
import { savePendingGen, clearPendingGen } from '../lib/pendingGen'
import { t } from '../i18n'
import type { Deck, GenerateOptions, Outline } from '../types'

export interface GenerateHooks {
  /** The deck was saved and playback is opening — tear down whatever's beneath. */
  onDone?: () => void
  /** The user backed out (cancel, or dismissed a failure) — the caller's UI is
      still there underneath and should take over again. */
  onDismiss?: () => void
}

/**
 * Generate the full deck from the confirmed outline, then open the player.
 *
 * Generation is SEGMENTED (one call per 环节-sized chunk): a failed segment can
 * be retried without redoing finished pages, and every page pops into a live
 * thumbnail wall the moment its JSON closes in the stream — the generation is
 * the show, not a spinner.
 */
export function generateAndPlay(
  topic: string,
  opts: GenerateOptions,
  outline: Outline,
  hooks: GenerateHooks = {},
): void {
  if (!llmAccessReady()) {
    void ensureLlmAccess().then(() => generateAndPlay(topic, opts, outline, hooks))
    return
  }
  maybeAdoptFreeDefaults()
  const trimmed = topic.trim()
  opts = prepareOptions(trimmed, opts)
  const settings = loadSettings()
  if (!isConfigured(settings)) {
    toast(t('err.noKey'))
    navigate('#/settings')
    hooks.onDismiss?.()
    return
  }

  const segments = splitOutlineSegments(outline)
  const total = outline.slides.length
  const model = activeConfig(settings).model

  const el = document.createElement('div')
  el.className = 'overlay'
  el.innerHTML = `
    <div class="gen card gen--film">
      <h2>${t('gen.title')}</h2>
      <p data-progress aria-live="polite">${t('gen.subtitle').replace('{topic}', escapeHtml(trimmed)).replace('{n}', String(total))}</p>
      <div class="gen-film" data-film>
        ${outline.slides
          .map(
            (s, i) => `
        <div class="gen-film__cell" data-cell="${i}" title="${escapeHtml(s.title)}">
          <div class="thumb gen-film__thumb" data-mount></div>
          <span class="gen-film__num">${i + 1}</span>
        </div>`,
          )
          .join('')}
      </div>
      <div data-err hidden></div>
      <div class="gen__actions" data-actions>
        <button class="btn btn--ghost" data-cancel>${t('common.cancel')}</button>
      </div>
    </div>`
  document.body.appendChild(el)

  const filmEl = el.querySelector<HTMLElement>('[data-film]')!
  const progressEl = el.querySelector<HTMLElement>('[data-progress]')!
  const errEl = el.querySelector<HTMLElement>('[data-err]')!
  const actionsEl = el.querySelector<HTMLElement>('[data-actions]')!

  let controller = new AbortController()
  const slides: Array<Record<string, unknown>> = [] // completed segments only
  const segDone: number[] = [] // how many slides each completed segment contributed
  let revealed = 0

  const dismiss = () => {
    controller.abort()
    el.remove()
    hooks.onDismiss?.()
  }
  el.querySelector('[data-cancel]')!.addEventListener('click', dismiss)

  const setProgress = () => {
    progressEl.textContent = t('gen.pageProgress')
      .replace('{x}', String(revealed))
      .replace('{n}', String(total))
  }

  /** Pop slide `index`'s thumbnail into the wall (idempotent per cell). */
  const reveal = (raw: unknown, index: number) => {
    const cell = filmEl.querySelector<HTMLElement>(`[data-cell="${index}"]`)
    if (!cell) return
    const norm = normalizeSlide(raw)
    if (!norm) return
    if (!cell.classList.contains('is-on')) {
      cell.classList.add('is-on')
      revealed++
      setProgress()
    }
    mountSlidePreview(cell.querySelector<HTMLElement>('[data-mount]')!, outline.theme, norm)
    cell.scrollIntoView({ block: 'nearest' })
  }

  const finish = () => {
    const deck = normalizeDeck(
      { title: outline.title, subtitle: outline.subtitle, theme: outline.theme, slides },
      { prompt: trimmed, model, theme: outline.theme },
    )
    deck.branding = newDeckBranding(settings)
    // Keep the generation material and the intent brief on the deck (local
    // only — the share-link allowlist excludes both) so later rewrites and
    // the speaker script stay on the deck the user asked for.
    if (opts.material?.trim()) deck.material = opts.material.trim().slice(0, MATERIAL_MAX_CHARS)
    const kept = sanitizeIntent(opts.intent)
    if (kept) deck.intent = kept
    // Background images are fetched lazily in the player (non-blocking).
    // A save failure is NOT a generation failure: its retry only re-saves
    // (nothing regenerated or billed), instead of re-streaming the last
    // segment onto slides that already hold every page.
    const save = (): void => {
      saveDeck(deck)
        .then(() => {
          clearDraft()
          el.remove()
          hooks.onDone?.()
          navigate(`#/play/${deck.id}`)
        })
        .catch(() => showSaveError(save))
    }
    save()
  }

  const showSaveError = (retry: () => void) => {
    errEl.hidden = false
    errEl.innerHTML = `
      <h2 class="gen__error">${t('gen.saveFailed')}</h2>
      <p style="color:var(--text-muted)">${t('gen.saveFailedHint')}</p>`
    actionsEl.innerHTML = `
      <button class="btn btn--ghost" data-back>${t('gen.backToOutline')}</button>
      <button class="btn btn--primary" data-retry>${t('gen.retrySave')}</button>`
    actionsEl.querySelector('[data-back]')!.addEventListener('click', dismiss)
    actionsEl.querySelector('[data-retry]')!.addEventListener('click', () => {
      errEl.hidden = true
      errEl.innerHTML = ''
      actionsEl.innerHTML = `<button class="btn btn--ghost" data-cancel>${t('common.cancel')}</button>`
      actionsEl.querySelector('[data-cancel]')!.addEventListener('click', dismiss)
      retry()
    })
  }

  const showError = (segIdx: number, msg: string) => {
    errEl.hidden = false
    errEl.innerHTML = `
      <h2 class="gen__error">${t('gen.segmentFailed').replace('{i}', String(segIdx + 1))}</h2>
      <p style="color:var(--text-muted)">${escapeHtml(msg)}</p>`
    actionsEl.innerHTML = `
      <button class="btn btn--ghost" data-back>${t('gen.backToOutline')}</button>
      <button class="btn btn--primary" data-retry>${t('gen.retrySegment')}</button>`
    actionsEl.querySelector('[data-back]')!.addEventListener('click', dismiss)
    actionsEl.querySelector('[data-retry]')!.addEventListener('click', () => {
      errEl.hidden = true
      errEl.innerHTML = ''
      actionsEl.innerHTML = `<button class="btn btn--ghost" data-cancel>${t('common.cancel')}</button>`
      actionsEl.querySelector('[data-cancel]')!.addEventListener('click', dismiss)
      void runFrom(segIdx)
    })
  }

  const runFrom = async (fromSeg: number) => {
    controller = new AbortController()
    // Retrying segment N must start from exactly the pages segments 0..N-1
    // produced — a retry used to push the segment again onto an array that
    // already held it (a 4-page outline saved as 7 pages).
    slides.length = segDone.slice(0, fromSeg).reduce((n, k) => n + k, 0)
    segDone.length = fromSeg
    let si = fromSeg
    try {
      for (; si < segments.length; si++) {
        const base = segments.slice(0, si).reduce((n, s) => n + s.length, 0)
        let seen = 0
        const segSlides = await generateSegmentSlides(
          trimmed,
          opts,
          outline,
          segments,
          si,
          slides.map((s) => String(s.title ?? '')),
          settings,
          {
            signal: controller.signal,
            onToken: (full) => {
              // Reveal each page the moment its JSON object closes.
              const parsed = completeSlides(full)
              for (; seen < parsed.length && seen < segments[si].length; seen++) {
                reveal(parsed[seen], base + seen)
              }
            },
          },
        )
        // Any pages not caught mid-stream (or padded from the outline).
        segSlides.forEach((s, k) => reveal(s, base + k))
        slides.push(...segSlides)
        segDone.push(segSlides.length)
      }
      finish()
    } catch (err: unknown) {
      if (controller.signal.aborted) return
      showError(si, err instanceof Error ? err.message : String(err))
    }
  }

  setProgress()
  void runFrom(0)
}

/**
 * QUICK mode: one click from topic to playback — no clarify / structure /
 * outline confirmations, a single streamed whole-deck call with sensible
 * defaults. The thumbnail wall grows as pages arrive (total unknown upfront).
 * The step-by-step wizard remains the path for fine control.
 */
export function quickGenerateAndPlay(topic: string, opts: GenerateOptions): void {
  if (!llmAccessReady()) {
    void ensureLlmAccess().then(() => quickGenerateAndPlay(topic, opts))
    return
  }
  maybeAdoptFreeDefaults()
  const trimmed = topic.trim()
  if (!trimmed) {
    toast(t('err.noTopic'))
    return
  }
  opts = prepareOptions(trimmed, { ...opts, quick: true })
  const settings = loadSettings()
  if (!isConfigured(settings)) {
    savePendingGen({ mode: 'quick', topic: trimmed, opts })
    openKeySheet(() => quickGenerateAndPlay(trimmed, opts))
    return
  }
  const model = activeConfig(settings).model
  const theme = opts.theme ?? 'aurora'

  const el = document.createElement('div')
  el.className = 'overlay'
  el.innerHTML = `
    <div class="gen card gen--film">
      <h2>${t('gen.title')}</h2>
      <p data-progress aria-live="polite">${t('gen.quickNote').replace('{topic}', escapeHtml(trimmed))}</p>
      <div class="gen-film" data-film></div>
      <div data-err hidden></div>
      <div class="gen__actions" data-actions>
        <button class="btn btn--ghost" data-cancel>${t('common.cancel')}</button>
      </div>
    </div>`
  document.body.appendChild(el)

  const filmEl = el.querySelector<HTMLElement>('[data-film]')!
  const progressEl = el.querySelector<HTMLElement>('[data-progress]')!
  const errEl = el.querySelector<HTMLElement>('[data-err]')!
  const actionsEl = el.querySelector<HTMLElement>('[data-actions]')!

  let controller = new AbortController()
  const dismiss = () => {
    controller.abort()
    el.remove()
  }
  el.querySelector('[data-cancel]')!.addEventListener('click', dismiss)

  const reveal = (raw: unknown, index: number) => {
    const norm = normalizeSlide(raw)
    if (!norm) return
    let cell = filmEl.querySelector<HTMLElement>(`[data-cell="${index}"]`)
    if (!cell) {
      filmEl.insertAdjacentHTML(
        'beforeend',
        `<div class="gen-film__cell is-on" data-cell="${index}"><div class="thumb gen-film__thumb" data-mount></div><span class="gen-film__num">${index + 1}</span></div>`,
      )
      cell = filmEl.querySelector<HTMLElement>(`[data-cell="${index}"]`)!
    }
    mountSlidePreview(cell.querySelector<HTMLElement>('[data-mount]')!, theme, norm)
    progressEl.textContent = t('gen.pageCount').replace('{x}', String(index + 1))
    cell.scrollIntoView({ block: 'nearest' })
  }

  // A save failure gets its own retry that only re-saves — the deck is already
  // generated (and billed); re-running the whole LLM call for a storage error
  // was the old behaviour.
  const saveAndOpen = (deck: Deck): Promise<void> =>
    saveDeck(deck).then(() => {
      clearPendingGen()
      el.remove()
      navigate(`#/play/${deck.id}`)
    })
  const showSaveFail = (deck: Deck): void => {
    errEl.hidden = false
    errEl.innerHTML = `
      <h2 class="gen__error">${t('gen.saveFailed')}</h2>
      <p style="color:var(--text-muted)">${t('gen.saveFailedHint')}</p>`
    actionsEl.innerHTML = `
      <button class="btn btn--ghost" data-close>${t('common.close')}</button>
      <button class="btn btn--primary" data-retry>${t('gen.retrySave')}</button>`
    actionsEl.querySelector('[data-close]')!.addEventListener('click', dismiss)
    actionsEl.querySelector('[data-retry]')!.addEventListener('click', () => {
      errEl.hidden = true
      saveAndOpen(deck).catch(() => showSaveFail(deck))
    })
  }

  const run = () => {
    controller = new AbortController()
    errEl.hidden = true
    let seen = 0
    generateDeckSpec(trimmed, opts, settings, {
      signal: controller.signal,
      onToken: (full) => {
        const parsed = completeSlides(full)
        for (; seen < parsed.length; seen++) reveal(parsed[seen], seen)
      },
    })
      .then((spec) => {
        const deck = normalizeDeck(spec, { prompt: trimmed, model, theme: opts.theme })
        deck.branding = newDeckBranding(settings)
        if (opts.material?.trim()) deck.material = opts.material.trim().slice(0, MATERIAL_MAX_CHARS)
        const intent = sanitizeIntent(opts.intent)
        if (intent) deck.intent = intent
        return saveAndOpen(deck).catch(() => showSaveFail(deck))
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return
        errEl.hidden = false
        errEl.innerHTML = `
          <h2 class="gen__error">${t('gen.failed')}</h2>
          <p style="color:var(--text-muted)">${escapeHtml(err instanceof Error ? err.message : String(err))}</p>`
        actionsEl.innerHTML = `
          <button class="btn btn--ghost" data-close>${t('common.close')}</button>
          <button class="btn btn--primary" data-retry>${t('common.retry')}</button>`
        actionsEl.querySelector('[data-close]')!.addEventListener('click', dismiss)
        actionsEl.querySelector('[data-retry]')!.addEventListener('click', () => {
          actionsEl.innerHTML = `<button class="btn btn--ghost" data-cancel>${t('common.cancel')}</button>`
          actionsEl.querySelector('[data-cancel]')!.addEventListener('click', dismiss)
          run()
        })
      })
  }

  run()
}
