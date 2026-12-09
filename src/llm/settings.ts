// BYOK settings, persisted in localStorage (keys stay on the user's device
// and are sent only to the endpoint they configure).
//
// Upstream ppt2html-v3 could bake a system model key and stock-image keys into
// the public bundle. SayDoCo does not read those build-time variables, so a
// production build cannot embed them. Generation needs the user's own key.
// Background search uses Openverse until the user adds their own image keys.

import type { Branding } from '../types'
import { ABSTRACT_STYLES, type AbstractStyle } from '../images/abstract'
import { accountKeySaved, getLlmAccess } from './access'

export type Provider = 'anthropic' | 'openai'

export interface ProviderConfig {
  apiKey: string
  baseUrl: string
  model: string
}

/** Per-page background image settings (hybrid: free Openverse + optional BYOK). */
export interface ImageSettings {
  /** Master toggle for auto background images. */
  enabled: boolean
  /** 'photo' = search a stock source; 'abstract' = generate a themed pattern (no network). */
  mode: 'photo' | 'abstract'
  /** Abstract pattern family; 'auto' picks one per deck. Only used in abstract mode. */
  abstractStyle: AbstractStyle
  /** Unsplash Access Key (optional; preferred when set). */
  unsplashKey: string
  /** Pexels API Key (optional; used if no Unsplash key). */
  pexelsKey: string
  /** Pixabay API Key (optional; permissive license, no attribution needed). */
  pixabayKey: string
}

export type ImageSource = 'unsplash' | 'pexels' | 'pixabay' | 'openverse'

/** BYOK generative illustrations (any OpenAI-compatible images endpoint). */
export interface ImageGenSettings {
  baseUrl: string
  apiKey: string
  model: string
}

export interface LlmSettings {
  provider: Provider
  anthropic: ProviderConfig
  openai: ProviderConfig
  /** Thinking / reasoning mode. Currently applied to DeepSeek V4 endpoints. */
  thinking: boolean
  /** Auto background images per page. */
  images: ImageSettings
  /** AI-generated slide illustrations (BYOK, editor-triggered). */
  imageGen: ImageGenSettings
  /** Default presenter / org / logo (baked into new decks; editable per deck). */
  branding: Branding
}

const STORAGE_KEY = 'ppt2html.settings.v1'

/** System key fallback is disabled. Kept so callers can stay unchanged. */
export const SYSTEM_DEEPSEEK = {
  baseUrl: 'https://api.deepseek.com',
  model: 'deepseek-v4-pro',
  apiKey: '',
}
export const hasSystemKey = false

/** Stock-image system keys are disabled. Openverse needs no key. */
export const SYSTEM_IMAGE = {
  unsplashKey: '',
  pexelsKey: '',
  pixabayKey: '',
}
export const hasSystemImageKey =
  SYSTEM_IMAGE.unsplashKey.length > 0 || SYSTEM_IMAGE.pexelsKey.length > 0 || SYSTEM_IMAGE.pixabayKey.length > 0

function isDeepSeekHost(url: string): boolean {
  try {
    return new URL(url).host.toLowerCase().includes('deepseek')
  } catch {
    return url.toLowerCase().includes('deepseek')
  }
}

/** True when the active endpoint is DeepSeek and can ride on the system key. */
export function systemKeyApplies(settings: LlmSettings): boolean {
  return hasSystemKey && settings.provider === 'openai' && isDeepSeekHost(settings.openai.baseUrl)
}

export const DEFAULT_SETTINGS: LlmSettings = {
  provider: 'anthropic',
  anthropic: {
    apiKey: '',
    baseUrl: 'https://api.anthropic.com',
    model: 'claude-opus-5-5',
  },
  openai: {
    apiKey: '',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-6-luna',
  },
  thinking: false,
  images: {
    enabled: true,
    mode: 'photo',
    abstractStyle: 'auto',
    unsplashKey: '',
    pexelsKey: '',
    pixabayKey: '',
  },
  imageGen: {
    baseUrl: 'https://api.openai.com/v1',
    apiKey: '',
    model: 'gpt-image-2.6-sunburst',
  },
  branding: {},
}

/** Fresh defaults. With a system key, default to system DeepSeek (thinking on). */
function freshDefaults(): LlmSettings {
  const d = structuredClone(DEFAULT_SETTINGS)
  if (hasSystemKey) {
    d.provider = 'openai'
    d.openai.baseUrl = SYSTEM_DEEPSEEK.baseUrl
    d.openai.model = SYSTEM_DEEPSEEK.model
    d.thinking = true
  }
  return d
}

export function loadSettings(): LlmSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return freshDefaults()
    const parsed = JSON.parse(raw) as Partial<LlmSettings>
    const images = { ...DEFAULT_SETTINGS.images, ...parsed.images }
    if (!ABSTRACT_STYLES.includes(images.abstractStyle)) images.abstractStyle = 'auto'
    return {
      provider: parsed.provider === 'openai' ? 'openai' : 'anthropic',
      anthropic: { ...DEFAULT_SETTINGS.anthropic, ...parsed.anthropic },
      openai: { ...DEFAULT_SETTINGS.openai, ...parsed.openai },
      thinking: parsed.thinking === true,
      images,
      imageGen: { ...DEFAULT_SETTINGS.imageGen, ...parsed.imageGen },
      branding: { ...DEFAULT_SETTINGS.branding, ...parsed.branding },
    }
  } catch {
    return freshDefaults()
  }
}

