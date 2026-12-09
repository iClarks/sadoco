import { generateStructure } from '../llm/outline'
import { intentFromEditor, prepareOptions } from '../llm/intent'
import { reallocateStructure, structureFromUserParts } from '../llm/readiness'
import { activeConfig, isConfigured, loadSettings } from '../llm/settings'
import { startPageOutline } from './outline'
import { renderBatchPlan } from './batchView'
import { navigate } from '../router'
import { toast } from '../lib/toast'
import { icons } from '../lib/icons'
import { escapeHtml } from '../lib/markdown'
import { liveTitles, renderLive } from '../lib/live'
import { t } from '../i18n'
import { allocateByWeight, MAX_PLANNED_SLIDES, rebalanceMinutes } from '../lib/duration'
import { batchesForSections, pagesPerBatch } from '../lib/batchPlan'
import { bumpEditCounter } from '../lib/editCounters'
import type { DeckPurpose, GenerateOptions, Section, Structure, ThemeName } from '../types'

const PURPOSE_OPTIONS: Array<{ value: DeckPurpose; key: string }> = [
  { value: 'teach', key: 'purpose.teach' },
  { value: 'explain', key: 'purpose.explain' },
  { value: 'persuade', key: 'purpose.persuade' },
  { value: 'report', key: 'purpose.report' },
  { value: 'story', key: 'purpose.story' },
]

const THEME_LABELS: Array<{ value: ThemeName; key: string }> = [
  { value: 'aurora', key: 'theme.aurora' },
  { value: 'ink', key: 'theme.ink' },
  { value: 'sunrise', key: 'theme.sunrise' },
  { value: 'forest', key: 'theme.forest' },
  { value: 'noir', key: 'theme.noir' },
  { value: 'sand', key: 'theme.sand' },
  { value: 'rose', key: 'theme.rose' },
]

/**
 * Step 1 of outlining: plan the deck's overall structure (a few parts, each
 * with an estimated page count / duration) plus a one-line restatement of the
 * user's intent, let the user confirm/edit, then move on to per-part detailing.
 */
