import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { verifyWebhookSecret } from '@/lib/auth'
import { logger } from '@/lib/logger'
import { env } from '@/lib/env'
import { ingestTelegramUpdate } from '@/packages/telegram-adapter/adapter'
import type { TgUpdate } from '@/packages/telegram-adapter/client'
import { recordAudit } from '@/packages/telemetry/audit'

const log = logger('telegram-webhook')

/**
 * POST /api/v1/integrations/telegram/webhook — REAL Telegram webhook receiver.
 *
 * Security posture:
 *   - Authenticates every delivery via the X-Telegram-Bot-Api-Secret-Token header
 *     (constant-time compare against the stored per-connection secret).
 *   - Rejects oversized payloads before parsing.
 *   - Never echoes message content into responses or logs.
 *   - Duplicate deliveries are neutralized by pipeline deduplication.
 *   - Always answers 200 for authenticated updates (Telegram retries non-2xx);
 *     auth failures answer 401 and are audited.
 */
export async function POST(req: NextRequest) {
  const corr = req.headers.get('x-correlation-id') ?? `wh-${Date.now().toString(36)}`
  const contentLength = Number(req.headers.get('content-length') ?? '0')
  if (contentLength > env.webhookMaxBytes) {
    log.warn('webhook payload too large', { contentLength })
    return NextResponse.json({ ok: false }, { status: 413 })
  }

  const secretHeader = req.headers.get('x-telegram-bot-api-secret-token')
  let update: TgUpdate
  try {
    const text = await req.text()
    if (Buffer.byteLength(text, 'utf8') > env.webhookMaxBytes) {
      log.warn('webhook body over cap', { bytes: Buffer.byteLength(text, 'utf8') })
      return NextResponse.json({ ok: false }, { status: 413 })
    }
    update = JSON.parse(text) as TgUpdate
  } catch {
    return NextResponse.json({ ok: false, error: 'malformed json' }, { status: 400 })
  }

  // Identify the connection by update content (chat) after secret validation.
  // The secret token is unique per connection, so match on it directly.
  const connections = await db.telegramConnection.findMany({
    where: { webhookSecret: { not: null }, integration: { status: 'CONNECTED', provider: 'TELEGRAM' } },
    include: { integration: true },
  })
  const conn = connections.find((c) => verifyWebhookSecret(secretHeader, c.webhookSecret))
  if (!conn) {
    await recordAudit({
      tenantId: 'unknown', actor: 'telegram', actorKind: 'webhook',
      action: 'telegram.webhook_auth_failed',
      summary: 'Webhook rejected: secret mismatch or missing secret',
      correlationId: corr,
    })
    return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 })
  }

  try {
    const outcome = await ingestTelegramUpdate(update, {
      tenantId: conn.tenantId,
      integrationId: conn.integrationId,
      simulated: false,
    })
    log.info('webhook update handled', {
      tenantId: conn.tenantId,
      updateId: update.update_id,
      processed: outcome.processed,
      skipped: outcome.skipped,
      deduplicated: outcome.deduplicated ?? false,
    })
    return NextResponse.json({ ok: true })
  } catch (err) {
    // Malformed update: ack 200 so Telegram does not hot-retry, but record the failure.
    log.warn('webhook update failed normalization/ingestion', { updateId: update?.update_id, err: String(err).slice(0, 160) })
    await recordAudit({
      tenantId: conn.tenantId, actor: 'telegram', actorKind: 'webhook',
      action: 'telegram.update_failed',
      summary: `Update ${update?.update_id ?? '?'} failed: ${String(err).slice(0, 120)}`,
      correlationId: corr,
    })
    return NextResponse.json({ ok: true, handled: false })
  }
}

/** GET — health probe for the webhook endpoint itself. */
export async function GET(req: NextRequest) {
  return NextResponse.json({ ok: true, service: 'glancewire-telegram-webhook' })
}
