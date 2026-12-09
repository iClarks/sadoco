import { generatePartPages, assembleOutline } from '../llm/outline'
import { slicePartSlides } from '../llm/readiness'
import { activeConfig, isConfigured, loadSettings } from '../llm/settings'
import { describeBatches, pagesPerBatch, splitOutlineSegments } from '../lib/batchPlan'
import { renderBatchPlan } from './batchView'
import { generateAndPlay } from './generating'
import { navigate } from '../router'
import { toast } from '../lib/toast'
import { icons } from '../lib/icons'
import { escapeHtml } from '../lib/markdown'
import { liveTitles, renderLive } from '../lib/live'
import { saveDraft } from '../lib/draft'
import { t } from '../i18n'
import { bumpEditCounter } from '../lib/editCounters'
import {
  LAYOUTS,
  type GenerateOptions,
  type Outline,
  type OutlineSlide,
  type SlideLayout,
  type Structure,
  type ThemeName,
} from '../types'

const LAYOUT_KEYS: Record<SlideLayout, string> = {
  cover: 'layout.cover',
  section: 'layout.section',
  bullets: 'layout.bullets',
  'two-col': 'layout.twoCol',
  'big-number': 'layout.bigNumber',
  stats: 'layout.stats',
  quote: 'layout.quote',
  comparison: 'layout.comparison',
  timeline: 'layout.timeline',
  code: 'layout.code',
  'image-text': 'layout.imageText',
  end: 'layout.end',
}

const THEME_LABELS: Array<{ value: ThemeName; key: string }> = [
  { value: 'aurora', key: 'theme.aurora' },
  { value: 'ink', key: 'theme.ink' },
  { value: 'sunrise', key: 'theme.sunrise' },
  { value: 'forest', key: 'theme.forest' },
  { value: 'noir', key: 'theme.noir' },
  { value: 'sand', key: 'theme.sand' },
  { value: 'rose', key: 'theme.rose' },
]

const LAYOUT_FAMILY: Record<SlideLayout, string> = {
  cover: 'structure',
  section: 'structure',
  end: 'structure',
  bullets: 'content',
  'two-col': 'content',
  'image-text': 'content',
  'big-number': 'accent',
  stats: 'accent',
  quote: 'accent',
  comparison: 'compare',
  timeline: 'compare',
  code: 'code',
}
const famOf = (l: SlideLayout): string => LAYOUT_FAMILY[l] ?? 'content'

type Step =
  | { kind: 'cover' }
  | { kind: 'part'; index: number }
  | { kind: 'end' }

/**
 * Step 2 of outlining: detail the confirmed structure **one part at a time**,
 * streaming each part live and confirming it before moving on
 * (封面 → 各部分 → 结束 → 整份大纲总览 → 生成).
 */
