import { t } from '../i18n'

/** Drop every toast. Route changes call this so a message cannot follow the user. */
export function clearToasts(): void {
  document.querySelectorAll('.toast').forEach((el) => el.remove())
}

export function toast(message: string, ms = 2400): void {
  clearToasts()
  const el = document.createElement('div')
  el.className = 'toast'
  el.setAttribute('role', 'status')
  el.setAttribute('aria-live', 'polite')
  const msg = document.createElement('span')
  msg.className = 'toast__msg'
  msg.textContent = message
  const close = document.createElement('button')
  close.type = 'button'
  close.className = 'toast__close'
  close.setAttribute('aria-label', t('common.close'))
  close.textContent = '×'
  close.addEventListener('click', () => el.remove())
  el.append(msg, close)
  document.body.appendChild(el)
  window.setTimeout(() => {
    if (!el.isConnected) return
    el.style.opacity = '0'
    el.style.transition = 'opacity 0.25s'
    window.setTimeout(() => el.remove(), 250)
  }, ms)
}
