/**
 * Telegram adapter — pairing, webhook health, long-poll runner, delivery executor.
 * EPIC 07 + EPIC 10 integration point (the executor registers with the Action Guard).
 */
import { db } from '@/lib/db'
import { encryptSecret, randomToken } from '@/lib/crypto'
import { logger } from '@/lib/logger'
import { recordAudit } from '@/packages/telemetry/audit'
import { registerExecutor } from '@/packages/security/action-guard'
import { GwErrorCode } from '@/packages/security/types'
import {
  deleteWebhook, getMe, getUpdates, getWebhookInfo, sendMessage, setWebhook,
  TelegramApiError, type TgUpdate,
} from './client'
import { chatFromUpdate, normalizeTelegramUpdate, MalformedUpdateError } from './normalize'
import { ingestMessage } from '@/packages/signal-engine/pipeline'
import { tenantConsent } from '@/lib/consent'
import { bus } from '@/lib/bus'

const log = logger('telegram')

// ───────────────────────── Pairing (real Bot API: getMe verification) ─────────────────────────

export interface PairResult {
  connectionId: string
  botUsername: string
  botId: string
  mode: 'WEBHOOK' | 'LONGPOLL' | 'OFF'
}

export const pairTelegramBot = async (
  tenantId: string,
  userId: string,
  botToken: string,
  displayName?: string,
): Promise<PairResult> => {
  // 1. Verify the token against the real API before storing anything.
  let me
  try {
    me = await getMe(botToken)
  } catch (err) {
    if (err instanceof TelegramApiError && err.code === GwErrorCode.TELEGRAM_INVALID_TOKEN) {
      throw err
    }
    throw new TelegramApiError(GwErrorCode.TELEGRAM_UNREACHABLE, `Could not reach Telegram to verify the bot: ${String(err).slice(0, 120)}`)
  }
  if (!me.is_bot) {
    throw new TelegramApiError(GwErrorCode.TELEGRAM_INVALID_TOKEN, 'That credential is not a bot token')
  }

  // 2. Persist: token encrypted at rest, permissions granted explicitly, consent recorded.
  const integration = await db.integration.upsert({
    where: { tenantId_provider_displayName: { tenantId, provider: 'TELEGRAM', displayName: displayName ?? `Telegram · @${me.username ?? me.id}` } },
    create: {
      tenantId, userId, provider: 'TELEGRAM', status: 'CONNECTED',
      displayName: displayName ?? `Telegram · @${me.username ?? me.id}`,
      permissions: {
        create: [
          { scope: 'telegram:read_selected_chats' },
          { scope: 'telegram:send_messages' },
          { scope: 'telegram:webhook' },
        ],
      },
    },
    update: { status: 'CONNECTED' },
  })
  await db.consentRecord.create({
    data: {
      tenantId, userId, subject: 'telegram_ingestion',
      scope: 'Bot reads only explicitly selected chats; bot can send messages you approve.',
      granted: true,
    },
  })
  const connection = await db.telegramConnection.upsert({
    where: { integrationId: integration.id },
    create: {
      tenantId, integrationId: integration.id,
      botId: String(me.id), botUsername: me.username ?? null, botFirstName: me.first_name,
      tokenCiphertext: encryptSecret(botToken), tokenFingerprint: botToken.slice(-4),
      mode: 'OFF', healthStatus: 'HEALTHY', lastHealthCheckAt: new Date(),
    },
    update: {
      botId: String(me.id), botUsername: me.username ?? null, botFirstName: me.first_name,
      tokenCiphertext: encryptSecret(botToken), tokenFingerprint: botToken.slice(-4),
      healthStatus: 'HEALTHY', lastHealthCheckAt: new Date(), telegramOffset: 0,
    },
  })
  await recordAudit({
    tenantId, actor: `user:${userId}`, actorKind: 'user', action: 'telegram.paired',
    targetType: 'telegram_connection', targetId: connection.id,
    summary: `Paired bot @${me.username ?? me.id} (token verified via getMe)`,
  })
  return { connectionId: connection.id, botUsername: me.username ?? String(me.id), botId: String(me.id), mode: 'OFF' }
}

// ───────────────────────── Webhook registration (real) ─────────────────────────