export function startPageOutline(
  topic: string,
  opts: GenerateOptions,
  structure: Structure,
  /** Resume a persisted draft: previously confirmed groups + the step to show. */
  restore?: { results: Array<OutlineSlide[] | null>; step: number },
): void {
  const trimmed = topic.trim()
  if (!trimmed) {
    toast(t('err.noTopic'))
    return
  }
  if (!isConfigured(loadSettings())) {
    toast(t('err.noKey'))
    navigate('#/settings')
    return
  }

  const el = document.createElement('div')
  el.className = 'overlay'
  el.innerHTML = `<div class="outline card"><div data-body></div></div>`
  document.body.appendChild(el)
  const body = el.querySelector<HTMLElement>('[data-body]')!
  const close = () => {
    controller.abort()
    prefetch?.controller.abort()
    el.remove()
  }
  let controller = new AbortController()

  const buildSteps = (): Step[] => [
    { kind: 'cover' },
    ...structure.sections.map((_, index) => ({ kind: 'part', index }) as Step),
    { kind: 'end' },
  ]
  let steps: Step[] = buildSteps()
  const stepCount = () => steps.length + 1 // + overview
  const results: OutlineSlide[][] = new Array(steps.length)
  if (restore) {
    restore.results.slice(0, steps.length).forEach((g, i) => {
      if (Array.isArray(g) && g.length) results[i] = g
    })
  }

  // Everything confirmed so far is kept as a resumable draft (cleared once the
  // deck is actually generated and saved).
  let current = restore ? Math.min(restore.step, steps.length - 1) : 0
  const persist = () => {
    saveDraft({ topic: trimmed, opts, structure, results: Array.from(results, (g) => g ?? null), step: current })
  }

  // Exit deliberately: progress stays in the draft, resumable from Home.
  const confirmExit = () => {
    if (!confirm(t('outline.exitConfirm'))) return
    persist()
    close()
  }

  /* ------------------------- next-part prefetch ------------------------- */
  // While the user reviews a part, the NEXT part is generated in the
  // background — by the time they hit "下一环节" it's usually ready. The
  // prefetch is keyed to the exact confirmed context it was built from; if the
  // user edits the current part before confirming, the context signature no
  // longer matches and the prefetch is discarded.
  let prefetch: {
    step: number
    sig: string
    controller: AbortController
    promise: Promise<OutlineSlide[]>
  } | null = null

  const confirmedFor = (sIndex: number): OutlineSlide[] =>
    results
      .slice(1, 1 + sIndex)
      .filter((g): g is OutlineSlide[] => Array.isArray(g))
      .flat()

  const startPrefetch = (stepIdx: number, shownSlides: OutlineSlide[]) => {
    // A full script is sliced locally. Don't ask the model to rewrite the next part.
    if (opts.readiness === 'D') return
    const nxt = stepIdx + 1
    const st = steps[nxt]
    if (!st || st.kind !== 'part' || results[nxt]) return
    prefetch?.controller.abort()
    const step = steps[stepIdx]
    const ctx = [
      ...results
        .slice(1, stepIdx)
        .filter((g): g is OutlineSlide[] => Array.isArray(g))
        .flat(),
      ...(step.kind === 'part' ? shownSlides : []),
    ]
    const pc = new AbortController()
    prefetch = {
      step: nxt,
      sig: JSON.stringify(ctx),
      controller: pc,
      promise: generatePartPages(trimmed, opts, structure, st.index, loadSettings(), { signal: pc.signal }, undefined, ctx),
    }
    // Swallow background failures — consumption falls back to a fresh stream.
    prefetch.promise.catch(() => {})
  }

  const coverSlides = (): OutlineSlide[] => [
    { layout: 'cover', title: structure.title, brief: structure.subtitle },
  ]
  const endSlides = (): OutlineSlide[] => [{ layout: 'end', title: t('deck.thanks') }]

  /* ----------------------------- streaming a part ----------------------------- */

  const streamPart = (i: number, sIndex: number, instruction?: string) => {
    // A fresh stream invalidates any prefetch built on the current state.
    prefetch?.controller.abort()
    prefetch = null
    controller = new AbortController()
    const sec = structure.sections[sIndex]
    showStreaming(i, sec.title, sec.pages ?? 3)
    const liveEl = body.querySelector<HTMLElement>('[data-live]')!
    // Earlier parts' confirmed pages (steps: [cover, part0..partN, end] →
    // part k lives at results[1+k]) give the model cross-part context so it
    // doesn't repeat their topics or drift in terminology.
    generatePartPages(
      trimmed,
      opts,
      structure,
      sIndex,
      loadSettings(),
      { signal: controller.signal, onToken: (full) => renderLive(liveEl, liveTitles(full)) },
      instruction,
      confirmedFor(sIndex),
    )
      .then((slides) => {
        if (!controller.signal.aborted) showStepEditor(i, slides)
      })
      .catch((err: unknown) => {
        if (!controller.signal.aborted) showStepError(i, err instanceof Error ? err.message : String(err))
      })
  }

  const showStreaming = (i: number, partTitle: string, pages: number) => {
    body.innerHTML = `
      <div class="wizard__head">
        <div class="wizard__crumb">${t('outline.crumb').replace('{i}', String(i + 1)).replace('{n}', String(stepCount()))}</div>
        <h2>${t('outline.detailing').replace('{title}', escapeHtml(partTitle))}</h2>
        <p>${t('outline.detailingSub').replace('{pages}', String(pages))}</p>
      </div>
      <ol class="gen-live" data-live><li class="gen-live__wait">${t('gen.connecting')}</li></ol>
      <div class="outline__actions">
        <button class="btn btn--ghost" data-back>${t('outline.backStep')}</button>
      </div>`
    // Backing out of a stream returns to the previous step — it must not nuke
    // the wizard (confirmed parts live in `results`).
    body.querySelector('[data-back]')!.addEventListener('click', () => {
      controller.abort()
      runStep(Math.max(0, i - 1))
    })
  }

  const showStepError = (i: number, msg: string) => {
    body.innerHTML = `
      <div class="gen" style="padding:8px">
        <h2 class="gen__error">${t('outline.partFailed')}</h2>
        <p style="color:var(--text-muted)">${escapeHtml(msg)}</p>
        <div class="gen__actions">
          <button class="btn btn--ghost" data-back>${t('outline.backStep')}</button>
          <button class="btn btn--primary" data-retry>${t('common.retry')}</button>
        </div>
      </div>`
    body.querySelector('[data-back]')!.addEventListener('click', () => runStep(Math.max(0, i - 1)))
    body.querySelector('[data-retry]')!.addEventListener('click', () => runStep(i))
  }

  /* ------------------------------ per-step editor ------------------------------ */

  const runStep = (i: number) => {
    current = i
    persist()
    const step = steps[i]
    if (step.kind === 'part') {
      if (opts.readiness === 'D') {
        showStepEditor(i, results[i] ?? slicePartSlides(structure.sections[step.index]))
        return
      }
      if (results[i]) {
        showStepEditor(i, results[i]) // navigated back — reuse
        return
      }
      // Ready-made (or in-flight) prefetch whose context still matches?
      if (prefetch && prefetch.step === i && prefetch.sig === JSON.stringify(confirmedFor(step.index))) {
        const p = prefetch
        prefetch = null
        controller = p.controller // so the back button can abort it
        const sec = structure.sections[step.index]
        showStreaming(i, sec.title, sec.pages ?? 3)
        p.promise
          .then((slides) => {
            if (!p.controller.signal.aborted) showStepEditor(i, slides)
          })
          .catch((err: unknown) => {
            if (!p.controller.signal.aborted) showStepError(i, err instanceof Error ? err.message : String(err))
          })
        return
      }
      streamPart(i, step.index)
    } else {
      showStepEditor(i, results[i] ?? (step.kind === 'cover' ? coverSlides() : endSlides()))
    }
  }

  const stepMeta = (i: number): { title: string; sub: string; canRegen: boolean } => {
    const step = steps[i]
    const nth = t('outline.stepNth').replace('{i}', String(i + 1)).replace('{n}', String(stepCount()))
    if (step.kind === 'cover') return { title: t('outline.coverTitle'), sub: `${t('outline.coverSub')} · ${nth}`, canRegen: false }
    if (step.kind === 'end') return { title: t('outline.endTitle'), sub: `${t('outline.endSub')} · ${nth}`, canRegen: false }
    const sec = structure.sections[step.index]
    return {
      title: t('outline.partN').replace('{n}', String(step.index + 1)).replace('{title}', sec.title),
      sub: `${t('outline.partSub').replace('{pages}', String(sec.pages ?? 3))} · ${nth}`,
      canRegen: opts.readiness !== 'D',
    }
  }

  const showStepEditor = (i: number, slides: OutlineSlide[]) => {
    const meta = stepMeta(i)
    const last = i === steps.length - 1
    body.innerHTML = `
      <div class="wizard__head">
        <div class="wizard__crumb">${t('outline.crumb').replace('{i}', String(i + 1)).replace('{n}', String(stepCount()))}</div>
        <h2>${escapeHtml(meta.title)}</h2>
        <p>${escapeHtml(meta.sub)}</p>
      </div>
      <ol class="outline__list" data-list>${slides.map(renderRow).join('')}</ol>
      <button class="btn btn--ghost btn--sm outline__add" data-add>${icons.plus} ${t('outline.addPage')}</button>
      ${meta.canRegen ? `<div class="adjust"><input class="input adjust__input" data-adjust placeholder="${escapeHtml(t('outline.adjustPlaceholder'))}"></div>` : ''}
      <div class="outline__actions">
        <button class="btn btn--ghost" data-cancel>${t('common.cancel')}</button>
        ${i > 0 ? `<button class="btn btn--ghost" data-prev>${t('outline.prevPart')}</button>` : ''}
        ${meta.canRegen ? `<button class="btn btn--ghost" data-regen>${icons.refresh} ${t('outline.regenPart')}</button>` : ''}
        <button class="btn btn--primary" data-next>${last ? t('outline.nextOverview') : t('outline.nextPart')}</button>
      </div>`

    wireRowList(body)
    body.querySelector('[data-cancel]')!.addEventListener('click', confirmExit)
    body.querySelector<HTMLElement>('[data-prev]')?.addEventListener('click', () => {
      results[i] = collectRows(body)
      persist()
      runStep(i - 1)
    })
    body.querySelector<HTMLElement>('[data-regen]')?.addEventListener('click', () => {
      const step = steps[i]
      if (step.kind === 'part') {
        const instruction = body.querySelector<HTMLInputElement>('[data-adjust]')?.value.trim() || undefined
        streamPart(i, step.index, instruction)
      }
    })
    body.querySelector('[data-next]')!.addEventListener('click', () => {
      const collected = collectRows(body)
      if (!collected.length) {
        toast(t('outline.keepOnePage'))
        return
      }
      if (outlineRowsChanged(slides, collected)) {
        bumpEditCounter('partBriefsEdited')
        // Prefetch was built from the slides on screen, not the edit.
        if (prefetch) bumpEditCounter('prefetchDiscarded')
      }
      results[i] = collected
      persist()
      if (last) showOverview()
      else runStep(i + 1)
    })

    // While the user reads this step, quietly generate the next part.
    startPrefetch(i, slides)
  }

  /* ------------------------------ final overview ------------------------------ */

  const groupLabel = (step: Step): string => {
    if (step.kind === 'cover') return t('layout.cover')
    if (step.kind === 'end') return t('outline.endTitle')
    return t('outline.partN').replace('{n}', String(step.index + 1)).replace('{title}', structure.sections[step.index].title)
  }

  // Sync any edits made in the overview back into the per-step results.
  const syncOverviewIntoResults = () => {
    body.querySelectorAll<HTMLElement>('.ov-group').forEach((g, i) => {
      results[i] = collectRows(g)
    })
  }

  const showOverview = () => {
    const groups = steps.map((step, i) => ({ label: groupLabel(step), kind: step.kind, slides: results[i] ?? [] }))
    const title = assembleOutline(structure, results.map((r) => r ?? [])).title
    body.innerHTML = renderOverview(structure, title, groups)
    wireOverview(body, {
      onCancel: confirmExit,
      onPrev: () => {
        syncOverviewIntoResults()
        persist()
        runStep(steps.length - 1)
      },
      onGoto: (i) => {
        syncOverviewIntoResults()
        persist()
        runStep(i)
      },
      onDeletePart: (i) => {
        const step = steps[i]
        if (step.kind !== 'part') return
        syncOverviewIntoResults()
        structure.sections.splice(step.index, 1)
        results.splice(i, 1)
        steps = buildSteps()
        persist()
        showOverview()
      },
      onAddPart: () => {
        syncOverviewIntoResults()
        structure.sections.push({ title: t('struct.newPart'), pages: 3 })
        // Insert the new part's pages just before the 结束 group.
        results.splice(Math.max(1, results.length - 1), 0, [{ layout: 'section', title: t('struct.newPart') }])
        steps = buildSteps()
        persist()
        showOverview()
      },
      onGenerate: () => {
        const edited = collectOutline(body, trimmed)
        if (!edited.slides.length) {
          toast(t('outline.keepOnePage'))
          return
        }
        syncOverviewIntoResults()
        persist()
        // The wizard stays alive UNDER the generating overlay: cancelling or a
        // failed generation drops the user back on this overview instead of
        // vaporizing every confirmed part.
        generateAndPlay(
          trimmed,
          opts,
          edited,
          {
            onDone: () => el.remove(),
            onDismiss: () => {
              /* overview is still rendered beneath — nothing to do */
            },
          },
          { sections: structure.sections, mustInclude: structure.mustInclude },
        )
      },
    })
  }

  runStep(current)
}

