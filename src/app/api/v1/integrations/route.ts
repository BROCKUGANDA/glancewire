import { NextRequest } from 'next/server'
import { db } from '@/lib/db'
import { withApi, ok, GwError } from '@/lib/http'

/**
 * GET /api/v1/integrations — integration registry with connection health.
 * Token material never leaves the server; only fingerprints are exposed.
 */
export async function GET(req: NextRequest) {
  return withApi(req, { auth: 'required' }, async ({ auth, corr }) => {
    if (!auth) throw new GwError('UNAUTHORIZED', 'unreachable')
    const integrations = await db.integration.findMany({
      where: { tenantId: auth.tenantId },
      include: {
        permissions: true,
        telegramConn: true,
      },
      orderBy: { createdAt: 'asc' },
    })
    return ok({
      integrations: integrations.map((i) => ({
        id: i.id,
        provider: i.provider,
        displayName: i.displayName,
        status: i.status,
        permissions: i.permissions.filter((p) => !p.revokedAt).map((p) => p.scope),
        telegram: i.telegramConn ? {
          connectionId: i.telegramConn.id,
          botUsername: i.telegramConn.botUsername,
          botId: i.telegramConn.botId,
          tokenFingerprint: i.telegramConn.tokenFingerprint,
          mode: i.telegramConn.mode,
          healthStatus: i.telegramConn.healthStatus,
          healthDetail: i.telegramConn.healthDetail,
          lastHealthCheckAt: i.telegramConn.lastHealthCheckAt?.toISOString() ?? null,
          chats: undefined,
        } : null,
        createdAt: i.createdAt.toISOString(),
      })),
    }, corr)
  })
}
