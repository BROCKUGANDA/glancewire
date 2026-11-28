import { NextRequest } from 'next/server'
import { db } from '@/lib/db'
import { withApi, ok, GwError } from '@/lib/http'

/** GET /api/v1/commitments — commitment radar timeline (EPIC 05). */
export async function GET(req: NextRequest) {
  return withApi(req, { auth: 'required', rateLimit: { key: 'commitments-list', limit: 120, windowMs: 60_000 } }, async ({ auth, corr }) => {
    if (!auth) throw new GwError('UNAUTHORIZED', 'unreachable')
    const url = new URL(req.url)
    const status = url.searchParams.get('status')
    const commitments = await db.commitment.findMany({
      where: { tenantId: auth.tenantId, ...(status ? { status } : {}) },
      orderBy: [{ confidence: 'desc' }, { createdAt: 'desc' }],
      take: 80,
      include: { conversation: { select: { title: true, channel: true } } },
    })
    return ok({
      commitments: commitments.map((c) => ({
        id: c.id, description: c.description, kind: c.kind,
        responsibleParty: c.responsibleParty,
        dueDate: c.dueDate?.toISOString() ?? null,
        dueDateInferred: c.dueDateInferred, dueLabel: c.dueLabel,
        confidence: c.confidence, status: c.status, extractedBy: c.extractedBy,
        conversationId: c.conversationId,
        conversationTitle: c.conversation?.title ?? null,
        channel: c.conversation?.channel ?? null,
        createdAt: c.createdAt.toISOString(),
      })),
    }, corr)
  })
}