export function startStructure(topic: string, opts: GenerateOptions): void {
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

  let liveOpts = prepareOptions(trimmed, opts)
  const minutes = liveOpts.durationMinutes

  const el = document.createElement('div')
  el.className = 'overlay'
  el.innerHTML = `<div class="outline card"><div data-body></div></div>`
  document.body.appendChild(el)
  const body = el.querySelector<HTMLElement>('[data-body]')!
  const close = () => el.remove()
  let controller = new AbortController()

  const showLoading = () => {
    body.innerHTML = `
      <div class="gen" style="padding:8px">
        <div class="gen__spinner"></div>
        <h2>${t('struct.loading')}</h2>
        <p>「${escapeHtml(trimmed)}」</p>
        <ol class="gen-live" data-live><li class="gen-live__wait">${t('gen.connecting')}</li></ol>
        <div class="gen__actions"><button class="btn btn--ghost" data-cancel>${t('common.cancel')}</button></div>
      </div>`
    body.querySelector('[data-cancel]')!.addEventListener('click', () => {
      controller.abort()
      close()
    })
  }

  const showError = (msg: string) => {
    body.innerHTML = `
      <div class="gen" style="padding:8px">
        <h2 class="gen__error">${t('struct.failed')}</h2>
        <p style="color:var(--text-muted)">${escapeHtml(msg)}</p>
        <div class="gen__actions">
          <button class="btn btn--ghost" data-cancel>${t('common.close')}</button>
          <button class="btn btn--primary" data-retry>${t('common.retry')}</button>
        </div>
      </div>`
    body.querySelector('[data-cancel]')!.addEventListener('click', close)
    body.querySelector('[data-retry]')!.addEventListener('click', () => {
      controller = new AbortController()
      run()
    })
  }

  let rich = opts.richContent ?? true

  const showEditor = (structure: Structure) => {
    body.innerHTML = renderEditor(structure, rich, liveOpts.durationMinutes, liveOpts.readiness)
    wireEditor(body, minutes, {
      onCancel: close,
      onRegen: () => {
        rich = body.querySelector<HTMLInputElement>('[data-rich]')?.checked ?? rich
        const base = collectStructure(body, trimmed)
        liveOpts = {
          ...liveOpts,
          understanding: base.understanding,
          intent: intentFromEditor(liveOpts.intent, base),
          richContent: rich,
        }
        // C and D keep the user's wording. Regen only re-fits time and pages.
        if (liveOpts.readiness === 'C' || liveOpts.readiness === 'D') {
          showEditor(reallocateStructure(base, liveOpts))
          return
        }
        const instruction = body.querySelector<HTMLInputElement>('[data-adjust]')?.value.trim() || undefined
        controller = new AbortController()
        run(base.sections.length ? base : undefined, instruction)
      },
      onNext: () => {
        const edited = collectStructure(body, trimmed)
        if (!edited.sections.length) {
          toast(t('struct.keepOne'))
          return
        }
        rich = body.querySelector<HTMLInputElement>('[data-rich]')?.checked ?? rich
        const intent = intentFromEditor(liveOpts.intent, edited)
        if (structureFieldsChanged(structure, edited)) bumpEditCounter('structureFieldsChanged')
        close()
        startPageOutline(
          trimmed,
          { ...liveOpts, understanding: edited.understanding, intent, richContent: rich },
          {
            ...edited,
            purpose: intent.purpose,
            audience: intent.audience,
            outcome: intent.outcome,
            mustInclude: intent.mustInclude,
            avoid: intent.avoid,
          },
        )
      },
    })
  }

  const run = (base?: Structure, instruction?: string) => {
    const preserve = liveOpts.readiness === 'C' || liveOpts.readiness === 'D'
    if (preserve && !instruction) {
      const local = base ? reallocateStructure(base, liveOpts) : structureFromUserParts(trimmed, liveOpts)
      if (local) {
        showEditor(withConfirmedPlan(local, liveOpts))
        return
      }
    }
    showLoading()
    const liveEl = body.querySelector<HTMLElement>('[data-live]')!
    generateStructure(
      trimmed,
      liveOpts,
      loadSettings(),
      { signal: controller.signal, onToken: (full) => renderLive(liveEl, liveTitles(full)) },
      base,
      instruction,
    )
      .then((structure) => {
        if (!controller.signal.aborted) showEditor(withConfirmedPlan(structure, liveOpts))
      })
      .catch((err: unknown) => {
        if (!controller.signal.aborted) showError(err instanceof Error ? err.message : String(err))
      })
  }

  run()
}

/* ------------------------------ rendering ------------------------------ */

function renderSecRow(s: Section, share?: number): string {
  const minutes =
    share && share > 0
      ? `<label class="sec-row__budget" title="${escapeHtml(t('struct.partMinutes'))}">
          <input class="sec-row__pages sec-row__minutes" type="number" min="0" max="${share}" data-minutes value="${s.minutes ?? 0}" aria-label="${escapeHtml(t('struct.partMinutes'))}">
          <span class="sec-row__unit">${t('unit.min')}</span>
        </label>`
      : ''
  return `
    <li class="ol-row sec-row" data-row data-fam="structure" data-source="${escapeHtml(s.source ?? '').replace(/\n/g, '&#10;')}">
      <div class="ol-row__index" data-index></div>
      <div class="ol-row__content">
        <div class="ol-row__top">
          <input class="ol-row__title" data-title value="${escapeHtml(s.title)}" placeholder="${escapeHtml(t('struct.partTitle'))}">
          <div class="sec-row__budgets">
            <div class="sec-row__budget" title="${escapeHtml(t('struct.partPages'))}">
              <button class="sec-row__step" data-dec type="button" tabindex="-1">−</button>
              <input class="sec-row__pages" type="number" min="1" max="${MAX_PLANNED_SLIDES}" data-pages value="${s.pages ?? 3}">
              <button class="sec-row__step" data-inc type="button" tabindex="-1">+</button>
              <span class="sec-row__unit">${t('unit.pages')}</span>
              ${share && share > 0 ? '' : `<span class="sec-row__time" data-time></span>`}
            </div>
            ${minutes}
          </div>
          <div class="ol-row__ops">
            <button class="icon-btn" data-up aria-label="${escapeHtml(t('common.moveUp'))}" title="${escapeHtml(t('common.moveUp'))}">${icons.up}</button>
            <button class="icon-btn" data-down aria-label="${escapeHtml(t('common.moveDown'))}" title="${escapeHtml(t('common.moveDown'))}">${icons.down}</button>
            <button class="icon-btn" data-del aria-label="${escapeHtml(t('lib.action.delete'))}" title="${escapeHtml(t('lib.action.delete'))}">${icons.trash}</button>
          </div>
        </div>
        <input class="ol-row__brief" data-brief value="${escapeHtml(s.brief ?? '')}" placeholder="${escapeHtml(t('struct.partBrief'))}">
      </div>
    </li>`
}