/* ------------------------------ rendering ------------------------------ */

function layoutOptions(selected: SlideLayout): string {
  return LAYOUTS.map(
    (l) => `<option value="${l}"${l === selected ? ' selected' : ''}>${t(LAYOUT_KEYS[l])}</option>`,
  ).join('')
}

function renderRow(s: OutlineSlide): string {
  return `
    <li class="ol-row" data-row data-fam="${famOf(s.layout)}">
      <div class="ol-row__index" data-index></div>
      <div class="ol-row__content">
        <div class="ol-row__top">
          <select class="ol-row__layout" data-layout title="${escapeHtml(t('outline.pickLayout'))}">${layoutOptions(s.layout)}</select>
          <input class="ol-row__title" data-title value="${escapeHtml(s.title)}" placeholder="${escapeHtml(t('outline.rowTitle'))}">
          <div class="ol-row__ops">
            <button class="icon-btn" data-up aria-label="${escapeHtml(t('common.moveUp'))}" title="${escapeHtml(t('common.moveUp'))}">${icons.up}</button>
            <button class="icon-btn" data-down aria-label="${escapeHtml(t('common.moveDown'))}" title="${escapeHtml(t('common.moveDown'))}">${icons.down}</button>
            <button class="icon-btn" data-del aria-label="${escapeHtml(t('lib.action.delete'))}" title="${escapeHtml(t('lib.action.delete'))}">${icons.trash}</button>
          </div>
        </div>
        <input class="ol-row__brief" data-brief value="${escapeHtml(s.brief ?? '')}" placeholder="${escapeHtml(t('outline.rowBrief'))}">
      </div>
    </li>`
}

