import { NextRequest } from 'next/server'
import { db } from '@/lib/db'
import { withApi, ok, GwError } from '@/lib/http'
import { recordAudit } from '@/packages/telemetry/audit'

/** POST /api/v1/signals/:id/dismiss */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return withApi(req, { auth: 'required', allow: ['OPERATOR', 'DEVICE'], maxBytes: 1_024 }, async ({ auth, corr }) => {
    if (!auth) throw new GwError('UNAUTHORIZED', 'unreachable')
    const existing = await db.signal.findFirst({ where: { id, tenantId: auth.tenantId } })
    if (!existing) throw new GwError('NOT_FOUND', 'Signal not found')
    const updated = await db.signal.update({ where: { id }, data: { status: 'DISMISSED' } })
    await recordAudit({
      tenantId: auth.tenantId, actor: `user:${auth.userId}`, actorKind: 'user',
      action: 'signal.dismissed', targetType: 'signal', targetId: id,
      summary: `Signal "${existing.title.slice(0, 60)}" dismissed`,
    })
    return ok({ id: updated.id, status: updated.status }, corr)
  })
}
