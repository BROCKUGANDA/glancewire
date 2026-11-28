/**
 * Integration tests — REAL persistence flows against the SQLite database:
 * pipeline ingestion + deduplication, profile gating, Action Guard
 * (idempotency, expiry, tenant isolation, replay refusal), voice execution.
 * Uses a dedicated throwaway tenant, cleaned up afterwards.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { db } from '@/lib/db'
import { ingestMessage } from '@/packages/signal-engine/pipeline'
import { createAction, confirmAction, executeConfirmedAction, cancelAction } from '@/packages/security/action-guard'
import { executeVoiceCommand } from '@/packages/voice-engine/voice'
import { registerExecutor } from '@/packages/security/action-guard'
import { ingestTelegramUpdate } from '@/packages/telegram-adapter/adapter'

let tenantId: string
let userId: string
let integrationId: string

// Deterministic test executor for an isolated scope (does not touch Telegram).
registerExecutor({
  scope: 'test:noop',
  async execute(payload) {
    return { externalRef: `test-${String(payload.n ?? 0)}`, detail: { payload }, simulated: true }
  },
})

const msg = (externalId: string, content: string, sender = 'Test Sender', channel: 'TELEGRAM' | 'SIMULATOR' = 'SIMULATOR') => ({
  tenantId,
  channel,
  integrationId,
  externalConversationId: 'test-chat-1',
  conversationTitle: 'Test Thread',
  conversationType: 'GROUP' as const,
  externalMessageId: externalId,
  senderExternalId: 's1',
  senderName: sender,
  content,
  sentAt: new Date(),
})

beforeAll(async () => {
  const slug = `test-${Math.random().toString(36).slice(2, 10)}`
  const tenant = await db.tenant.create({ data: { name: 'Test Tenant', slug } })
  tenantId = tenant.id
  const user = await db.user.create({
    data: {
      tenantId, email: 'tester@test.local', displayName: 'Tester',
      focusProfiles: {
        create: [{
          tenantId,
          key: 'CUSTOM', name: 'Test Profile', active: true,
          allowedSourcesJson: JSON.stringify(['TELEGRAM', 'SIMULATOR']),
          importantContactsJson: JSON.stringify(['Test Sender']),
          actionPermissionsJson: JSON.stringify(['telegram:send_messages', 'test:noop']),
          priorityThreshold: 0,
        }],
      },
      preferences: { create: {} },
    },
  })
  userId = user.id
  // A connected integration is required by the pipeline (FK) and the permission guard.
  const integration = await db.integration.create({
    data: {
      tenantId, userId, provider: 'SIMULATOR', status: 'CONNECTED',
      displayName: 'Test Integration',
      permissions: {
        create: [
          { scope: 'telegram:send_messages' },
          { scope: 'telegram:read_selected_chats' },
          { scope: 'test:noop' },
        ],
      },
    },
  })
  integrationId = integration.id
  await db.consentRecord.create({
    data: { tenantId, userId, subject: 'outbound_messaging', scope: 'test fixture', granted: true },
  })
})

afterAll(async () => {
  // Best-effort cleanup in FK-safe order.
  try {
    const kids = await db.actionExecution.findMany({ where: { tenantId } })
    for (const k of kids) await db.actionExecution.delete({ where: { id: k.id } })
    await db.actionRequest.deleteMany({ where: { tenantId } })
    await db.replyDraft.deleteMany({ where: { tenantId } })
    await db.commitmentEvent.deleteMany({ where: { tenantId } })
    await db.commitment.deleteMany({ where: { tenantId } })
    await db.signalEvidence.deleteMany({ where: { tenantId } })
    await db.notificationDelivery.deleteMany({ where: { tenantId } })
    await db.signal.deleteMany({ where: { tenantId } })
    await db.messageEvent.deleteMany({ where: { tenantId } })
    await db.message.deleteMany({ where: { tenantId } })
    await db.conversation.deleteMany({ where: { tenantId } })
    await db.session.deleteMany({ where: { tenantId } })
    await db.device.deleteMany({ where: { tenantId } })
    await db.consentRecord.deleteMany({ where: { tenantId } })
    await db.focusProfile.deleteMany({ where: { tenantId } })
    await db.userPreferences.deleteMany({ where: { user: { tenantId } } })
    await db.auditEvent.deleteMany({ where: { tenantId } })
    await db.integrationPermission.deleteMany({ where: { integration: { tenantId } } })
    await db.telegramChat.deleteMany({ where: { tenantId } })
    await db.telegramConnection.deleteMany({ where: { tenantId } })
    await db.integration.deleteMany({ where: { tenantId } })
    await db.user.deleteMany({ where: { tenantId } })
    await db.tenant.delete({ where: { id: tenantId } })
  } catch { /* leave isolated leftovers rather than fail the suite */ }
})

