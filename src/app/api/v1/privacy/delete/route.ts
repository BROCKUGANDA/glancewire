import { NextRequest } from 'next/server'
import { db } from '@/lib/db'
import { withApi, ok, parseJsonBody, GwError } from '@/lib/http'
import { recordAudit } from '@/packages/telemetry/audit'
import { z } from 'zod'

/**
 * POST /api/v1/privacy/delete — retention enforcement (EPIC 11).
 * mode=retention: purge messages/signals older than the configured retention window.
 * mode=all: full communication-data wipe for the tenant (keeps identity, integrations,
 * devices, sessions and the audit trail).
 *
 * Deletes run in child→parent order inside one transaction: SQLite/PostgreSQL FKs
 * make any other order fail partway through.
 */
export async function POST(req: NextRequest) {
  return withApi(req, { auth: 'required', rateLimit: { key: 'privacy-delete', limit: 5, windowMs: 60_000 }, maxBytes: 1_024 }, async ({ auth, corr }) => {
    if (!auth) throw new GwError('UNAUTHORIZED', 'unreachable')
    const body = await parseJsonBody(req, z.object({ mode: z.enum(['retention', 'all']) }))
    const tenantId = auth.tenantId

    const deleted = await db.$transaction(async (tx) => {
      const counts: Record<string, number> = {}
      if (body.mode === 'all') {
        counts.actionExecutions = (await tx.actionExecution.deleteMany({ where: { tenantId } })).count
        counts.actionRequests = (await tx.actionRequest.deleteMany({ where: { tenantId } })).count
        counts.replyDrafts = (await tx.replyDraft.deleteMany({ where: { tenantId } })).count
        counts.notificationDeliveries = (await tx.notificationDelivery.deleteMany({ where: { tenantId } })).count
        counts.commitmentEvents = (await tx.commitmentEvent.deleteMany({ where: { tenantId } })).count
        counts.commitments = (await tx.commitment.deleteMany({ where: { tenantId } })).count
        counts.signalEvidence = (await tx.signalEvidence.deleteMany({ where: { tenantId } })).count
        counts.signals = (await tx.signal.deleteMany({ where: { tenantId } })).count
        counts.messageEvents = (await tx.messageEvent.deleteMany({ where: { tenantId } })).count
        counts.messages = (await tx.message.deleteMany({ where: { tenantId } })).count
        counts.conversations = (await tx.conversation.deleteMany({ where: { tenantId } })).count
        return counts
      }

      const prefs = await db.userPreferences.findFirst({ where: { userId: auth.userId } })
      const days = prefs?.retentionDays ?? 30
      const cutoff = new Date(Date.now() - days * 86_400_000)
      const [oldSignals, oldMessages, oldCommitments, oldDrafts] = await Promise.all([
        db.signal.findMany({ where: { tenantId, createdAt: { lt: cutoff } }, select: { id: true } }),
        db.message.findMany({ where: { tenantId, sentAt: { lt: cutoff } }, select: { id: true } }),
        db.commitment.findMany({ where: { tenantId, createdAt: { lt: cutoff } }, select: { id: true } }),
        db.replyDraft.findMany({ where: { tenantId, createdAt: { lt: cutoff } }, select: { id: true } }),
      ])
      const signalIds = oldSignals.map((s) => s.id)
      const messageIds = oldMessages.map((m) => m.id)
      const commitmentIds = oldCommitments.map((c) => c.id)
      const draftIds = oldDrafts.map((d) => d.id)

      if (signalIds.length > 0) {
        counts.notificationDeliveries = (await tx.notificationDelivery.deleteMany({ where: { tenantId, signalId: { in: signalIds } } })).count
        counts.signalEvidence = (await tx.signalEvidence.deleteMany({ where: { tenantId, signalId: { in: signalIds } } })).count
        counts.signals = (await tx.signal.deleteMany({ where: { tenantId, id: { in: signalIds } } })).count
      }
      if (messageIds.length > 0) {
        counts.signalEvidence = (counts.signalEvidence ?? 0) + (await tx.signalEvidence.deleteMany({ where: { tenantId, messageId: { in: messageIds } } })).count
        counts.messages = (await tx.message.deleteMany({ where: { tenantId, id: { in: messageIds } } })).count
      }
      if (commitmentIds.length > 0) {
        counts.commitmentEvents = (await tx.commitmentEvent.deleteMany({ where: { tenantId, commitmentId: { in: commitmentIds } } })).count
        counts.commitments = (await tx.commitment.deleteMany({ where: { tenantId, id: { in: commitmentIds } } })).count
      }
      if (draftIds.length > 0) {
        await tx.actionRequest.updateMany({ where: { tenantId, replyDraftId: { in: draftIds } }, data: { replyDraftId: null } })
        counts.replyDrafts = (await tx.replyDraft.deleteMany({ where: { tenantId, id: { in: draftIds } } })).count
      }
      counts.messageEvents = (await tx.messageEvent.deleteMany({ where: { tenantId, receivedAt: { lt: cutoff } } })).count
      return counts
    })

    await recordAudit({
      tenantId, actor: `user:${auth.userId}`, actorKind: 'user',
      action: `privacy.deleted_${body.mode}`, targetType: 'tenant', targetId: tenantId,
      summary: `Deletion workflow (${body.mode}) removed data`,
      detail: deleted,
      correlationId: corr,
    })
    return ok({ mode: body.mode, deleted }, corr)
  })
}
