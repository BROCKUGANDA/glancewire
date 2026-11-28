import { NextRequest } from 'next/server'
import { db } from '@/lib/db'
import { withApi, ok, GwError } from '@/lib/http'
import { recordAudit } from '@/packages/telemetry/audit'

/**
 * POST /api/v1/privacy/export — user data export (EPIC 11).
 * Returns every entity belonging to the tenant with message content included
 * (it is the wearer's own data). The export action itself is audited.
 */
export async function POST(req: NextRequest) {
  return withApi(req, { auth: 'required', rateLimit: { key: 'privacy-export', limit: 5, windowMs: 60_000 } }, async ({ auth, corr }) => {
    if (!auth) throw new GwError('UNAUTHORIZED', 'unreachable')
    const tenantId = auth.tenantId
    const [user, preferences, consents, devices, integrations, conversations, messages, signals, commitments, drafts, actionRequests, auditEvents] = await Promise.all([
      db.user.findFirst({ where: { id: auth.userId } }),
      db.userPreferences.findFirst({ where: { userId: auth.userId } }),
      db.consentRecord.findMany({ where: { tenantId } }),
      db.device.findMany({ where: { tenantId } }),
      db.integration.findMany({ where: { tenantId }, include: { permissions: true } }),
      db.conversation.findMany({ where: { tenantId } }),
      db.message.findMany({ where: { tenantId }, orderBy: { sentAt: 'asc' } }),
      db.signal.findMany({ where: { tenantId }, orderBy: { createdAt: 'asc' } }),
      db.commitment.findMany({ where: { tenantId }, orderBy: { createdAt: 'asc' } }),
      db.replyDraft.findMany({ where: { tenantId } }),
      db.actionRequest.findMany({ where: { tenantId } }),
      db.auditEvent.findMany({ where: { tenantId }, orderBy: { createdAt: 'asc' }, take: 2000 }),
    ])
    await recordAudit({
      tenantId, actor: `user:${auth.userId}`, actorKind: 'user',
      action: 'privacy.exported', targetType: 'tenant', targetId: tenantId,
      summary: 'Data export generated',
      detail: { conversations: conversations.length, messages: messages.length, signals: signals.length },
    })
    return ok({
      exportedAt: new Date().toISOString(),
      format: 'glancewire-export/v1',
      tenant: { id: tenantId, name: user?.displayName ?? 'operator' },
      preferences, consents, devices: devices.map((d) => ({ ...d, pairingCode: null })),
      integrations: integrations.map((i) => ({ id: i.id, provider: i.provider, status: i.status, displayName: i.displayName, createdAt: i.createdAt, permissions: i.permissions })),
      conversations,
      messages,
      signals,
      commitments,
      replyDrafts: drafts,
      actionRequests,
      auditEvents,
    }, corr)
  })
}