function withConfirmedPlan(structure: Structure, opts: GenerateOptions): Structure {
  const plan = opts.contentPlan
  if (!plan) return structure
  return {
    ...structure,
    title: plan.title || structure.title,
    understanding: plan.mainContent || structure.understanding,
    purpose: opts.intent?.purpose ?? structure.purpose,
    audience: plan.audience,
    outcome: plan.outcome,
    mustInclude: plan.mustInclude,
    avoid: plan.avoid,
  }
}

function renderEditor(
  structure: Structure,
  rich: boolean,
  share: number | undefined,
  level: GenerateOptions['readiness'],
): string {
  const themeChips = THEME_LABELS.map(
    (o) =>
      `<button type="button" class="chip${o.value === structure.theme ? ' active' : ''}" data-theme="${o.value}">${t(o.key)}</button>`,
  ).join('')

  return `
    <div class="outline__head">
      <h2>${t('struct.headPre')}<span data-count>${structure.sections.length}</span>${t('struct.headPost')}</h2>
      <p>${t('struct.headSub')}</p>
      <div class="outline__total">${t('struct.totalPre')}<b data-total-pages>–</b>${t('struct.totalMid')}<b data-total-time>–</b>${share ? t('struct.shareLocked') : t('struct.totalPost')}</div>
      ${level ? `<p class="plan-level"><b>${escapeHtml(t(`ready.${level}`))}</b> ${escapeHtml(t(`ready.${level}.do`))}</p>` : ''}
      ${share ? '' : `<p class="plan-level">${t('struct.autoTime')}</p>`}
    </div>
    <div class="understand">
      <label>${t('struct.understandLabel')}</label>
      <textarea class="form-input understand__text" data-understanding rows="2"
        placeholder="${escapeHtml(t('struct.understandPlaceholder'))}">${escapeHtml(structure.understanding ?? '')}</textarea>
      <div class="intent-purpose">
        <span>${t('struct.purposeLabel')}</span>
        <div class="chips" data-purpose-chips>
          ${PURPOSE_OPTIONS.map(
            (o) =>
              `<button type="button" class="chip${o.value === (structure.purpose ?? 'explain') ? ' active' : ''}" data-purpose="${o.value}">${t(o.key)}</button>`,
          ).join('')}
        </div>
      </div>
      <div class="intent-fields">
        <label><span>${t('struct.audienceLabel')}</span>
          <input class="form-input" data-audience value="${escapeHtml(structure.audience ?? '')}" placeholder="${escapeHtml(t('struct.audiencePh'))}">
        </label>
        <label><span>${t('struct.outcomeLabel')}</span>
          <input class="form-input" data-outcome value="${escapeHtml(structure.outcome ?? '')}" placeholder="${escapeHtml(t('struct.outcomePh'))}">
        </label>
        <label class="intent-fields__wide"><span>${t('struct.mustLabel')}</span>
          <input class="form-input" data-must value="${escapeHtml((structure.mustInclude ?? []).join('、'))}" placeholder="${escapeHtml(t('struct.mustPh'))}">
        </label>
        <label class="intent-fields__wide"><span>${t('struct.avoidLabel')}</span>
          <input class="form-input" data-avoid value="${escapeHtml((structure.avoid ?? []).join('、'))}" placeholder="${escapeHtml(t('struct.avoidPh'))}">
        </label>
      </div>
    </div>
    <div class="outline__meta">
      <input class="form-input" data-deck-title value="${escapeHtml(structure.title)}" placeholder="${escapeHtml(t('struct.deckTitle'))}">
      <input class="form-input" data-deck-subtitle value="${escapeHtml(structure.subtitle ?? '')}" placeholder="${escapeHtml(t('struct.deckSubtitle'))}">
      <div class="outline__theme"><span>${t('home.field.theme')}</span><div class="chips" data-theme-chips>${themeChips}</div></div>
      <label class="switch"><input type="checkbox" data-rich${rich ? ' checked' : ''}><span>${t('struct.richLabel')}</span></label>
    </div>
    <ol class="outline__list" data-list>
      ${structure.sections.map((s) => renderSecRow(s, share)).join('')}
    </ol>
    <button class="btn btn--ghost btn--sm outline__add" data-add>${icons.plus} ${t('struct.addPart')}</button>
    <div data-batches></div>
    ${level === 'C' || level === 'D' ? '' : `<div class="adjust"><input class="input adjust__input" data-adjust placeholder="${escapeHtml(t('struct.adjustPlaceholder'))}"></div>`}
    <div class="outline__actions">
      <button class="btn btn--ghost" data-cancel>${t('common.cancel')}</button>
      <button class="btn btn--ghost" data-regen>${icons.refresh} ${t(level === 'C' || level === 'D' ? 'struct.reallocate' : 'struct.regen')}</button>
      <button class="btn btn--primary" data-go>${t('struct.next')}</button>
    </div>`
}

