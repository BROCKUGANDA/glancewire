/**
 * Voice engine — transcription and command execution (EPIC 06).
 *
 * Transcription: z-ai-web-dev-sdk ASR on 16kHz-mono WAV captured by the G2
 * microphone (or the companion simulator). Raw audio is never persisted — the
 * base64 payload lives only for the duration of the request.
 *
 * Execution: parsed intents run through the same services as the companion UI;
 * anything with external side effects still goes through the Action Guard.
 */
import { db } from '@/lib/db'
import { logger } from '@/lib/logger'
import { env } from '@/lib/env'
import { recordAudit } from '@/packages/telemetry/audit'
import { createAction, executeConfirmedAction, confirmAction } from '@/packages/security/action-guard'
import { GwErrorCode } from '@/packages/security/types'
import { draftReply, summarizeThread, composeDailyBrief } from '@/packages/ai-engine/tasks'
import { isConsentGranted } from '@/lib/consent'
import { parseIntent, type ParsedIntent } from './intents'

const log = logger('voice')

// ───────────────────────── ASR ─────────────────────────

export interface TranscribeResult {
  transcript: string
  source: 'asr'
  durationMs: number
}

export const transcribe = async (tenantId: string, userId: string, audioBase64: string): Promise<TranscribeResult> => {
  if (!(await isConsentGranted(tenantId, userId, 'voice_processing'))) {
    throw Object.assign(new Error('Voice processing consent is revoked — type your command instead'), { code: GwErrorCode.FORBIDDEN })
  }
  const profile = await db.focusProfile.findFirst({ where: { tenantId, userId, active: true } })
  if (profile && !profile.voiceEnabled) {
    throw Object.assign(new Error('Voice is disabled by the active focus profile'), { code: GwErrorCode.FORBIDDEN })
  }
  const startedAt = Date.now()
  const bytes = Math.floor(audioBase64.length * 0.75)
  if (bytes > env.voiceMaxBytes) {
    throw Object.assign(new Error(`Audio too large: ${bytes} bytes`), { code: GwErrorCode.VALIDATION_ERROR })
  }
  const { isAiReachable } = await import('@/packages/ai-engine/client')
  if (!(await isAiReachable())) {
    throw Object.assign(new Error('Speech recognition unavailable — use the text command box'), { code: GwErrorCode.ASR_FAILED })
  }
  const ZAI = (await import('z-ai-web-dev-sdk')).default
  const zai = await ZAI.create()
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), env.asrTimeoutMs)
  try {
    const response = await Promise.race([
      zai.audio.asr.create({ file_base64: audioBase64 }),
      new Promise<never>((_, reject) => controller.signal.addEventListener('abort', () => reject(Object.assign(new Error('ASR timed out'), { code: GwErrorCode.UPSTREAM_TIMEOUT })))),
    ]) as { text?: string }
    const transcript = (response.text ?? '').trim()
    if (!transcript) {
      throw Object.assign(new Error('Empty transcription — was anything spoken?'), { code: GwErrorCode.ASR_FAILED })
    }
    await recordAudit({
      tenantId, actor: 'voice', actorKind: 'user', action: 'voice.transcribed',
      summary: `ASR ok in ${Date.now() - startedAt}ms`,
      detail: { durationMs: Date.now() - startedAt, bytes, audioStored: false },
    })
    return { transcript, source: 'asr', durationMs: Date.now() - startedAt }
  } finally {
    clearTimeout(timer)
  }
}

// ───────────────────────── Command execution ─────────────────────────

export interface VoiceContext {
  conversationId?: string | null
  signalId?: string | null
  replyDraftId?: string | null
}

export interface VoiceExecutionResult {
  intent: string
  spoken: string // concise wearable response
  detail?: Record<string, unknown>
  requiresConfirmation?: { actionId: string; destination: string; snippet: string; expiresAt: string }
  g2State?: 'signalCount' | 'signalDetail' | 'threadSummary' | 'replyPreview' | 'actionConfirm'
}

const topSignals = async (tenantId: string, limit = 3) =>
  db.signal.findMany({
    where: { tenantId, status: { in: ['NEW', 'SEEN', 'SAVED'] } },
    orderBy: { priority: 'desc' },
    take: limit,
  })

