import { NextRequest } from 'next/server'
import { db } from '@/lib/db'
import { withApi, ok, GwError } from '@/lib/http'

/** GET /api/v1/conversations — conversation list with unread counts and summaries. */
export async function GET(req: NextRequest) {
  return withApi(req, { auth: 'required', rateLimit: { key: 'conv-list', limit: 120, windowMs: 60_000 } }, async ({ auth, corr }) => {
    if (!auth) throw new GwError('UNAUTHORIZED', 'unreachable')
    const conversations = await db.conversation.findMany({
      where: { tenantId: auth.tenantId },
      orderBy: { lastMessageAt: 'desc' },
      take: 60,
    })
    return ok({
      conversations: conversations.map((c) => ({
        id: c.id, title: c.title ?? c.externalId, channel: c.channel,
        externalId: c.externalId, unreadCount: c.unreadCount,
        lastMessageAt: c.lastMessageAt?.toISOString() ?? null,
        summary: c.summary, summaryUpdatedAt: c.summaryUpdatedAt?.toISOString() ?? null,
        participants: JSON.parse(c.participantsJson) as Array<{ id?: string; name: string }>,
      })),
    }, corr)
  })
}

/** POST /api/v1/conversations — currently only marks all read (reset unread counts). */
export async function POST(req: NextRequest) {
  return withApi(req, { auth: 'required', maxBytes: 4_096 }, async ({ auth, corr }) => {
    if (!auth) throw new GwError('UNAUTHORIZED', 'unreachable')
    await db.conversation.updateMany({ where: { tenantId: auth.tenantId }, data: { unreadCount: 0 } })
    return ok({ reset: true }, corr)
  })
}
