/**
 * Signal engine — unified event-processing pipeline (EPIC 01).
 *
 * ingestMessage() is the ONLY entry point for inbound communication events, whether
 * they arrive from the real Telegram webhook/long-poll or the clearly-labeled
 * simulator. Steps: validate → normalize → deduplicate → associate conversation →
 * classify → score → persist (message, event, signal, evidence) → commitment radar →
 * gated delivery to the wearable → audit.
 */
import { db } from '@/lib/db'
import { dedupKey as makeDedupKey } from '@/lib/crypto'
import { logger } from '@/lib/logger'
import { bus } from '@/lib/bus'
import { recordAudit } from '@/packages/telemetry/audit'
import { classify, detectCommitments } from './classify'
import { explainScore, scoreSignal } from './score'
import type { ScoreContribution, WeightKey } from '@/packages/domain'

const log = logger('signal-engine')

const MAX_CONTENT_CHARS = 4000

export interface CanonicalIncomingMessage {
  tenantId: string
  channel: 'TELEGRAM' | 'SIMULATOR'
  integrationId: string
  externalConversationId: string
  conversationTitle: string | null
  conversationType: 'PRIVATE' | 'GROUP' | 'CHANNEL'
  externalMessageId: string
  senderExternalId: string | null
  senderName: string
  content: string
  sentAt: Date
  meta?: Record<string, unknown>
}

export interface IngestResult {
  deduplicated: boolean
  messageId: string | null
  conversationId: string | null
  signalId: string | null
  priority: number | null
  commitmentsDetected: number
  deliveredToWearable: boolean
  suppressionReason?: string
}

const sanitizeContent = (raw: string): string =>
  raw.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').slice(0, MAX_CONTENT_CHARS).trim()

/** Parse common deadline phrases into concrete dates. Returns null when not resolvable. */
export const parseDeadlinePhrase = (phrase: string | null, now: Date = new Date()): Date | null => {
  if (!phrase) return null
  const p = phrase.toLowerCase()
  const dayNames = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']
  const nextWeekday = (idx: number): Date => {
    const d = new Date(now)
    const diff = (idx - d.getDay() + 7) % 7 || 7
    d.setDate(d.getDate() + diff)
    d.setHours(17, 0, 0, 0)
    return d
  }
  if (/\btonight\b/.test(p)) { const d = new Date(now); d.setHours(21, 0, 0, 0); return d }
  if (/\btoday|eod|end of day\b/.test(p)) { const d = new Date(now); d.setHours(18, 0, 0, 0); return d }
  if (/\btomorrow\b/.test(p)) { const d = new Date(now); d.setDate(d.getDate() + 1); d.setHours(17, 0, 0, 0); return d }
  for (let i = 0; i < dayNames.length; i++) {
    if (new RegExp(`\\b${dayNames[i]}\\b|\\b${dayNames[i].slice(0, 3)}\\b`).test(p)) return nextWeekday(i)
  }
  if (/\bnext week\b/.test(p)) { const d = new Date(now); d.setDate(d.getDate() + 7); d.setHours(17, 0, 0, 0); return d }
  const inHours = p.match(/within (?:an|one|two|(\d+)) hours?/)
  if (inHours) { const h = inHours[1] ? Number(inHours[1]) : 1; return new Date(now.getTime() + h * 3_600_000) }
  const clock = p.match(/\b(\d{1,2})(?::(\d{2}))?\s?(am|pm)\b/)
  if (clock) {
    const d = new Date(now)
    let h = Number(clock[1]) % 12
    if (clock[3] === 'pm') h += 12
    d.setHours(h, clock[2] ? Number(clock[2]) : 0, 0, 0)
    if (d.getTime() <= now.getTime()) d.setDate(d.getDate() + 1)
    return d
  }
  return null
}

const inQuietHours = (now: Date, quietStart: string | null, quietEnd: string | null): boolean => {
  if (!quietStart || !quietEnd) return false
  const [sh, sm] = quietStart.split(':').map(Number)
  const [eh, em] = quietEnd.split(':').map(Number)
  const minutes = now.getHours() * 60 + now.getMinutes()
  const start = sh * 60 + sm
  const end = eh * 60 + em
  return start <= end ? minutes >= start && minutes < end : minutes >= start || minutes < end
}