interface OvGroup {
  label: string
  kind: Step['kind']
  slides: OutlineSlide[]
}

function renderOverview(structure: Structure, title: string, groups: OvGroup[]): string {
  const themeChips = THEME_LABELS.map(
    (o) =>
      `<button type="button" class="chip${o.value === structure.theme ? ' active' : ''}" data-theme="${o.value}">${t(o.key)}</button>`,
  ).join('')
  const total = groups.reduce((n, g) => n + g.slides.length, 0)

  return `<div data-ov>
    <div class="outline__head">
      <h2>${t('outline.ovPre')}<span data-count>${total}</span>${t('outline.ovPost')}</h2>
      <p>${t('outline.ovSub')}</p>
    </div>
    <div class="outline__meta">
      <input class="form-input" data-deck-title value="${escapeHtml(title)}" placeholder="${escapeHtml(t('struct.deckTitle'))}">
      <input class="form-input" data-deck-subtitle value="${escapeHtml(structure.subtitle ?? '')}" placeholder="${escapeHtml(t('struct.deckSubtitle'))}">
      <div class="outline__theme"><span>${t('home.field.theme')}</span><div class="chips" data-theme-chips>${themeChips}</div></div>
    </div>
    ${groups
      .map(
        (g, i) => `
      <div class="ov-group" data-group="${i}">
        <div class="ov-group__head">
          <button class="icon-btn ov-group__fold" data-fold aria-label="${escapeHtml(t('outline.foldTitle'))}" title="${escapeHtml(t('outline.foldTitle'))}">${icons.down}</button>
          <span class="ov-group__label">${escapeHtml(g.label)}</span>
          <span class="ov-group__count">${g.slides.length} ${t('unit.pages')}</span>
          <button class="btn btn--ghost btn--sm ov-group__goto" data-goto="${i}">${icons.edit} ${t('outline.goEdit')}</button>
          ${g.kind === 'part' ? `<button class="icon-btn ov-group__del" data-del-group aria-label="${escapeHtml(t('outline.delPart'))}" title="${escapeHtml(t('outline.delPart'))}">${icons.trash}</button>` : ''}
        </div>
        <div class="ov-group__body">
          <ol class="outline__list" data-list>${g.slides.map(renderRow).join('')}</ol>
          <button class="btn btn--ghost btn--sm" data-add>${icons.plus} ${t('outline.addPageHere')}</button>
        </div>
      </div>`,
      )
      .join('')}
    <button class="btn btn--ghost btn--sm ov-addpart" data-add-part>${icons.plus} ${t('struct.addPart')}</button>
    <div data-batches></div>
    <div class="outline__actions">
      <button class="btn btn--ghost" data-cancel>${t('common.cancel')}</button>
      <button class="btn btn--ghost" data-prev>${t('outline.ovPrev')}</button>
      <button class="btn btn--primary" data-go>${t('outline.ovGenerate')}</button>
    </div>
  </div>`
}

