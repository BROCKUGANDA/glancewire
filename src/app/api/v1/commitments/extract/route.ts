import { NextRequest } from 'next/server'
import { withApi, ok, parseJsonBody, GwError } from '@/lib/http'
import { refineCommitments } from '@/packages/ai-engine/tasks'
import { db } from '@/lib/db'
import { z } from 'zod'

/** POST /api/v1/commitments/extract — AI commitment refinement for a conversation (EPIC 05). */
export async function POST(req: NextRequest) {
  return withApi(req, { auth: 'required', rateLimit: { key: 'commitments-extract', limit: 20, windowMs: 60_000 }, maxBytes: 1_024 }, async ({ auth, corr }) => {
    if (!auth) throw new GwError('UNAUTHORIZED', 'unreachable')
    const body = await parseJsonBody(req, z.object({ conversationId: z.string().min(1) }))
    const conversation = await db.conversation.findFirst({ where: { id: body.conversationId, tenantId: auth.tenantId } })
    if (!conversation) throw new GwError('NOT_FOUND', 'Conversation not found')
    const result = await refineCommitments(auth.tenantId, body.conversationId)
    return ok(result, corr)
  })
}