/* ------------------------------ behavior ------------------------------ */

function wireEditor(
  body: HTMLElement,
  minutes: number | undefined,
  h: { onCancel: () => void; onRegen: () => void; onNext: () => void },
): void {
  const list = body.querySelector<HTMLElement>('[data-list]')!
  const countEl = body.querySelector<HTMLElement>('[data-count]')
  const totalPagesEl = body.querySelector<HTMLElement>('[data-total-pages]')
  const totalTimeEl = body.querySelector<HTMLElement>('[data-total-time]')

  const rowsOf = () => Array.from(list.querySelectorAll<HTMLElement>('[data-row]'))
  const pagesOf = (row: HTMLElement): number => {
    const v = Number(row.querySelector<HTMLInputElement>('[data-pages]')?.value)
    return Number.isFinite(v) && v > 0 ? Math.round(v) : 1
  }
  const minutesOf = (row: HTMLElement): number => {
    const v = Number(row.querySelector<HTMLInputElement>('[data-minutes]')?.value)
    return Number.isFinite(v) && v > 0 ? Math.round(v) : 0
  }
  const writeMinutes = (next: number[]) => {
    rowsOf().forEach((row, i) => {
      const input = row.querySelector<HTMLInputElement>('[data-minutes]')
      if (input) input.value = String(next[i] ?? 0)
    })
  }
  // Keep the part minutes summing to the share duration the user chose.
  // Page edits do not come through here.
  const fitToShare = () => {
    if (!minutes || minutes <= 0) return
    const rows = rowsOf()
    if (!rows.length) return
    const values = rows.map(minutesOf)
    const sum = values.reduce((a, b) => a + b, 0)
    if (sum === minutes) return
    writeMinutes(allocateByWeight(values.map((v) => (v > 0 ? v : 1)), minutes))
  }

  // Refresh numbering, the batch plan, and the overall total.
  const recalc = () => {
    const rows = rowsOf()
    const contentSum = rows.reduce((sum, r) => sum + pagesOf(r), 0)
    const totalPages = contentSum + 2 // + cover + end
    const perPage = minutes && totalPages > 0 ? minutes / totalPages : 1.3
    const minuteSum = rows.reduce((sum, r) => sum + minutesOf(r), 0)
    rows.forEach((row, i) => {
      const idx = row.querySelector<HTMLElement>('[data-index]')
      if (idx) idx.textContent = String(i + 1)
      const up = row.querySelector<HTMLButtonElement>('[data-up]')
      const down = row.querySelector<HTMLButtonElement>('[data-down]')
      if (up) up.disabled = i === 0
      if (down) down.disabled = i === rows.length - 1
      const timeEl = row.querySelector<HTMLElement>('[data-time]')
      if (timeEl) timeEl.textContent = `· ~${Math.max(1, Math.round(pagesOf(row) * perPage))} ${t('unit.min')}`
    })
    if (countEl) countEl.textContent = String(rows.length)
    if (totalPagesEl) totalPagesEl.textContent = String(totalPages)
    if (totalTimeEl) {
      totalTimeEl.textContent = minutes
        ? `${minuteSum} ${t('unit.min')}`
        : `${Math.max(1, Math.round(totalPages * perPage))} ${t('unit.min')}`
    }
    const host = body.querySelector<HTMLElement>('[data-batches]')
    if (host) {
      const cfg = activeConfig(loadSettings())
      const per = pagesPerBatch(cfg.model, cfg.baseUrl)
      const batches = batchesForSections(
        rows.map((row) => ({
          title: row.querySelector<HTMLInputElement>('[data-title]')?.value.trim() || t('batch.untitled'),
          brief: row.querySelector<HTMLInputElement>('[data-brief]')?.value.trim() || undefined,
          pages: pagesOf(row),
        })),
        per,
      )
      host.innerHTML = renderBatchPlan(batches, per)
    }
  }

  list.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLElement>('button')
    if (!btn) return
    const row = btn.closest<HTMLElement>('[data-row]')
    if (!row) return
    if (btn.dataset.up !== undefined && row.previousElementSibling) {
      list.insertBefore(row, row.previousElementSibling)
      recalc()
    } else if (btn.dataset.down !== undefined && row.nextElementSibling) {
      list.insertBefore(row.nextElementSibling, row)
      recalc()
    } else if (btn.dataset.del !== undefined) {
      row.remove()
      fitToShare()
      recalc()
    } else if (btn.dataset.inc !== undefined || btn.dataset.dec !== undefined) {
      const input = row.querySelector<HTMLInputElement>('[data-pages]')
      if (input) {
        const next = Math.min(MAX_PLANNED_SLIDES, Math.max(1, pagesOf(row) + (btn.dataset.inc !== undefined ? 1 : -1)))
        input.value = String(next)
        recalc()
      }
    }
  })

  list.addEventListener('input', (e) => {
    if ((e.target as HTMLElement).matches('[data-pages]')) recalc()
  })
  list.addEventListener('change', (e) => {
    const input = e.target as HTMLElement
    if (!input.matches('[data-minutes]') || !minutes) return
    const rows = rowsOf()
    const row = input.closest<HTMLElement>('[data-row]')
    const idx = row ? rows.indexOf(row) : -1
    if (idx < 0) return
    writeMinutes(rebalanceMinutes(rows.map(minutesOf), idx, Number((input as HTMLInputElement).value), minutes))
    recalc()
  })

  body.querySelector('[data-add]')!.addEventListener('click', () => {
    list.insertAdjacentHTML('beforeend', renderSecRow({ title: '', brief: '', pages: 3, minutes: 0 }, minutes))
    if (minutes && minutes > 0) {
      const rows = rowsOf()
      const even = Math.max(0, Math.round(minutes / rows.length))
      writeMinutes(rebalanceMinutes(rows.map(minutesOf), rows.length - 1, even, minutes))
    }
    recalc()
  })

  const themeChips = body.querySelector<HTMLElement>('[data-theme-chips]')
  themeChips?.addEventListener('click', (e) => {
    const chip = (e.target as HTMLElement).closest<HTMLElement>('[data-theme]')
    if (!chip) return
    themeChips.querySelectorAll('[data-theme]').forEach((c) => c.classList.remove('active'))
    chip.classList.add('active')
  })

  const purposeChips = body.querySelector<HTMLElement>('[data-purpose-chips]')
  purposeChips?.addEventListener('click', (e) => {
    const chip = (e.target as HTMLElement).closest<HTMLElement>('[data-purpose]')
    if (!chip) return
    purposeChips.querySelectorAll('[data-purpose]').forEach((c) => c.classList.remove('active'))
    chip.classList.add('active')
  })

  body.querySelector('[data-cancel]')!.addEventListener('click', h.onCancel)
  body.querySelector('[data-regen]')!.addEventListener('click', h.onRegen)
  body.querySelector('[data-go]')!.addEventListener('click', () => {
    fitToShare()
    h.onNext()
  })

  recalc()
}