export const ingestMessage = async (msg: CanonicalIncomingMessage, correlationId?: string): Promise<IngestResult> => {
  // 1. Event record (payload redacted before persistence — content lives in Message only).
  const event = await db.messageEvent.create({
    data: {
      tenantId: msg.tenantId,
      eventType: msg.channel === 'TELEGRAM' ? 'telegram.update' : 'simulator.update',
      state: 'RECEIVED',
      payloadJson: JSON.stringify({ channel: msg.channel, chatExternalId: msg.externalConversationId, senderName: msg.senderName, contentLen: msg.content.length }),
    },
  })

  try {
    // 2. Validation.
    const content = sanitizeContent(msg.content ?? '')
    if (!msg.externalMessageId || !msg.externalConversationId || (!content && msg.channel !== 'TELEGRAM')) {
      await db.messageEvent.update({ where: { id: event.id }, data: { state: 'FAILED', error: 'Missing required fields', attempts: 1 } })
      return { deduplicated: false, messageId: null, conversationId: null, signalId: null, priority: null, commitmentsDetected: 0, deliveredToWearable: false }
    }
    await db.messageEvent.update({ where: { id: event.id }, data: { state: 'VALIDATED', attempts: 1 } })

    // 3. Deduplication — provider retries must never create duplicate signals.
    const dKey = makeDedupKey(msg.tenantId, msg.channel, msg.externalConversationId, msg.externalMessageId)
    const existing = await db.message.findUnique({ where: { dedupKey: dKey } })
    if (existing) {
      await db.messageEvent.update({ where: { id: event.id }, data: { state: 'DEDUPLICATED', messageId: existing.id, processedAt: new Date() } })
      log.info('duplicate delivery suppressed', { tenantId: msg.tenantId, channel: msg.channel, externalMessageId: msg.externalMessageId })
      return { deduplicated: true, messageId: existing.id, conversationId: existing.conversationId, signalId: null, priority: null, commitmentsDetected: 0, deliveredToWearable: false }
    }

    // 4. Conversation association.
    const conversation = await db.conversation.upsert({
      where: { tenantId_channel_externalId: { tenantId: msg.tenantId, channel: msg.channel, externalId: msg.externalConversationId } },
      create: {
        tenantId: msg.tenantId, integrationId: msg.integrationId, externalId: msg.externalConversationId,
        channel: msg.channel, title: msg.conversationTitle,
        participantsJson: JSON.stringify([{ id: msg.senderExternalId, name: msg.senderName }]),
        lastMessageAt: msg.sentAt, unreadCount: 1,
      },
      update: {
        lastMessageAt: msg.sentAt,
        unreadCount: { increment: 1 },
      },
    })

    // 5. Message persistence.
    const message = await db.message.create({
      data: {
        tenantId: msg.tenantId, conversationId: conversation.id,
        externalMessageId: msg.externalMessageId,
        senderName: msg.senderName, senderExternalId: msg.senderExternalId,
        direction: 'INBOUND', content, sentAt: msg.sentAt, dedupKey: dKey,
        metaJson: msg.meta ? JSON.stringify(msg.meta) : null,
      },
    })
    await db.messageEvent.update({ where: { id: event.id }, data: { state: 'NORMALIZED', messageId: message.id } })

    // 6–8. Classification & scoring against the active focus profile.
    const user = await db.user.findFirst({ where: { tenantId: msg.tenantId } })
    const profile = user
      ? await db.focusProfile.findFirst({ where: { tenantId: msg.tenantId, userId: user.id, active: true } })
        ?? await db.focusProfile.findFirst({ where: { tenantId: msg.tenantId, userId: user.id, isDefault: true } })
      : null
    const importantContacts = profile ? (JSON.parse(profile.importantContactsJson) as string[]) : []
    const ageMinutes = Math.max(0, (Date.now() - msg.sentAt.getTime()) / 60_000)
    const cls = classify({
      content, senderName: msg.senderName, importantContacts,
      isDuplicate: false, ageMinutes, conversationUnreadCount: conversation.unreadCount,
    })
    const deadline = parseDeadlinePhrase(cls.deadlinePhrase, new Date())
    const deadlineInHours = deadline ? Math.max(0, (deadline.getTime() - Date.now()) / 3_600_000) : null
    const { priority, contributions } = scoreSignal({
      classification: cls,
      userRelevanceEstimate: cls.userMentioned ? 90 : 35,
      conversationImportanceEstimate: Math.min(100, conversation.unreadCount * 10 + 20),
      deadlineInHours,
    })
    const reason = explainScore({ priority, contributions })

    // 9. Signal + evidence (every signal traces to its source message).
    const isWorthy = cls.importance !== 'LOW' || cls.actionability !== 'FYI' || priority >= 25
    let signalId: string | null = null
    if (isWorthy) {
      const suggestedAction =
        cls.actionability === 'REPLY_REQUESTED' ? 'Draft a reply'
        : cls.actionability === 'DECISION_NEEDED' ? 'Review and decide'
        : cls.actionability === 'FYI' ? 'Read at leisure'
        : 'No action needed'
      const ttlHours = cls.urgency === 'CRITICAL' || cls.urgency === 'HIGH' ? 12 : 6
      const signal = await db.signal.create({
        data: {
          tenantId: msg.tenantId, conversationId: conversation.id, messageId: message.id,
          sourceIntegration: msg.integrationId, sourceChannel: msg.channel,
          title: buildTitle(content, cls.isQuestion),
          explanation: buildExplanation(msg.senderName, cls, contributions),
          senderName: msg.senderName, priority,
          urgency: cls.urgency, importance: cls.importance, actionability: cls.actionability,
          confidence: cls.senderImportant || cls.isExplicitRequest ? 85 : 70,
          reason, suggestedAction, generatedBy: 'rules',
          expiresAt: new Date(Date.now() + ttlHours * 3_600_000),
        },
      })
      signalId = signal.id
      await db.signalEvidence.create({
        data: { tenantId: msg.tenantId, signalId: signal.id, messageId: message.id, quote: content.slice(0, 280), refAt: msg.sentAt },
      })
      await bus.emit('signal.created', { tenantId: msg.tenantId, signalId: signal.id, priority })
    }

    // Commitment radar (deterministic pass; AI pass refines separately).
    const commitments = detectCommitments(content, msg.senderName)
    for (const c of commitments) {
      const due = parseDeadlinePhrase(c.duePhrase)
      await db.commitment.create({
        data: {
          tenantId: msg.tenantId, conversationId: conversation.id, messageId: message.id,
          description: c.description, kind: c.kind, responsibleParty: c.responsibleParty,
          dueDate: due, dueDateInferred: due != null, dueLabel: c.duePhrase,
          confidence: c.confidence, extractedBy: 'rules',
        },
      })
    }

    // 12. Gated delivery to the wearable.
    let delivered = false
    let suppressionReason: string | undefined
    if (signalId && user) {
      const now = new Date()
      const gate = profile
      const allowedSources = gate ? (JSON.parse(gate.allowedSourcesJson) as string[]) : ['TELEGRAM', 'SIMULATOR']
      if (!allowedSources.includes(msg.channel)) {
        suppressionReason = `Source ${msg.channel} muted by profile ${gate?.name ?? 'default'}`
      } else if (priority < (gate?.priorityThreshold ?? 0)) {
        suppressionReason = `Priority ${priority} below threshold ${gate?.priorityThreshold ?? 0}`
      } else if (inQuietHours(now, gate?.quietStart ?? null, gate?.quietEnd ?? null)) {
        suppressionReason = `Quiet period ${gate?.quietStart ?? ''}–${gate?.quietEnd ?? ''}`
      } else {
        delivered = true
      }
      await db.notificationDelivery.create({
        data: {
          tenantId: msg.tenantId, signalId, channel: 'G2',
          status: delivered ? 'DELIVERED' : 'SUPPRESSED', detail: suppressionReason,
          deliveredAt: delivered ? now : null,
        },
      })
      if (delivered) {
        await db.signal.update({ where: { id: signalId }, data: { deliveredToG2: true, g2DeliveredAt: now } })
      }
      await bus.emit('device.delivered', { tenantId: msg.tenantId, signalId, deviceId: null, status: delivered ? 'DELIVERED' : 'SUPPRESSED' })
    }

    await db.messageEvent.update({ where: { id: event.id }, data: { state: 'PROCESSED', processedAt: new Date() } })
    await recordAudit({
      tenantId: msg.tenantId, actor: `integration:${msg.integrationId}`, actorKind: 'webhook',
      action: 'message.ingested', targetType: 'message', targetId: message.id,
      summary: `${msg.channel} message from ${msg.senderName} — signal: ${signalId ? `P${priority}` : 'not worthy'}`,
      detail: { priority, signalId, delivered, suppressionReason, commitments: commitments.length, deduplicated: false },
      correlationId,
    })

    return { deduplicated: false, messageId: message.id, conversationId: conversation.id, signalId, priority, commitmentsDetected: commitments.length, deliveredToWearable: delivered, suppressionReason }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    await db.messageEvent.update({ where: { id: event.id }, data: { state: 'FAILED', error: message.slice(0, 400) } })
    log.error('ingestion failed', { tenantId: msg.tenantId, err: message })
    throw err
  }
}

