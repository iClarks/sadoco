import { icons } from '../lib/icons'
import { navigate } from '../router'
import { listDecks, deleteDeck, duplicateDeck, getDeck, saveDeck } from '../store/db'
import { mountThumb } from '../render/preview'
import { formatDate } from '../lib/dom'
import { escapeHtml } from '../lib/markdown'
import { toast } from '../lib/toast'
import { t } from '../i18n'
import { DECKS_CHANGED, getSessionUser, onSession } from '../account/session'
import { buildBackup, backupFilename, downloadText, parseBackupFile, restoreDecks } from '../lib/backup'
import type { Deck } from '../types'

type SortKey = 'updated' | 'created' | 'title'

const SORTS: Array<{ value: SortKey; key: string }> = [
  { value: 'updated', key: 'lib.sort.updated' },
  { value: 'created', key: 'lib.sort.created' },
  { value: 'title', key: 'lib.sort.title' },
]

function sortDecks(decks: Deck[], key: SortKey): Deck[] {
  const out = decks.slice()
  if (key === 'title') out.sort((a, b) => a.title.localeCompare(b.title, 'zh'))
  else if (key === 'created') out.sort((a, b) => b.createdAt - a.createdAt)
  else out.sort((a, b) => (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt))
  return out
}

/**
 * Post-import choice: edit the imported deck as-is, or hand it to AI as
 * material for a full regeneration ("AI 重构"). The rebuild rides the material
 * channel — deckToMaterial serializes the deck as an outline, so the fidelity
 * rule keeps its facts and the outline-following rule keeps its structure,
 * while generation freely picks better layouts. Output is a NEW deck; the
 * imported one stays untouched in the library.
 */
function offerRestyle(host: HTMLElement, deck: Deck): void {
  host.querySelector('.sharepanel')?.remove()
  const wrap = document.createElement('div')
  wrap.className = 'sharepanel sharepanel--fixed'
  wrap.innerHTML = `
    <div class="sharepanel__card">
      <h3>${t('imp.doneTitle').replace('{n}', String(deck.slides.length))}</h3>
      <p class="sharepanel__hint">${t('imp.choiceHint')}</p>
      <div class="sharepanel__actions">
        <button class="btn btn--primary btn--sm" data-imp-rebuild>${icons.deckMagic} ${t('imp.rebuild')}</button>
        <button class="btn btn--sm" data-imp-edit>${icons.edit} ${t('imp.editAsIs')}</button>
      </div>
    </div>`
  host.appendChild(wrap)
  wrap.addEventListener('click', (e) => {
    const el = e.target as HTMLElement
    if (e.target === wrap) wrap.remove() // dismiss = stay in the library
    else if (el.closest('[data-imp-edit]')) {
      wrap.remove()
      navigate(`#/edit/${deck.id}`)
    } else if (el.closest('[data-imp-rebuild]')) {
      wrap.remove()
      void Promise.all([import('../lib/deckMaterial'), import('./guided')]).then(
        ([{ deckToMaterial }, { startGuidedGeneration }]) => {
          startGuidedGeneration(deck.title, { material: deckToMaterial(deck) })
        },
      )
    }
  })
}