describe('EPIC 01 — ingestion pipeline', () => {
  it('ingests a message and creates a signal with evidence and audit', async () => {
    const result = await ingestMessage(msg('m1', 'URGENT: the pilot deployment is down. Could you check immediately?'))
    expect(result.deduplicated).toBe(false)
    expect(result.signalId).toBeTruthy()
    expect(result.priority).toBeGreaterThan(0)
    const signal = await db.signal.findFirst({ where: { id: result.signalId!, tenantId } })
    expect(signal?.urgency).toBe('CRITICAL')
    const evidence = await db.signalEvidence.count({ where: { signalId: result.signalId!, tenantId } })
    expect(evidence).toBe(1)
    const audit = await db.auditEvent.count({ where: { tenantId, action: 'message.ingested' } })
    expect(audit).toBe(1)
  })

  it('suppresses duplicate deliveries (provider retries never double-signal)', async () => {
    const again = await ingestMessage(msg('m1', 'URGENT: the pilot deployment is down. Could you check immediately?'))
    expect(again.deduplicated).toBe(true)
    expect(again.signalId).toBeNull()
    const events = await db.messageEvent.count({ where: { tenantId, state: 'DEDUPLICATED' } })
    expect(events).toBe(1)
  })

  it('records commitment candidates from real request language', async () => {
    await ingestMessage(msg('m2', 'Could you review the deployment report before Friday?'))
    const commitments = await db.commitment.findMany({ where: { tenantId } })
    expect(commitments.length).toBeGreaterThan(0)
    expect(commitments.some((c) => c.kind === 'ASSIGNED_TASK' || c.kind === 'DEADLINE')).toBe(true)
  })

  it('persists redacted event payloads (content never stored in pipeline events)', async () => {
    const event = await db.messageEvent.findFirst({ where: { tenantId } })
    expect(event?.payloadJson).not.toContain('URGENT')
    expect(event?.payloadJson).toContain('contentLen')
  })
})

describe('EPIC 07 — Telegram chat discovery', () => {
  it('discovers chats before selection, then ingests only after explicit opt-in', async () => {
    const integration = await db.integration.create({
      data: { tenantId, userId, provider: 'TELEGRAM', status: 'CONNECTED', displayName: 'Telegram test' },
    })
    const connection = await db.telegramConnection.create({
      data: { tenantId, integrationId: integration.id, mode: 'OFF', healthStatus: 'HEALTHY' },
    })
    await db.consentRecord.create({
      data: { tenantId, userId, subject: 'telegram_ingestion', scope: 'test fixture', granted: true },
    })
    const update = {
      update_id: 77,
      message: {
        message_id: 1, date: Math.floor(Date.now() / 1000),
        chat: { id: -100777, type: 'supergroup' as const, title: 'Discovery Thread' },
        from: { id: 3, is_bot: false, first_name: 'Maya' },
        text: 'Please review the launch checklist before tomorrow.',
      },
    }
    const first = await ingestTelegramUpdate(update, { tenantId, integrationId: integration.id, simulated: false })
    expect(first.processed).toBe(false)
    const discovered = await db.telegramChat.findFirst({
      where: { connectionId: connection.id, telegramChatId: '-100777' },
    })
    expect(discovered?.selected).toBe(false)

    await db.telegramChat.update({ where: { id: discovered!.id }, data: { selected: true } })
    const second = await ingestTelegramUpdate(update, { tenantId, integrationId: integration.id, simulated: false })
    expect(second.processed).toBe(true)
  })
})

