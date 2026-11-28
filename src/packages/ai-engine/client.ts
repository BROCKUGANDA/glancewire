/**
 * AI engine — z-ai-web-dev-sdk client wrapper (server-only).
 *
 * Guarantees:
 *   - Hard timeout on every call (AI_TIMEOUT on overrun).
 *   - JSON-mode helper: extracts and zod-validates structured output, one retry,
 *     then a typed failure so callers can fall back to deterministic logic.
 *   - Daily call budget per tenant, enforced against persisted audit records.
 *   - Untrusted content is fenced (see prompts.ts) and never echoed into system text.
 */
import ZAI from 'z-ai-web-dev-sdk'
import { z } from 'zod'
import { db } from '@/lib/db'
import { env } from '@/lib/env'
import { logger } from '@/lib/logger'
import { recordAudit } from '@/packages/telemetry/audit'
import { GwErrorCode } from '@/packages/security/types'
import { tenantConsent } from '@/lib/consent'

const log = logger('ai-engine')

let cachedClient: Awaited<ReturnType<typeof ZAI.create>> | null = null
let cachedAt = 0
let lastFailureAt = 0

/** Circuit breaker: after a failure, skip AI attempts for 30s and let fallbacks answer. */
const COOLDOWN_MS = 30_000

export const isAiReachable = async (): Promise<boolean> => {
  if (Date.now() - lastFailureAt < COOLDOWN_MS) return false
  if (cachedClient && Date.now() - cachedAt < 120_000) return true
  try {
    cachedClient = await ZAI.create()
    cachedAt = Date.now()
    lastFailureAt = 0
    return true
  } catch (err) {
    lastFailureAt = Date.now()
    log.warn('ai client unavailable', { err: String(err).slice(0, 160) })
    return false
  }
}

const getClient = async () => {
  const reachable = await isAiReachable()
  if (!reachable) {
    throw Object.assign(new Error('AI provider unavailable — deterministic engine answering'), { code: GwErrorCode.AI_UNAVAILABLE })
  }
  return cachedClient!
}

const withTimeout = async <T>(p: Promise<T>, timeoutMs: number): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(Object.assign(new Error(`AI call exceeded ${timeoutMs}ms`), { code: GwErrorCode.AI_TIMEOUT })), timeoutMs)
  })
  try {
    return await Promise.race([p, timeout])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

export interface ChatTurn {
  role: 'system' | 'user' | 'assistant'
  content: string
}

/** Raw completion with timeout + retry on transient failures. */
export const complete = async (tenantId: string, messages: ChatTurn[], opts?: { timeoutMs?: number }): Promise<string> => {
  const client = await getClient()
  const startedAt = Date.now()
  let lastErr: unknown
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const completion = await withTimeout(
        client.chat.completions.create({ messages, thinking: { type: 'disabled' } }),
        opts?.timeoutMs ?? env.aiTimeoutMs,
      )
      const content = completion.choices[0]?.message?.content
      if (!content || !content.trim()) throw Object.assign(new Error('Empty AI response'), { code: GwErrorCode.AI_INVALID_OUTPUT })
      await recordAudit({
        tenantId, actor: 'ai', actorKind: 'ai', action: 'ai.call',
        summary: `LLM completion ok in ${Date.now() - startedAt}ms (attempt ${attempt})`,
        detail: { attempts: attempt, durationMs: Date.now() - startedAt },
      })
      return content
    } catch (err) {
      lastErr = err
      const code = (err as { code?: string }).code
      if (code && [GwErrorCode.AI_TIMEOUT, GwErrorCode.AI_UNAVAILABLE].includes(code as never)) break
      log.warn('ai attempt failed', { attempt, err: String(err).slice(0, 160) })
    }
  }
  if (lastErr instanceof Error && (lastErr as { code?: string }).code) throw lastErr
  throw Object.assign(new Error(`AI completion failed: ${String(lastErr).slice(0, 160)}`), { code: GwErrorCode.AI_INVALID_OUTPUT })
}

/** Structured completion: strict JSON, zod-validated, single retry with error feedback. */
export const completeJson = async <T>(tenantId: string, messages: ChatTurn[], schema: z.ZodType<T>, opts?: { timeoutMs?: number }): Promise<T> => {
  const first = await complete(tenantId, messages, opts)
  const parsedFirst = tryParse(first, schema)
  if (parsedFirst.ok) return parsedFirst.value
  // One corrective retry: show the model its own invalid output shape (truncated, redacted).
  const retry = await complete(tenantId, [
    ...messages,
    { role: 'user', content: `Your previous reply was not valid JSON for the requested schema. Reply again with ONLY valid JSON matching the schema. Previous reply (truncated): ${first.slice(0, 200)}` },
  ], opts)
  const parsedRetry = tryParse(retry, schema)
  if (parsedRetry.ok) return parsedRetry.value
  throw Object.assign(new Error('AI output failed schema validation twice'), {
    code: GwErrorCode.AI_INVALID_OUTPUT,
    details: { issues: parsedFirst.issues },
  })
}

const tryParse = <T>(text: string, schema: z.ZodType<T>): { ok: true; value: T } | { ok: false; issues?: string[] } => {
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start === -1 || end <= start) return { ok: false, issues: ['no JSON object found'] }
  try {
    const json = JSON.parse(text.slice(start, end + 1))
    const parsed = schema.safeParse(json)
    if (parsed.success) return { ok: true, value: parsed.data }
    return { ok: false, issues: parsed.error.issues.map((i) => `${i.path.map(String).join('.')}: ${i.message}`) }
  } catch (err) {
    return { ok: false, issues: [String(err).slice(0, 120)] }
  }
}

/** Daily AI budget enforced from persisted audit trail (restart-safe). */
export const assertAiBudget = async (tenantId: string): Promise<void> => {
  if (!(await tenantConsent(tenantId, 'ai_processing'))) {
    throw Object.assign(new Error('AI processing consent is revoked — deterministic engine answering'), { code: GwErrorCode.AI_UNAVAILABLE })
  }
  const user = await db.user.findFirst({ where: { tenantId } })
  const prefs = user ? await db.userPreferences.findUnique({ where: { userId: user.id } }) : null
  const budget = prefs?.aiBudgetPerDay ?? 400
  const dayStart = new Date()
  dayStart.setUTCHours(0, 0, 0, 0)
  const used = await db.auditEvent.count({
    where: { tenantId, actorKind: 'ai', action: 'ai.call', createdAt: { gte: dayStart } },
  })
  if (used >= budget) {
    throw Object.assign(new Error(`Daily AI budget exhausted (${used}/${budget})`), { code: GwErrorCode.AI_UNAVAILABLE })
  }
}
