import { NextRequest } from 'next/server'
import { withApi, ok, parseJsonBody, GwError } from '@/lib/http'
import { draftReply } from '@/packages/ai-engine/tasks'
import { draftReplyRequestSchema } from '@/packages/contracts'
import { db } from '@/lib/db'

/** POST /api/v1/replies/draft — EPIC 04 (AI, schema-validated, fallback composer). */
export async function POST(req: NextRequest) {
  return withApi(req, { auth: 'required', allow: ['OPERATOR', 'DEVICE'], rateLimit: { key: 'replies-draft', limit: 40, windowMs: 60_000 }, maxBytes: 4_096 }, async ({ auth, corr }) => {
    if (!auth) throw new GwError('UNAUTHORIZED', 'unreachable')
    const body = await parseJsonBody(req, draftReplyRequestSchema)
    // Tenant boundary: conversation must belong to the caller's tenant.
    const conversation = await db.conversation.findFirst({
      where: { id: body.conversationId, tenantId: auth.tenantId },
    })
    if (!conversation) throw new GwError('NOT_FOUND', 'Conversation not found')
    if (body.signalId) {
      const signal = await db.signal.findFirst({ where: { id: body.signalId, tenantId: auth.tenantId } })
      if (!signal) throw new GwError('NOT_FOUND', 'Signal not found')
    }
    const draft = await draftReply({
      tenantId: auth.tenantId, userId: auth.userId,
      conversationId: body.conversationId, signalId: body.signalId ?? null,
      style: body.style, instruction: body.instruction ?? null,
    })
    return ok(draft, corr)
  })
}