/* ------------------------------ behavior ------------------------------ */

/** Wire reorder / add / delete / layout-recolour / renumber for a `[data-list]`. */
function wireRowList(body: HTMLElement): void {
  const list = body.querySelector<HTMLElement>('[data-list]')!
  const countEl = body.querySelector<HTMLElement>('[data-count]')

  const renumber = () => {
    const rows = list.querySelectorAll<HTMLElement>('[data-row]')
    rows.forEach((row, i) => {
      const idx = row.querySelector<HTMLElement>('[data-index]')
      if (idx) idx.textContent = String(i + 1)
      const up = row.querySelector<HTMLButtonElement>('[data-up]')
      const down = row.querySelector<HTMLButtonElement>('[data-down]')
      if (up) up.disabled = i === 0
      if (down) down.disabled = i === rows.length - 1
    })
    if (countEl) countEl.textContent = String(rows.length)
  }

  list.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLElement>('button')
    if (!btn) return
    const row = btn.closest<HTMLElement>('[data-row]')
    if (!row) return
    if (btn.dataset.up !== undefined && row.previousElementSibling) {
      list.insertBefore(row, row.previousElementSibling)
      renumber()
    } else if (btn.dataset.down !== undefined && row.nextElementSibling) {
      list.insertBefore(row.nextElementSibling, row)
      renumber()
    } else if (btn.dataset.del !== undefined) {
      row.remove()
      renumber()
    }
  })

  list.addEventListener('change', (e) => {
    const sel = (e.target as HTMLElement).closest<HTMLSelectElement>('[data-layout]')
    if (!sel) return
    const row = sel.closest<HTMLElement>('[data-row]')
    if (row) row.dataset.fam = famOf(sel.value as SlideLayout)
  })

  body.querySelector('[data-add]')!.addEventListener('click', () => {
    list.insertAdjacentHTML('beforeend', renderRow({ layout: 'bullets', title: '', brief: '' }))
    renumber()
  })

  renumber()
}

