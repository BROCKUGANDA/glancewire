import { NextRequest } from 'next/server'
import { withApi, ok, parseJsonBody, GwError } from '@/lib/http'
import { pairTelegramBot } from '@/packages/telegram-adapter/adapter'
import { pairTelegramSchema } from '@/packages/contracts'

/**
 * POST /api/v1/integrations/telegram/pair — REAL pairing: the bot token is verified
 * against Telegram getMe before persistence, then encrypted at rest (AES-256-GCM).
 */
export async function POST(req: NextRequest) {
  return withApi(req, { auth: 'required', rateLimit: { key: 'tg-pair', limit: 6, windowMs: 60_000 }, maxBytes: 4_096 }, async ({ auth, corr }) => {
    if (!auth) throw new GwError('UNAUTHORIZED', 'unreachable')
    const body = await parseJsonBody(req, pairTelegramSchema)
    const result = await pairTelegramBot(auth.tenantId, auth.userId, body.botToken, body.displayName)
    return ok({
      connectionId: result.connectionId,
      botUsername: result.botUsername,
      botId: result.botId,
      mode: result.mode,
      nextStep: 'Select chats to ingest, then configure webhook or long-poll delivery.',
    }, corr)
  })
}
