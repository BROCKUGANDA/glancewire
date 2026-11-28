import { NextRequest } from 'next/server'
import { db } from '@/lib/db'
import { withApi, ok, GwError } from '@/lib/http'
import { recordAudit } from '@/packages/telemetry/audit'

/** GET /api/v1/signals/:id — full signal detail with evidence references. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return withApi(req, { auth: 'required', allow: ['OPERATOR', 'DEVICE'] }, async ({ auth, corr }) => {
    if (!auth) throw new GwError('UNAUTHORIZED', 'unreachable')
    const signal = await db.signal.findFirst({
      where: { id, tenantId: auth.tenantId },
      include: { evidence: { include: { message: true } }, conversation: true },
    })
    if (!signal) throw new GwError('NOT_FOUND', 'Signal not found')
    const status = signal.status === 'NEW'
      ? (await db.signal.update({ where: { id: signal.id }, data: { status: 'SEEN' } })).status
      : signal.status
    return ok({
      signal: {
        id: signal.id, title: signal.title, explanation: signal.explanation,
        senderName: signal.senderName, priority: signal.priority, urgency: signal.urgency,
        importance: signal.importance, actionability: signal.actionability,
        confidence: signal.confidence, reason: signal.reason,
        suggestedAction: signal.suggestedAction, sourceChannel: signal.sourceChannel,
        status, generatedBy: signal.generatedBy,
        conversationId: signal.conversationId, createdAt: signal.createdAt.toISOString(),
        expiresAt: signal.expiresAt?.toISOString() ?? null,
      },
      evidence: signal.evidence.map((e) => ({
        id: e.id, quote: e.quote, refAt: e.refAt.toISOString(),
        senderName: e.message?.senderName ?? null,
        messageId: e.messageId,
      })),
      conversation: signal.conversation ? {
        id: signal.conversation.id, title: signal.conversation.title,
        channel: signal.conversation.channel, externalId: signal.conversation.externalId,
      } : null,
    }, corr)
  })
}

