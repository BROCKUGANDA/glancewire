/**
 * GLANCEWIRE — API contracts.
 * Single source of truth for error codes, response envelope and request schemas.
 * Shared by route handlers (server) and the companion client (browser) — no server-only imports.
 */
import { z } from 'zod'

// ───────────────────────── Error codes ─────────────────────────

export const ErrorCodes = {
  VALIDATION_ERROR: 'VALIDATION_ERROR',
  UNAUTHORIZED: 'UNAUTHORIZED',
  FORBIDDEN: 'FORBIDDEN',
  NOT_FOUND: 'NOT_FOUND',
  CONFLICT: 'CONFLICT',
  DUPLICATE: 'DUPLICATE',
  RATE_LIMITED: 'RATE_LIMITED',
  PAYLOAD_TOO_LARGE: 'PAYLOAD_TOO_LARGE',
  CONFIRMATION_EXPIRED: 'CONFIRMATION_EXPIRED',
  ACTION_DENIED: 'ACTION_DENIED',
  IDEMPOTENCY_CONFLICT: 'IDEMPOTENCY_CONFLICT',
  TELEGRAM_API_ERROR: 'TELEGRAM_API_ERROR',
  TELEGRAM_INVALID_TOKEN: 'TELEGRAM_INVALID_TOKEN',
  TELEGRAM_UNREACHABLE: 'TELEGRAM_UNREACHABLE',
  WEBHOOK_SECRET_MISMATCH: 'WEBHOOK_SECRET_MISMATCH',
  AI_TIMEOUT: 'AI_TIMEOUT',
  AI_INVALID_OUTPUT: 'AI_INVALID_OUTPUT',
  AI_UNAVAILABLE: 'AI_UNAVAILABLE',
  ASR_FAILED: 'ASR_FAILED',
  VOICE_INTENT_UNKNOWN: 'VOICE_INTENT_UNKNOWN',
  UPSTREAM_TIMEOUT: 'UPSTREAM_TIMEOUT',
  INTERNAL: 'INTERNAL',
} as const
export type ErrorCode = keyof typeof ErrorCodes

export const RETRYABLE_CODES: ReadonlySet<ErrorCode> = new Set([
  'RATE_LIMITED', 'UPSTREAM_TIMEOUT', 'TELEGRAM_UNREACHABLE', 'AI_TIMEOUT', 'AI_UNAVAILABLE', 'INTERNAL',
])

export interface GlancewireError {
  code: ErrorCode
  message: string
  retryable: boolean
  details?: Record<string, unknown>
  correlationId?: string
}

export type ApiSuccess<T> = { ok: true; data: T; correlationId: string }
export type ApiFailure = { ok: false; error: GlancewireError; correlationId: string }
export type ApiEnvelope<T> = ApiSuccess<T> | ApiFailure

export const HTTP_STATUS_BY_CODE: Record<ErrorCode, number> = {
  VALIDATION_ERROR: 400, UNAUTHORIZED: 401, FORBIDDEN: 403, NOT_FOUND: 404,
  CONFLICT: 409, DUPLICATE: 409, IDEMPOTENCY_CONFLICT: 409, CONFIRMATION_EXPIRED: 409,
  RATE_LIMITED: 429, PAYLOAD_TOO_LARGE: 413, ACTION_DENIED: 403,
  TELEGRAM_API_ERROR: 502, TELEGRAM_INVALID_TOKEN: 400, TELEGRAM_UNREACHABLE: 504,
  WEBHOOK_SECRET_MISMATCH: 401, AI_TIMEOUT: 504, AI_INVALID_OUTPUT: 502, AI_UNAVAILABLE: 503,
  ASR_FAILED: 502, VOICE_INTENT_UNKNOWN: 422, UPSTREAM_TIMEOUT: 504, INTERNAL: 500,
}

// ───────────────────────── Shared request schemas ─────────────────────────

export const prioritySchema = z.number().int().min(0).max(100)

export const replyStyleSchema = z.enum([
  'concise', 'professional', 'friendly', 'direct', 'acknowledgment', 'clarification', 'decline', 'custom',
])
export type ReplyStyle = z.infer<typeof replyStyleSchema>

export const draftReplyRequestSchema = z.object({
  conversationId: z.string().min(1),
  signalId: z.string().min(1).optional(),
  style: replyStyleSchema,
  instruction: z.string().max(500).optional(),
})
export type DraftReplyRequest = z.infer<typeof draftReplyRequestSchema>

