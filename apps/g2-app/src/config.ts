export interface HostConfig {
  apiBase: string
  token: string
  expiresAt: string | null
}

const API_KEY = 'gw.g2.apiBase'
const TOKEN_KEY = 'gw.g2.token'
const EXPIRY_KEY = 'gw.g2.expiresAt'

const normalizeBase = (value: string): string => value.replace(/\/+$/, '')

const store = (config: HostConfig): void => {
  localStorage.setItem(API_KEY, config.apiBase)
  localStorage.setItem(TOKEN_KEY, config.token)
  if (config.expiresAt) localStorage.setItem(EXPIRY_KEY, config.expiresAt)
}

/**
 * Resolution order: URL token → URL pairing code → localStorage from setup.html.
 * A URL token makes simulator/device ropeline launches possible without a keyboard.
 */
export const loadHostConfig = async (): Promise<HostConfig | null> => {
  const params = new URLSearchParams(window.location.search)
  const apiBase = normalizeBase(params.get('apiBase') ?? localStorage.getItem(API_KEY) ?? '')
  const token = params.get('token') ?? localStorage.getItem(TOKEN_KEY) ?? ''
  const expiresAt = params.get('expiresAt') ?? localStorage.getItem(EXPIRY_KEY)

  if (apiBase && token) {
    const config = { apiBase, token, expiresAt }
    if (expiresAt && new Date(expiresAt).getTime() < Date.now()) {
      localStorage.removeItem(TOKEN_KEY)
      localStorage.removeItem(EXPIRY_KEY)
      return null
    }
    store(config)
    return config
  }

  const pairingCode = params.get('pairCode')
  if (!apiBase || !pairingCode) return null
  const response = await fetch(`${apiBase}/api/v1/auth/pair`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ pairingCode, deviceName: 'Even Realities G2' }),
  })
  const json = await response.json().catch(() => null) as {
    ok?: boolean
    data?: { paired?: boolean; token?: string; expiresAt?: string; reason?: string }
    error?: { message?: string }
  } | null
  if (!response.ok || !json?.ok || !json.data?.paired || !json.data.token) {
    throw new Error(json?.error?.message ?? json?.data?.reason ?? 'Pairing rejected')
  }
  const config = { apiBase, token: json.data.token, expiresAt: json.data.expiresAt ?? null }
  store(config)
  return config
}

export const clearHostConfig = (): void => {
  localStorage.removeItem(TOKEN_KEY)
  localStorage.removeItem(EXPIRY_KEY)
}
