// Shared catalog of known providers/endpoints and their common model IDs.
// Used by both the Settings page and the pre-generation model picker so the
// user can *choose* a model instead of typing one (custom entry still allowed).

import type { Provider } from './settings'

export interface ModelPreset {
  label: string
  provider: Provider
  baseUrl: string
  /** Suggested model IDs for this endpoint; first is the sensible default. */
  models: string[]
}

// A broad catalog of popular providers. Every non-Anthropic service speaks the
// OpenAI-compatible protocol, so they all use provider 'openai' with their own
// base URL. Any endpoint not listed here still works via 设置 → 自定义.
// Note: some third-party endpoints block browser (CORS) calls — see README.
export const MODEL_PRESETS: ModelPreset[] = [
  {
    label: 'Claude',
    provider: 'anthropic',
    baseUrl: 'https://api.anthropic.com',
    models: [
      'claude-opus-5-5',
      'claude-sonnet-5-5',
      'claude-haiku-5-5',
      'claude-fable-5-2',
      'claude-opus-5',
      'claude-sonnet-5',
      'claude-opus-4-8',
      'claude-opus-4-7',
      'claude-opus-4-6',
      'claude-sonnet-4-6',
      'claude-haiku-4-5',
      'claude-opus-4-5',
      'claude-fable-5',
    ],
  },
  {
    label: 'OpenAI',
    provider: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    // "-pro" tiers use the Responses API and long reasoning timeouts. This
    // client speaks chat/completions, so those models are omitted.
    models: [
      'gpt-6.2-astra',
      'gpt-6.2-sol',
      'gpt-6.1-terra',
      'gpt-6.1-sol',
      'gpt-6-astra',
      'gpt-6-sol',
      'gpt-6-luna',
      'gpt-5.6-sol',
      'gpt-5.6-terra',
      'gpt-5.6-luna',
      'gpt-5.5',
    ],
  },
  {
    label: 'Google Gemini',
    provider: 'openai',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    models: ['gemini-4-hydrogen', 'gemini-4-carbon', 'gemini-4-neon', 'gemini-3.5-flash-lite'],
  },
  {
    label: 'DeepSeek',
    provider: 'openai',
    baseUrl: 'https://api.deepseek.com',
    models: ['deepseek-flash', 'deepseek-v4-pro'],
  },
  {
    label: '通义千问',
    provider: 'openai',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    models: ['qwen4-max', 'qwen4-35b-a3b', 'qwen3.8-max', 'qwen3.8-flash', 'qwen3.7-plus'],
  },
  {
    label: 'Kimi',
    provider: 'openai',
    baseUrl: 'https://api.moonshot.cn/v1',
    models: ['kimi-k3.1-pro', 'kimi-k3.1-pro-highspeed', 'kimi-k3'],
  },
  {
    label: '智谱 GLM',
    provider: 'openai',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    models: ['glm-5.4', 'glm-5.3', 'glm-5.3-flash', 'glm-5.3-flashx', 'glm-5.2'],
  },
  {
    label: '文心一言',
    provider: 'openai',
    baseUrl: 'https://qianfan.baidubce.com/v2',
    models: ['ernie-5.5-flash-preview', 'ernie-light-dt-1.0', 'ernie-5.1'],
  },
  {
    label: 'xAI Grok',
    provider: 'openai',
    baseUrl: 'https://api.x.ai/v1',
    models: ['grok-4.7', 'grok-4.6', 'grok-4.5'],
  },
  {
    label: 'Mistral',
    provider: 'openai',
    baseUrl: 'https://api.mistral.ai/v1',
    models: ['mistral-large-4', 'mistral-small-2603', 'ministral-14b-latest', 'ministral-8b-latest', 'ministral-3b-latest'],
  },
  {
    label: 'Groq',
    provider: 'openai',
    baseUrl: 'https://api.groq.com/openai/v1',
    // Developer-plan chat models from Groq's supported-models page.
    // llama-3.3-70b-versatile and llama-3.1-8b-instant remain enterprise-only
    // after the 2026-08-16 developer-tier shutdown, so they are not listed.
    models: ['openai/gpt-oss-120b', 'openai/gpt-oss-20b', 'qwen/qwen3.8-27b'],
  },
  {
    label: 'OpenRouter',
    provider: 'openai',
    baseUrl: 'https://openrouter.ai/api/v1',
    // OpenRouter slugs, not the providers' native IDs (dots, not hyphens).
    models: [
      'anthropic/claude-opus-5.5',
      'openai/gpt-6.2-astra',
      'google/gemini-4-hydrogen',
      'deepseek/deepseek-v4-pro',
      'qwen/qwen4-max',
      'moonshotai/kimi-k3.1-pro',
      'z-ai/glm-5.4',
      'x-ai/grok-4.7',
    ],
  },
]

/**
 * Short, friendly one-word-ish tags for well-known models, shown next to the id
 * in the picker so newcomers can tell "strongest" from "cheapest / fastest".
 * Models not listed here simply show their id with no tag.
 */
export const MODEL_NOTES: Record<string, string> = {
  // Claude
  'claude-opus-5-5': '推荐 · 最强',
  'claude-sonnet-5-5': '性价比',
  'claude-haiku-5-5': '最快最省',
  'claude-fable-5-2': '最强 · 较贵',
  // OpenAI
  'gpt-6.2-astra': '推荐 · 最强',
  'gpt-6.2-sol': '性价比 · 日常',
  'gpt-6-luna': '最快最省',
  // Gemini
  'gemini-4-hydrogen': '推荐',
  // DeepSeek may be served by the site. The tag must not claim a key is in this bundle.
  'deepseek-flash': '推荐',
  // Others
  'qwen4-max': '推荐',
  'kimi-k3.1-pro': '旗舰',
  'glm-5.4': '旗舰',
  'ernie-5.5-flash-preview': '旗舰',
  'grok-4.7': '当前',
  'mistral-large-4': '推荐',
  'openai/gpt-oss-120b': '推荐',
}

/** The friendly tag for a model id, if any. */
export function modelNote(id: string): string {
  return MODEL_NOTES[id.trim()] ?? ''
}

function hostOf(url: string): string {
  try {
    return new URL(url).host.toLowerCase()
  } catch {
    return url.trim().toLowerCase()
  }
}

/** Best-matching preset for a provider + base URL (matched by host). */
export function presetFor(provider: Provider, baseUrl: string): ModelPreset | undefined {
  const host = hostOf(baseUrl)
  return MODEL_PRESETS.find((p) => p.provider === provider && hostOf(p.baseUrl) === host)
}

/**
 * The model options to offer for a given provider + base URL. Always includes
 * the currently-selected model (so a custom value is never silently dropped).
 */
export function modelChoicesFor(provider: Provider, baseUrl: string, current: string): string[] {
  const preset = presetFor(provider, baseUrl)
  const base = preset?.models ?? (provider === 'anthropic' ? ['claude-opus-5-5'] : ['gpt-6-luna'])
  const cur = current.trim()
  return cur && !base.includes(cur) ? [cur, ...base] : base
}
