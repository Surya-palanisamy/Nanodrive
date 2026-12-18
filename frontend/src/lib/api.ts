import { clearAuthSession, getAccessToken, getRefreshToken, setAccessToken } from '@/lib/auth'

const isProd = import.meta.env.PROD
const rawApiUrl = import.meta.env.VITE_API_URL
export const API_URL = (rawApiUrl && rawApiUrl !== 'http://localhost:4000')
  ? rawApiUrl
  : (isProd ? '/api' : 'http://localhost:4000')

type ApiOptions = RequestInit & { skipAuth?: boolean; retry?: boolean }

// A dashboard load can generate several 401s for the same expired access token.
const refreshes = new Map<string, Promise<boolean>>()

async function renewSession(refreshToken: string) {
  const response = await fetch(`${API_URL}/auth/refresh`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ refreshToken }),
  })
  if (refreshToken !== getRefreshToken()) return false
  if (response.status === 401) {
    clearAuthSession()
    return false
  }
  if (!response.ok) throw new Error('Could not refresh your session. Please try again.')
  const data = await response.json() as { accessToken?: string }
  if (refreshToken !== getRefreshToken()) return false
  if (!data.accessToken) throw new Error('Missing access token in session refresh.')
  setAccessToken(data.accessToken)
  return true
}

export async function refreshAccessToken(token = getAccessToken(), refreshToken = getRefreshToken()) {
  if (refreshToken !== getRefreshToken()) return false
  if (!refreshToken) {
    if (token && token === getAccessToken()) clearAuthSession()
    return false
  }
  // A later 401 may arrive after another request has already renewed this session.
  if (token !== getAccessToken()) return Boolean(getAccessToken())
  const pending = refreshes.get(refreshToken)
  if (pending) return pending
  const renewal = renewSession(refreshToken).finally(() => refreshes.delete(refreshToken))
  refreshes.set(refreshToken, renewal)
  return renewal
}

export async function fetchWithAuth(path: string, options: ApiOptions = {}): Promise<Response> {
  const headers = new Headers(options.headers)
  const token = getAccessToken()
  const refreshToken = getRefreshToken()
  if (!options.skipAuth && token) headers.set('Authorization', `Bearer ${token}`)
  if (typeof options.body === 'string' && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json')

  const response = await fetch(`${API_URL}${path}`, { ...options, headers })
  if (response.status === 401 && options.retry !== false && !options.skipAuth) {
    if (await refreshAccessToken(token, refreshToken) && refreshToken === getRefreshToken()) {
      return fetchWithAuth(path, { ...options, retry: false })
    }
  }
  return response
}

export async function apiFetch<T>(path: string, options: ApiOptions = {}): Promise<T> {
  const response = await fetchWithAuth(path, options)

  if (!response.ok) {
    const error = await response.json().catch(() => ({ message: response.statusText }))
    throw new Error(error?.message || response.statusText || 'Request failed')
  }

  if (response.status === 204 || response.status === 205 || options.method === 'HEAD') return undefined as T
  return response.json() as Promise<T>
}

export function formatBytes(input: string | number | bigint | null | undefined) {
  if (input === null || input === undefined) return '--'
  const bytes = Number(input)
  if (!Number.isFinite(bytes) || bytes < 0) return '--'
  if (bytes === 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  const index = Math.max(0, Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1))
  return `${(bytes / 1024 ** index).toFixed(index === 0 ? 0 : 2)} ${units[index]}`
}

const dateFormatter = new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short' })

export function formatDate(value: string) {
  const date = new Date(value)
  return value && Number.isFinite(date.getTime()) ? dateFormatter.format(date) : '--'
}
