import { generateSegmentSlides, completeSlides } from '../llm/outline'
import { batchTokenBudget, pagesPerBatch, splitOutlineSegments } from '../lib/batchPlan'
import { ensureLlmAccess, llmAccessReady } from '../llm/access'
import { loadSettings, isConfigured, activeConfig, maybeAdoptFreeDefaults, newDeckBranding } from '../llm/settings'
import { normalizeDeck, normalizeSlide } from '../render/normalize'
import { MATERIAL_MAX_CHARS } from '../llm/prompt'
import { prepareOptions, sanitizeIntent } from '../llm/intent'
import { mountSlidePreview } from '../render/preview'
import { saveDeck } from '../store/db'
import { navigate } from '../router'
import { toast } from '../lib/toast'
import { escapeHtml } from '../lib/markdown'
import { clearDraft } from '../lib/draft'
import { checkConfirmedPlan, confirmedPlanFrom, type ConfirmedPlan } from '../lib/planCheck'
import { renderPlanCheck } from './planCheckView'
import { t } from '../i18n'
import type { GenerateOptions, Outline, Structure } from '../types'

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
  /** Parts the user confirmed. Minutes and script slices live here, not on the slides. */
  confirmed?: Pick<Structure, 'sections' | 'mustInclude'>,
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

  const cfg = activeConfig(settings)
  const model = cfg.model
  const perBatch = pagesPerBatch(model, cfg.baseUrl)
  const segments = splitOutlineSegments(outline, perBatch)
  const total = outline.slides.length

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

  let batchNo = 1
  const setProgress = () => {
    progressEl.textContent = t('gen.batchProgress')
      .replace('{b}', String(batchNo))
      .replace('{m}', String(segments.length))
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
    // The check reads the confirmed plan and the finished slides. It does not
    // rewrite either. The user sees it before the deck is saved and opened.
    const plan: ConfirmedPlan = confirmedPlanFrom(confirmed, outline, opts)
    const report = checkConfirmedPlan(deck.slides, plan)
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
    showPlanCheck(report, save)
  }

  const showPlanCheck = (items: ReturnType<typeof checkConfirmedPlan>, onOpen: () => void) => {
    progressEl.textContent = t('planCheck.done')
    el.querySelector('[data-plan-check]')?.remove()
    filmEl.insertAdjacentHTML('afterend', renderPlanCheck(items))
    el.querySelector<HTMLElement>('.plan-check')?.focus()
    actionsEl.innerHTML = `
      <button class="btn btn--ghost" type="button" data-back>${t('gen.backToOutline')}</button>
      <button class="btn btn--primary" type="button" data-open>${t('planCheck.open')}</button>`
    actionsEl.querySelector('[data-back]')!.addEventListener('click', dismiss)
    actionsEl.querySelector('[data-open]')!.addEventListener('click', () => {
      actionsEl.querySelectorAll('button').forEach((btn) => {
        ;(btn as HTMLButtonElement).disabled = true
      })
      onOpen()
    })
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
        batchNo = si + 1
        setProgress()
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
          batchTokenBudget(segments[si].length, model, cfg.baseUrl),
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
