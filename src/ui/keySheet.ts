import { isConfigured, loadSettings, saveSettings, type Provider } from '../llm/settings'
import { MODEL_PRESETS, type ModelPreset } from '../llm/models'
import { escapeHtml } from '../lib/markdown'
import { navigate } from '../router'
import { t } from '../i18n'

/**
 * The short path when generation is blocked on a missing key: pick a preset
 * and paste a key, then continue. The full settings page stays available.
 * The key is written only to localStorage, same as Settings.
 */
export function openKeySheet(onSaved: () => void): void {
  document.querySelector('[data-key-sheet]')?.remove()
  const settings = loadSettings()
  let preset = presetMatching(settings.provider, settings[settings.provider].baseUrl) ?? MODEL_PRESETS[0]

  const el = document.createElement('div')
  el.className = 'overlay'
  el.dataset.keySheet = ''
  el.innerHTML = `
    <div class="clarify card key-sheet" role="dialog" aria-modal="true" aria-labelledby="key-sheet-title">
      <div class="clarify__scroll">
        <div class="clarify__head">
          <h2 id="key-sheet-title">${t('key.title')}</h2>
          <p>${t('key.hint')}</p>
        </div>
        <div class="key-sheet__presets chips" data-presets>
          ${MODEL_PRESETS.map(
            (p, i) =>
              `<button type="button" class="chip${p === preset ? ' active' : ''}" data-preset="${i}">${escapeHtml(p.label)}</button>`,
          ).join('')}
        </div>
        <label class="key-sheet__field">${t('key.field')}
          <input class="form-input" data-key type="password" autocomplete="off" placeholder="${escapeHtml(t('settings.apiKeyPlaceholder'))}">
        </label>
        <p class="key-sheet__err" data-err hidden></p>
      </div>
      <div class="clarify__actions">
        <button type="button" class="btn btn--ghost" data-more>${t('key.more')}</button>
        <div class="clarify__actions-right">
          <button type="button" class="btn btn--ghost" data-cancel>${t('common.cancel')}</button>
          <button type="button" class="btn btn--primary" data-save>${t('key.save')}</button>
        </div>
      </div>
    </div>`
  document.body.appendChild(el)
  const keyEl = el.querySelector<HTMLInputElement>('[data-key]')!
  const errEl = el.querySelector<HTMLElement>('[data-err]')!
  keyEl.focus()

  const close = () => el.remove()
  el.querySelector('[data-presets]')!.addEventListener('click', (e) => {
    const chip = (e.target as HTMLElement).closest<HTMLElement>('[data-preset]')
    if (!chip) return
    preset = MODEL_PRESETS[Number(chip.dataset.preset)]
    el.querySelectorAll<HTMLElement>('[data-preset]').forEach((b) => b.classList.toggle('active', b === chip))
  })
  el.querySelector('[data-cancel]')!.addEventListener('click', close)
  el.addEventListener('click', (e) => {
    if (e.target === el) close()
  })
  el.querySelector('[data-more]')!.addEventListener('click', () => {
    close()
    navigate('#/settings')
  })
  el.querySelector('[data-save]')!.addEventListener('click', () => {
    const key = keyEl.value.trim()
    if (!key) {
      errEl.hidden = false
      errEl.textContent = t('key.need')
      keyEl.focus()
      return
    }
    const next = loadSettings()
    next.provider = preset.provider
    next[preset.provider] = {
      ...next[preset.provider],
      baseUrl: preset.baseUrl,
      model: preset.models[0],
      apiKey: key,
    }
    saveSettings(next)
    if (!isConfigured(loadSettings())) {
      errEl.hidden = false
      errEl.textContent = t('key.need')
      return
    }
    close()
    onSaved()
  })
}

function presetMatching(provider: Provider, baseUrl: string): ModelPreset | undefined {
  let host = baseUrl.trim().toLowerCase()
  try {
    host = new URL(baseUrl).host.toLowerCase()
  } catch {
    /* keep the raw string */
  }
  return MODEL_PRESETS.find((p) => {
    if (p.provider !== provider) return false
    try {
      return new URL(p.baseUrl).host.toLowerCase() === host
    } catch {
      return p.baseUrl.toLowerCase() === host
    }
  })
}
