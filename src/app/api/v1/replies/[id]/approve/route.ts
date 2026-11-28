import { NextRequest } from 'next/server'
import { db } from '@/lib/db'
import { withApi, ok, parseJsonBody, GwError } from '@/lib/http'
import { createAction } from '@/packages/security/action-guard'
import { approveReplyRequestSchema } from '@/packages/contracts'
import { recordAudit } from '@/packages/telemetry/audit'
import crypto from 'node:crypto'

/**
 * POST /api/v1/replies/:id/approve — approve a draft.
 * Approval NEVER sends by itself: it creates an ActionRequest in AWAITING_CONFIRMATION.
 * The wearer confirms separately (G2 confirm screen or the confirm endpoint).
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return withApi(req, { auth: 'required', allow: ['OPERATOR', 'DEVICE'], maxBytes: 8_192 }, async ({ auth, corr }) => {
    if (!auth) throw new GwError('UNAUTHORIZED', 'unreachable')
    const body = await parseJsonBody(req, approveReplyRequestSchema)
    const draft = await db.replyDraft.findFirst({ where: { id, tenantId: auth.tenantId } })
    if (!draft) throw new GwError('NOT_FOUND', 'Draft not found')
    if (draft.status === 'SENT') throw new GwError('CONFLICT', 'Draft already sent')
    const conversation = await db.conversation.findFirst({ where: { id: draft.conversationId, tenantId: auth.tenantId } })
    if (!conversation) throw new GwError('NOT_FOUND', 'Conversation not found')

    const finalBody = (body.body ?? draft.body).trim()
    if (finalBody.length === 0 || finalBody.length > 4000) {
      throw new GwError('VALIDATION_ERROR', 'Reply body must be 1–4000 characters')
    }

    const action = await createAction({
      tenantId: auth.tenantId,
      userId: auth.userId,
      actor: auth.kind === 'DEVICE' && auth.deviceId ? `device:${auth.deviceId}` : `user:${auth.userId}`,
      source: auth.kind === 'DEVICE' ? 'g2' : 'companion',
      actionType: 'SEND_TELEGRAM_MESSAGE',
      destination: `telegram:${conversation.externalId}`,
      payload: { chatId: conversation.externalId, body: finalBody },
      permissionScope: 'telegram:send_messages',
      idempotencyKey: `approve:${draft.id}:${crypto.createHash('sha256').update(finalBody).digest('hex').slice(0, 16)}`,
      replyDraftId: draft.id,
    })

    await db.replyDraft.update({
      where: { id: draft.id },
      data: {
        body: finalBody,
        status: action.status === 'AWAITING_CONFIRMATION' ? 'APPROVED' : 'APPROVED',
        approvedAt: new Date(),
        actionRequestId: action.actionId,
      },
    })
    await recordAudit({
      tenantId: auth.tenantId, actor: `user:${auth.userId}`, actorKind: 'user',
      action: 'reply.approved', targetType: 'reply_draft', targetId: draft.id,
      summary: `Draft approved; action ${action.actionId} awaiting confirmation`,
      detail: { actionId: action.actionId, destination: conversation.externalId, replayed: action.replayed },
    })
    return ok({
      actionId: action.actionId,
      status: action.status,
      expiresAt: action.expiresAt.toISOString(),
      replayed: action.replayed,
      destination: `telegram:${conversation.externalId}`,
      snippet: finalBody.slice(0, 80),
    }, corr)
  })
}
