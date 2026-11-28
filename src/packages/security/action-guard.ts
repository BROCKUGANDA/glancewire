/**
 * GLANCEWIRE — Action Guard (EPIC 10): centralized authorization and execution for
 * every externally-visible action.
 *
 * Invariants (enforced here, not by callers):
 *   1. Authorization before every external side effect — permission scope must be
 *      granted by the integration AND allowed by the active focus profile.
 *   2. AI may propose; only an explicit user confirmation (or an explicitly whitelisted
 *      safe action class) authorizes execution. Never both.
 *   3. Idempotency: duplicate requests with the same idempotency key return the original
 *      request instead of creating a second side effect.
 *   4. Confirmations expire (default 15s) and cannot be replayed after expiry.
 *   5. Every transition is audited.
 */
import { db } from '@/lib/db'
import { GwError } from '@/lib/http'
import { logger } from '@/lib/logger'
import { recordAudit } from '@/packages/telemetry/audit'
import { bus } from '@/lib/bus'
import { env } from '@/lib/env'
import { decryptSecret } from '@/lib/crypto'
import { GwErrorCode } from './types'

const log = logger('action-guard')

export interface CreateActionInput {
  tenantId: string
  userId: string
  actor: string // user:<id> | device:<id>
  source: 'companion' | 'g2' | 'voice' | 'system'
  actionType: 'SEND_TELEGRAM_MESSAGE' | 'MARK_IMPORTANT' | 'SAVE_SIGNAL' | 'NONE'
  destination: string // telegram:<chatId> | none
  payload: Record<string, unknown>
  permissionScope: string
  requiresConfirmation?: boolean
  idempotencyKey: string
  replyDraftId?: string
}

export interface ActionExecutor {
  scope: string
  execute(payload: Record<string, unknown>, tenantId: string): Promise<{ externalRef: string | null; detail: Record<string, unknown>; simulated: boolean }>
}

const executors = new Map<string, ActionExecutor>()

export const registerExecutor = (executor: ActionExecutor): void => {
  executors.set(executor.scope, executor)
}

/** Actions that never need confirmation because they have no external side effect. */
const SAFE_ACTIONS = new Set(['MARK_IMPORTANT', 'SAVE_SIGNAL', 'NONE'])