function collectStructure(body: HTMLElement, topic: string): Structure {
  const understanding = body.querySelector<HTMLTextAreaElement>('[data-understanding]')?.value.trim() || undefined
  const title = body.querySelector<HTMLInputElement>('[data-deck-title]')?.value.trim() || topic.slice(0, 40)
  const subtitle = body.querySelector<HTMLInputElement>('[data-deck-subtitle]')?.value.trim() || undefined
  const activeTheme = body.querySelector<HTMLElement>('[data-theme].active')?.dataset.theme as ThemeName | undefined
  const theme: ThemeName = activeTheme ?? 'aurora'
  const purpose = body.querySelector<HTMLElement>('[data-purpose].active')?.dataset.purpose as DeckPurpose | undefined
  const audience = body.querySelector<HTMLInputElement>('[data-audience]')?.value.trim() || undefined
  const outcome = body.querySelector<HTMLInputElement>('[data-outcome]')?.value.trim() || undefined
  const mustInclude = splitField(body.querySelector<HTMLInputElement>('[data-must]')?.value)
  const avoid = splitField(body.querySelector<HTMLInputElement>('[data-avoid]')?.value)

  const sections: Section[] = []
  body.querySelectorAll<HTMLElement>('[data-row]').forEach((row) => {
    const ttl = row.querySelector<HTMLInputElement>('[data-title]')?.value.trim() ?? ''
    const brief = row.querySelector<HTMLInputElement>('[data-brief]')?.value.trim() || undefined
    const pagesRaw = Number(row.querySelector<HTMLInputElement>('[data-pages]')?.value)
    const pages = Number.isFinite(pagesRaw) && pagesRaw > 0 ? Math.round(pagesRaw) : 3
    const minutesEl = row.querySelector<HTMLInputElement>('[data-minutes]')
    const partMinutes = minutesEl ? Math.max(0, Math.round(Number(minutesEl.value) || 0)) : undefined
    const source = row.dataset.source?.trim() || undefined
    if (ttl || brief) {
      sections.push({
        title: ttl || (brief as string),
        brief: ttl ? brief : undefined,
        pages,
        ...(minutesEl ? { minutes: partMinutes } : {}),
        ...(source ? { source } : {}),
      })
    }
  })

  return { understanding, purpose, audience, outcome, mustInclude, avoid, title, subtitle, theme, sections }
}

function splitField(raw: string | undefined): string[] {
  return (raw ?? '')
    .split(/[、,，;；]/)
    .map((s) => s.trim())
    .filter(Boolean)
}

function sameList(a: string[] | undefined, b: string[] | undefined): boolean {
  return (a ?? []).join('\u0001') === (b ?? []).join('\u0001')
}

/** True when the user changed the brief or a part before leaving the structure card. */
function structureFieldsChanged(before: Structure, after: Structure): boolean {
  if ((before.purpose ?? '') !== (after.purpose ?? '')) return true
  if ((before.audience ?? '') !== (after.audience ?? '')) return true
  if ((before.outcome ?? '') !== (after.outcome ?? '')) return true
  if ((before.understanding ?? '') !== (after.understanding ?? '')) return true
  if (!sameList(before.mustInclude, after.mustInclude)) return true
  if (!sameList(before.avoid, after.avoid)) return true
  const sig = (sections: Section[]) =>
    sections.map((s) => `${s.title}\u0001${s.brief ?? ''}\u0001${s.pages ?? ''}\u0001${s.minutes ?? ''}`).join('\n')
  return sig(before.sections) !== sig(after.sections)
}
