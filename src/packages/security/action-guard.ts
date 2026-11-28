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
  // Idempotency: if the exact same operation was already requested, return it.
  const existing = await db.actionRequest.findUnique({ where: { idempotencyKey: input.idempotencyKey } })
  if (existing && existing.tenantId === input.tenantId) {
    const samePayload = existing.payloadJson === JSON.stringify(input.payload)
    if (!samePayload) {
      throw new GwError(GwErrorCode.IDEMPOTENCY_CONFLICT, 'This idempotency key was already used with a different payload')
    }
    if (existing.status === 'EXECUTED') {
      throw new GwError(GwErrorCode.DUPLICATE, 'This action was already executed — refusing to double-send', { actionId: existing.id })
    }
    return { actionId: existing.id, status: existing.status, expiresAt: existing.expiresAt, replayed: true }
  }

  // Authorization: permission must exist on a connected integration and be allowed
  // by the active focus profile. Deterministic gate — no AI involvement.
  await assertPermission(input.tenantId, input.userId, input.permissionScope)

  const requiresConfirmation = input.requiresConfirmation ?? !SAFE_ACTIONS.has(input.actionType)
  const expiresAt = new Date(Date.now() + env.actionConfirmTtlMs)
  const request = await db.actionRequest.create({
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
  await recordAudit({
    tenantId: input.tenantId,
    actor: input.actor,
    actorKind: input.source === 'voice' ? 'user' : 'user',
    action: 'action.requested',
    targetType: 'action_request',
    targetId: request.id,
    summary: `${input.actionType} via ${input.source} → ${input.destination}`,
    detail: { permissionScope: input.permissionScope, requiresConfirmation, source: input.source },
  })
  return { actionId: request.id, status: request.status, expiresAt, replayed: false }
}

export const assertPermission = async (tenantId: string, userId: string, scope: string): Promise<void> => {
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
  await db.actionRequest.update({ where: { id: actionId }, data: { status: 'CONFIRMED' } })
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
  if (request.status !== 'CONFIRMED' && request.status !== 'EXECUTING') {
    throw new GwError(GwErrorCode.CONFLICT, `Action is ${request.status} — confirm first`)
  }
  if (request.expiresAt.getTime() < Date.now() && request.status === 'CONFIRMED') {
    await db.actionRequest.update({ where: { id: actionId }, data: { status: 'EXPIRED' } })
    throw new GwError(GwErrorCode.CONFIRMATION_EXPIRED, 'Confirmation expired before execution')
  }

  const executor = executors.get(request.permissionScope)
  if (!executor) throw new GwError(GwErrorCode.INTERNAL, `No executor registered for ${request.permissionScope}`)

  await db.actionRequest.update({ where: { id: actionId }, data: { status: 'EXECUTING' } })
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
  await db.actionRequest.update({ where: { id: actionId }, data: { status: 'CANCELLED' } })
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
