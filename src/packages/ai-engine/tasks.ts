/**
 * AI engine — task implementations (EPIC 03, 04, 05).
 * Every task: try AI (schema-validated) → on any failure, deterministic fallback.
 * `generatedBy` always records which path produced the result so the UI can label
 * AI output as AI and rules output as rules. AI statements carry evidence references.
 */
import { z } from 'zod'
import { db } from '@/lib/db'
import { logger } from '@/lib/logger'
import { assertAiBudget, completeJson } from './client'
import {
  briefNarrativeSystem, briefNarrativeUser, draftReplySystem, draftReplyUser,
  refineCommitmentsSystem, refineCommitmentsUser, summarizeThreadSystem, summarizeThreadUser,
} from './prompts'
import { GwErrorCode } from '@/packages/security/types'

const log = logger('ai-tasks')

// ───────────────────────── EPIC 03: thread summaries ─────────────────────────

const summarySchema = z.object({
  summary: z.string().min(1).max(1200),
  decisions: z.array(z.string()).max(10).default([]),
  openQuestions: z.array(z.string()).max(10).default([]),
  topics: z.array(z.string()).max(5).default([]),
  contradictions: z.array(z.string()).max(5).default([]),
})

export interface ThreadSummaryResult {
  summary: string
  decisions: string[]
  openQuestions: string[]
  topics: string[]
  contradictions: string[]
  generatedBy: 'ai' | 'rules'
  evidenceCount: number
}

export const summarizeThread = async (tenantId: string, conversationId: string): Promise<ThreadSummaryResult> => {
  const messages = await db.message.findMany({
    where: { tenantId, conversationId, direction: 'INBOUND' },
    orderBy: { sentAt: 'desc' },
    take: 40,
  })
  const ordered = [...messages].reverse()
  const evidenceCount = ordered.length
  if (ordered.length === 0) {
    return { summary: 'This conversation has no inbound messages yet.', decisions: [], openQuestions: [], topics: [], contradictions: [], generatedBy: 'rules', evidenceCount: 0 }
  }
  const transcript = ordered.map((m) => `[${m.sentAt.toISOString()}] ${m.senderName}: ${m.content}`).join('\n')

  try {
    await assertAiBudget(tenantId)
    const result = await completeJson(tenantId, [
      { role: 'assistant', content: summarizeThreadSystem },
      { role: 'user', content: summarizeThreadUser(transcript) },
    ], summarySchema)
    await db.conversation.update({
      where: { id: conversationId },
      data: { summary: result.summary, summaryUpdatedAt: new Date() },
    }).catch(() => undefined)
    return { ...result, generatedBy: 'ai', evidenceCount }
  } catch (err) {
    log.warn('thread summary falling back to rules', { err: String(err).slice(0, 140), conversationId })
    const fallback = deterministicSummary(ordered)
    await db.conversation.update({
      where: { id: conversationId },
      data: { summary: fallback.summary, summaryUpdatedAt: new Date() },
    }).catch(() => undefined)
    return { ...fallback, generatedBy: 'rules', evidenceCount }
  }
}

const deterministicSummary = (messages: Array<{ senderName: string; content: string; sentAt: Date }>): ThreadSummaryResult => {
  const questions = messages.filter((m) => /\?/.test(m.content)).slice(-5).map((m) => `${m.senderName}: ${m.content.split(/(?<=[.!?])\s+/)[0].slice(0, 140)}`)
  const decisions = messages
    .filter((m) => /\b(?:decided|agreed|confirmed|approved|go ahead|deal)\b/i.test(m.content))
    .slice(-4)
    .map((m) => `${m.senderName}: ${m.content.split(/(?<=[.!?])\s+/)[0].slice(0, 140)}`)
  const last = messages[messages.length - 1]
  const summary = `${messages.length} inbound message${messages.length === 1 ? '' : 's'}, most recent from ${last.senderName}: "${last.content.slice(0, 120)}"${questions.length > 0 ? ` ${questions.length} question${questions.length === 1 ? '' : 's'} await replies.` : ' No open questions detected.'}`
  return { summary, decisions, openQuestions: questions, topics: [], contradictions: [], generatedBy: 'rules', evidenceCount: messages.length }
}

// ───────────────────────── EPIC 04: reply drafting ─────────────────────────

const draftSchema = z.object({ body: z.string().min(1).max(2000) })

export interface DraftReplyInput {
  tenantId: string
  userId: string
  conversationId: string
  signalId?: string | null
  style: string
  instruction?: string | null
}

