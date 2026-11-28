import { NextRequest } from 'next/server'
import { db } from '@/lib/db'
import { withApi, ok, GwError } from '@/lib/http'

/** GET /api/v1/audit?limit= — audit history (redacted at write time). */
export async function GET(req: NextRequest) {
  return withApi(req, { auth: 'required', rateLimit: { key: 'audit-list', limit: 90, windowMs: 60_000 } }, async ({ auth, corr }) => {
    if (!auth) throw new GwError('UNAUTHORIZED', 'unreachable')
    const requested = Number(new URL(req.url).searchParams.get('limit') ?? 80)
    const limit = Number.isFinite(requested) ? Math.min(200, Math.max(1, requested)) : 80
    const events = await db.auditEvent.findMany({
      where: { tenantId: auth.tenantId },
      orderBy: { createdAt: 'desc' },
      take: limit,
    })
    return ok({
      events: events.map((e) => ({
        id: e.id, actor: e.actor, actorKind: e.actorKind, action: e.action,
        targetType: e.targetType, targetId: e.targetId, summary: e.summary,
        detail: (() => {
          if (!e.detailJson) return null
          try {
            return JSON.parse(e.detailJson) as Record<string, unknown>
          } catch {
            return { malformed: true }
          }
        })(),
        correlationId: e.correlationId, createdAt: e.createdAt.toISOString(),
      })),
    }, corr)
  })
}
