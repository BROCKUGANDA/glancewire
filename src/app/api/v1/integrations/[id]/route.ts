import { NextRequest } from 'next/server'
import { db } from '@/lib/db'
import { withApi, ok, GwError } from '@/lib/http'
import { recordAudit } from '@/packages/telemetry/audit'
import { stopLongPoll } from '@/packages/telegram-adapter/adapter'

/**
 * DELETE /api/v1/integrations/:id — disconnect an integration.
 * Revokes permissions, stops delivery loops, records consent revocation and audit.
 * Historical data is retained per the retention policy (see privacy/delete).
 */
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return withApi(req, { auth: 'required', maxBytes: 1_024 }, async ({ auth, corr }) => {
    if (!auth) throw new GwError('UNAUTHORIZED', 'unreachable')
    const integration = await db.integration.findFirst({ where: { id, tenantId: auth.tenantId } })
    if (!integration) throw new GwError('NOT_FOUND', 'Integration not found')
    if (integration.provider === 'TELEGRAM') {
      const conn = await db.telegramConnection.findFirst({ where: { integrationId: id } })
      if (conn) stopLongPoll(conn.id)
    }
    await db.integrationPermission.updateMany({ where: { integrationId: id }, data: { revokedAt: new Date() } })
    await db.integration.update({ where: { id }, data: { status: 'DISCONNECTED' } })
    await db.telegramConnection.updateMany({ where: { integrationId: id }, data: { mode: 'OFF', webhookSecret: null } })
    await db.consentRecord.updateMany({
      where: { tenantId: auth.tenantId, userId: auth.userId, subject: 'telegram_ingestion', revokedAt: null },
      data: { revokedAt: new Date() },
    })
    await recordAudit({
      tenantId: auth.tenantId, actor: `user:${auth.userId}`, actorKind: 'user',
      action: 'integration.disconnected', targetType: 'integration', targetId: id,
      summary: `${integration.provider} integration disconnected; permissions revoked`,
      correlationId: corr,
    })
    return ok({ id, status: 'DISCONNECTED' }, corr)
  })
}
