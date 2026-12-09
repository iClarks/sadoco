import { getDeck } from '../store/db'
import { persistDeck } from '../lib/persist'
import { getSampleDeck } from '../sample'
import { mountPlayer, type PlayerHandle } from '../player/player'
import { populateDeckImages } from '../images/search'
import { loadSettings } from '../llm/settings'
import { navigate } from '../router'
import { icons } from '../lib/icons'
import { t } from '../i18n'
import { toast } from '../lib/toast'
import { bumpEditCounter } from '../lib/editCounters'
import { downloadStandalone } from '../export/standalone'
import { openPresenter, type PresenterHandle } from '../player/presenter'
import { startNarration, type NarratorHandle } from '../player/narrate'
import { deckBudget, fmtClock } from '../player/rehearse'
import { openStylePicker } from './stylePicker'
import { openSharePanel } from './sharePanel'
import { openRewritePanel } from './rewritePanel'
import { openRefinePanel } from './refinePanel'
import { openGlobalEditPanel } from './globalEditPanel'
import { abstractBg, abstractBgWith } from '../images/abstract'
import { applyCustomTheme, customAbstractPalette, isLightCustom } from '../render/customTheme'
import { fitSlide } from '../render/fit'
import { escapeHtml } from '../lib/markdown'
import { readingHtml } from './readView'
import { renderSlideInner } from '../render/layouts'
import type { Deck, Slide, ThemeName } from '../types'

/**
 * Deck playback screen. `shareData` (route `#/s/<blob>`) plays a deck decoded
 * from the URL itself — nothing is persisted unless the viewer saves a copy.
 */