export function renderLibrary(view: HTMLElement): () => void {
  const thumbCleanups: Array<() => void> = []
  let all: Deck[] = []
  let query = ''
  let sort: SortKey = 'updated'

  view.innerHTML = `
    <div class="section-head library-head">
      <h2>${t('nav.library')}</h2>
      <div class="library-right">
        <div class="library-tools" data-tools hidden>
          <div class="search"><span class="search__icon">${icons.search}</span>
            <input class="search__input" data-search placeholder="${escapeHtml(t('lib.searchPlaceholder'))}" />
          </div>
          <select class="form-input library-sort" data-sort>
            ${SORTS.map((s) => `<option value="${s.value}">${escapeHtml(t(s.key))}</option>`).join('')}
          </select>
        </div>
        <div class="library-io">
          <button class="btn btn--ghost btn--sm" data-import-pptx title="${escapeHtml(t('imp.hint'))}">${icons.pptx} ${t('imp.button')}</button>
          <button class="btn btn--ghost btn--sm" data-backup title="${escapeHtml(t('lib.backupHint'))}">${icons.download} ${t('lib.backup')}</button>
          <button class="btn btn--ghost btn--sm" data-restore title="${escapeHtml(t('lib.restoreHint'))}">${icons.upload} ${t('lib.restore')}</button>
          <input type="file" accept="application/json,.json" hidden data-restore-file>
          <input type="file" accept=".pptx,application/vnd.openxmlformats-officedocument.presentationml.presentation" hidden data-pptx-file>
        </div>
      </div>
    </div>
    <p class="library-sync" data-account-hint></p>
    <div data-body>${t('common.loading')}</div>`

  const body = view.querySelector<HTMLElement>('[data-body]')!
  const tools = view.querySelector<HTMLElement>('[data-tools]')!
  const searchEl = view.querySelector<HTMLInputElement>('[data-search]')!
  const sortEl = view.querySelector<HTMLSelectElement>('[data-sort]')!
  const restoreFileEl = view.querySelector<HTMLInputElement>('[data-restore-file]')!

  view.querySelector('[data-backup]')!.addEventListener('click', async () => {
    if (!all.length) {
      toast(t('lib.backupEmpty'))
      return
    }
    const backup = await buildBackup(Date.now())
    downloadText(backupFilename(Date.now()), JSON.stringify(backup, null, 2))
    toast(t('lib.backupDone').replace('{n}', String(backup.decks.length)))
  })
  view.querySelector('[data-restore]')!.addEventListener('click', () => restoreFileEl.click())

  // Import a .pptx as an editable deck (parser is a lazy chunk).
  const pptxFileEl = view.querySelector<HTMLInputElement>('[data-pptx-file]')!
  const pptxBtn = view.querySelector<HTMLButtonElement>('[data-import-pptx]')!
  pptxBtn.addEventListener('click', () => pptxFileEl.click())
  pptxFileEl.addEventListener('change', async () => {
    const file = pptxFileEl.files?.[0]
    pptxFileEl.value = ''
    if (!file) return
    pptxBtn.disabled = true
    toast(t('imp.start'))
    try {
      const { importPptx } = await import('../import/pptx')
      const spec = await importPptx(await file.arrayBuffer(), file.name)
      const { normalizeDeck } = await import('../render/normalize')
      const deck = normalizeDeck(spec, { prompt: file.name, id: crypto.randomUUID() })
      await saveDeck(deck)
      toast(t('imp.done').replace('{n}', String(deck.slides.length)))
      offerRestyle(view, deck)
    } catch (e) {
      toast((e as Error)?.message || t('imp.failed'))
    } finally {
      pptxBtn.disabled = false
    }
  })
  restoreFileEl.addEventListener('change', async () => {
    const file = restoreFileEl.files?.[0]
    restoreFileEl.value = ''
    if (!file) return
    try {
      let decks = await parseBackupFile(file)
      // Never silently roll back a deck edited AFTER the backup was taken:
      // ask, and on "cancel" restore everything else.
      const newer = decks.filter((d) => {
        const cur = all.find((x) => x.id === d.id)
        return !!cur && cur.updatedAt > d.updatedAt
      })
      let skipped = 0
      if (newer.length && !confirm(t('lib.restoreOverwrite').replace('{n}', String(newer.length)))) {
        const ids = new Set(newer.map((d) => d.id))
        decks = decks.filter((d) => !ids.has(d.id))
        skipped = newer.length
      }
      const n = decks.length ? await restoreDecks(decks) : 0
      toast(
        skipped
          ? t('lib.restoreDoneSkipped').replace('{n}', String(n)).replace('{s}', String(skipped))
          : t('lib.restoreDone').replace('{n}', String(n)),
      )
      await reload()
    } catch {
      toast(t('lib.restoreFailed'))
    }
  })

  const drawCards = (decks: Deck[]) => {
    thumbCleanups.splice(0).forEach((fn) => fn())

    if (!decks.length) {
      // Distinguish "no decks at all" from "none match the search".
      if (all.length && query) {
        body.innerHTML = `<div class="empty"><h3>${t('lib.noMatch')}</h3><p>${t('lib.noMatchHint')}</p></div>`
        return
      }
      body.innerHTML = `
        <div class="empty">
          ${icons.empty}
          <h3>${t('lib.emptyTitle')}</h3>
          <p>${t('lib.emptyHint')}</p>
          <button class="btn btn--primary" data-new>${icons.sparkles} ${t('lib.emptyCta')}</button>
        </div>`
      body.querySelector('[data-new]')!.addEventListener('click', () => navigate('#/'))
      return
    }

    body.innerHTML = `<div class="deck-grid" data-grid></div>`
    const grid = body.querySelector<HTMLElement>('[data-grid]')!

    for (const deck of decks) {
      const card = document.createElement('div')
      card.className = 'deck-card'
      card.tabIndex = 0
      card.setAttribute('role', 'link')
      card.setAttribute('aria-label', deck.title)
      card.innerHTML = `
        <div class="thumb"></div>
        <div class="deck-card__body">
          <div class="deck-card__title">${escapeHtml(deck.title)}</div>
          <div class="deck-card__meta">
            <span>${deck.slides.length} ${t('unit.pages')} · ${formatDate(deck.createdAt)}</span>
            <div class="deck-card__actions">
              <button class="icon-btn" data-edit aria-label="${t('lib.action.edit')}" title="${t('lib.action.edit')}">${icons.edit}</button>
              <button class="icon-btn" data-rename aria-label="${t('lib.action.rename')}" title="${t('lib.action.rename')}">${icons.rename}</button>
              <button class="icon-btn" data-copy aria-label="${t('lib.action.copy')}" title="${t('lib.action.copy')}">${icons.copy}</button>
              <button class="icon-btn" data-del aria-label="${t('lib.action.delete')}" title="${t('lib.action.delete')}">${icons.trash}</button>
            </div>
          </div>
        </div>`

      const openDeck = () => navigate(`#/play/${deck.id}`)
      card.addEventListener('click', (e) => {
        if ((e.target as HTMLElement).closest('.deck-card__actions')) return
        openDeck()
      })
      card.addEventListener('keydown', (e) => {
        if ((e.target as HTMLElement).closest('.deck-card__actions')) return
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          openDeck()
        }
      })
      card.querySelector('[data-edit]')!.addEventListener('click', (e) => {
        e.stopPropagation()
        navigate(`#/edit/${deck.id}`)
      })
      card.querySelector('[data-rename]')!.addEventListener('click', async (e) => {
        e.stopPropagation()
        const name = prompt(t('lib.renamePrompt'), deck.title)?.trim()
        if (!name || name === deck.title) return
        const fresh = await getDeck(deck.id)
        if (!fresh) return
        fresh.title = name
        fresh.updatedAt = Date.now()
        await saveDeck(fresh)
        toast(t('lib.renamed'))
        await reload()
      })
      card.querySelector('[data-copy]')!.addEventListener('click', async (e) => {
        e.stopPropagation()
        const copy = await duplicateDeck(deck.id)
        toast(copy ? t('lib.copied') : t('lib.copyFailed'))
        await reload()
      })
      card.querySelector('[data-del]')!.addEventListener('click', async (e) => {
        e.stopPropagation()
        if (!confirm(t('lib.deleteConfirm').replace('{title}', deck.title))) return
        await deleteDeck(deck.id)
        toast(t('lib.deleted'))
        await reload()
      })

      grid.appendChild(card)
      thumbCleanups.push(mountThumb(card.querySelector<HTMLElement>('.thumb')!, deck))
    }
  }

  const render = () => {
    tools.hidden = all.length === 0
    const q = query.trim().toLowerCase()
    const filtered = q ? all.filter((d) => d.title.toLowerCase().includes(q)) : all
    drawCards(sortDecks(filtered, sort))
  }

  const reload = async () => {
    all = await listDecks()
    render()
  }

  searchEl.addEventListener('input', () => {
    query = searchEl.value
    render()
  })
  sortEl.addEventListener('change', () => {
    sort = sortEl.value as SortKey
    render()
  })

  const paintAccount = () => {
    const hint = view.querySelector<HTMLElement>('[data-account-hint]')
    if (!hint) return
    const user = getSessionUser()
    hint.innerHTML = user
      ? t('lib.synced').replace('{email}', escapeHtml(user.email))
      : `${escapeHtml(t('lib.guestHint'))} <a href="#/login">${escapeHtml(t('nav.login'))}</a>`
  }
  paintAccount()
  const offSession = onSession(paintAccount)
  const onDecks = () => {
    void reload()
  }
  window.addEventListener(DECKS_CHANGED, onDecks)

  reload().catch(() => {
    body.innerHTML = `<div class="empty"><h3>${t('lib.readError')}</h3><p>${t('lib.readErrorHint')}</p></div>`
  })

  return () => {
    offSession()
    window.removeEventListener(DECKS_CHANGED, onDecks)
    thumbCleanups.forEach((fn) => fn())
  }
}
