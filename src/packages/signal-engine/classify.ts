/**
 * Signal engine — deterministic classification (EPIC 01 steps 6–8).
 * Rules are conservative and explainable. The AI layer may refine wording but never
 * escalate urgency beyond what these rules (or explicit source text) support.
 */
import {
  ASSIGNMENT_PATTERNS, APPROVAL_PATTERNS, DEADLINE_PATTERNS, EXPLICIT_REQUEST_PATTERNS,
  MEETING_PATTERNS, NOISE_PATTERNS, PROMISE_PATTERNS, QUESTION_MARKER, URGENT_MARKERS,
  FOLLOWUP_PATTERNS, senderIsImportant,
  type Actionability, type Classification, type Importance, type Urgency,
} from '@/packages/domain'

export interface ClassifyInput {
  content: string
  senderName: string
  importantContacts: string[]
  isDuplicate: boolean
  ageMinutes: number
  conversationUnreadCount: number
}

const matchesAny = (text: string, patterns: RegExp[]): boolean => patterns.some((p) => p.test(text))

export const classify = (input: ClassifyInput): Classification => {
  const text = input.content ?? ''
  const urgentHits = URGENT_MARKERS.filter((m) => text.toLowerCase().includes(m))
  const deadlinePhrase = DEADLINE_PATTERNS.map((p) => text.match(p)?.[0] ?? null).find((v) => v != null) ?? null

  const urgency: Urgency =
    urgentHits.length >= 2 || /\b(urgent|emergency|outage|incident)\b/i.test(text) ? 'CRITICAL'
    : urgentHits.length === 1 || deadlinePhrase != null ? 'HIGH'
    : 'NORMAL'

  const isQuestion = QUESTION_MARKER.test(text)
  const isExplicitRequest = matchesAny(text, EXPLICIT_REQUEST_PATTERNS)
  const isPromise = matchesAny(text, PROMISE_PATTERNS)
  const isAssignment = matchesAny(text, ASSIGNMENT_PATTERNS)
  const isApproval = matchesAny(text, APPROVAL_PATTERNS)
  const isMeeting = matchesAny(text, MEETING_PATTERNS)
  const isFollowup = matchesAny(text, FOLLOWUP_PATTERNS)
  const isNoise = matchesAny(text, NOISE_PATTERNS)
  const senderImportant = senderIsImportant(input.senderName, input.importantContacts)
  const userMentioned = /@(you|team|all|here)|\bplease confirm\b/i.test(text)

  // Importance: driven by sender weight, urgency evidence and request shape — never invented.
  // Critical urgency from the source text is itself evidence, so it lifts importance.
  const importance: Importance =
    isNoise ? 'LOW'
    : urgency === 'CRITICAL' && (isExplicitRequest || isQuestion || senderImportant) ? 'CRITICAL'
    : urgency === 'CRITICAL' || senderImportant || isApproval || (isMeeting && isExplicitRequest) ? 'HIGH'
    : isQuestion || isExplicitRequest || input.conversationUnreadCount >= 5 ? 'NORMAL'
    : 'LOW'

  const actionability: Actionability =
    isQuestion || isAssignment || isApproval || isFollowup ? 'REPLY_REQUESTED'
    : isMeeting || deadlinePhrase != null ? 'DECISION_NEEDED'
    : isExplicitRequest ? 'REPLY_REQUESTED'
    : 'FYI'

  return {
    urgency,
    importance,
    actionability,
    isExplicitRequest,
    hasDeadline: deadlinePhrase != null,
    deadlinePhrase,
    isQuestion,
    senderImportant,
    userMentioned,
    duplicate: input.isDuplicate,
    stale: input.ageMinutes > 240,
  }
}

/** Commitment radar classifier (EPIC 05, deterministic pass). */
export interface CommitmentCandidate {
  kind: 'PROMISE' | 'ASSIGNED_TASK' | 'APPROVAL_REQUEST' | 'MEETING' | 'DEADLINE' | 'QUESTION_AWAITING' | 'FOLLOWUP'
  description: string
  responsibleParty: 'USER' | 'COUNTERPART'
  duePhrase: string | null
  confidence: number
}

export const detectCommitments = (content: string, senderName: string): CommitmentCandidate[] => {
  const text = content.trim()
  if (!text) return []
  const candidates: CommitmentCandidate[] = []
  const deadlinePhrase = DEADLINE_PATTERNS.map((p) => text.match(p)?.[0] ?? null).find((v) => v != null) ?? null

  if (PROMISE_PATTERNS.some((p) => p.test(text))) {
    candidates.push({ kind: 'PROMISE', description: firstSentence(text), responsibleParty: 'USER', duePhrase: deadlinePhrase, confidence: 72 })
  }
  if (ASSIGNMENT_PATTERNS.some((p) => p.test(text))) {
    candidates.push({ kind: 'ASSIGNED_TASK', description: firstSentence(text), responsibleParty: 'USER', duePhrase: deadlinePhrase, confidence: 78 })
  }
  if (APPROVAL_PATTERNS.some((p) => p.test(text))) {
    candidates.push({ kind: 'APPROVAL_REQUEST', description: firstSentence(text), responsibleParty: 'USER', duePhrase: deadlinePhrase, confidence: 80 })
  }
  if (MEETING_PATTERNS.some((p) => p.test(text)) && /\b(?:at|on|tomorrow|today|next)\b/i.test(text)) {
    candidates.push({ kind: 'MEETING', description: firstSentence(text), responsibleParty: 'USER', duePhrase: deadlinePhrase, confidence: 65 })
  }
  if (deadlinePhrase != null && candidates.length === 0) {
    candidates.push({ kind: 'DEADLINE', description: firstSentence(text), responsibleParty: 'USER', duePhrase: deadlinePhrase, confidence: 60 })
  }
  if (QUESTION_MARKER.test(text) && senderName.length > 0) {
    candidates.push({ kind: 'QUESTION_AWAITING', description: firstSentence(text), responsibleParty: 'USER', duePhrase: null, confidence: 58 })
  }
  if (FOLLOWUP_PATTERNS.some((p) => p.test(text))) {
    candidates.push({ kind: 'FOLLOWUP', description: firstSentence(text), responsibleParty: 'USER', duePhrase: deadlinePhrase, confidence: 70 })
  }
  return candidates
}

const firstSentence = (text: string): string => {
  const cut = text.split(/(?<=[.!?])\s+|\n/)[0] ?? text
  return cut.slice(0, 200).trim()
}