export const configureMode = async (
  tenantId: string,
  connectionId: string,
  mode: 'WEBHOOK' | 'LONGPOLL' | 'OFF',
  webhookBaseUrl?: string,
): Promise<{ mode: string; webhookSecret?: string; detail: string }> => {
  const conn = await db.telegramConnection.findFirst({ where: { id: connectionId, tenantId } })
  if (!conn || !conn.tokenCiphertext) throw new TelegramApiError(GwErrorCode.NOT_FOUND, 'Connection not found or not paired with a real token')
  const { decryptSecret } = await import('@/lib/crypto')
  const token = decryptSecret(conn.tokenCiphertext)

  if (mode === 'WEBHOOK') {
    if (!webhookBaseUrl) throw new TelegramApiError(GwErrorCode.VALIDATION_ERROR, 'webhookBaseUrl is required for WEBHOOK mode')
    const secret = conn.webhookSecret ?? randomToken(18)
    const webhookUrl = `${webhookBaseUrl.replace(/\/$/, '')}/api/v1/integrations/telegram/webhook`
    await setWebhook(token, webhookUrl, secret)
    await db.telegramConnection.update({ where: { id: conn.id }, data: { mode, webhookSecret: secret, healthStatus: 'HEALTHY', lastHealthCheckAt: new Date() } })
    await recordAudit({ tenantId, actor: 'system', actorKind: 'system', action: 'telegram.webhook_registered', targetType: 'telegram_connection', targetId: conn.id, summary: `Webhook registered: ${webhookUrl}` })
    return { mode, webhookSecret: secret, detail: `Telegram will deliver updates to ${webhookUrl}` }
  }
  if (mode === 'OFF') {
    await deleteWebhook(token).catch(() => undefined)
    stopLongPoll(conn.id)
    await db.telegramConnection.update({ where: { id: conn.id }, data: { mode: 'OFF' } })
    return { mode: 'OFF', detail: 'Webhook removed and long-poll stopped' }
  }
  // LONGPOLL
  await deleteWebhook(token).catch(() => undefined) // Telegram forbids both simultaneously
  await db.telegramConnection.update({ where: { id: conn.id }, data: { mode: 'LONGPOLL' } })
  startLongPoll(conn.id)
  return { mode: 'LONGPOLL', detail: 'Long-polling Telegram getUpdates; webhook deregistered' }
}

// ───────────────────────── Ingestion from updates (shared by webhook + poll) ─────────────────────────

export interface IngestUpdateOutcome {
  processed: boolean
  skipped: boolean
  error?: string
  deduplicated?: boolean
  signalCreated?: boolean
}

export const ingestTelegramUpdate = async (
  update: TgUpdate,
  ctx: { tenantId: string; integrationId: string; simulated: boolean },
): Promise<IngestUpdateOutcome> => {
  if (!ctx.simulated && !(await tenantConsent(ctx.tenantId, 'telegram_ingestion'))) {
    return { processed: false, skipped: true, error: 'Telegram ingestion consent is revoked' }
  }
  const chatInfo = chatFromUpdate(update)
  if (!chatInfo) return { processed: false, skipped: true, error: 'no chat in update' }
  const connection = await db.telegramConnection.findFirst({
    where: { tenantId: ctx.tenantId, integrationId: ctx.integrationId },
    select: { id: true },
  })
  if (!connection) return { processed: false, skipped: true, error: 'Telegram connection not found' }

  // Discovery is metadata-only. Content is never persisted until the wearer
  // explicitly selects the chat; this is what makes the selection UI reachable.
  const chat = await db.telegramChat.upsert({
    where: { connectionId_telegramChatId: { connectionId: connection.id, telegramChatId: chatInfo.telegramChatId } },
    create: {
      tenantId: ctx.tenantId, connectionId: connection.id,
      telegramChatId: chatInfo.telegramChatId, title: chatInfo.title,
      type: chatInfo.type, selected: false, lastSyncedAt: new Date(),
    },
    update: { title: chatInfo.title, type: chatInfo.type, lastSyncedAt: new Date() },
  })
  if (!chat.selected) {
    return { processed: false, skipped: true, error: `Chat ${chatInfo.telegramChatId} is not selected for ingestion` }
  }

  const normalized = normalizeTelegramUpdate(update, ctx)
  if (!normalized) return { processed: false, skipped: true, error: 'service message — nothing to ingest' }

  const result = await ingestMessage(normalized)
  if (result.messageId && result.conversationId) {
    await bus.emit('telegram.message_received', { tenantId: ctx.tenantId, conversationId: result.conversationId, messageId: result.messageId })
  }
  return {
    processed: true,
    skipped: false,
    deduplicated: result.deduplicated,
    signalCreated: result.signalId != null,
  }
}