function wireOverview(
  body: HTMLElement,
  h: {
    onCancel: () => void
    onPrev: () => void
    onGoto: (i: number) => void
    onDeletePart: (i: number) => void
    onAddPart: () => void
    onGenerate: () => void
  },
): void {
  // Global renumbering across all 环节 groups (page N of total).
  const renumber = () => {
    let idx = 0
    body.querySelectorAll<HTMLElement>('.ov-group').forEach((group) => {
      const rows = Array.from(group.querySelectorAll<HTMLElement>('[data-row]'))
      rows.forEach((row, i) => {
        idx++
        const ix = row.querySelector<HTMLElement>('[data-index]')
        if (ix) ix.textContent = String(idx)
        const up = row.querySelector<HTMLButtonElement>('[data-up]')
        const down = row.querySelector<HTMLButtonElement>('[data-down]')
        if (up) up.disabled = i === 0
        if (down) down.disabled = i === rows.length - 1
      })
      const c = group.querySelector<HTMLElement>('.ov-group__count')
      if (c) c.textContent = `${rows.length} ${t('unit.pages')}`
    })
    const total = body.querySelector<HTMLElement>('[data-count]')
    if (total) total.textContent = String(idx)
    const host = root.querySelector<HTMLElement>('[data-batches]')
    if (host) {
      const cfg = activeConfig(loadSettings())
      const per = pagesPerBatch(cfg.model, cfg.baseUrl)
      const slides = collectRows(root)
      host.innerHTML = renderBatchPlan(describeBatches(splitOutlineSegments({ slides }, per)), per)
    }
  }

  const groupIndex = (btn: HTMLElement): number => Number(btn.closest<HTMLElement>('.ov-group')?.dataset.group)

  // Delegate on the (re-rendered) wrapper, not the persistent body, so listeners
  // don't stack across re-renders.
  const root = body.querySelector<HTMLElement>('[data-ov]')!

  root.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLElement>('button')
    if (!btn) return
    if (btn.dataset.fold !== undefined) {
      btn.closest<HTMLElement>('.ov-group')?.classList.toggle('is-collapsed')
      return
    }
    if (btn.dataset.goto !== undefined) return h.onGoto(Number(btn.dataset.goto))
    if (btn.dataset.delGroup !== undefined) return h.onDeletePart(groupIndex(btn))
    if (btn.dataset.addPart !== undefined) return h.onAddPart()
    if (btn.dataset.cancel !== undefined) return h.onCancel()
    if (btn.dataset.prev !== undefined) return h.onPrev()
    if (btn.dataset.go !== undefined) return h.onGenerate()
    if (btn.dataset.add !== undefined) {
      const list = btn.closest<HTMLElement>('.ov-group')?.querySelector<HTMLElement>('[data-list]')
      list?.insertAdjacentHTML('beforeend', renderRow({ layout: 'bullets', title: '', brief: '' }))
      renumber()
      return
    }
    const row = btn.closest<HTMLElement>('[data-row]')
    if (!row) return
    const list = row.parentElement!
    if (btn.dataset.up !== undefined && row.previousElementSibling) {
      list.insertBefore(row, row.previousElementSibling)
      renumber()
    } else if (btn.dataset.down !== undefined && row.nextElementSibling) {
      list.insertBefore(row.nextElementSibling, row)
      renumber()
    } else if (btn.dataset.del !== undefined) {
      row.remove()
      renumber()
    }
  })

  root.addEventListener('change', (e) => {
    const sel = (e.target as HTMLElement).closest<HTMLSelectElement>('[data-layout]')
    if (!sel) return
    const row = sel.closest<HTMLElement>('[data-row]')
    if (row) row.dataset.fam = famOf(sel.value as SlideLayout)
  })

  const themeChips = body.querySelector<HTMLElement>('[data-theme-chips]')
  themeChips?.addEventListener('click', (e) => {
    const chip = (e.target as HTMLElement).closest<HTMLElement>('[data-theme]')
    if (!chip) return
    themeChips.querySelectorAll('[data-theme]').forEach((c) => c.classList.remove('active'))
    chip.classList.add('active')
  })

  renumber()
}

