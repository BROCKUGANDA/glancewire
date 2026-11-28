import { NextRequest } from 'next/server'
import { db } from '@/lib/db'
import { withApi, ok, GwError } from '@/lib/http'
import { sweepExpiredActions } from '@/packages/security/action-guard'

/** GET /api/v1/signals?status=&limit= — tenant-scoped, priority-ordered feed. */
export async function GET(req: NextRequest) {
  return withApi(req, { auth: 'required', rateLimit: { key: 'signals-list', limit: 240, windowMs: 60_000 } }, async ({ auth, corr }) => {
    if (!auth) throw new GwError('UNAUTHORIZED', 'unreachable')
    await sweepExpiredActions(auth.tenantId)
    const url = new URL(req.url)
    const status = url.searchParams.get('status')
    const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit') ?? 50)))
    const statuses = status ? [status] : ['NEW', 'SEEN', 'SAVED']
    const signals = await db.signal.findMany({
      where: { tenantId: auth.tenantId, status: { in: statuses } },
      orderBy: [{ priority: 'desc' }, { createdAt: 'desc' }],
      take: limit,
    })
    // Expire stale signals honestly instead of serving them.
    const now = Date.now()
    const staleIds = new Set(signals.filter((s) => s.expiresAt && s.expiresAt.getTime() < now && s.status === 'NEW').map((s) => s.id))
    if (staleIds.size > 0) {
      await db.signal.updateMany({ where: { id: { in: [...staleIds] } }, data: { status: 'EXPIRED' } })
    }
    const active = signals.filter((s) => !staleIds.has(s.id))
    return ok({
      signals: active.map((s) => ({
        id: s.id, title: s.title, explanation: s.explanation, senderName: s.senderName,
        priority: s.priority, urgency: s.urgency, importance: s.importance,
        actionability: s.actionability, confidence: s.confidence, reason: s.reason,
        suggestedAction: s.suggestedAction, sourceChannel: s.sourceChannel,
        status: s.status, generatedBy: s.generatedBy,
        conversationId: s.conversationId, createdAt: s.createdAt.toISOString(),
        expiresAt: s.expiresAt?.toISOString() ?? null,
        deliveredToG2: s.deliveredToG2,
      })),
      count: active.length,
    }, corr)
  })
}