export const approveReplyRequestSchema = z.object({
  body: z.string().min(1).max(4000).optional(), // edited body; defaults to stored draft
})

export const profileKeySchema = z.enum([
  'DEEP_WORK', 'MEETING', 'WALKING', 'PERSONAL', 'COMMUNITY_MANAGER', 'CUSTOM',
])
export type ProfileKey = z.infer<typeof profileKeySchema>

export const profileUpdateSchema = z.object({
  key: profileKeySchema,
  name: z.string().min(1).max(60).optional(),
  allowedSources: z.array(z.enum(['TELEGRAM', 'SIMULATOR'])).max(10).optional(),
  priorityThreshold: z.number().int().min(0).max(100).optional(),
  quietStart: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable().optional(),
  quietEnd: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable().optional(),
  importantContacts: z.array(z.string().max(80)).max(50).optional(),
  digestFrequency: z.enum(['DAILY', 'TWICE_DAILY', 'HOURLY', 'OFF']).optional(),
  verbosity: z.enum(['MINIMAL', 'COMPACT', 'DETAILED']).optional(),
  voiceEnabled: z.boolean().optional(),
  actionPermissions: z.array(z.string()).max(10).optional(),
  activate: z.boolean().optional(),
})
export type ProfileUpdate = z.infer<typeof profileUpdateSchema>

export const pairTelegramSchema = z.object({
  botToken: z.string().regex(/^\d{6,}:[A-Za-z0-9_-]{30,}$/, 'Expected a Telegram bot token of form <bot-id>:<secret>'),
  displayName: z.string().min(1).max(80).optional(),
})
export type PairTelegramRequest = z.infer<typeof pairTelegramSchema>

export const chatSelectionSchema = z.object({
  chatIds: z.array(z.string()).max(200),
  selected: z.boolean(),
})

export const telegramModeSchema = z.object({
  mode: z.enum(['WEBHOOK', 'LONGPOLL', 'OFF']),
  webhookBaseUrl: z.string().url().max(300).refine((value) => value.startsWith('https://'), 'Webhook base URL must use HTTPS').optional(),
})

export const commitmentUpdateSchema = z.object({
  status: z.enum(['OPEN', 'ACKNOWLEDGED', 'DONE', 'CANCELLED', 'EXPIRED']),
  dueDate: z.string().datetime().nullable().optional(),
  note: z.string().max(300).optional(),
})

export const scoringSettingsSchema = z.object({
  weights: z.object({
    urgency: z.number().min(0).max(60),
    senderImportance: z.number().min(0).max(40),
    userRelevance: z.number().min(0).max(40),
    explicitRequest: z.number().min(0).max(40),
    deadlineProximity: z.number().min(0).max(40),
    conversationImportance: z.number().min(0).max(40),
    duplicatePenalty: z.number().min(0).max(40),
    stalePenalty: z.number().min(0).max(40),
  }).partial().optional(),
  aiBudgetPerDay: z.number().int().min(0).max(5000).optional(),
  retentionDays: z.number().int().min(1).max(365).optional(),
  redactLogs: z.boolean().optional(),
  storeRawAudio: z.boolean().optional(),
})

export const voiceTextSchema = z.object({
  transcript: z.string().min(1).max(400),
  source: z.enum(['asr', 'text']).default('text'),
})

export const consentSchema = z.object({
  subject: z.enum(['telegram_ingestion', 'ai_processing', 'voice_processing', 'outbound_messaging']),
  granted: z.boolean(),
})

export const pairDeviceSchema = z.object({
  pairingCode: z.string().regex(/^\d{6}$/),
  deviceName: z.string().min(1).max(60).default('Even Realities G2'),
})

export const simulatorInjectSchema = z.object({
  scenario: z.enum(['urgent_client', 'community_question', 'meeting_request', 'deadline_change', 'commitment_request', 'noise', 'prompt_injection_attempt']),
})

// ───────────────────────── Shared response shapes ─────────────────────────

export const signalDtoSchema = z.object({
  id: z.string(), title: z.string(), explanation: z.string(), senderName: z.string(),
  priority: z.number(), urgency: z.string(), importance: z.string(), actionability: z.string(),
  confidence: z.number(), reason: z.string(), suggestedAction: z.string().nullable(),
  sourceChannel: z.string(), status: z.string(), generatedBy: z.string(),
  conversationId: z.string().nullable(), createdAt: z.string(),
  expiresAt: z.string().nullable(),
})
export type SignalDto = z.infer<typeof signalDtoSchema>