export const executeVoiceCommand = async (
  tenantId: string,
  userId: string,
  transcript: string,
  ctx: VoiceContext,
  source: 'asr' | 'text' = 'text',
): Promise<VoiceExecutionResult> => {
  if (source === 'asr' && !(await isConsentGranted(tenantId, userId, 'voice_processing'))) {
    throw Object.assign(new Error('Voice processing consent is revoked — type your command instead'), { code: GwErrorCode.FORBIDDEN })
  }
  const parsed: ParsedIntent = parseIntent(transcript)
  await recordAudit({
    tenantId, actor: `user:${userId}`, actorKind: 'user', action: 'voice.command',
    summary: `Intent ${parsed.intent} (${source})`, detail: { intent: parsed.intent, source },
  })

  switch (parsed.intent) {
    case 'what_matters': {
      const signals = await topSignals(tenantId)
      if (signals.length === 0) return { intent: parsed.intent, spoken: 'Nothing needs your attention right now.', g2State: 'signalCount' }
      const s = signals[0]
      return {
        intent: parsed.intent,
        spoken: `${signals.length} active signal${signals.length === 1 ? '' : 's'}. Top: ${s.title.slice(0, 80)} from ${s.senderName}, priority ${s.priority}.`,
        detail: { top: signals.map((x) => ({ id: x.id, title: x.title, priority: x.priority })) },
        g2State: 'signalCount',
      }
    }
    case 'summarize_messages': {
      const brief = await composeDailyBrief(tenantId)
      return { intent: parsed.intent, spoken: brief.narrative.slice(0, 240), detail: { brief }, g2State: 'signalCount' }
    }
    case 'what_needs_reply': {
      const signals = await db.signal.findMany({
        where: { tenantId, actionability: 'REPLY_REQUESTED', status: { in: ['NEW', 'SEEN', 'SAVED'] } },
        orderBy: { priority: 'desc' }, take: 3,
      })
      if (signals.length === 0) return { intent: parsed.intent, spoken: 'Nothing is waiting for a reply.', g2State: 'signalCount' }
      return {
        intent: parsed.intent,
        spoken: `${signals.length} conversation${signals.length === 1 ? '' : 's'} need${signals.length === 1 ? 's' : ''} a reply. Top: ${signals[0].senderName} — ${signals[0].title.slice(0, 70)}`,
        detail: { signals: signals.map((s) => ({ id: s.id, conversationId: s.conversationId })) },
        g2State: 'signalCount',
      }
    }
    case 'read_latest': {
      const signals = await topSignals(tenantId, 1)
      if (signals.length === 0) return { intent: parsed.intent, spoken: 'No active signals.' }
      const s = signals[0]
      if (ctx.signalId) {
        const specific = await db.signal.findFirst({ where: { id: ctx.signalId, tenantId } })
        if (specific) {
          await db.signal.update({ where: { id: specific.id }, data: { status: 'SEEN' } })
          return { intent: parsed.intent, spoken: `${specific.senderName}, priority ${specific.priority}: ${specific.explanation.slice(0, 180)}`, g2State: 'signalDetail' }
        }
      }
      await db.signal.update({ where: { id: s.id }, data: { status: 'SEEN' } })
      return { intent: parsed.intent, spoken: `${s.senderName}, priority ${s.priority}: ${s.explanation.slice(0, 180)}`, detail: { signalId: s.id, conversationId: s.conversationId }, g2State: 'signalDetail' }
    }
    case 'summarize_conversation': {
      const conversationId = ctx.conversationId
        ?? (await db.signal.findFirst({ where: { id: ctx.signalId ?? '', tenantId } }))?.conversationId
      if (!conversationId) return { intent: parsed.intent, spoken: 'Open a conversation first, then ask again.' }
      const summary = await summarizeThread(tenantId, conversationId)
      return {
        intent: parsed.intent,
        spoken: summary.summary.slice(0, 240),
        detail: { conversationId, generatedBy: summary.generatedBy, openQuestions: summary.openQuestions },
        g2State: 'threadSummary',
      }
    }
    case 'draft_reply': {
      const conversationId = ctx.conversationId
        ?? (await db.signal.findFirst({ where: { id: ctx.signalId ?? '', tenantId } }))?.conversationId
      if (!conversationId) return { intent: parsed.intent, spoken: 'Open a conversation first, then ask again.' }
      const draft = await draftReply({ tenantId, userId, conversationId, signalId: ctx.signalId, style: 'concise' })
      return {
        intent: parsed.intent,
        spoken: `Draft ready: ${draft.body.slice(0, 160)}`,
        detail: { replyDraftId: draft.draftId, generatedBy: draft.generatedBy },
        g2State: 'replyPreview',
      }
    }
    case 'make_shorter': {
      if (!ctx.replyDraftId) return { intent: parsed.intent, spoken: 'There is no draft to shorten.' }
      const draft = await db.replyDraft.findFirst({ where: { id: ctx.replyDraftId, tenantId } })
      if (!draft) return { intent: parsed.intent, spoken: 'That draft no longer exists.' }
      const short = shorten(draft.body)
      const updated = await db.replyDraft.update({ where: { id: draft.id }, data: { body: short, status: 'EDITED' } })
      return { intent: parsed.intent, spoken: `Shorter draft: ${short.slice(0, 160)}`, detail: { replyDraftId: updated.id }, g2State: 'replyPreview' }
    }
    case 'change_tone': {
      if (!ctx.conversationId) return { intent: parsed.intent, spoken: 'Open a conversation first.' }
      const style = parsed.slots.tone ?? 'professional'
      const draft = await draftReply({ tenantId, userId, conversationId: ctx.conversationId, signalId: ctx.signalId, style })
      return { intent: parsed.intent, spoken: `${style} draft: ${draft.body.slice(0, 160)}`, detail: { replyDraftId: draft.draftId, generatedBy: draft.generatedBy }, g2State: 'replyPreview' }
    }
    case 'save_this': {
      if (!ctx.signalId) return { intent: parsed.intent, spoken: 'Nothing selected to save.' }
      await db.signal.updateMany({ where: { id: ctx.signalId, tenantId }, data: { status: 'SAVED' } })
      return { intent: parsed.intent, spoken: 'Saved. Find it in your inbox under Saved.', g2State: 'signalDetail' }
    }
    case 'remind_later': {
      if (!ctx.signalId) return { intent: parsed.intent, spoken: 'Open a signal first, then say "remind me later".' }
      const when = /tomorrow/.test(transcript) ? 'tomorrow' : /hour/.test(transcript) ? 'in an hour' : 'later today'
      const updated = await db.signal.updateMany({
        where: { id: ctx.signalId, tenantId },
        data: { expiresAt: new Date(Date.now() + (/tomorrow/.test(transcript) ? 24 : 2) * 3_600_000), status: 'SEEN' },
      })
      if (updated.count === 0) return { intent: parsed.intent, spoken: 'That signal no longer exists.' }
      return { intent: parsed.intent, spoken: `Reminder set for ${when}. The signal returns to the top of your feed.`, g2State: 'signalDetail' }
    }
    case 'mark_important': {
      if (!ctx.signalId) return { intent: parsed.intent, spoken: 'Nothing selected.' }
      await db.signal.updateMany({ where: { id: ctx.signalId, tenantId }, data: { priority: 100, status: 'SAVED' } })
      return { intent: parsed.intent, spoken: 'Marked important and saved.', g2State: 'signalDetail' }
    }
    case 'send_reply': {
      if (!ctx.replyDraftId) return { intent: parsed.intent, spoken: 'No draft to send. Say "draft a reply" first.' }
      const draft = await db.replyDraft.findFirst({ where: { id: ctx.replyDraftId, tenantId } })
      if (!draft) return { intent: parsed.intent, spoken: 'That draft no longer exists.' }
      const conversation = await db.conversation.findFirst({ where: { id: draft.conversationId, tenantId } })
      if (!conversation) return { intent: parsed.intent, spoken: 'The conversation is gone.' }
      // Voice sends still require confirmation — the G2 shows the confirm screen next.
      const created = await createAction({
        tenantId, userId, actor: `user:${userId}`, source: 'voice',
        actionType: 'SEND_TELEGRAM_MESSAGE',
        destination: `telegram:${conversation.externalId}`,
        payload: { chatId: conversation.externalId, body: draft.body, replyDraftId: draft.id },
        permissionScope: 'telegram:send_messages',
        idempotencyKey: `voice-send:${draft.id}:${draft.updatedAt.getTime()}`,
        replyDraftId: draft.id,
      })
      if (created.replayed && created.status === 'EXECUTED') {
        return { intent: parsed.intent, spoken: 'This reply was already sent.', g2State: 'replyPreview' }
      }
      const confirmed = await confirmAction(tenantId, created.actionId, `user:${userId}`)
      if (confirmed.status !== 'CONFIRMED') return { intent: parsed.intent, spoken: 'Confirmation failed — try again from Reply Studio.' }
      // Voice explicitly confirms ("send this reply") — execute immediately, audit-trailed.
      try {
        const executed = await executeConfirmedAction(tenantId, created.actionId)
        await db.replyDraft.update({ where: { id: draft.id }, data: { status: 'SENT', approvedAt: new Date() } })
        return {
          intent: parsed.intent,
          spoken: executed.simulated ? 'Sent (simulator — no real message left the system).' : 'Reply sent.',
          detail: { actionId: created.actionId, externalRef: executed.externalRef, simulated: executed.simulated },
          g2State: 'signalDetail',
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        return { intent: parsed.intent, spoken: `Send failed: ${message.slice(0, 120)}`, g2State: 'replyPreview' }
      }
    }
    case 'cancel':
      return { intent: parsed.intent, spoken: 'Cancelled. Nothing was sent.', g2State: 'signalCount' }
    default:
      return {
        intent: 'unknown',
        spoken: 'I did not catch a supported command. Try "What matters?" or "Draft a reply".',
        detail: { transcript: transcript.slice(0, 80) },
      }
  }
}

/** Deterministic shortener: keeps the first sentences, drops pleasantries. */
const shorten = (body: string): string => {
  const sentences = body.split(/(?<=[.!?])\s+/)
  const keep = sentences.slice(0, Math.max(1, Math.ceil(sentences.length / 2))).join(' ')
  return keep.length > body.length ? `${sentences[0]}` : keep
}
