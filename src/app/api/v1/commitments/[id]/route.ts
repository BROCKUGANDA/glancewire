import { NextRequest } from 'next/server'
import { db } from '@/lib/db'
import { withApi, ok, parseJsonBody, GwError } from '@/lib/http'
import { commitmentUpdateSchema } from '@/packages/contracts'
import { recordAudit } from '@/packages/telemetry/audit'

/** PATCH /api/v1/commitments/:id — status transitions + explicit due-date correction. */
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return withApi(req, { auth: 'required', maxBytes: 4_096 }, async ({ auth, corr }) => {
    if (!auth) throw new GwError('UNAUTHORIZED', 'unreachable')
    const body = await parseJsonBody(req, commitmentUpdateSchema)
    const commitment = await db.commitment.findFirst({ where: { id, tenantId: auth.tenantId } })
    if (!commitment) throw new GwError('NOT_FOUND', 'Commitment not found')
    const dueDate = body.dueDate === undefined ? commitment.dueDate : body.dueDate ? new Date(body.dueDate) : null
    const updated = await db.commitment.update({
      where: { id },
      data: {
        status: body.status,
        dueDate,
        dueDateInferred: body.dueDate === undefined ? commitment.dueDateInferred : false, // explicit correction
        dueLabel: body.dueDate === undefined ? commitment.dueLabel : dueDate ? 'confirmed by wearer' : null,
      },
    })
    await db.commitmentEvent.create({
      data: {
        tenantId: auth.tenantId, commitmentId: id, kind: `MARKED_${body.status}`,
        note: body.note ?? null,
      },
    })
    await recordAudit({
      tenantId: auth.tenantId, actor: `user:${auth.userId}`, actorKind: 'user',
      action: 'commitment.updated', targetType: 'commitment', targetId: id,
      summary: `Commitment → ${body.status}`,
    })
    return ok({
      id: updated.id, status: updated.status,
      dueDate: updated.dueDate?.toISOString() ?? null,
      dueDateInferred: updated.dueDateInferred,
    }, corr)
  })
}