export function saveSettings(settings: LlmSettings): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(settings))
}

export function activeConfig(settings: LlmSettings): ProviderConfig {
  return settings.provider === 'openai' ? settings.openai : settings.anthropic
}

/** The API key to actually send: the user's, or the system DeepSeek key. */
export function effectiveApiKey(settings: LlmSettings): string {
  const own = activeConfig(settings).apiKey.trim()
  if (own) return own
  return systemKeyApplies(settings) ? SYSTEM_DEEPSEEK.apiKey : ''
}

/**
 * Free DeepSeek served by our API. The key stays on the server.
 * Only the DeepSeek endpoint is covered; other providers still need a key.
 */
export function freeDeepseekApplies(settings: LlmSettings): boolean {
  if (!getLlmAccess().defaultDeepseek) return false
  if (settings.provider !== 'openai') return false
  if (settings.openai.apiKey.trim()) return false
  if (accountKeySaved('openai')) return false
  return isDeepSeekHost(settings.openai.baseUrl)
}

/** Where the next model call should go. A local key stays a direct browser call. */
export function modelRoute(settings: LlmSettings): 'direct' | 'account' | 'default' {
  if (activeConfig(settings).apiKey.trim()) return 'direct'
  if (accountKeySaved(settings.provider)) return 'account'
  if (freeDeepseekApplies(settings)) return 'default'
  return 'direct'
}

/** Configured = a local key, a key saved on the account, or the free DeepSeek route. */
export function isConfigured(settings: LlmSettings): boolean {
  if (activeConfig(settings).apiKey.trim()) return true
  if (accountKeySaved(settings.provider)) return true
  return freeDeepseekApplies(settings)
}

/**
 * First visit with no saved settings uses free DeepSeek when the server offers it.
 * A key saved on the account fills in the endpoint (never the secret) on a new device.
 */
export function maybeAdoptFreeDefaults(): void {
  let existing: string | null = null
  try {
    existing = localStorage.getItem(STORAGE_KEY)
  } catch {
    return
  }
  const access = getLlmAccess()
  let next = loadSettings()
  let changed = false
  if (
    !existing &&
    access.defaultDeepseek &&
    !next.anthropic.apiKey.trim() &&
    !next.openai.apiKey.trim() &&
    !accountKeySaved('anthropic') &&
    !accountKeySaved('openai')
  ) {
    next = {
      ...next,
      provider: 'openai',
      thinking: true,
      openai: {
        ...next.openai,
        apiKey: '',
        baseUrl: SYSTEM_DEEPSEEK.baseUrl,
        model: access.defaultModel || SYSTEM_DEEPSEEK.model,
      },
    }
    changed = true
  }
  for (const slot of ['anthropic', 'openai'] as const) {
    const saved = access.saved[slot]
    if (!saved || next[slot].apiKey.trim()) continue
    const current = next[slot].baseUrl.replace(/\/+$/, '')
    const stock = DEFAULT_SETTINGS[slot].baseUrl.replace(/\/+$/, '')
    const savedBase = saved.baseUrl.replace(/\/+$/, '')
    if (current !== stock && current !== savedBase) continue
    if (current === savedBase && next[slot].model === saved.model) continue
    next = {
      ...next,
      [slot]: { ...next[slot], apiKey: '', baseUrl: saved.baseUrl, model: saved.model },
    }
    changed = true
  }
  if (!isConfigured(next)) {
    const other: Provider = next.provider === 'anthropic' ? 'openai' : 'anthropic'
    if (isConfigured({ ...next, provider: other })) {
      next = { ...next, provider: other }
      changed = true
    }
  }
  if (changed) saveSettings(next)
}

/**
 * The image backend + key to actually use, in priority order:
 * user's Unsplash → user's Pexels → system Unsplash → system Pexels → free Openverse.
 */
export function effectiveImageProvider(settings: LlmSettings): { source: ImageSource; key: string } {
  const img = settings.images
  if (img.unsplashKey.trim()) return { source: 'unsplash', key: img.unsplashKey.trim() }
  if (img.pexelsKey.trim()) return { source: 'pexels', key: img.pexelsKey.trim() }
  if (img.pixabayKey.trim()) return { source: 'pixabay', key: img.pixabayKey.trim() }
  if (SYSTEM_IMAGE.unsplashKey) return { source: 'unsplash', key: SYSTEM_IMAGE.unsplashKey }
  if (SYSTEM_IMAGE.pexelsKey) return { source: 'pexels', key: SYSTEM_IMAGE.pexelsKey }
  if (SYSTEM_IMAGE.pixabayKey) return { source: 'pixabay', key: SYSTEM_IMAGE.pixabayKey }
  return { source: 'openverse', key: '' }
}

/** Which image backend applies (source only). */
export function imageSource(settings: LlmSettings): ImageSource {
  return effectiveImageProvider(settings).source
}

/** Branding for a newly generated deck: global defaults + today's date. */
export function newDeckBranding(settings: LlmSettings): Branding {
  const b = settings.branding ?? {}
  const today = new Date().toISOString().slice(0, 10)
  const out: Branding = {
    presenter: b.presenter?.trim() || undefined,
    org: b.org?.trim() || undefined,
    logo: b.logo?.trim() || undefined,
    date: b.date?.trim() || today,
  }
  // Only attach if there's anything to show.
  return out.presenter || out.org || out.logo ? out : { date: out.date }
}