const buildTitle = (content: string, isQuestion: boolean): string => {
  const first = content.split(/(?<=[.!?])\s+|\n/)[0] ?? content
  const t = first.replace(/^(re|fw|fwd):\s*/i, '').trim()
  if (t.length <= 60) return t.length > 0 ? t : (isQuestion ? 'New question' : 'New message')
  return `${t.slice(0, 57)}…`
}

const buildExplanation = (sender: string, cls: ReturnType<typeof classify>, contributions: ScoreContribution[]): string => {
  const parts: string[] = [`${sender} sent a message`]
  if (cls.urgency === 'CRITICAL') parts.push('with critical urgency markers')
  else if (cls.urgency === 'HIGH') parts.push('flagged as high urgency')
  if (cls.isExplicitRequest) parts.push('containing an explicit request')
  if (cls.isQuestion) parts.push('asking a question')
  if (cls.deadlinePhrase) parts.push(`mentioning "${cls.deadlinePhrase}"`)
  if (cls.senderImportant) parts.push('from an important contact')
  if (cls.actionability === 'REPLY_REQUESTED') parts.push('— a reply appears expected')
  else if (cls.actionability === 'DECISION_NEEDED') parts.push('— a decision may be needed')
  const top = contributions.filter((c) => c.raw > 0).sort((a, b) => b.raw - a.raw)[0]
  return `${parts.join(' ')}. Prioritized mainly by ${top?.label ?? 'baseline relevance'}.`
}
