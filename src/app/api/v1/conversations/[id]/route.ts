import { NextRequest } from 'next/server'
import { db } from '@/lib/db'
import { withApi, ok, GwError } from '@/lib/http'

/** GET /api/v1/conversations/:id — message history for the conversation inspector. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return withApi(req, { auth: 'required', allow: ['OPERATOR', 'DEVICE'], rateLimit: { key: 'conv-detail', limit: 180, windowMs: 60_000 } }, async ({ auth, corr }) => {
    if (!auth) throw new GwError('UNAUTHORIZED', 'unreachable')
    const conversation = await db.conversation.findFirst({
      where: { id, tenantId: auth.tenantId },
      include: { messages: { orderBy: { sentAt: 'asc' }, take: 100 } },
    })
    if (!conversation) throw new GwError('NOT_FOUND', 'Conversation not found')
    await db.conversation.update({ where: { id }, data: { unreadCount: 0 } })
    return ok({
      conversation: {
        id: conversation.id, title: conversation.title ?? conversation.externalId,
        channel: conversation.channel, externalId: conversation.externalId,
        summary: conversation.summary, summaryUpdatedAt: conversation.summaryUpdatedAt?.toISOString() ?? null,
        participants: JSON.parse(conversation.participantsJson) as Array<{ id?: string; name: string }>,
      },
      messages: conversation.messages.map((m) => ({
        id: m.id, senderName: m.senderName, direction: m.direction,
        content: m.content, sentAt: m.sentAt.toISOString(), status: m.status,
      })),
    }, corr)
  })
}
