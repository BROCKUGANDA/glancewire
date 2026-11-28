import { NextRequest } from 'next/server'
import { db } from '@/lib/db'
import { withApi, ok, parseJsonBody, GwError } from '@/lib/http'
import { configureMode } from '@/packages/telegram-adapter/adapter'
import { telegramModeSchema } from '@/packages/contracts'
import { recordAudit } from '@/packages/telemetry/audit'

/**
 * POST /api/v1/integrations/telegram/mode — WEBHOOK (registered with Telegram) or
 * LONGPOLL (sandbox-friendly) or OFF. Real API calls; health recorded.
 */
export async function POST(req: NextRequest) {
  return withApi(req, { auth: 'required', rateLimit: { key: 'tg-mode', limit: 10, windowMs: 60_000 }, maxBytes: 2_048 }, async ({ auth, corr }) => {
    if (!auth) throw new GwError('UNAUTHORIZED', 'unreachable')
    const body = await parseJsonBody(req, telegramModeSchema)
    const conn = await db.telegramConnection.findFirst({ where: { tenantId: auth.tenantId, integration: { status: 'CONNECTED' }, tokenCiphertext: { not: null } } })
    if (!conn) throw new GwError('NOT_FOUND', 'No paired Telegram bot — pair a real bot token first')
    const result = await configureMode(auth.tenantId, conn.id, body.mode, body.webhookBaseUrl)
    await recordAudit({
      tenantId: auth.tenantId, actor: `user:${auth.userId}`, actorKind: 'user',
      action: 'telegram.mode_configured', targetType: 'telegram_connection', targetId: conn.id,
      summary: `Delivery mode → ${result.mode}`,
    })
    return ok(result, corr)
  })
}
