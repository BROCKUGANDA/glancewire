import { NextRequest } from 'next/server'
import { withApi, ok, GwError } from '@/lib/http'
import { cancelAction } from '@/packages/security/action-guard'

/** POST /api/v1/actions/:id/cancel — cancel a pending confirmation (idempotent-friendly). */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return withApi(req, { auth: 'required', allow: ['OPERATOR', 'DEVICE'], maxBytes: 1_024 }, async ({ auth, corr }) => {
    if (!auth) throw new GwError('UNAUTHORIZED', 'unreachable')
    const actor = auth.kind === 'DEVICE' && auth.deviceId ? `device:${auth.deviceId}` : `user:${auth.userId}`
    const result = await cancelAction(auth.tenantId, id, actor)
    return ok({ actionId: id, status: result.status }, corr)
  })
}
