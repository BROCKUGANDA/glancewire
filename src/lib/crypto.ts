/**
 * Cryptographic primitives: HMAC-signed session tokens, SHA-256 token hashing,
 * AES-256-GCM credential encryption (bot tokens), constant-time comparisons.
 * Server-only.
 */
import crypto from 'node:crypto'
import { requireSecret } from './env'

const keyMaterial = (): Buffer => crypto.createHash('sha256').update(String(requireSecret())).digest()

export const sha256 = (input: string): string =>
  crypto.createHash('sha256').update(input).digest('hex')

export const hmac = (input: string): string =>
  crypto.createHmac('sha256', keyMaterial()).update(input).digest('base64url')

export const timingSafeEqual = (a: string, b: string): boolean => {
  const ab = Buffer.from(a)
  const bb = Buffer.from(b)
  if (ab.length !== bb.length) {
    // Still burn comparable time to avoid length oracles.
    crypto.timingSafeEqual(ab, ab)
    return false
  }
  return crypto.timingSafeEqual(ab, bb)
}

export const randomToken = (bytes = 32): string => crypto.randomBytes(bytes).toString('base64url')

export const randomDigits = (n = 6): string => {
  const max = 10 ** n
  return String(crypto.randomInt(0, max)).padStart(n, '0')
}

/** AES-256-GCM envelope: v1:<iv b64>:<tag b64>:<ciphertext b64>. */
export const encryptSecret = (plaintext: string): string => {
  const iv = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv('aes-256-gcm', keyMaterial(), iv)
  const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return `v1:${iv.toString('base64')}:${tag.toString('base64')}:${ct.toString('base64')}`
}

export const decryptSecret = (envelope: string): string => {
  const parts = envelope.split(':')
  if (parts.length !== 4 || parts[0] !== 'v1') throw new Error('Malformed secret envelope')
  const [, ivB64, tagB64, ctB64] = parts
  const decipher = crypto.createDecipheriv('aes-256-gcm', keyMaterial(), Buffer.from(ivB64, 'base64'))
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'))
  return Buffer.concat([decipher.update(Buffer.from(ctB64, 'base64')), decipher.final()]).toString('utf8')
}

/** Content-derived deduplication key (tenant-scoped). */
export const dedupKey = (tenantId: string, channel: string, externalId: string, messageId: string): string =>
  sha256(`${tenantId}:${channel}:${externalId}:${messageId}`)
