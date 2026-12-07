import { ApiError, login, register } from '../account/client'
import { syncNow } from '../account/sync'
import { getSessionUser, onSession } from '../account/session'
import { navigate } from '../router'
import { t } from '../i18n'

function message(code: string): string {
  switch (code) {
    case 'invalid_credentials':
      return t('auth.invalid')
    case 'email_taken':
      return t('auth.emailTaken')
    case 'invalid_email':
      return t('auth.invalidEmail')
    case 'weak_password':
      return t('auth.weakPassword')
    case 'rate_limited':
      return t('auth.rate')
    case 'unavailable':
      return t('auth.unavailable')
    case 'password_mismatch':
      return t('auth.mismatch')
    default:
      return t('auth.failed')
  }
}

export function renderAuth(view: HTMLElement, mode: 'login' | 'register'): () => void {
  const off = onSession(() => {
    if (getSessionUser()) navigate('#/library')
  })
  if (getSessionUser()) {
    navigate('#/library')
    return off
  }

  const registerMode = mode === 'register'
  view.innerHTML = `
    <div class="auth-card">
      <h2>${registerMode ? t('auth.registerTitle') : t('auth.loginTitle')}</h2>
      <p class="lead">${registerMode ? t('auth.registerLead') : t('auth.loginLead')}</p>
      <form class="form" data-auth novalidate>
        <div class="notice notice--warn" data-error hidden></div>
        <div class="form-group">
          <label for="auth-email">${t('auth.email')}</label>
          <input class="form-input" id="auth-email" name="email" type="email" autocomplete="username" required>
        </div>
        <div class="form-group">
          <label for="auth-password">${t('auth.password')}</label>
          <input class="form-input" id="auth-password" name="password" type="password" autocomplete="${registerMode ? 'new-password' : 'current-password'}" required>
        </div>
        ${
          registerMode
            ? `<div class="form-group">
                <label for="auth-password2">${t('auth.password2')}</label>
                <input class="form-input" id="auth-password2" name="password2" type="password" autocomplete="new-password" required>
              </div>`
            : ''
        }
        <button class="btn btn--primary" type="submit" data-submit>${registerMode ? t('auth.submitRegister') : t('auth.submitLogin')}</button>
        <p class="auth-switch">
          ${
            registerMode
              ? `${t('auth.haveAccount')} <a href="#/login">${t('nav.login')}</a>`
              : `${t('auth.needAccount')} <a href="#/register">${t('nav.register')}</a>`
          }
        </p>
      </form>
    </div>`

  const form = view.querySelector<HTMLFormElement>('[data-auth]')!
  const errorEl = view.querySelector<HTMLElement>('[data-error]')!
  const submit = view.querySelector<HTMLButtonElement>('[data-submit]')!

  const showError = (code: string) => {
    errorEl.hidden = false
    errorEl.textContent = message(code)
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault()
    const email = form.querySelector<HTMLInputElement>('#auth-email')!.value.trim()
    const password = form.querySelector<HTMLInputElement>('#auth-password')!.value
    const again = form.querySelector<HTMLInputElement>('#auth-password2')?.value
    if (registerMode && again !== undefined && again !== password) {
      showError('password_mismatch')
      return
    }
    errorEl.hidden = true
    submit.disabled = true
    const run = registerMode ? register(email, password) : login(email, password)
    void run
      .then(() => syncNow())
      .then(() => navigate('#/library'))
      .catch((err: unknown) => {
        showError(err instanceof ApiError ? err.code : 'failed')
        submit.disabled = false
      })
  })

  return off
}
