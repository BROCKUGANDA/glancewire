import { NextRequest } from 'next/server'
import { db } from '@/lib/db'
import { withApi, ok, GwError } from '@/lib/http'

/** GET /api/v1/overview — dashboard aggregates for the companion Overview screen. */
export async function GET(req: NextRequest) {
  return withApi(req, { auth: 'required', rateLimit: { key: 'overview', limit: 120, windowMs: 60_000 } }, async ({ auth, corr }) => {
    if (!auth) throw new GwError('UNAUTHORIZED', 'unreachable')
    const dayStart = new Date(Date.now() - 24 * 3_600_000)
    const [activeSignals, criticalCount, replyNeeded, openCommitments, conversations, messages24h, deliveries, deliveredCount, suppressedCount, device, integrations] = await Promise.all([
      db.signal.count({ where: { tenantId: auth.tenantId, status: { in: ['NEW', 'SEEN', 'SAVED'] } } }),
      db.signal.count({ where: { tenantId: auth.tenantId, urgency: { in: ['CRITICAL', 'HIGH'] }, status: { in: ['NEW', 'SEEN', 'SAVED'] } } }),
      db.signal.count({ where: { tenantId: auth.tenantId, actionability: 'REPLY_REQUESTED', status: { in: ['NEW', 'SEEN', 'SAVED'] } } }),
      db.commitment.count({ where: { tenantId: auth.tenantId, status: 'OPEN', kind: { not: 'QUESTION_AWAITING' } } }),
      db.conversation.count({ where: { tenantId: auth.tenantId } }),
      db.message.count({ where: { tenantId: auth.tenantId, sentAt: { gte: dayStart } } }),
      db.notificationDelivery.findMany({ where: { tenantId: auth.tenantId, createdAt: { gte: dayStart }, status: 'SUPPRESSED' }, take: 20, orderBy: { createdAt: 'desc' } }),
      db.notificationDelivery.count({ where: { tenantId: auth.tenantId, createdAt: { gte: dayStart }, status: 'DELIVERED' } }),
      db.notificationDelivery.count({ where: { tenantId: auth.tenantId, createdAt: { gte: dayStart }, status: 'SUPPRESSED' } }),
      db.device.findFirst({ where: { tenantId: auth.tenantId, kind: 'G2' } }),
      db.integration.findMany({ where: { tenantId: auth.tenantId } }),
    ])
    const top = await db.signal.findMany({
      where: { tenantId: auth.tenantId, status: { in: ['NEW', 'SEEN', 'SAVED'] } },
      orderBy: { priority: 'desc' }, take: 5,
    })
    return ok({
      counts: { activeSignals, urgent: criticalCount, replyNeeded, openCommitments, conversations, messages24h },
      topSignals: top.map((s) => ({ id: s.id, title: s.title, senderName: s.senderName, priority: s.priority, urgency: s.urgency, sourceChannel: s.sourceChannel })),
      deliveries: {
        delivered: deliveredCount,
        suppressed: suppressedCount,
        reasons: deliveries.slice(0, 5).map((d) => d.detail ?? 'unknown'),
      },
      device: device ? { id: device.id, name: device.name, status: device.status, lastSeenAt: device.lastSeenAt?.toISOString() ?? null } : null,
      integrations: integrations.map((i) => ({ id: i.id, provider: i.provider, status: i.status, displayName: i.displayName })),
      generatedAt: new Date().toISOString(),
    }, corr)
  })
}