// ───────────────────────── Long-poll runner ─────────────────────────

const polls = globalThis as unknown as { __gwTgPolls: Map<string, { stop: boolean }> | undefined }

const pollRegistry = (): Map<string, { stop: boolean }> => {
  if (!polls.__gwTgPolls) polls.__gwTgPolls = new Map()
  return polls.__gwTgPolls
}

export const startLongPoll = (connectionId: string): void => {
  const registry = pollRegistry()
  if (registry.has(connectionId)) return // already running
  const state = { stop: false }
  registry.set(connectionId, state)
  void pollLoop(connectionId, state)
}

export const stopLongPoll = (connectionId: string): void => {
  const state = pollRegistry().get(connectionId)
  if (state) state.stop = true
}

const pollLoop = async (connectionId: string, state: { stop: boolean }): Promise<void> => {
  log.info('long-poll started', { connectionId })
  let failures = 0
  while (!state.stop) {
    try {
      const conn = await db.telegramConnection.findUnique({ where: { id: connectionId } })
      if (!conn || !conn.tokenCiphertext || conn.mode !== 'LONGPOLL' || state.stop) break
      const { decryptSecret } = await import('@/lib/crypto')
      const token = decryptSecret(conn.tokenCiphertext)
      const updates = await getUpdates(token, conn.telegramOffset, 25)
      failures = 0
      for (const update of updates) {
        try {
          const outcome = await ingestTelegramUpdate(update, { tenantId: conn.tenantId, integrationId: conn.integrationId, simulated: false })
          if (!outcome.processed && outcome.error) {
            log.info('update skipped', { connectionId, updateId: update.update_id, reason: outcome.error.slice(0, 120) })
          }
        } catch (err) {
          if (!(err instanceof MalformedUpdateError)) {
            // Transient/DB failure: keep the offset so Telegram redelivers the update.
            throw err
          }
          // Poison update: acknowledge it explicitly instead of looping forever.
          log.warn('malformed update discarded', { connectionId, updateId: update.update_id, err: String(err).slice(0, 140) })
        }
        await db.telegramConnection.update({ where: { id: connectionId }, data: { telegramOffset: update.update_id + 1 } })
      }
      await db.telegramConnection.update({ where: { id: connectionId }, data: { healthStatus: 'HEALTHY', lastHealthCheckAt: new Date() } })
    } catch (err) {
      failures += 1
      const detail = err instanceof Error ? err.message.slice(0, 200) : String(err)
      log.warn('long-poll failure', { connectionId, failures, detail })
      await db.telegramConnection.update({
        where: { id: connectionId },
        data: { healthStatus: failures >= 3 ? 'UNREACHABLE' : 'DEGRADED', healthDetail: detail, lastHealthCheckAt: new Date() },
      }).catch(() => undefined)
      if (err instanceof TelegramApiError && err.code === GwErrorCode.TELEGRAM_INVALID_TOKEN) {
        await db.integration.updateMany({ where: { id: (await db.telegramConnection.findUnique({ where: { id: connectionId } }))?.integrationId }, data: { status: 'DEGRADED' } })
        break // token revoked — stop polling, surface in UI
      }
      await new Promise((r) => setTimeout(r, Math.min(30_000, 2000 * 2 ** failures)))
    }
  }
  pollRegistry().delete(connectionId)
  log.info('long-poll stopped', { connectionId })
}

// ───────────────────────── Diagnostics (connection screen) ─────────────────────────