export const createAction = async (input: CreateActionInput): Promise<{ actionId: string; status: string; expiresAt: Date; replayed: boolean }> => {
  // Authorization: permission must exist on a connected integration and be allowed
  // by the active focus profile. Deterministic gate — no AI involvement.
  await assertPermission(input.tenantId, input.userId, input.permissionScope)

  // Idempotency: if the exact same operation was already requested, return it.
  const existing = await db.actionRequest.findUnique({ where: { idempotencyKey: input.idempotencyKey } })
  if (existing) {
    if (existing.tenantId !== input.tenantId) {
      throw new GwError(GwErrorCode.IDEMPOTENCY_CONFLICT, 'This idempotency key is not available')
    }
    if (existing.payloadJson !== JSON.stringify(input.payload)) {
      throw new GwError(GwErrorCode.IDEMPOTENCY_CONFLICT, 'This idempotency key was already used with a different payload')
    }
    if (existing.status === 'EXECUTED') {
      throw new GwError(GwErrorCode.DUPLICATE, 'This action was already executed — refusing to double-send', { actionId: existing.id })
    }
    if (existing.status === 'EXPIRED') {
      // The wearer may approve the same draft again after the confirmation window.
      const reopened = await db.actionRequest.update({
        where: { id: existing.id },
        data: { status: 'AWAITING_CONFIRMATION', expiresAt: new Date(Date.now() + env.actionConfirmTtlMs) },
      })
      await recordAudit({
        tenantId: input.tenantId, actor: input.actor, actorKind: 'user', action: 'action.reopened',
        targetType: 'action_request', targetId: existing.id,
        summary: `${input.actionType} reopened after confirmation expiry`,
      })
      return { actionId: reopened.id, status: reopened.status, expiresAt: reopened.expiresAt, replayed: false }
    }
    return { actionId: existing.id, status: existing.status, expiresAt: existing.expiresAt, replayed: true }
  }

  const requiresConfirmation = input.requiresConfirmation ?? !SAFE_ACTIONS.has(input.actionType)
  const expiresAt = new Date(Date.now() + env.actionConfirmTtlMs)
  let request
  try {
    request = await db.actionRequest.create({
      data: {
        tenantId: input.tenantId,
        userId: input.userId,
        actor: input.actor,
        source: input.source,
        destination: input.destination,
        actionType: input.actionType,
        payloadJson: JSON.stringify(input.payload),
        permissionScope: input.permissionScope,
        requiresConfirmation,
        idempotencyKey: input.idempotencyKey,
        replyDraftId: input.replyDraftId,
        status: requiresConfirmation ? 'AWAITING_CONFIRMATION' : 'CONFIRMED',
        expiresAt,
      },
    })
  } catch (err) {
    const code = err && typeof err === 'object' && 'code' in err && typeof err.code === 'string' ? err.code : null
    if (code !== 'P2002') throw err
    // Two identical approvals raced. The unique idempotency key won; return that
    // request instead of surfacing a 500 for a double tap.
    const concurrent = await db.actionRequest.findUnique({ where: { idempotencyKey: input.idempotencyKey } })
    if (concurrent && concurrent.tenantId === input.tenantId && concurrent.payloadJson === JSON.stringify(input.payload)) {
      return { actionId: concurrent.id, status: concurrent.status, expiresAt: concurrent.expiresAt, replayed: true }
    }
    throw new GwError(GwErrorCode.IDEMPOTENCY_CONFLICT, 'This idempotency key is not available')
  }
  await recordAudit({
    tenantId: input.tenantId,
    actor: input.actor,
    actorKind: 'user',
    action: 'action.requested',
    targetType: 'action_request',
    targetId: request.id,
    summary: `${input.actionType} via ${input.source} → ${input.destination}`,
    detail: { permissionScope: input.permissionScope, requiresConfirmation, source: input.source },
  })
  return { actionId: request.id, status: request.status, expiresAt, replayed: false }
}

export const assertPermission = async (tenantId: string, userId: string, scope: string): Promise<void> => {
  if (scope === 'telegram:send_messages') {
    const consent = await db.consentRecord.findFirst({
      where: { tenantId, userId, subject: 'outbound_messaging', revokedAt: null, granted: true },
      orderBy: { grantedAt: 'desc' },
    })
    if (!consent) {
      throw new GwError(GwErrorCode.ACTION_DENIED, 'Outbound messaging consent is revoked — re-enable it in Privacy & Security')
    }
  }
  const integration = await db.integration.findFirst({
    where: {
      tenantId,
      status: 'CONNECTED',
      permissions: { some: { scope, revokedAt: null } },
    },
  })
  if (!integration) {
    throw new GwError(GwErrorCode.ACTION_DENIED, `Permission "${scope}" is not granted by any connected integration`)
  }
  const profile = await db.focusProfile.findFirst({ where: { tenantId, userId, active: true } })
  if (profile) {
    const perms = JSON.parse(profile.actionPermissionsJson) as string[]
    if (!perms.includes(scope)) {
      throw new GwError(GwErrorCode.ACTION_DENIED, `Active focus profile "${profile.name}" does not allow "${scope}"`)
    }
  }
}

