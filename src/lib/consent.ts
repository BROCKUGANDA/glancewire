/**
 * Consent state derived from the append-only ConsentRecord log. A subject is
 * granted only when its latest record is granted and not revoked. Server-only.
 */
import { db } from '@/lib/db'

export const CONSENT_SUBJECTS = [
  'telegram_ingestion',
  'ai_processing',
  'voice_processing',
  'outbound_messaging',
] as const

export type ConsentSubject = (typeof CONSENT_SUBJECTS)[number]

export const isConsentGranted = async (
  tenantId: string,
  userId: string,
  subject: ConsentSubject,
): Promise<boolean> => {
  const latest = await db.consentRecord.findFirst({
    where: { tenantId, userId, subject },
    orderBy: [{ grantedAt: 'desc' }, { id: 'desc' }],
  })
  return Boolean(latest && latest.granted && !latest.revokedAt)
}

export const consentStates = async (
  tenantId: string,
  userId: string,
): Promise<Record<ConsentSubject, { granted: boolean; at: string }>> => {
  const records = await db.consentRecord.findMany({
    where: { tenantId, userId },
    orderBy: [{ grantedAt: 'desc' }, { id: 'desc' }],
  })
  const latest = new Map<string, { granted: boolean; at: string }>()
  for (const record of records) {
    if (latest.has(record.subject)) continue
    latest.set(record.subject, {
      granted: record.granted && !record.revokedAt,
      at: (record.revokedAt ?? record.grantedAt).toISOString(),
    })
  }
  const states = {} as Record<ConsentSubject, { granted: boolean; at: string }>
  for (const subject of CONSENT_SUBJECTS) {
    states[subject] = latest.get(subject) ?? { granted: false, at: 'never' }
  }
  return states
}

/** First operator of a tenant — the product currently has one wearer per tenant. */
export const tenantOperator = async (
  tenantId: string,
): Promise<{ userId: string; displayName: string; timezone: string } | null> => {
  const user = await db.user.findFirst({
    where: { tenantId },
    orderBy: { createdAt: 'asc' },
    select: { id: true, displayName: true, timezone: true },
  })
  return user ? { userId: user.id, displayName: user.displayName, timezone: user.timezone } : null
}

export const tenantConsent = async (
  tenantId: string,
  subject: ConsentSubject,
): Promise<boolean> => {
  const user = await tenantOperator(tenantId)
  return user ? isConsentGranted(tenantId, user.userId, subject) : false
}
