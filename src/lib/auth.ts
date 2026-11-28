/**
 * Session and pairing management. Bearer tokens are HMAC-signed envelopes; only
 * SHA-256 hashes are persisted. Every store/session lookup is tenant-scoped.
 * Server-only.
 */
import crypto from 'node:crypto'
import { db } from '@/lib/db'
import { hmac, randomDigits, randomToken, sha256, timingSafeEqual } from '@/lib/crypto'
import { env } from '@/lib/env'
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

const b64 = (s: string): string => Buffer.from(s, 'utf8').toString('base64url')

const mintToken = (sessionId: string, tenantId: string): string =>
  `gw1.${b64(sessionId)}.${b64(tenantId)}.${hmac(`${sessionId}:${tenantId}`)}`

const parseToken = (token: string): { sessionId: string; tenantId: string } | null => {
  const parts = token.split('.')
  if (parts.length !== 4 || parts[0] !== 'gw1') return null
  try {
    const sessionId = Buffer.from(parts[1], 'base64url').toString('utf8')
    const tenantId = Buffer.from(parts[2], 'base64url').toString('utf8')
    if (!sessionId || !tenantId) return null
    if (!timingSafeEqual(parts[3], hmac(`${sessionId}:${tenantId}`))) return null
    return { sessionId, tenantId }
  } catch {
    return null
  }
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
  if (session.id !== parsed.sessionId || session.tenantId !== parsed.tenantId) return null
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
  const device = await db.device.findFirst({ where: { id: deviceId, tenantId, userId, kind: 'G2' } })
  if (!device) throw new Error('Pairing device not found for this operator')
  const expiresAt = new Date(Date.now() + env.pairingTtlMs)

  // Six digits are guessable in aggregate, so an active code must be unique.
  for (let attempt = 0; attempt < 8; attempt++) {
    const code = randomDigits(6)
    const collision = await db.device.findFirst({
      where: { pairingCode: code, pairingExpiresAt: { gt: new Date() }, id: { not: deviceId } },
      select: { id: true },
    })
    if (collision) continue
    const updated = await db.device.updateMany({
      where: { id: deviceId, tenantId, userId, kind: 'G2' },
      data: { pairingCode: code, pairingExpiresAt: expiresAt, status: 'PAIRING' },
    })
    if (updated.count === 1) {
      log.info('pairing code issued', { tenantId, userId, deviceId })
      return code
    }
  }
  throw new Error('Could not allocate a unique pairing code — retry')
}

export const pairWithCode = async (
  pairingCode: string,
  deviceName: string,
): Promise<{ token: string; deviceId: string; expiresAt: Date } | { error: 'INVALID_CODE' | 'EXPIRED' }> => {
  const candidates = await db.device.findMany({
    where: { pairingCode, status: 'PAIRING', pairingExpiresAt: { gt: new Date() } },
    take: 2,
  })
  if (candidates.length !== 1) {
    const expired = await db.device.findFirst({
      where: { pairingCode, status: 'PAIRING', pairingExpiresAt: { lte: new Date() } },
      select: { id: true },
    })
    if (expired) {
      await db.device.updateMany({ where: { id: expired.id, pairingCode }, data: { pairingCode: null, status: 'OFFLINE' } })
      return { error: 'EXPIRED' }
    }
    return { error: 'INVALID_CODE' }
  }
  const device = candidates[0]
  if (!device.pairingExpiresAt) return { error: 'INVALID_CODE' }

  // Claim the code atomically: two devices cannot pair with the same code.
  const claimed = await db.device.updateMany({
    where: { id: device.id, pairingCode, status: 'PAIRING' },
    data: {
      pairingCode: null,
      pairingExpiresAt: null,
      status: 'ONLINE',
      name: deviceName.trim().slice(0, 60) || device.name,
      pairedAt: new Date(),
      lastSeenAt: new Date(),
    },
  })
  if (claimed.count !== 1) return { error: 'INVALID_CODE' }

  const session = await createDeviceSession(device.tenantId, device.userId, device.id)
  return { token: session.token, deviceId: device.id, expiresAt: session.expiresAt }
}

// ───────────────────────── Webhook secrets ─────────────────────────

export const verifyWebhookSecret = (presented: string | null, expected: string | null): boolean => {
  if (!presented || !expected) return false
  return timingSafeEqual(presented, expected)
}

export { randomToken }
