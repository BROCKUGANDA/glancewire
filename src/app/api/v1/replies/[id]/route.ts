import { NextRequest } from 'next/server'
import { db } from '@/lib/db'
import { withApi, ok, GwError } from '@/lib/http'

/** GET /api/v1/replies/:id — fetch a draft (tenant-scoped). */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return withApi(req, { auth: 'required' }, async ({ auth, corr }) => {
    if (!auth) throw new GwError('UNAUTHORIZED', 'unreachable')
    const draft = await db.replyDraft.findFirst({ where: { id, tenantId: auth.tenantId } })
    if (!draft) throw new GwError('NOT_FOUND', 'Draft not found')
    return ok({
      id: draft.id, conversationId: draft.conversationId, signalId: draft.signalId,
      style: draft.style, body: draft.body, status: draft.status, generatedBy: draft.generatedBy,
      actionRequestId: draft.actionRequestId, createdAt: draft.createdAt.toISOString(),
    }, corr)
  })
}

/** PATCH /api/v1/replies/:id — wearer edits the draft body by hand or voice transcription. */
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return withApi(req, { auth: 'required', maxBytes: 8_192 }, async ({ auth, corr }) => {
    if (!auth) throw new GwError('UNAUTHORIZED', 'unreachable')
    const raw = await req.json().catch(() => null) as { body?: string } | null
    const body = raw?.body
    if (typeof body !== 'string' || body.trim().length === 0 || body.length > 4000) {
      throw new GwError('VALIDATION_ERROR', 'body must be 1–4000 characters')
    }
    const draft = await db.replyDraft.findFirst({ where: { id, tenantId: auth.tenantId } })
    if (!draft) throw new GwError('NOT_FOUND', 'Draft not found')
    if (draft.status === 'SENT') throw new GwError('CONFLICT', 'Draft already sent')
    const updated = await db.replyDraft.update({ where: { id }, data: { body: body.trim(), status: 'EDITED' } })
    return ok({ id: updated.id, body: updated.body, status: updated.status }, corr)
  })
}
