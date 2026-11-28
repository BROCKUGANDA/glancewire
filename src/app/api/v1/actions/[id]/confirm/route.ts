import { NextRequest } from 'next/server'
import { db } from '@/lib/db'
import { withApi, ok, GwError } from '@/lib/http'
import { confirmAction, executeConfirmedAction } from '@/packages/security/action-guard'

/**
 * POST /api/v1/actions/:id/confirm — confirm AND execute.
 * Two-step is intentional: confirm() validates actor + expiry atomically, then the
 * registered executor runs. Any failure marks the request FAILED with an audit trail.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return withApi(req, { auth: 'required', allow: ['OPERATOR', 'DEVICE'], maxBytes: 1_024 }, async ({ auth, corr }) => {
    if (!auth) throw new GwError('UNAUTHORIZED', 'unreachable')
    const actor = auth.kind === 'DEVICE' && auth.deviceId ? `device:${auth.deviceId}` : `user:${auth.userId}`
    await confirmAction(auth.tenantId, id, actor)
    const executed = await executeConfirmedAction(auth.tenantId, id)
    if (executed.status === 'EXECUTED') {
      const request = await db.actionRequest.findFirst({ where: { id, tenantId: auth.tenantId } })
      if (request?.replyDraftId) {
        await db.replyDraft.update({ where: { id: request.replyDraftId }, data: { status: 'SENT' } }).catch(() => undefined)
      }
    }
    return ok({
      actionId: id,
      status: executed.status,
      externalRef: executed.externalRef,
      simulated: executed.simulated,
    }, corr)
  })
}
