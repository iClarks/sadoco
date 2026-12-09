import { setSessionUser, type SessionUser } from './session'

export class ApiError extends Error {
  code: string
  status: number
  constructor(code: string, status: number) {
    super(code)
    this.code = code
    this.status = status
  }
}

async function request(path: string, init: RequestInit = {}): Promise<Record<string, unknown>> {
  const headers = new Headers(init.headers)
  if (init.body && !headers.has('content-type')) headers.set('content-type', 'application/json')
  let res: Response
  try {
    res = await fetch(path, { ...init, headers, credentials: 'include' })
  } catch {
    throw new ApiError('unavailable', 0)
  }
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>
  if (res.status === 401 && path !== '/api/auth/login') setSessionUser(null)
  if (!res.ok) throw new ApiError(typeof data.error === 'string' ? data.error : 'failed', res.status)
  return data
}

function asUser(data: Record<string, unknown>): SessionUser {
  const user = data.user
  if (!user || typeof user !== 'object') throw new ApiError('failed', 500)
  const row = user as Record<string, unknown>
  if (typeof row.id !== 'string' || typeof row.email !== 'string') throw new ApiError('failed', 500)
  return { id: row.id, email: row.email }
}

export async function refreshSession(): Promise<SessionUser | null> {
  try {
    const data = await request('/api/auth/me')
    if (!data.user) {
      setSessionUser(null)
      return null
    }
    const user = asUser(data)
    setSessionUser(user)
    return user
  } catch {
    setSessionUser(null)
    return null
  }
}

export async function login(email: string, password: string): Promise<SessionUser> {
  const user = asUser(await request('/api/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) }))
  setSessionUser(user)
  return user
}

export async function register(email: string, password: string): Promise<SessionUser> {
  const user = asUser(
    await request('/api/auth/register', { method: 'POST', body: JSON.stringify({ email, password }) }),
  )
  setSessionUser(user)
  return user
}

export async function logout(): Promise<void> {
  try {
    await request('/api/auth/logout', { method: 'POST', body: '{}' })
  } finally {
    setSessionUser(null)
  }
}

export async function apiListDecks(): Promise<unknown[]> {
  const data = await request('/api/decks')
  return Array.isArray(data.decks) ? data.decks : []
}

export async function apiPutDeck(deck: unknown): Promise<void> {
  const id = deck && typeof deck === 'object' && 'id' in deck ? String((deck as { id: unknown }).id) : ''
  await request(`/api/decks/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(deck) })
}

export async function saveAccountModelKey(
  slot: 'anthropic' | 'openai',
  body: { apiKey?: string; baseUrl: string; model: string },
): Promise<void> {
  await request('/api/account/keys', { method: 'PUT', body: JSON.stringify({ slot, ...body }) })
}

export async function clearAccountModelKey(slot: 'anthropic' | 'openai'): Promise<void> {
  await request('/api/account/keys', { method: 'PUT', body: JSON.stringify({ slot, clear: true }) })
}

export async function apiDeleteDeck(id: string): Promise<void> {
  try {
    await request(`/api/decks/${encodeURIComponent(id)}`, { method: 'DELETE' })
  } catch (err) {
    if (err instanceof ApiError && (err.status === 404 || err.code === 'not_found')) return
    throw err
  }
}
