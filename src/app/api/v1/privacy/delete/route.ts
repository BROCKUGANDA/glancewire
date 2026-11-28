import { NextRequest } from 'next/server'
import { db } from '@/lib/db'
import { withApi, ok, parseJsonBody, GwError } from '@/lib/http'
import { recordAudit } from '@/packages/telemetry/audit'
import { z } from 'zod'

/**
 * POST /api/v1/privacy/delete — retention enforcement (EPIC 11).
 * mode=retention: purge messages/signals older than the configured retention window.
 * mode=all: full data wipe for the tenant (keeps the operator identity).
 */
export async function POST(req: NextRequest) {
  return withApi(req, { auth: 'required', rateLimit: { key: 'privacy-delete', limit: 5, windowMs: 60_000 }, maxBytes: 1_024 }, async ({ auth, corr }) => {
    if (!auth) throw new GwError('UNAUTHORIZED', 'unreachable')
    const body = await parseJsonBody(req, z.object({ mode: z.enum(['retention', 'all']) }))
    const tenantId = auth.tenantId
    const deleted: Record<string, number> = {}

    if (body.mode === 'all') {
      deleted.messages = (await db.message.deleteMany({ where: { tenantId } })).count
      deleted.signals = (await db.signal.deleteMany({ where: { tenantId } })).count
      deleted.commitments = (await db.commitment.deleteMany({ where: { tenantId } })).count
      deleted.replyDrafts = (await db.replyDraft.deleteMany({ where: { tenantId } })).count
      deleted.conversations = (await db.conversation.deleteMany({ where: { tenantId } })).count
      deleted.messageEvents = (await db.messageEvent.deleteMany({ where: { tenantId } })).count
    } else {
      const prefs = await db.userPreferences.findFirst({ where: { userId: auth.userId } })
      const days = prefs?.retentionDays ?? 30
      const cutoff = new Date(Date.now() - days * 86_400_000)
      deleted.messages = (await db.message.deleteMany({ where: { tenantId, sentAt: { lt: cutoff } } })).count
      deleted.signals = (await db.signal.deleteMany({ where: { tenantId, createdAt: { lt: cutoff } } })).count
      deleted.messageEvents = (await db.messageEvent.deleteMany({ where: { tenantId, receivedAt: { lt: cutoff } } })).count
    }
    await recordAudit({
      tenantId, actor: `user:${auth.userId}`, actorKind: 'user',
      action: `privacy.deleted_${body.mode}`, targetType: 'tenant', targetId: tenantId,
      summary: `Deletion workflow (${body.mode}) removed data`,
      detail: deleted,
    })
    return ok({ mode: body.mode, deleted }, corr)
  })
}