function collectRows(body: HTMLElement): OutlineSlide[] {
  const slides: OutlineSlide[] = []
  body.querySelectorAll<HTMLElement>('[data-row]').forEach((row) => {
    const layout = (row.querySelector<HTMLSelectElement>('[data-layout]')?.value ?? 'bullets') as SlideLayout
    const ttl = row.querySelector<HTMLInputElement>('[data-title]')?.value.trim() ?? ''
    const brief = row.querySelector<HTMLInputElement>('[data-brief]')?.value.trim() || undefined
    if (ttl || brief || layout === 'cover' || layout === 'end') slides.push({ layout, title: ttl, brief })
  })
  return slides
}

function outlineRowsChanged(before: OutlineSlide[], after: OutlineSlide[]): boolean {
  const sig = (rows: OutlineSlide[]) => rows.map((s) => `${s.layout}\u0001${s.title}\u0001${s.brief ?? ''}`).join('\n')
  return sig(before) !== sig(after)
}

function collectOutline(body: HTMLElement, topic: string): Outline {
  const title = body.querySelector<HTMLInputElement>('[data-deck-title]')?.value.trim() || topic.slice(0, 40)
  const subtitle = body.querySelector<HTMLInputElement>('[data-deck-subtitle]')?.value.trim() || undefined
  const activeTheme = body.querySelector<HTMLElement>('[data-theme].active')?.dataset.theme as ThemeName | undefined
  const theme: ThemeName = activeTheme ?? 'aurora'
  return { title, subtitle, theme, slides: collectRows(body) }
}
