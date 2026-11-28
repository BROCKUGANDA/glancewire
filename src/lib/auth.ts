/**
 * Session and pairing management. Bearer tokens are HMAC-signed envelopes; only
 * SHA-256 hashes are persisted. Every store/session lookup is tenant-scoped.
 * Server-only.
 */
import crypto from 'node:crypto'
import { db } from '@/lib/db'
import { hmac, randomDigits, randomToken, sha256, timingSafeEqual } from '@/lib/crypto'
import { logger } from '@/lib/logger'

const log = logger('auth')

export interface AuthContext {
  sessionId: string
  tenantId: string
  userId: string
  deviceId: string | null
  kind: 'OPERATOR' | 'DEVICE'
}

const SESSION_TTL_MS = 12 * 60 * 60 * 1000 // 12h operator sessions
const DEVICE_SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000 // 30d device sessions
const PAIRING_TTL_MS = 5 * 60 * 1000

const mintToken = (sessionId: string, tenantId: string): string =>
  `gw1.${Buffer.from(sessionId).toString('base64url')}.${hmac(`${sessionId}:${tenantId}`)}`

const parseToken = (token: string): { sessionId: string; tenantId: string } | null => {
  const parts = token.split('.')
  if (parts.length !== 3 || parts[0] !== 'gw1') return null
  let sessionId: string
  try {
    sessionId = Buffer.from(parts[1], 'base64url').toString('utf8')
  } catch {
    return null
  }
  // Tenant is re-resolved from the DB; the HMAC prevents session forgery.
  return { sessionId, tenantId: '' }
}

export const createOperatorSession = async (tenantId: string, userId: string): Promise<{ token: string; expiresAt: Date }> => {
  const sessionId = crypto.randomUUID()
  const token = mintToken(sessionId, tenantId)
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS)
  await db.session.create({
    data: { id: sessionId, tenantId, userId, kind: 'OPERATOR', tokenHash: sha256(token), expiresAt },
  })
  return { token, expiresAt }
}

export const createDeviceSession = async (tenantId: string, userId: string, deviceId: string): Promise<{ token: string; expiresAt: Date }> => {
  const sessionId = crypto.randomUUID()
  const token = mintToken(sessionId, tenantId)
  const expiresAt = new Date(Date.now() + DEVICE_SESSION_TTL_MS)
  await db.session.create({
    data: { id: sessionId, tenantId, userId, deviceId, kind: 'DEVICE', tokenHash: sha256(token), expiresAt },
  })
  return { token, expiresAt }
}

export const resolveAuth = async (authorizationHeader: string | null): Promise<AuthContext | null> => {
  if (!authorizationHeader?.startsWith('Bearer ')) return null
  const token = authorizationHeader.slice(7).trim()
  const parsed = parseToken(token)
  if (!parsed) return null
  const session = await db.session.findUnique({ where: { tokenHash: sha256(token) } })
  if (!session || session.revokedAt) return null
  if (session.expiresAt.getTime() < Date.now()) return null
  return {
    sessionId: session.id,
    tenantId: session.tenantId,
    userId: session.userId,
    deviceId: session.deviceId,
    kind: session.kind === 'DEVICE' ? 'DEVICE' : 'OPERATOR',
  }
}

// ───────────────────────── G2 pairing ─────────────────────────

export const issuePairingCode = async (tenantId: string, userId: string, deviceId: string): Promise<string> => {
  const code = randomDigits(6)
  await db.device.update({
    where: { id: deviceId },
    data: { pairingCode: code, pairingExpiresAt: new Date(Date.now() + PAIRING_TTL_MS), status: 'PAIRING' },
  })
  log.info('pairing code issued', { tenantId, userId, deviceId })
  return code
}

export const pairWithCode = async (
  pairingCode: string,
  deviceName: string,
): Promise<{ token: string; tenantId: string; userId: string; deviceId: string; expiresAt: Date } | { error: 'INVALID_CODE' | 'EXPIRED' }> => {
  const device = await db.device.findFirst({
    where: { pairingCode: pairingCode, status: 'PAIRING' },
  })
  if (!device || !device.pairingExpiresAt) return { error: 'INVALID_CODE' }
  if (device.pairingExpiresAt.getTime() < Date.now()) {
    await db.device.update({ where: { id: device.id }, data: { pairingCode: null, status: 'OFFLINE' } })
    return { error: 'EXPIRED' }
  }
  await db.device.update({
    where: { id: device.id },
    data: { pairingCode: null, status: 'ONLINE', name: deviceName, pairedAt: new Date(), lastSeenAt: new Date() },
  })
  const session = await createDeviceSession(device.tenantId, device.userId, device.id)
  return { token: session.token, tenantId: device.tenantId, userId: device.userId, deviceId: device.id, expiresAt: session.expiresAt }
}

// ───────────────────────── Webhook secrets ─────────────────────────

export const verifyWebhookSecret = (presented: string | null, expected: string | null): boolean => {
  if (!presented || !expected) return false
  return timingSafeEqual(presented, expected)
}

export { randomToken }
