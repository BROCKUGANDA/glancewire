import { NextRequest } from 'next/server'
import { db } from '@/lib/db'
import { withApi, ok, GwError } from '@/lib/http'
import type { G2SignalItem } from '@/packages/domain/g2-state-machine'

/**
 * GET /api/v1/g2/feed — compact feed for the G2 state machine (device or simulator).
 * Minimal payload by design: only fields the wearable renders. Profile gating has
 * already been applied at ingestion (NotificationDelivery), so this returns the
 * active signal set the wearer should see.
 */
export async function GET(req: NextRequest) {
  return withApi(req, { auth: 'required', allow: ['OPERATOR', 'DEVICE'], rateLimit: { key: 'g2-feed', limit: 600, windowMs: 60_000 } }, async ({ auth, corr }) => {
    if (!auth) throw new GwError('UNAUTHORIZED', 'unreachable')
    const user = await db.user.findFirst({ where: { id: auth.userId } })
    const profile = user ? await db.focusProfile.findFirst({ where: { userId: user.id, active: true } }) : null
    const signals = await db.signal.findMany({
      where: {
        tenantId: auth.tenantId,
        status: { in: ['NEW', 'SEEN', 'SAVED'] },
        // A DEVICE session only receives what the active profile actually delivered.
        // The operator simulator intentionally sees suppressed signals for debugging.
        ...(auth.kind === 'DEVICE' ? { deliveredToG2: true } : {}),
      },
      orderBy: { priority: 'desc' },
      take: 8,
    })
    const feed: G2SignalItem[] = signals.map((s) => ({
      id: s.id,
      sender: s.senderName,
      title: s.title,
      priority: s.priority,
      urgency: s.urgency as G2SignalItem['urgency'],
      conversationId: s.conversationId,
    }))
    return ok({
      signals: feed,
      focusProfile: profile?.key ?? 'DEEP_WORK',
      voiceEnabled: profile?.voiceEnabled ?? true,
      deviceSession: auth.kind === 'DEVICE',
    }, corr)
  })
}