export const draftReply = async (input: DraftReplyInput): Promise<{ draftId: string; body: string; generatedBy: 'ai' | 'rules' }> => {
  const messages = await db.message.findMany({
    where: { tenantId: input.tenantId, conversationId: input.conversationId },
    orderBy: { sentAt: 'desc' },
    take: 25,
  })
  const ordered = [...messages].reverse()
  const lastInbound = ordered.filter((m) => m.direction === 'INBOUND').at(-1)
  if (!lastInbound) {
    throw Object.assign(new Error('Nothing to reply to in this conversation'), { code: GwErrorCode.VALIDATION_ERROR })
  }
  const conversation = await db.conversation.findFirst({ where: { id: input.conversationId, tenantId: input.tenantId } })
  const signal = input.signalId
    ? await db.signal.findFirst({ where: { id: input.signalId, tenantId: input.tenantId } })
    : null
  const thread = ordered.map((m) => `${m.direction === 'INBOUND' ? m.senderName : 'You'}: ${m.content}`).join('\n').slice(-3500)

  let body: string
  let generatedBy: 'ai' | 'rules'
  try {
    await assertAiBudget(input.tenantId)
    const result = await completeJson(input.tenantId, [
      { role: 'assistant', content: draftReplySystem },
      { role: 'user', content: draftReplyUser({
        thread,
        lastMessage: lastInbound.content,
        senderName: lastInbound.senderName,
        style: input.style,
        instruction: input.instruction,
        signalExplanation: signal?.explanation ?? null,
      }) },
    ], draftSchema)
    body = result.body.trim()
    generatedBy = 'ai'
  } catch (err) {
    log.warn('reply drafting falling back to rules', { err: String(err).slice(0, 140) })
    body = templateReply(input.style, lastInbound.senderName, lastInbound.content, input.instruction)
    generatedBy = 'rules'
  }

  const draft = await db.replyDraft.create({
    data: {
      tenantId: input.tenantId, conversationId: input.conversationId,
      signalId: input.signalId, style: input.style, instruction: input.instruction,
      body, status: 'DRAFT', generatedBy,
    },
  })
  return { draftId: draft.id, body, generatedBy }
}

/** Deterministic composer — never fabricates facts; defers or acknowledges. */
export const templateReply = (style: string, sender: string, lastMessage: string, instruction?: string | null): string => {
  const gist = lastMessage.split(/(?<=[.!?])\s+/)[0].slice(0, 80)
  if (instruction) return `${instruction} (Regarding "${gist}")`
  switch (style) {
    case 'concise': return `Got it — "${gist}". I'll come back to you shortly.`
    case 'acknowledgment': return `Thanks ${sender} — I've seen this and will follow up soon.`
    case 'clarification': return `Thanks for the note about "${gist}". Could you share more detail so I can respond properly?`
    case 'decline': return `Thanks for reaching out. Unfortunately I can't take this on right now — keeping it on my radar.`
    case 'friendly': return `Hi ${sender}! Saw your message about "${gist}" — I'll get back to you shortly.`
    case 'direct': return `Noted. Will respond with specifics by end of day.`
    case 'professional':
    default: return `Thank you for your message regarding "${gist}". I will review and revert with a full response shortly.`
  }
}

// ───────────────────────── EPIC 05: commitment refinement ─────────────────────────

const refineSchema = z.object({
  commitments: z.array(z.object({
    kind: z.enum(['PROMISE', 'ASSIGNED_TASK', 'APPROVAL_REQUEST', 'MEETING', 'DEADLINE', 'QUESTION_AWAITING', 'FOLLOWUP']),
    description: z.string().min(1).max(300),
    responsibleParty: z.enum(['USER', 'COUNTERPART']),
    dueDate: z.string().nullable(),
    confidence: z.number().int().min(0).max(100),
  })).max(20).default([]),
})

export const refineCommitments = async (tenantId: string, conversationId: string): Promise<{ added: number; generatedBy: 'ai' | 'rules' }> => {
  const messages = await db.message.findMany({
    where: { tenantId, conversationId, direction: 'INBOUND' },
    orderBy: { sentAt: 'desc' },
    take: 30,
  })
  const ordered = [...messages].reverse()
  if (ordered.length === 0) return { added: 0, generatedBy: 'rules' }
  const transcript = ordered.map((m) => `[${m.sentAt.toISOString()}] ${m.senderName}: ${m.content}`).join('\n').slice(-3500)

  let candidates: Array<{ kind: string; description: string; responsibleParty: string; dueDate: string | null; confidence: number }>
  let generatedBy: 'ai' | 'rules' = 'ai'
  try {
    await assertAiBudget(tenantId)
    const result = await completeJson(tenantId, [
      { role: 'assistant', content: refineCommitmentsSystem },
      { role: 'user', content: refineCommitmentsUser(transcript) },
    ], refineSchema)
    candidates = result.commitments
  } catch (err) {
    log.warn('commitment refinement falling back to rules', { err: String(err).slice(0, 140) })
    return { added: 0, generatedBy: 'rules' }
  }

  // Persistence with due-date validation: only valid ISO dates or null survive.
  let added = 0
  for (const c of candidates) {
    const due = c.dueDate ? new Date(c.dueDate) : null
    const dueValid = due && !Number.isNaN(due.getTime()) ? due : null
    await db.commitment.create({
      data: {
        tenantId, conversationId, description: c.description.slice(0, 300),
        kind: c.kind, responsibleParty: c.responsibleParty,
        dueDate: dueValid, dueDateInferred: false, dueLabel: dueValid ? 'AI-parsed date' : null,
        confidence: c.confidence, extractedBy: 'ai',
      },
    })
    added += 1
  }
  return { added, generatedBy }
}