export function renderViewer(view: HTMLElement, id: string, shareData?: string): () => void {
  let player: PlayerHandle | null = null
  let loadedDeck: Deck | null = null
  let presenter: PresenterHandle | null = null
  let narrator: NarratorHandle | null = null
  let hideTimer = 0
  let timerInt = 0
  let rehInterval = 0
  const imgAbort = new AbortController()
  // Ephemeral decks (built-in sample, URL-shared) must never write to the library.
  const persistable = id !== 'sample' && !shareData

  // Keep the screen awake while presenting — phones otherwise dim mid-slide.
  // Best-effort (API missing / permission denied → silently skipped). The lock
  // is auto-released whenever the tab is hidden, so re-acquire on return.
  let wakeLock: WakeLockSentinel | null = null
  const acquireWakeLock = (): void => {
    navigator.wakeLock
      ?.request('screen')
      .then((s) => {
        wakeLock = s
      })
      .catch(() => {})
  }
  const onVisibility = (): void => {
    if (document.visibilityState === 'visible') acquireWakeLock()
  }
  acquireWakeLock()
  document.addEventListener('visibilitychange', onVisibility)

  view.innerHTML = `
    <div class="viewer">
      <div class="viewer__bar show">
        <button class="btn btn--sm viewer__back" data-back><span class="viewer__back-icon" aria-hidden="true">${icons.back}</span><span class="viewer__back-label">${t('common.back')}</span></button>
        <div class="viewer__title" data-title></div>
        <span class="viewer__timer" data-timer title="${t('viewer.timerTitle')}">${icons.clock}<b>00:00</b></span>
      </div>
      <div class="viewer__dock" data-dock>
        <button class="btn btn--sm" type="button" data-prev>${t('viewer.prev')}</button>
        <button class="btn btn--sm" type="button" data-next>${t('viewer.next')}</button>
        <button class="btn btn--sm" type="button" data-notes>${icons.note}<span>${t('viewer.notesShort')}</span></button>
        <button class="btn btn--sm" type="button" data-read-toggle hidden>${t('viewer.seeSlides')}</button>
        <button class="btn btn--sm viewer__more" type="button" data-more aria-expanded="false" aria-controls="viewer-tools">${t('viewer.moreShort')}</button>
      </div>
      <div class="viewer__tools" id="viewer-tools" data-tools>
        <button class="btn btn--primary btn--sm" type="button" data-save-shared hidden>${icons.save} ${t('share.saveCopy')}</button>
        <button class="btn btn--primary btn--sm" type="button" data-make-own hidden>${icons.sparkles} ${t('share.makeOwn')}</button>
        <p class="viewer__group">${t('viewer.group.play')}</p>
        <button class="btn btn--sm" type="button" data-step>${icons.steps}<span>${t('viewer.stepMode')}</span></button>
        <button class="btn btn--sm" type="button" data-narrate>${icons.speaker}<span>${t('viewer.narrate')}</span></button>
        <button class="btn btn--sm" type="button" data-rehearse>${icons.stopwatch}<span>${t('reh.button')}</span></button>
        <button class="btn btn--sm" type="button" data-presenter>${icons.presenter}<span>${t('viewer.presenter')}</span></button>
        <button class="btn btn--sm" type="button" data-overview>${icons.grid}<span>${t('viewer.overview')}</span></button>
        <button class="btn btn--sm" type="button" data-full>${icons.expand}<span>${t('viewer.fullscreen')}</span></button>
        <button class="btn btn--sm" type="button" data-help>${icons.keyboard}<span>${t('viewer.shortcuts')}</span></button>
        <button class="btn btn--sm" type="button" data-edit hidden>${icons.edit}<span>${t('lib.action.edit')}</span></button>
        <p class="viewer__group">${t('viewer.group.ai')}</p>
        <button class="btn btn--sm" type="button" data-notes-gen>${icons.mic}<span>${t('viewer.genNotes')}</span></button>
        <button class="btn btn--sm" type="button" data-rewrite hidden>${icons.sparkles}<span>${t('rw.button')}</span></button>
        <button class="btn btn--sm" type="button" data-refine hidden>${icons.wand}<span>${t('refine.button')}</span></button>
        <button class="btn btn--sm" type="button" data-gedit hidden>${icons.deckMagic}<span>${t('ge.button')}</span></button>
        <p class="viewer__group">${t('viewer.group.export')}</p>
        <button class="btn btn--sm" type="button" data-print>${icons.print}<span>${t('viewer.print')}</span></button>
        <button class="btn btn--sm" type="button" data-export>${icons.download}<span>${t('viewer.exportHtml')}</span></button>
        <button class="btn btn--sm" type="button" data-pptx>${icons.pptx}<span>${t('viewer.exportPptx')}</span></button>
        <p class="viewer__group">${t('viewer.group.share')}</p>
        <button class="btn btn--sm" type="button" data-style>${icons.palette}<span>${t('style.button')}</span></button>
        <button class="btn btn--sm" type="button" data-share>${icons.share}<span>${t('share.button')}</span></button>
      </div>
      <div class="viewer__notes" data-notes-panel hidden></div>
      <div class="rehearse-hud" data-rehearse-hud hidden>
        <span class="rehearse-hud__page"><b data-reh-cur>0:00</b> / <span data-reh-budget>0:00</span></span>
        <span class="rehearse-hud__total" data-reh-total></span>
      </div>
      <div class="viewer__help" data-help-panel hidden>
        <div class="viewer__help-card">
          <h3>${t('viewer.help.title')}</h3>
          <ul>
            <li><kbd>←</kbd> <kbd>→</kbd> ${t('viewer.help.nav')}</li>
            <li><kbd>F</kbd> ${t('viewer.fullscreenShort')} · <kbd>O</kbd> ${t('viewer.overviewShort')}</li>
            <li><kbd>S</kbd> ${t('viewer.help.speaker')}</li>
            <li><kbd>Esc</kbd> ${t('viewer.help.esc')}</li>
            <li>${t('viewer.help.mobile')}</li>
          </ul>
          <button class="btn btn--sm" data-help-close>${t('common.gotIt')}</button>
        </div>
      </div>
      <div class="viewer__mount" data-mount></div>
      <div class="readview" data-read><div class="readview__scroll" data-read-body></div></div>
      <div class="rotate-hint" data-rotate-hint>
        <div class="rotate-hint__icon">${icons.rotate}</div>
        <div class="rotate-hint__copy">
          <p class="rotate-hint__title">${t('viewer.rotate.title')}</p>
          <p class="rotate-hint__sub">${t('viewer.rotate.sub')}</p>
        </div>
        <button class="btn btn--sm" type="button" data-rotate-dismiss>${t('viewer.rotate.dismiss')}</button>
      </div>
    </div>`

  const viewerEl = view.querySelector<HTMLElement>('.viewer')!
  const bar = view.querySelector<HTMLElement>('.viewer__bar')!
  const titleEl = view.querySelector<HTMLElement>('[data-title]')!
  const mount = view.querySelector<HTMLElement>('[data-mount]')!

  const goBack = () => {
    if (window.history.length > 1) window.history.back()
    else navigate('#/library')
  }

  // Auto-hide the top bar; reveal handles cursor hiding for the deck itself.
  // Also nudge on tap (pointerdown) so touch users — who fire no mousemove —
  // can bring the bar back to reach 返回 / 总览 after it hides.
  const toolsEl = view.querySelector<HTMLElement>('[data-tools]')!
  const moreBtn = view.querySelector<HTMLButtonElement>('[data-more]')!
  const setToolsOpen = (open: boolean) => {
    toolsEl.classList.toggle('open', open)
    moreBtn.setAttribute('aria-expanded', open ? 'true' : 'false')
  }
  const nudgeBar = () => {
    bar.classList.add('show')
    window.clearTimeout(hideTimer)
    // Keep the bar up while the tool sheet is open so it isn't faded out.
    if (toolsEl.classList.contains('open')) return
    hideTimer = window.setTimeout(() => bar.classList.remove('show'), 2600)
  }
  viewerEl.addEventListener('mousemove', nudgeBar)
  viewerEl.addEventListener('pointerdown', (e) => {
    const target = e.target as HTMLElement
    if (!toolsEl.contains(target) && !target.closest('[data-more]')) setToolsOpen(false)
    nudgeBar()
  })
  nudgeBar()

  // Phones and tablets tuck secondary tools into a sheet; a tool click closes it.
  moreBtn.addEventListener('click', (e) => {
    e.stopPropagation()
    setToolsOpen(!toolsEl.classList.contains('open'))
    nudgeBar()
  })
  toolsEl.addEventListener('click', () => {
    setToolsOpen(false)
    nudgeBar()
  })
  viewerEl.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && toolsEl.classList.contains('open')) {
      e.stopPropagation()
      setToolsOpen(false)
      moreBtn.focus()
    }
  })

  // Portrait phones offer a landscape banner above the page-turn dock.
  // One dismissal is remembered on this browser.
  const ROTATE_KEY = 'ppt2html.rotateDismissed'
  try {
    if (localStorage.getItem(ROTATE_KEY) === '1') viewerEl.classList.add('rotate-dismissed')
  } catch {
    /* private mode */
  }
  view.querySelector('[data-rotate-dismiss]')!.addEventListener('click', () => {
    viewerEl.classList.add('rotate-dismissed')
    try {
      localStorage.setItem(ROTATE_KEY, '1')
    } catch {
      /* private mode */
    }
  })

  // Reading layout is portrait-only and never writes back onto the slide.
  // "slide" is an explicit choice; the default on a portrait phone is reading.
  const READ_KEY = 'ppt2html.readmode'
  const portraitMq = window.matchMedia('(orientation: portrait) and (max-width: 759px)')
  const readBody = view.querySelector<HTMLElement>('[data-read-body]')!
  const readToggle = view.querySelector<HTMLButtonElement>('[data-read-toggle]')!
  const paintRead = (index: number) => {
    const slide = loadedDeck?.slides[index]
    readBody.innerHTML = slide ? readingHtml(slide) : ''
  }
  const readChoice = (): string | null => {
    try {
      return localStorage.getItem(READ_KEY)
    } catch {
      return null
    }
  }
  const applyReadMode = () => {
    const on = portraitMq.matches && readChoice() !== 'slide'
    viewerEl.classList.toggle('viewer--read', on)
    readToggle.hidden = !portraitMq.matches
    readToggle.textContent = on ? t('viewer.seeSlides') : t('viewer.seeRead')
  }
  applyReadMode()
  portraitMq.addEventListener('change', applyReadMode)
  readToggle.addEventListener('click', () => {
    const next = viewerEl.classList.contains('viewer--read') ? 'slide' : 'read'
    try {
      localStorage.setItem(READ_KEY, next)
    } catch {
      /* private mode */
    }
    applyReadMode()
  })

  view.querySelector('[data-prev]')!.addEventListener('click', () => player?.prev())
  view.querySelector('[data-next]')!.addEventListener('click', () => player?.next())
  view.querySelector('[data-back]')!.addEventListener('click', goBack)
  view.querySelector('[data-overview]')!.addEventListener('click', () => player?.toggleOverview())
  view.querySelector('[data-print]')!.addEventListener('click', () => window.print())

  // Print prep: the player only overflow-fits a slide when it's shown, so pages
  // never visited would print "raw" — long titles clipped by the per-page
  // overflow:hidden. Fit every slide right before printing (covers both the
  // toolbar button and Ctrl+P — beforeprint fires for window.print() too).
  const fitAllForPrint = () => {
    // reveal.css ships "paper" print rules under `html:not(.print-pdf)` (auto
    // heights, 60px/20px padding, 24pt headings, every div forced to block) with
    // !important and a higher specificity than player.css — they used to shrink
    // and reflow every printed page. Flagging print-pdf switches that whole block
    // off so the player's own 1280×720 page layout applies; cleared afterprint.
    document.documentElement.classList.add('print-pdf')
    // Print and PDF stay on the 16:9 canvas. Reading mode is display-only.
    viewerEl.classList.remove('viewer--read')
    mount.querySelectorAll<HTMLElement>('.reveal .slides > section').forEach((sec) => {
      const prev = { display: sec.style.display, visibility: sec.style.visibility }
      sec.style.display = 'block'
      sec.style.visibility = 'hidden'
      fitSlide(sec)
      sec.style.display = prev.display
      sec.style.visibility = prev.visibility
    })
  }
  const afterPrint = () => {
    document.documentElement.classList.remove('print-pdf')
    applyReadMode()
  }
  window.addEventListener('beforeprint', fitAllForPrint)
  window.addEventListener('afterprint', afterPrint)

  // Export the deck as a single, offline-playable .html file.
  view.querySelector('[data-export]')!.addEventListener('click', () => {
    if (!loadedDeck) return
    downloadStandalone(loadedDeck, Date.now())
    toast(t('viewer.exportHtmlDone'))
  })

  // Export an editable PowerPoint (pptxgenjs is loaded on demand).
  const pptxBtn = view.querySelector<HTMLButtonElement>('[data-pptx]')!
  pptxBtn.addEventListener('click', () => {
    if (!loadedDeck) return
    pptxBtn.disabled = true
    toast(t('viewer.exportPptxStart'))
    import('../export/pptx')
      .then(({ exportPptx }) => exportPptx(loadedDeck!))
      .then(() => toast(t('viewer.exportPptxDone')))
      .catch(() => toast(t('viewer.exportPptxFailed')))
      .finally(() => {
        pptxBtn.disabled = false
      })
  })

  // Presenter view: a second window with notes, timer and a next-slide preview.
  const togglePresenter = () => {
    if (presenter && !presenter.closed()) {
      presenter.focus()
      return
    }
    // A previously-opened window the user closed leaves a stale ticker — clear it.
    presenter?.close()
    if (!loadedDeck || !player) return
    presenter = openPresenter(loadedDeck, player)
    if (!presenter) toast(t('viewer.presenterBlocked'))
  }
  view.querySelector('[data-presenter]')!.addEventListener('click', togglePresenter)

  // `S` opens the presenter view (unless the user is typing in a field).
  const onKey = (e: KeyboardEvent) => {
    const el = e.target as HTMLElement | null
    if (el && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) return
    if ((e.key === 's' || e.key === 'S') && !e.metaKey && !e.ctrlKey && !e.altKey) {
      e.preventDefault()
      togglePresenter()
    }
  }
  window.addEventListener('keydown', onKey)
  view.querySelector('[data-full]')!.addEventListener('click', () => {
    if (document.fullscreenElement) document.exitFullscreen()
    else viewerEl.requestFullscreen?.()
  })

  // Elapsed-time clock in the bar. Click to reset — handy when rehearsing.
  const timerEl = view.querySelector<HTMLElement>('[data-timer]')!
  const timerOut = timerEl.querySelector('b')!
  let startedAt = Date.now()
  const fmt = (ms: number) => {
    const s = Math.max(0, Math.floor(ms / 1000))
    const hh = Math.floor(s / 3600)
    const mm = Math.floor((s % 3600) / 60)
    const ss = s % 60
    const pad = (n: number) => String(n).padStart(2, '0')
    return hh ? `${hh}:${pad(mm)}:${pad(ss)}` : `${pad(mm)}:${pad(ss)}`
  }
  const tick = () => (timerOut.textContent = fmt(Date.now() - startedAt))
  timerInt = window.setInterval(tick, 1000)
  timerEl.addEventListener('click', () => {
    startedAt = Date.now()
    tick()
  })

  // Speaker-notes panel: an inline strip at the bottom (no popup window, so it
  // works on phones too). Content is refreshed on every slide change below.
  const notesPanel = view.querySelector<HTMLElement>('[data-notes-panel]')!
  const notesBtn = view.querySelector<HTMLButtonElement>('[data-notes]')!
  let notesOn = false
  const setNote = (text?: string) => {
    notesPanel.textContent = ''
    if (text && text.trim()) {
      notesPanel.textContent = text
    } else {
      const em = document.createElement('em')
      em.textContent = t('viewer.noNote')
      notesPanel.appendChild(em)
    }
  }
  notesBtn.addEventListener('click', () => {
    notesOn = !notesOn
    notesPanel.hidden = !notesOn
    notesBtn.classList.toggle('active', notesOn)
  })

  // Keyboard-shortcuts help overlay.
  const helpPanel = view.querySelector<HTMLElement>('[data-help-panel]')!
  const toggleHelp = (show: boolean) => (helpPanel.hidden = !show)
  view.querySelector('[data-help]')!.addEventListener('click', () => toggleHelp(!!helpPanel.hidden))
  view.querySelector('[data-help-close]')!.addEventListener('click', () => toggleHelp(false))
  helpPanel.addEventListener('click', (e) => {
    if (e.target === helpPanel) toggleHelp(false)
  })

  const load = shareData
    ? import('../lib/share').then(({ decodeDeckFromHash }) => decodeDeckFromHash(shareData))
    : id === 'sample'
      ? Promise.resolve(getSampleDeck())
      : getDeck(id)
  load
    .then((deck) => {
      if (!deck) {
        mount.innerHTML = `<div class="empty" style="color:#fff"><h3>${t('viewer.notFound')}</h3><p>${t('viewer.notFoundHint')}</p></div>`
        return
      }
      loadedDeck = deck
      titleEl.textContent = deck.title
      const editBtn = view.querySelector<HTMLButtonElement>('[data-edit]')!
      if (persistable) {
        editBtn.hidden = false
        editBtn.addEventListener('click', () => navigate(`#/edit/${id}`))
      }
      // A shared deck lives only in the URL — offer to keep a copy, and invite
      // the receiver to make their own (they're the likeliest next creator).
      if (shareData) {
        const keepBtn = view.querySelector<HTMLButtonElement>('[data-save-shared]')!
        keepBtn.hidden = false
        keepBtn.addEventListener('click', () => {
          const copy: Deck = { ...deck, id: crypto.randomUUID(), createdAt: Date.now(), updatedAt: Date.now() }
          void persistDeck(copy).then((ok) => {
            if (!ok) return
            toast(t('share.savedCopy'))
            navigate(`#/play/${copy.id}`)
          })
        })
        const makeBtn = view.querySelector<HTMLButtonElement>('[data-make-own]')!
        makeBtn.hidden = false
        makeBtn.addEventListener('click', () => navigate('#/'))
      }
      player = mountPlayer(mount, deck)
      // Slide-change callbacks go through this registry so a REMOUNT (needed
      // by structural whole-deck edits: dropped/reordered pages invalidate the
      // baked page numbers and reveal's section list) can re-register them on
      // the fresh player instead of silently losing position memory, the
      // rehearse HUD and the notes panel.
      const slideChangeCbs: Array<(num: number, total: number) => void> = []
      const onSlide = (cb: (num: number, total: number) => void): void => {
        slideChangeCbs.push(cb)
        player!.onSlideChange(cb)
      }
      const remountPlayer = (posOverride?: number): void => {
        const pos = Math.min(posOverride ?? curNum, deck.slides.length)
        player?.destroy()
        player = mountPlayer(mount, deck)
        for (const cb of slideChangeCbs) player.onSlideChange(cb)
        if (pos > 1) {
          try {
            player.reveal.slide(pos - 1)
          } catch {
            /* best-effort */
          }
        }
        setNote(deck.slides[Math.min(pos, deck.slides.length) - 1]?.note)
      }
      const stepBtn = view.querySelector<HTMLButtonElement>('[data-step]')!
      stepBtn.classList.toggle('active', player.stepMode())
      stepBtn.addEventListener('click', () => {
        const on = !player!.stepMode()
        player!.setStepMode(on)
        stepBtn.classList.toggle('active', on)
        toast(on ? t('viewer.stepOn') : t('viewer.stepOff'))
      })

      // Narrated auto-play: speech synthesis reads each page's script, then
      // advances — the deck plays itself. Click again to stop.
      const narrateBtn = view.querySelector<HTMLButtonElement>('[data-narrate]')!
      const narrateStopped = (msg: string): void => {
        narrator = null
        narrateBtn.classList.remove('active')
        toast(msg)
      }
      narrateBtn.addEventListener('click', () => {
        if (narrator?.active()) {
          narrator.stop()
          narrateStopped(t('viewer.narrateOff'))
          return
        }
        narrator = startNarration(deck, player!, {
          onEnd: () => narrateStopped(t('viewer.narrateEnd')),
        })
        if (!narrator) {
          toast(t('viewer.narrateNoTts'))
          return
        }
        narrateBtn.classList.add('active')
        toast(t('viewer.narrateOn'))
      })

      // Rehearsal mode: per-page speaking budgets estimated from the script
      // (~4 CJK chars/sec, ~2.5 EN words/sec). The HUD turns amber at 80% of
      // the page budget and red past it; toggling off shows a per-page recap.
      const rehBtn = view.querySelector<HTMLButtonElement>('[data-rehearse]')!
      const rehHud = view.querySelector<HTMLElement>('[data-rehearse-hud]')!
      const rehCur = rehHud.querySelector<HTMLElement>('[data-reh-cur]')!
      const rehBudgetEl = rehHud.querySelector<HTMLElement>('[data-reh-budget]')!
      const rehTotalEl = rehHud.querySelector<HTMLElement>('[data-reh-total]')!
      let rehearsing = false
      let rehPages: number[] = []
      let rehTotal = 0
      let rehActual: number[] = []
      let rehPage = 1
      let rehStart = 0

      const rehSpentHere = () => (rehActual[rehPage - 1] ?? 0) + (Date.now() - rehStart) / 1000
      const rehPaint = () => {
        const spent = rehSpentHere()
        const budget = rehPages[rehPage - 1] ?? 8
        rehCur.textContent = fmtClock(spent)
        rehBudgetEl.textContent = fmtClock(budget)
        rehHud.classList.toggle('warn', spent >= budget * 0.8 && spent < budget)
        rehHud.classList.toggle('over', spent >= budget)
        const totalSpent = rehActual.reduce((a, b) => a + (b ?? 0), 0) + (Date.now() - rehStart) / 1000
        rehTotalEl.textContent = `${t('reh.total')} ${fmtClock(totalSpent)} / ${fmtClock(rehTotal)}`
      }
      const rehCommit = () => {
        rehActual[rehPage - 1] = rehSpentHere()
        rehStart = Date.now()
      }
      onSlide((num) => {
        if (!rehearsing || num === rehPage) return
        rehCommit()
        rehPage = num
        rehPaint()
      })

      const rehSummary = () => {
        const rows = rehActual
          .map((sec, i) => ({ i, sec: sec ?? 0, budget: rehPages[i] }))
          .filter((r) => r.sec >= 1)
        const totalSpent = rows.reduce((a, r) => a + r.sec, 0)
        const wrap = document.createElement('div')
        wrap.className = 'rehearse-summary'
        wrap.innerHTML = `
          <div class="rehearse-summary__card">
            <h3>${t('reh.summaryTitle')}</h3>
            <p class="rehearse-summary__total">${t('reh.summaryTotal')
              .replace('{a}', fmtClock(totalSpent))
              .replace('{b}', fmtClock(rehTotal))}</p>
            <div class="rehearse-summary__rows">
              ${rows
                .map((r) => {
                  const pct = Math.min(100, (r.sec / Math.max(1, r.budget)) * 100)
                  const over = r.sec > r.budget
                  const label = loadedDeck!.slides[r.i]?.title || `${r.i + 1}`
                  return `<div class="rehearse-summary__row${over ? ' over' : ''}">
                    <span class="rehearse-summary__name">${r.i + 1}. ${escapeHtml(label.replace(/\*\*/g, '').slice(0, 18))}</span>
                    <span class="rehearse-summary__time">${fmtClock(r.sec)} / ${fmtClock(r.budget)}${over ? ` · ${t('reh.over')}` : ''}</span>
                    <i style="width:${pct.toFixed(0)}%"></i>
                  </div>`
                })
                .join('')}
            </div>
            <button class="btn btn--sm" data-reh-close>${t('common.gotIt')}</button>
          </div>`
        viewerEl.appendChild(wrap)
        wrap.addEventListener('click', (e) => {
          if (e.target === wrap || (e.target as HTMLElement).closest('[data-reh-close]')) wrap.remove()
        })
      }

      rehBtn.addEventListener('click', () => {
        if (rehearsing) {
          rehCommit()
          rehearsing = false
          window.clearInterval(rehInterval)
          rehHud.hidden = true
          rehBtn.classList.remove('active')
          rehSummary()
          return
        }
        const budget = deckBudget(deck)
        rehPages = budget.pages
        rehTotal = budget.total
        rehActual = []
        rehPage = curNum
        rehStart = Date.now()
        rehearsing = true
        rehHud.hidden = false
        rehBtn.classList.add('active')
        // Rehearsing means reading the script — surface it.
        if (!notesOn) notesBtn.click()
        rehPaint()
        rehInterval = window.setInterval(rehPaint, 500)
        toast(t('reh.on').replace('{t}', fmtClock(rehTotal)))
      })

      // One-click restyle: swap the theme (built-in class OR a custom inline
      // palette) live and re-roll any abstract backgrounds to follow the new
      // colors. No regeneration.
      const setBaseTheme = (base: ThemeName): void => {
        player!.root.classList.remove(`theme-${deck.theme}`)
        player!.root.classList.add(`theme-${base}`)
        deck.theme = base
      }
      view.querySelector('[data-style]')!.addEventListener('click', () => {
        openStylePicker(viewerEl, { theme: deck.theme, custom: deck.customTheme }, (sel) => {
          const style = loadSettings().images.abstractStyle
          let label: string
          if (sel.kind === 'builtin') {
            deck.customTheme = undefined
            applyCustomTheme(player!.root, undefined)
            setBaseTheme(sel.theme)
            deck.slides.forEach((s, i) => {
              if (s.bg?.source !== 'abstract') return
              s.bg = abstractBg(`${deck.title}#${i}#${sel.theme}`, sel.theme, style)
              player!.setSlideBackground(i, s.bg)
            })
            label = t(`theme.${sel.theme}`)
          } else {
            const ct = sel.theme
            deck.customTheme = ct
            // Keep a neutral base class matching lightness so no named-theme
            // signature (noir caps, rose skew) bleeds through; inline vars win.
            setBaseTheme(isLightCustom(ct) ? 'ink' : 'aurora')
            applyCustomTheme(player!.root, ct)
            const pal = customAbstractPalette(ct)
            deck.slides.forEach((s, i) => {
              if (s.bg?.source !== 'abstract') return
              s.bg = abstractBgWith(`${deck.title}#${i}#${ct.bg}${ct.accent}`, pal, style)
              player!.setSlideBackground(i, s.bg)
            })
            label = t('style.mine')
          }
          if (persistable) void persistDeck(deck)
          toast(t('style.applied').replace('{name}', label))
        })
      })

      // Share: the deck packed into a copyable URL (+ QR when it fits one).
      view.querySelector('[data-share]')!.addEventListener('click', () => {
        openSharePanel(viewerEl, deck)
      })
      // Remember the playback position per deck (session-scoped): a refresh or
      // an accidental back no longer dumps the presenter to slide 1.
      const posKey = `ppt2html.pos.${id}`
      let posRestored = false
      let curNum = 1
      onSlide((num) => {
        curNum = num
        if (!posRestored) {
          posRestored = true
          const saved = Number(sessionStorage.getItem(posKey))
          if (Number.isFinite(saved) && saved > 1 && saved <= deck.slides.length && num === 1) {
            player?.reveal.slide(saved - 1)
            return
          }
        }
        try {
          sessionStorage.setItem(posKey, String(num))
        } catch {
          /* best-effort */
        }
        setNote(deck.slides[num - 1]?.note)
        presenter?.update(num)
        paintRead(num - 1)
      })

      // In-player AI rewrite of the CURRENT page — the phone-sized editor.
      // The swap is in place (only the `.s` content block + notes aside), so
      // reveal keeps its section element and every registered callback,
      // background and decoration stays live.
      const applyRewrite = (i: number, next: Slide): void => {
        deck.slides[i] = next
        const sec = mount.querySelectorAll<HTMLElement>('.reveal .slides > section')[i]
        const sEl = sec?.querySelector('.s')
        if (sec && sEl) {
          sEl.outerHTML = renderSlideInner(next)
          sec.querySelector('aside.notes')?.remove()
          if (next.note) {
            const aside = document.createElement('aside')
            aside.className = 'notes'
            aside.textContent = next.note
            sec.appendChild(aside)
          }
          try {
            player?.reveal.sync() // re-register fragments for step mode
          } catch {
            /* reveal may be mid-teardown */
          }
          fitSlide(sec)
        }
        setNote(deck.slides[curNum - 1]?.note)
        presenter?.update(curNum)
        paintRead(curNum - 1)
        if (persistable) void persistDeck(deck)
      }
      const rewriteBtn = view.querySelector<HTMLButtonElement>('[data-rewrite]')!
      const refineBtn = view.querySelector<HTMLButtonElement>('[data-refine]')!
      if (persistable) {
        rewriteBtn.hidden = false
        rewriteBtn.addEventListener('click', () => {
          bumpEditCounter('rewriteClicks')
          openRewritePanel(viewerEl, deck, curNum - 1, { apply: applyRewrite })
        })
        // Whole-deck refine pass: mechanical checks pick the pages, the model
        // fixes only those — same in-place apply as the single-page rewrite.
        refineBtn.hidden = false
        refineBtn.addEventListener('click', () => {
          bumpEditCounter('refineClicks')
          openRefinePanel(viewerEl, deck, { apply: applyRewrite })
        })
        // Whole-deck conversational edit: one instruction → visible per-page
        // plan → confirmed batch rewrite. In-place apply for rewrites; drops
        // and reorders replace the slide array and remount the player (baked
        // page numbers and reveal's section list must be rebuilt). Position is
        // restored by slide IDENTITY when the viewed slide survives the
        // recompose — inserts/drops shift page numbers, and coming back "on
        // page 8" showing a different slide reads as a jump. (Undo passes
        // clones, so identity misses there and the number fallback applies.)
        const applyStructure = (slides: Slide[]): void => {
          const idx = slides.indexOf(deck.slides[curNum - 1])
          deck.slides = slides
          if (persistable) void persistDeck(deck)
          remountPlayer(idx >= 0 ? idx + 1 : undefined)
        }
        const geditBtn = view.querySelector<HTMLButtonElement>('[data-gedit]')!
        geditBtn.hidden = false
        geditBtn.addEventListener('click', () => {
          openGlobalEditPanel(viewerEl, deck, { apply: applyRewrite, applyStructure })
        })
      }

      // Full speaker script (逐字稿): a post-pass over the finished deck, batch
      // by batch — each batch is saved as it lands, so failures keep progress.
      const genBtn = view.querySelector<HTMLButtonElement>('[data-notes-gen]')!
      genBtn.addEventListener('click', () => {
        if (!loadedDeck || genBtn.disabled) return
        const hasLong = loadedDeck.slides.some((s) => (s.note ?? '').trim().length > 80)
        if (hasLong && !window.confirm(t('viewer.genNotesConfirm'))) return
        genBtn.disabled = true
        toast(t('viewer.genNotesStart'))
        const total = loadedDeck.slides.length
        genBtn.innerHTML = `${icons.mic} <b>0/${total}</b>`
        import('../llm/notes')
          .then(({ generateSpeakerNotes }) =>
            generateSpeakerNotes(loadedDeck!, loadSettings(), {
              signal: imgAbort.signal,
              onProgress: (done) => {
                genBtn.innerHTML = `${icons.mic} <b>${done}/${total}</b>`
                if (persistable) void persistDeck(loadedDeck!)
                setNote(loadedDeck!.slides[curNum - 1]?.note)
                presenter?.update(curNum)
              },
            }),
          )
          .then(() => {
            toast(t('viewer.genNotesDone'))
            // Surface the result right away.
            if (!notesOn) notesBtn.click()
            setNote(loadedDeck!.slides[curNum - 1]?.note)
          })
          .catch((e) => {
            if ((e as DOMException)?.name === 'AbortError') return
            toast((e as Error)?.message || t('viewer.genNotesFailed'))
          })
          .finally(() => {
            genBtn.disabled = false
            genBtn.innerHTML = icons.mic
          })
      })

      // Background images are fetched lazily, AFTER the deck is on screen, so a
      // slow / rate-limited image search never blocks the deck from opening.
      // Each image patches its slide live and the deck is re-saved so replays
      // (and the editor) get them for free. Sample deck is ephemeral — skip.
      const settings = loadSettings()
      if (id !== 'sample' && settings.images.enabled && deck.slides.some((s) => !s.bg && !s.bgOff)) {
        let saveTimer = 0
        const scheduleSave = () => {
          if (!persistable) return
          window.clearTimeout(saveTimer)
          saveTimer = window.setTimeout(() => void persistDeck(deck), 800)
        }
        void populateDeckImages(deck, settings, {
          signal: imgAbort.signal,
          onImage: (index, bg) => {
            player?.setSlideBackground(index, bg)
            scheduleSave()
          },
        })
          .then(() => {
            if (!imgAbort.signal.aborted && persistable) void persistDeck(deck)
          })
          .catch(() => {
            /* best-effort: a missing background just leaves the theme gradient */
          })
      }
    })
    .catch(() => {
      mount.innerHTML = `<div class="empty" style="color:#fff"><h3>${t('viewer.loadError')}</h3></div>`
    })

  return () => {
    window.clearTimeout(hideTimer)
    window.clearInterval(timerInt)
    window.clearInterval(rehInterval)
    window.removeEventListener('keydown', onKey)
    window.removeEventListener('beforeprint', fitAllForPrint)
    window.removeEventListener('afterprint', afterPrint)
    afterPrint()
    document.removeEventListener('visibilitychange', onVisibility)
    wakeLock?.release().catch(() => {})
    imgAbort.abort()
    narrator?.stop()
    presenter?.close()
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {})
    portraitMq.removeEventListener('change', applyReadMode)
    player?.destroy()
  }
}