export const confirmAction = async (tenantId: string, actionId: string, actor: string): Promise<{ status: string }> => {
  const request = await db.actionRequest.findFirst({ where: { id: actionId, tenantId } })
  if (!request) throw new GwError(GwErrorCode.NOT_FOUND, 'Action not found')
  if (request.status === 'EXPIRED' || request.expiresAt.getTime() < Date.now()) {
    if (request.status !== 'EXPIRED') {
      await db.actionRequest.update({ where: { id: actionId }, data: { status: 'EXPIRED' } })
    }
    throw new GwError(GwErrorCode.CONFIRMATION_EXPIRED, 'Confirmation window elapsed — create a new draft and confirm again')
  }
  if (request.status !== 'AWAITING_CONFIRMATION') {
    throw new GwError(GwErrorCode.CONFLICT, `Action is ${request.status}, not awaiting confirmation`)
  }
  if (request.actor !== actor && actor !== `user:${request.userId}`) {
    await recordAudit({
      tenantId, actor, actorKind: 'user', action: 'action.confirm_denied', targetType: 'action_request', targetId: actionId,
      summary: 'Confirmation attempted by a different actor',
    })
    throw new GwError(GwErrorCode.FORBIDDEN, 'Only the requesting actor can confirm this action')
  }
  // Conditional update closes the confirm/cancel/expire race: exactly one wins.
  const confirmed = await db.actionRequest.updateMany({
    where: { id: actionId, tenantId, status: 'AWAITING_CONFIRMATION', expiresAt: { gt: new Date() } },
    data: { status: 'CONFIRMED' },
  })
  if (confirmed.count !== 1) {
    throw new GwError(GwErrorCode.CONFLICT, 'Action changed state before confirmation — refresh and retry')
  }
  await recordAudit({
    tenantId, actor, actorKind: 'user', action: 'action.confirmed', targetType: 'action_request', targetId: actionId,
    summary: `${request.actionType} confirmed`,
  })
  return { status: 'CONFIRMED' }
}

export const executeConfirmedAction = async (tenantId: string, actionId: string): Promise<{ status: string; externalRef: string | null; simulated: boolean }> => {
  const request = await db.actionRequest.findFirst({ where: { id: actionId, tenantId } })
  if (!request) throw new GwError(GwErrorCode.NOT_FOUND, 'Action not found')
  if (request.status === 'EXECUTED') {
    throw new GwError(GwErrorCode.DUPLICATE, 'Action already executed — replay refused')
  }
  if (request.status !== 'CONFIRMED') {
    if (request.status === 'EXECUTING') throw new GwError(GwErrorCode.CONFLICT, 'Action is already executing')
    throw new GwError(GwErrorCode.CONFLICT, `Action is ${request.status} — confirm first`)
  }
  if (request.expiresAt.getTime() < Date.now()) {
    await db.actionRequest.updateMany({ where: { id: actionId, status: 'CONFIRMED' }, data: { status: 'EXPIRED' } })
    throw new GwError(GwErrorCode.CONFIRMATION_EXPIRED, 'Confirmation expired before execution')
  }

  // Permissions may have been revoked between approval and confirmation.
  await assertPermission(tenantId, request.userId, request.permissionScope)
  const executor = executors.get(request.permissionScope)
  if (!executor) throw new GwError(GwErrorCode.INTERNAL, `No executor registered for ${request.permissionScope}`)

  // Atomic claim: a concurrent confirm/execute pair cannot both reach the executor.
  const claimed = await db.actionRequest.updateMany({
    where: { id: actionId, tenantId, status: 'CONFIRMED', expiresAt: { gt: new Date() } },
    data: { status: 'EXECUTING' },
  })
  if (claimed.count !== 1) {
    throw new GwError(GwErrorCode.CONFLICT, 'Action is already executing or changed state')
  }
  try {
    const payload = JSON.parse(request.payloadJson) as Record<string, unknown>
    const result = await executor.execute(payload, tenantId)
    await db.actionRequest.update({ where: { id: actionId }, data: { status: 'EXECUTED' } })
    await db.actionExecution.create({
      data: {
        tenantId, actionRequestId: actionId, status: 'EXECUTED',
        externalRef: result.externalRef, resultJson: JSON.stringify(result.detail),
      },
    })
    await recordAudit({
      tenantId, actor: request.actor, actorKind: 'user', action: 'action.executed',
      targetType: 'action_request', targetId: actionId,
      summary: `${request.actionType} executed${result.simulated ? ' (simulator)' : ''}`,
      detail: { externalRef: result.externalRef, simulated: result.simulated },
    })
    await bus.emit('action.executed', { tenantId, actionId, ok: true })
    return { status: 'EXECUTED', externalRef: result.externalRef, simulated: result.simulated }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    await db.actionRequest.update({ where: { id: actionId }, data: { status: 'FAILED' } })
    await db.actionExecution.create({
      data: { tenantId, actionRequestId: actionId, status: 'FAILED', error: message.slice(0, 400) },
    })
    await recordAudit({
      tenantId, actor: request.actor, actorKind: 'user', action: 'action.failed',
      targetType: 'action_request', targetId: actionId,
      summary: `${request.actionType} failed: ${message.slice(0, 120)}`,
    })
    await bus.emit('action.executed', { tenantId, actionId, ok: false })
    throw err instanceof GwError ? err : new GwError(GwErrorCode.TELEGRAM_API_ERROR, `Execution failed: ${message.slice(0, 200)}`)
  }
}