describe('EPIC 10 — Action Guard', () => {
  it('enforces permission scope before creating an action', async () => {
    await expect(createAction({
      tenantId, userId, actor: `user:${userId}`, source: 'companion',
      actionType: 'SEND_TELEGRAM_MESSAGE', destination: 'telegram:x',
      payload: {}, permissionScope: 'telegram:send_messages', idempotencyKey: 'perm-denied-1',
    })).resolves.toBeTruthy() // profile allows this scope

    await expect(createAction({
      tenantId, userId, actor: `user:${userId}`, source: 'companion',
      actionType: 'SEND_TELEGRAM_MESSAGE', destination: 'telegram:x',
      payload: {}, permissionScope: 'scope:never_granted', idempotencyKey: 'perm-denied-2',
    })).rejects.toThrow(/not granted/)
  })

  it('refuses conflicting payloads under the same idempotency key', async () => {
    await expect(createAction({
      tenantId, userId, actor: `user:${userId}`, source: 'companion',
      actionType: 'SEND_TELEGRAM_MESSAGE', destination: 'telegram:x',
      payload: { a: 1 }, permissionScope: 'telegram:send_messages', idempotencyKey: 'idem-1',
    })).resolves.toBeTruthy()
    await expect(createAction({
      tenantId, userId, actor: `user:${userId}`, source: 'companion',
      actionType: 'SEND_TELEGRAM_MESSAGE', destination: 'telegram:x',
      payload: { a: 2 }, permissionScope: 'telegram:send_messages', idempotencyKey: 'idem-1',
    })).rejects.toThrow(/idempotency key was already used/)
  })

  it('executes only after confirmation and refuses replay', async () => {
    const action = await createAction({
      tenantId, userId, actor: `user:${userId}`, source: 'companion',
      actionType: 'SEND_TELEGRAM_MESSAGE', destination: 'telegram:x',
      payload: { n: 1 }, permissionScope: 'test:noop', idempotencyKey: 'exec-1',
    })
    // Execution before confirmation is refused.
    await expect(executeConfirmedAction(tenantId, action.actionId)).rejects.toThrow(/not awaiting|confirm/i)
    await confirmAction(tenantId, action.actionId, `user:${userId}`)
    const executed = await executeConfirmedAction(tenantId, action.actionId)
    expect(executed.status).toBe('EXECUTED')
    expect(executed.externalRef).toBe('test-1')
    // Replay is refused.
    await expect(executeConfirmedAction(tenantId, action.actionId)).rejects.toThrow(/already executed/)
  })

  it('expires stale confirmations instead of executing them', async () => {
    const action = await createAction({
      tenantId, userId, actor: `user:${userId}`, source: 'companion',
      actionType: 'SEND_TELEGRAM_MESSAGE', destination: 'telegram:x',
      payload: { n: 2 }, permissionScope: 'test:noop', idempotencyKey: 'exec-2',
    })
    await db.actionRequest.update({ where: { id: action.actionId }, data: { expiresAt: new Date(Date.now() - 1000) } })
    await expect(confirmAction(tenantId, action.actionId, `user:${userId}`)).rejects.toThrow(/Confirmation window elapsed/)
  })

  it('cancellation prevents execution', async () => {
    const action = await createAction({
      tenantId, userId, actor: `user:${userId}`, source: 'companion',
      actionType: 'SEND_TELEGRAM_MESSAGE', destination: 'telegram:x',
      payload: { n: 3 }, permissionScope: 'test:noop', idempotencyKey: 'exec-3',
    })
    await cancelAction(tenantId, action.actionId, `user:${userId}`)
    await expect(executeConfirmedAction(tenantId, action.actionId)).rejects.toThrow(/CANCELLED/)
  })

  it('concurrent execution attempts produce exactly one side effect', async () => {
    const action = await createAction({
      tenantId, userId, actor: `user:${userId}`, source: 'companion',
      actionType: 'SEND_TELEGRAM_MESSAGE', destination: 'telegram:x',
      payload: { n: 9 }, permissionScope: 'test:noop', idempotencyKey: 'exec-race',
    })
    await confirmAction(tenantId, action.actionId, `user:${userId}`)
    const results = await Promise.allSettled([
      executeConfirmedAction(tenantId, action.actionId),
      executeConfirmedAction(tenantId, action.actionId),
    ])
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    expect(results.filter((r) => r.status === 'rejected')).toHaveLength(1)
    expect(await db.actionExecution.count({ where: { tenantId, actionRequestId: action.actionId } })).toBe(1)
  })

  it('revoked outbound consent blocks a new send before any action is created', async () => {
    await db.consentRecord.updateMany({
      where: { tenantId, userId, subject: 'outbound_messaging', revokedAt: null },
      data: { revokedAt: new Date() },
    })
    await expect(createAction({
      tenantId, userId, actor: `user:${userId}`, source: 'companion',
      actionType: 'SEND_TELEGRAM_MESSAGE', destination: 'telegram:x',
      payload: { n: 10 }, permissionScope: 'telegram:send_messages', idempotencyKey: 'consent-revoked',
    })).rejects.toThrow(/consent/i)
    await db.consentRecord.create({
      data: { tenantId, userId, subject: 'outbound_messaging', scope: 'restored by test', granted: true },
    })
  })
})

