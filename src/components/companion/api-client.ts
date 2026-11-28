'use client'

/**
 * Companion API client — typed envelope handling, correlation IDs, session token.
 * Client-side only; talks exclusively to /api/v1 on same origin.
 */
import type { ApiEnvelope } from '@/packages/contracts'

const TOKEN_KEY = 'gw.session.token'

export const getToken = (): string | null =>
  typeof window === 'undefined' ? null : localStorage.getItem(TOKEN_KEY)

export const setToken = (token: string): void => {
  localStorage.setItem(TOKEN_KEY, token)
}

export class ApiError extends Error {
  readonly code: string
  readonly retryable: boolean
  readonly status?: number
  readonly details?: Record<string, unknown>
  constructor(code: string, message: string, retryable: boolean, status?: number, details?: Record<string, unknown>) {
    super(message)
    this.name = 'ApiError'
    this.code = code
    this.retryable = retryable
    this.status = status
    this.details = details
  }
}

async function request<T>(method: string, path: string, body?: unknown, extraHeaders?: Record<string, string>): Promise<T> {
  const token = getToken()
  const res = await fetch(path, {
    method,
    headers: {
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(extraHeaders ?? {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  const json = (await res.json().catch(() => null)) as ApiEnvelope<T> | null
  if (!json) {
    throw new ApiError('INTERNAL', `Unparseable response (${res.status})`, true, res.status)
  }
  if (!json.ok) {
    throw new ApiError(json.error.code, json.error.message, json.error.retryable, res.status, json.error.details)
  }
  return json.data
}

export const api = {
  get: <T>(path: string) => request<T>('GET', path),
  post: <T>(path: string, body?: unknown, extraHeaders?: Record<string, string>) => request<T>('POST', path, body, extraHeaders),
  patch: <T>(path: string, body?: unknown) => request<T>('PATCH', path, body),
  delete: <T>(path: string) => request<T>('DELETE', path),
}

/** Ensure an operator session exists (demo-mode bootstrap; documented in README). */
export const ensureSession = async (): Promise<{ token: string; tenantId: string; userId: string }> => {
  const existing = getToken()
  if (existing) {
    // Validate by hitting a cheap authenticated endpoint.
    try {
      await api.get('/api/v1/device/status')
      return { token: existing, tenantId: 'stored', userId: 'stored' }
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) localStorage.removeItem(TOKEN_KEY)
      else if (!(err instanceof TypeError)) return { token: existing, tenantId: 'stored', userId: 'stored' }
    }
  }
  const data = await request<{ token: string; tenantId: string; userId: string }>('POST', '/api/v1/auth/session')
  setToken(data.token)
  return data
}