export const diagnose = async (tenantId: string, connectionId: string): Promise<Record<string, unknown>> => {
  const conn = await db.telegramConnection.findFirst({ where: { id: connectionId, tenantId } })
  if (!conn || !conn.tokenCiphertext) throw new TelegramApiError(GwErrorCode.NOT_FOUND, 'Connection not found')
  const { decryptSecret } = await import('@/lib/crypto')
  const token = decryptSecret(conn.tokenCiphertext)
  const checks: Record<string, unknown> = {}
  try {
    checks.botIdentity = await getMe(token)
    await db.telegramConnection.update({ where: { id: conn.id }, data: { healthStatus: 'HEALTHY', lastHealthCheckAt: new Date(), healthDetail: null } })
  } catch (err) {
    checks.botIdentity = { error: String(err).slice(0, 160) }
    await db.telegramConnection.update({ where: { id: conn.id }, data: { healthStatus: 'UNREACHABLE', healthDetail: String(err).slice(0, 200), lastHealthCheckAt: new Date() } })
  }
  try {
    checks.webhookInfo = await getWebhookInfo(token)
  } catch (err) {
    checks.webhookInfo = { error: String(err).slice(0, 160) }
  }
  const chats = await db.telegramChat.findMany({ where: { connectionId: conn.id } })
  checks.chats = { total: chats.length, selected: chats.filter((c) => c.selected).length }
  checks.mode = conn.mode
  checks.healthStatus = conn.healthStatus
  return checks
}

// ───────────────────────── Outbound delivery executor (registered in Action Guard) ─────────────────────────

registerExecutor({
  scope: 'telegram:send_messages',
  async execute(payload, tenantId) {
    const chatId = String(payload.chatId ?? '')
    const body = String(payload.body ?? '')
    if (!chatId || !body) throw new TelegramApiError(GwErrorCode.VALIDATION_ERROR, 'chatId and body are required')
    const conn = await db.telegramConnection.findFirst({ where: { tenantId, integration: { status: 'CONNECTED' } }, include: { integration: true } })
    if (!conn) throw new TelegramApiError(GwErrorCode.ACTION_DENIED, 'No connected Telegram integration')

    // Simulator integration (no real bot token stored): record the outbound message
    // honestly inside the simulator conversation. No external call, no fake receipts.
    if (!conn.tokenCiphertext) {
      const conversation = await db.conversation.findFirst({ where: { tenantId, channel: 'SIMULATOR', externalId: chatId } })
      if (!conversation) throw new TelegramApiError(GwErrorCode.NOT_FOUND, `No simulator conversation for chat ${chatId}`)
      const msg = await db.message.create({
        data: {
          tenantId, conversationId: conversation.id, externalMessageId: `sim-out-${Date.now()}`,
          senderName: 'You', direction: 'OUTBOUND', content: body, status: 'SENT',
          dedupKey: `sim-out-${chatId}-${Date.now()}-${Math.random().toString(36).slice(2)}`,
          sentAt: new Date(),
        },
      })
      await bus.emit('telegram.message_sent', { tenantId, conversationId: conversation.id, externalRef: null, simulated: true })
      return { externalRef: msg.id, detail: { simulated: true, chatId }, simulated: true }
    }

    // Real path: deliver via the Bot API and mirror into the conversation.
    const { decryptSecret } = await import('@/lib/crypto')
    const token = decryptSecret(conn.tokenCiphertext)
    const sent = await sendMessage(token, chatId, body)
    const conversation = await db.conversation.findFirst({ where: { tenantId, channel: 'TELEGRAM', externalId: chatId } })
    if (conversation) {
      // Telegram has already accepted the message. A local mirror failure must not
      // turn a successful send into FAILED (which could invite a double-send).
      try {
        await db.message.create({
          data: {
            tenantId, conversationId: conversation.id, externalMessageId: `out:${sent.message_id}`,
            senderName: `@${conn.botUsername ?? 'bot'}`, direction: 'OUTBOUND',
            content: body, status: 'SENT', dedupKey: `tg-out-${chatId}-${sent.message_id}`,
            sentAt: new Date(),
          },
        })
      } catch (err) {
        log.warn('outbound mirror failed after Telegram accepted the message', {
          tenantId, chatId, messageId: sent.message_id, err: String(err).slice(0, 140),
        })
      }
    }
    await bus.emit('telegram.message_sent', { tenantId, conversationId: conversation?.id ?? '', externalRef: String(sent.message_id), simulated: false })
    return { externalRef: String(sent.message_id), detail: { chatId, messageId: sent.message_id }, simulated: false }
  },
})
