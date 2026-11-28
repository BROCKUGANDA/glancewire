/**
 * Telegram adapter — Bot API client (EPIC 07). REAL integration: talks to
 * https://api.telegram.org with the paired bot's token.
 *
 * Hardening: HTTPS-only base (SSRF guard), per-call timeout, exponential backoff
 * with jitter on 429/network errors, typed error mapping, never logs tokens.
 */
import { env } from '@/lib/env'
import { logger } from '@/lib/logger'
import type { ErrorCode } from '@/packages/contracts'
import { GwErrorCode } from '@/packages/security/types'

const log = logger('telegram')

export class TelegramApiError extends Error {
  readonly code: ErrorCode
  readonly retryable: boolean
  readonly retryAfterMs?: number
  constructor(code: ErrorCode, message: string, retryable = false, retryAfterMs?: number) {
    super(message)
    this.code = code
    this.retryable = retryable
    this.retryAfterMs = retryAfterMs
  }
}

/** SSRF guard: outbound calls may target only the sanctioned Bot API host(s). */
const assertSafeBase = (base: string): void => {
  try {
    const url = new URL(base)
    if (url.protocol !== 'https:') throw new Error('non-https')
    if (env.nodeEnv === 'production' && url.host !== 'api.telegram.org') throw new Error('host not allowed')
    if (env.nodeEnv !== 'production' && !/(^|\.)telegram\.org$/.test(url.hostname)) throw new Error('host not allowed')
  } catch (err) {
    throw new TelegramApiError(GwErrorCode.INTERNAL, `Blocked outbound Telegram request: ${String(err).slice(0, 80)}`)
  }
}

export interface TelegramResponse<T> {
  ok: boolean
  result: T
  description?: string
  error_code?: number
  parameters?: { retry_after?: number; migrate_to_chat_id?: number }
}

export const tgFetch = async <T>(
  token: string,
  method: string,
  body?: Record<string, unknown>,
  opts?: { timeoutMs?: number; retries?: number },
): Promise<T> => {
  assertSafeBase(env.telegramApiBase)
  const url = `${env.telegramApiBase}/bot${token}/${method}`
  const timeoutMs = opts?.timeoutMs ?? 15_000
  const maxRetries = opts?.retries ?? 2
  let lastErr: TelegramApiError | null = null

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (attempt > 0) {
      const backoff = Math.min(30_000, 500 * 2 ** attempt) + Math.floor(Math.random() * 250)
      const wait = lastErr?.retryAfterMs ?? backoff
      await new Promise((r) => setTimeout(r, wait))
    }
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      })
      clearTimeout(timer)
      const json = (await res.json().catch(() => null)) as TelegramResponse<T> | null
      if (!json) {
        lastErr = new TelegramApiError(GwErrorCode.TELEGRAM_API_ERROR, `Unparseable response from ${method}`)
        continue
      }
      if (!json.ok) {
        const retryAfter = json.parameters?.retry_after ? json.parameters.retry_after * 1000 : undefined
        const code = json.error_code
        if (code === 401) {
          throw new TelegramApiError(GwErrorCode.TELEGRAM_INVALID_TOKEN, 'Telegram rejected the bot token (401) — the bot may have been revoked')
        }
        if (code === 429) {
          lastErr = new TelegramApiError(GwErrorCode.RATE_LIMITED, `Telegram rate limit on ${method}`, true, retryAfter)
          continue
        }
        if (code !== undefined && code >= 500) {
          lastErr = new TelegramApiError(GwErrorCode.TELEGRAM_UNREACHABLE, `Telegram server error ${code} on ${method}`, true)
          continue
        }
        throw new TelegramApiError(GwErrorCode.TELEGRAM_API_ERROR, `Telegram ${method} failed: ${json.description ?? code}`)
      }
      return json.result
    } catch (err) {
      clearTimeout(timer)
      if (err instanceof TelegramApiError) throw err
      const aborted = err instanceof Error && err.name === 'AbortError'
      lastErr = new TelegramApiError(
        aborted ? GwErrorCode.UPSTREAM_TIMEOUT : GwErrorCode.TELEGRAM_UNREACHABLE,
        aborted ? `Telegram ${method} timed out after ${timeoutMs}ms` : `Network error on ${method}: ${String(err).slice(0, 100)}`,
        true,
      )
      if (attempt === maxRetries) break
    }
  }
  throw lastErr ?? new TelegramApiError(GwErrorCode.TELEGRAM_UNREACHABLE, `Telegram ${method} failed after retries`)
}

// ───────────────────────── Telegram API shapes (subset used) ─────────────────────────

export interface TgUser { id: number; is_bot: boolean; first_name: string; username?: string }
export interface TgChat { id: number; type: 'private' | 'group' | 'supergroup' | 'channel'; title?: string; first_name?: string; username?: string }
export interface TgMessage {
  message_id: number
  from?: TgUser
  chat: TgChat
  date: number
  text?: string
  caption?: string
  group_chat_created?: boolean
  left_chat_member?: TgUser
}
export interface TgUpdate {
  update_id: number
  message?: TgMessage
  edited_message?: TgMessage
  channel_post?: TgMessage
  my_chat_member?: { chat: TgChat; from: TgUser; new_chat_member: { status: string; user: TgUser } }
}

export const getMe = (token: string) => tgFetch<TgUser>(token, 'getMe', undefined, { timeoutMs: 10_000, retries: 1 })

export const sendMessage = (token: string, chatId: string, text: string) =>
  tgFetch<TgMessage>(token, 'sendMessage', { chat_id: chatId, text: text.slice(0, 4000) }, { timeoutMs: 15_000 })

export const getUpdates = (token: string, offset: number, timeoutSeconds: number) =>
  tgFetch<TgUpdate[]>(token, 'getUpdates', { offset, timeout: timeoutSeconds, allowed_updates: ['message', 'edited_message', 'channel_post', 'my_chat_member'] }, { timeoutMs: (timeoutSeconds + 10) * 1000, retries: 0 })

export const setWebhook = (token: string, url: string, secret: string) =>
  tgFetch<boolean>(token, 'setWebhook', { url, secret_token: secret, allowed_updates: ['message', 'edited_message', 'channel_post', 'my_chat_member'], drop_pending_updates: false }, { timeoutMs: 12_000, retries: 1 })

export const deleteWebhook = (token: string) => tgFetch<boolean>(token, 'deleteWebhook', { drop_pending_updates: false }, { retries: 1 })

export interface TgWebhookInfo {
  url: string
  has_custom_certificate: boolean
  pending_update_count: number
  last_error_date?: number
  last_error_message?: string
}
export const getWebhookInfo = (token: string) => tgFetch<TgWebhookInfo>(token, 'getWebhookInfo', undefined, { retries: 1 })

export const getChatMember = (token: string, chatId: string, userId: number) =>
  tgFetch<{ status: string; user: TgUser }>(token, 'getChatMember', { chat_id: chatId, user_id: userId }, { retries: 1 })

/** Compute a stable fingerprint for UI display (never exposes the token). */
export const tokenFingerprint = (token: string): string => `…${token.slice(-4)}`