export const cancelAction = async (tenantId: string, actionId: string, actor: string): Promise<{ status: string }> => {
  const request = await db.actionRequest.findFirst({ where: { id: actionId, tenantId } })
  if (!request) throw new GwError(GwErrorCode.NOT_FOUND, 'Action not found')
  if (['EXECUTED', 'CANCELLED', 'EXPIRED'].includes(request.status)) {
    throw new GwError(GwErrorCode.CONFLICT, `Action already ${request.status}`)
  }
  if (request.actor !== actor && actor !== `user:${request.userId}`) {
    throw new GwError(GwErrorCode.FORBIDDEN, 'Only the requesting actor can cancel this action')
  }
  const cancelled = await db.actionRequest.updateMany({
    where: { id: actionId, tenantId, status: { in: ['AWAITING_CONFIRMATION', 'CONFIRMED'] } },
    data: { status: 'CANCELLED' },
  })
  if (cancelled.count !== 1) {
    throw new GwError(GwErrorCode.CONFLICT, 'Action already executing or completed')
  }
  if (request.replyDraftId) {
    await db.replyDraft.updateMany({ where: { id: request.replyDraftId, tenantId }, data: { status: 'CANCELLED' } })
  }
  await recordAudit({
    tenantId, actor, actorKind: 'user', action: 'action.cancelled', targetType: 'action_request', targetId: actionId,
    summary: `${request.actionType} cancelled`,
  })
  return { status: 'CANCELLED' }
}

/** Expire stale confirmations. Called opportunistically by API reads. */
export const sweepExpiredActions = async (tenantId: string): Promise<number> => {
  const res = await db.actionRequest.updateMany({
    where: { tenantId, status: { in: ['AWAITING_CONFIRMATION', 'CONFIRMED'] }, expiresAt: { lt: new Date() } },
    data: { status: 'EXPIRED' },
  })
  if (res.count > 0) log.info('expired actions swept', { tenantId, count: res.count })
  return res.count
}

/** Resolve the outbound bot token for a tenant's connected Telegram integration. */
export const resolveTelegramToken = async (tenantId: string): Promise<{ token: string; simulated: boolean }> => {
  const conn = await db.telegramConnection.findFirst({
    where: { tenantId, integration: { status: 'CONNECTED' } },
    include: { integration: true },
  })
  if (!conn || conn.integration.status !== 'CONNECTED') {
    throw new GwError(GwErrorCode.ACTION_DENIED, 'No connected Telegram integration')
  }
  if (conn.integration.provider === 'SIMULATOR' || !conn.tokenCiphertext) {
    return { token: '', simulated: true }
  }
  return { token: decryptSecret(conn.tokenCiphertext), simulated: false }
}