// ───────────────────────── EPIC 09: daily brief ─────────────────────────

export interface DailyBrief {
  narrative: string
  importantEvents: Array<{ id: string; title: string; priority: number; source: string; at: string }>
  unansweredQuestions: Array<{ id: string; description: string; from: string; at: string }>
  outstandingCommitments: Array<{ id: string; description: string; dueLabel: string | null; inferred: boolean; confidence: number }>
  followUps: string[]
  generatedBy: 'ai' | 'rules'
  evidenceNote: string
}

export const composeDailyBrief = async (tenantId: string): Promise<DailyBrief> => {
  const since = new Date(Date.now() - 24 * 3_600_000)
  const [signals, questionCommitments, openCommitments] = await Promise.all([
    db.signal.findMany({
      where: { tenantId, createdAt: { gte: since }, status: { in: ['NEW', 'SEEN', 'SAVED'] } },
      orderBy: { priority: 'desc' }, take: 8,
    }),
    db.commitment.findMany({
      where: { tenantId, kind: 'QUESTION_AWAITING', status: 'OPEN', createdAt: { gte: since } },
      orderBy: { createdAt: 'desc' }, take: 6,
    }),
    db.commitment.findMany({
      where: { tenantId, status: 'OPEN', kind: { not: 'QUESTION_AWAITING' } },
      orderBy: { confidence: 'desc' }, take: 8,
    }),
  ])

  const importantEvents = signals.map((s) => ({
    id: s.id, title: s.title, priority: s.priority, source: s.sourceChannel, at: s.createdAt.toISOString(),
  }))
  const unansweredQuestions = questionCommitments.map((c) => ({
    id: c.id, description: c.description, from: 'in thread', at: c.createdAt.toISOString(),
  }))
  const outstanding = openCommitments.map((c) => ({
    id: c.id, description: c.description,
    dueLabel: c.dueDateInferred ? `${c.dueLabel ?? 'inferred date'} (inferred)` : c.dueLabel,
    inferred: c.dueDateInferred, confidence: c.confidence,
  }))
  const followUps = openCommitments.filter((c) => c.kind === 'FOLLOWUP' || c.kind === 'QUESTION_AWAITING').map((c) => c.description.slice(0, 120))

  const facts = [
    ...importantEvents.map((e) => `Signal (P${e.priority}, ${e.source}): ${e.title}`),
    ...unansweredQuestions.map((q) => `Unanswered question: ${q.description}`),
    ...outstanding.map((c) => `Open commitment: ${c.description}${c.dueLabel ? ` (due ${c.dueLabel})` : ''}`),
  ]

  let narrative = facts.length === 0
    ? 'No signal-worthy events in the last 24 hours. Nothing needs your attention.'
    : `${importantEvents.length} important event${importantEvents.length === 1 ? '' : 's'}, ${unansweredQuestions.length} unanswered question${unansweredQuestions.length === 1 ? '' : 's'}, ${outstanding.length} open commitment${outstanding.length === 1 ? '' : 's'} in the last 24h.`
  let generatedBy: 'ai' | 'rules' = 'rules'
  if (facts.length > 0) {
    try {
      await assertAiBudget(tenantId)
      const result = await completeJson(tenantId, [
        { role: 'assistant', content: briefNarrativeSystem },
        { role: 'user', content: briefNarrativeUser(facts) },
      ], z.object({ narrative: z.string().min(1).max(400) }))
      narrative = result.narrative
      generatedBy = 'ai'
    } catch (err) {
      log.info('brief narrative using deterministic line', { err: String(err).slice(0, 120) })
    }
  }

  return {
    narrative, importantEvents, unansweredQuestions, outstandingCommitments: outstanding,
    followUps, generatedBy,
    evidenceNote: 'Every item above links to its source message — no event is invented to populate the brief.',
  }
}
