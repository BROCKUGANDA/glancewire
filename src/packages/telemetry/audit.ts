/**
 * Audit log (EPIC 11 support): every consequential decision and action is recorded,
 * redacted, tenant-scoped, correlation-tagged. Server-only.
 */
import { db } from '@/lib/db'
import { redact } from '@/lib/logger'

export interface AuditInput {
  tenantId: string
  actor: string
  actorKind: 'user' | 'device' | 'system' | 'webhook' | 'ai'
  action: string
  targetType?: string
  targetId?: string
  summary: string
  detail?: Record<string, unknown>
  correlationId?: string
}

/** Strip free-text content fields from audit details before persistence. */
const sanitizeDetail = (detail: Record<string, unknown>): Record<string, unknown> => {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(detail)) {
    if (['content', 'body', 'text', 'transcript', 'message', 'botToken', 'webhookSecret', 'payload'].includes(k)) {
      out[k] = `<redacted:${typeof v}>`
    } else if (v != null && typeof v === 'object') {
      out[k] = sanitizeDetail(v as Record<string, unknown>)
    } else {
      out[k] = v
    }
  }
  return out
}

export const recordAudit = async (input: AuditInput): Promise<void> => {
  try {
    await db.auditEvent.create({
      data: {
        tenantId: input.tenantId,
        actor: input.actor.slice(0, 120),
        actorKind: input.actorKind,
        action: input.action,
        targetType: input.targetType,
        targetId: input.targetId,
        summary: redact(input.summary).slice(0, 300),
        detailJson: input.detail ? JSON.stringify(sanitizeDetail(input.detail)).slice(0, 4000) : null,
        correlationId: input.correlationId,
      },
    })
  } catch (err) {
    // Auditing must never break the primary flow, but the failure is loud in logs.
    console.error(JSON.stringify({ t: new Date().toISOString(), level: 'error', scope: 'audit', msg: 'audit write failed', err: String(err) }))
  }
}
