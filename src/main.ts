import './styles/app.css'
import { registerSW } from 'virtual:pwa-register'
import { parseRoute, canLeave, setLeaveGuard, setLangHandler, getLangHandler, navigate, type Route } from './router'
import { icons } from './lib/icons'
import { escapeHtml } from './lib/markdown'
import { showSwUpdateBanner } from './lib/swUpdate'
import { clearToasts } from './lib/toast'
import { renderHome } from './ui/home'
import { renderLibrary } from './ui/library'
import { renderSettings } from './ui/settings'
import { renderDeckEditor } from './ui/editor'
import { renderTemplates } from './ui/templates'
import { renderAuth } from './ui/auth'
import { bindDeckSync, syncNow } from './account/sync'
import { logout, refreshSession } from './account/client'
import { getSessionUser, onSession } from './account/session'
import { refreshLlmAccess } from './llm/access'
import { maybeAdoptFreeDefaults } from './llm/settings'
import { t, getLang, toggleLang } from './i18n'

// A new build waits for the user's go-ahead (registerType 'prompt' in
// vite.config.ts) instead of hard-reloading whatever they were in the middle of.
const updateSW = registerSW({
  immediate: true,
  onNeedRefresh() {
    showSwUpdateBanner(() => void updateSW(true))
  },
})

const app = document.getElementById('app')!
app.innerHTML = `<header class="appbar" id="appbar"></header><main class="view" id="view"></main>`

const appbar = document.getElementById('appbar')!

function renderAppbar(route?: Route): void {
  const user = getSessionUser()
  const account = user
    ? `<span class="nav-user" title="${escapeHtml(user.email)}">${escapeHtml(user.email)}</span>
       <button type="button" class="nav-btn" data-logout>${t('nav.logout')}</button>`
    : `<a class="nav-btn" href="#/login" data-nav="login">${t('nav.login')}</a>`
  appbar.innerHTML = `
    <a class="brand" href="#/">
      <span class="brand__logo">${icons.play}</span>
      <span class="brand__name">${t('app.name')}</span>
    </a>
    <div class="appbar__tools">
      ${account}
      <button type="button" class="lang-toggle" data-lang title="${t('lang.toggleTitle')}">${t('lang.toggle')}</button>
    </div>
    <nav class="nav" aria-label="${escapeHtml(t('nav.primary'))}">
      <a href="#/" data-nav="home"><span class="nav__icon">${icons.home}</span><span class="nav__label">${t('nav.home')}</span></a>
      <a href="#/library" data-nav="library"><span class="nav__icon">${icons.library}</span><span class="nav__label">${t('nav.library')}</span></a>
      <a href="#/settings" data-nav="settings"><span class="nav__icon">${icons.settings}</span><span class="nav__label">${t('nav.settings')}</span></a>
    </nav>`
  appbar.querySelector('[data-lang]')!.addEventListener('click', () => toggleLang())
  appbar.querySelector('[data-logout]')?.addEventListener('click', () => {
    void logout().then(() => navigate('#/'))
  })
  const name = route?.name === 'register' ? 'login' : route?.name
  appbar.querySelectorAll<HTMLElement>('[data-nav]').forEach((a) => {
    a.classList.toggle('active', a.dataset.nav === name)
  })
}

document.documentElement.lang = getLang() === 'zh' ? 'zh-CN' : 'en'

const view = document.getElementById('view')!
let cleanup: (() => void) | null = null
let current: Route | null = null

let mountSeq = 0

function showViewError(err: unknown): void {
  console.error(err)
  document.body.classList.remove('playing')
  view.innerHTML = `
    <div class="empty">
      <h3>${t('err.viewCrashed')}</h3>
      <p>${escapeHtml(err instanceof Error ? err.message : String(err))}</p>
      <a class="btn btn--primary" href="#/">${t('nav.home')}</a>
    </div>`
}

function mount(route: Route): void {
  const seq = ++mountSeq
  cleanup?.()
  cleanup = null
  // A screen's guard/handler never outlives it.
  setLeaveGuard(null)
  setLangHandler(null)
  current = route
  clearToasts()

  renderAppbar(route)
  document.body.classList.toggle('playing', route.name === 'play' || route.name === 'share')
  window.scrollTo(0, 0)

  // Player, reveal.js and the viewer load only when a deck is opened, so the
  // home screen does not download them. A fast import skips the loading line.
  if (route.name === 'play' || route.name === 'share') {
    view.replaceChildren()
    const playId = route.name === 'play' ? route.id : 'shared'
    const shareData = route.name === 'share' ? route.data : undefined
    void import('./ui/viewer').then(({ renderViewer }) => {
      if (seq !== mountSeq) return
      try {
        cleanup = renderViewer(view, playId, shareData)
      } catch (err) {
        showViewError(err)
      }
    }).catch((err: unknown) => {
      if (seq !== mountSeq) return
      showViewError(err)
    })
    return
  }

  try {
    switch (route.name) {
      case 'home':
        cleanup = renderHome(view)
        break
      case 'library':
        cleanup = renderLibrary(view)
        break
      case 'settings':
        cleanup = renderSettings(view)
        break
      case 'edit':
        cleanup = renderDeckEditor(view, route.id)
        break
      case 'templates':
        cleanup = renderTemplates(view)
        break
      case 'login':
        cleanup = renderAuth(view, 'login')
        break
      case 'register':
        cleanup = renderAuth(view, 'register')
        break
    }
  } catch (err) {
    // A screen that throws while rendering must not leave the shell blank and
    // dead: keep the app bar (navigation still works) and say what happened.
    showViewError(err)
  }
}

// Listeners first, then the initial mount: a route that throws during the
// first mount used to abort this module before `hashchange` was wired, so no
// later navigation could recover the page.
let currentHash = location.hash
let reverting = false
const handle = () => {
  if (reverting) {
    // The hashchange fired by our own revert below — the screen stays as is.
    reverting = false
    return
  }
  const next = location.hash
  if (next !== currentHash && !canLeave()) {
    reverting = true
    location.hash = currentHash
    return
  }
  currentHash = next
  mount(parseRoute(next))
}
bindDeckSync()
onSession(() => {
  void refreshLlmAccess()
  if (current) renderAppbar(current)
})
window.addEventListener('hashchange', handle)
// A language switch re-renders the current screen (and the app bar). A screen
// that registered an in-place handler keeps its state (an edited deck); the
// rest are remounted.
window.addEventListener('langchange', () => {
  const inPlace = getLangHandler()
  if (inPlace && current) {
    renderAppbar(current)
    inPlace()
  } else {
    mount(current ?? parseRoute(location.hash))
  }
})
handle()
void refreshSession().then(() => {
  void refreshLlmAccess().then(() => maybeAdoptFreeDefaults())
  syncNow()
})