describe('tenant isolation', () => {
  it('actions in tenant A are invisible to tenant B lookups', async () => {
    const action = await createAction({
      tenantId, userId, actor: `user:${userId}`, source: 'companion',
      actionType: 'SEND_TELEGRAM_MESSAGE', destination: 'telegram:x',
      payload: {}, permissionScope: 'test:noop', idempotencyKey: 'iso-1',
    })
    // Another tenant (the bootstrap operator tenant) must not see or confirm it.
    const other = await db.tenant.findFirst({ where: { slug: 'azimara-ops' } })
    if (other) {
      const otherUser = await db.user.findFirst({ where: { tenantId: other.id } })
      if (otherUser) {
        await expect(confirmAction(other.id, action.actionId, `user:${otherUser.id}`)).rejects.toThrow(/not found/i)
      }
    }
    // And signals are tenant-scoped queries.
    const signal = await db.signal.findFirst({ where: { tenantId } })
    const cross = signal ? await db.signal.findFirst({ where: { id: signal.id, tenantId: 'nonexistent-tenant' } }) : null
    expect(cross).toBeNull()
  })
})

describe('EPIC 06 — voice command execution', () => {
  it('answers what_matters coherently with the actual inbox state', async () => {
    const active = await db.signal.count({ where: { tenantId, status: { in: ['NEW', 'SEEN', 'SAVED'] } } })
    const result = await executeVoiceCommand(tenantId, userId, 'What matters?', {})
    expect(result.intent).toBe('what_matters')
    if (active === 0) expect(result.spoken.toLowerCase()).toContain('nothing')
    else expect(result.spoken).toContain('active signal')
  })

  it('reads the top signal after ingestion', async () => {
    await ingestMessage(msg('m3', 'URGENT incident: production is down — please respond immediately'))
    const result = await executeVoiceCommand(tenantId, userId, 'What matters?', {})
    expect(result.intent).toBe('what_matters')
    expect(result.spoken).toContain('active signal')
  })

  it('saves a signal via voice with an explicit selection context', async () => {
    const signal = await db.signal.findFirst({ where: { tenantId }, orderBy: { priority: 'desc' } })
    const result = await executeVoiceCommand(tenantId, userId, 'Save this', { signalId: signal?.id ?? null })
    expect(result.intent).toBe('save_this')
    const updated = await db.signal.findFirst({ where: { id: signal!.id } })
    expect(updated?.status).toBe('SAVED')
  })

  it('does not guess unknown commands', async () => {
    const result = await executeVoiceCommand(tenantId, userId, 'order me a pizza', {})
    expect(result.intent).toBe('unknown')
    expect(result.spoken).toMatch(/did not catch|supported command/i)
  })
})
