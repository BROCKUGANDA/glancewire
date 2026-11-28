/**
 * GLANCEWIRE — domain types and deterministic constants.
 * Pure module: no server, DB or SDK imports. Shared by backend, companion and G2 clients.
 */

export type Urgency = 'CRITICAL' | 'HIGH' | 'NORMAL' | 'LOW'
export type Importance = 'CRITICAL' | 'HIGH' | 'NORMAL' | 'LOW'
export type Actionability = 'REPLY_REQUESTED' | 'DECISION_NEEDED' | 'FYI' | 'NO_ACTION'
export type SourceChannel = 'TELEGRAM' | 'SIMULATOR'
export type SignalStatus = 'NEW' | 'SEEN' | 'SAVED' | 'DISMISSED' | 'ACTED' | 'EXPIRED'

export const DEFAULT_WEIGHTS = {
  urgency: 30,
  senderImportance: 15,
  userRelevance: 15,
  explicitRequest: 15,
  deadlineProximity: 15,
  conversationImportance: 10,
  duplicatePenalty: 20,
  stalePenalty: 10,
} as const

export type WeightKey = keyof typeof DEFAULT_WEIGHTS

/** Raw contribution map before normalization to 0–100. */
export interface ScoreContribution {
  key: WeightKey
  label: string
  raw: number
}

export interface Classification {
  urgency: Urgency
  importance: Importance
  actionability: Actionability
  isExplicitRequest: boolean
  hasDeadline: boolean
  deadlinePhrase: string | null
  isQuestion: boolean
  senderImportant: boolean
  userMentioned: boolean
  duplicate: boolean
  stale: boolean
}

// ───────────────────────── Deterministic lexicons ─────────────────────────
// Deliberately conservative: these drive safety-relevant gating (delivery thresholds,
// suggested actions). The AI layer may refine wording, never escalate urgency on its own.

export const URGENT_MARKERS = [
  'urgent', 'asap', 'immediately', 'emergency', 'right now', 'time-sensitive',
  'critical', 'down', 'outage', 'incident', 'blocked', 'blocker',
]
export const DEADLINE_PATTERNS = [
  /\bby (?:tomorrow|tonight|today|monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tue|wed|thu|fri|sat|sun)\b/i,
  /\bbefore (?:tomorrow|the (?:weekend|meeting|call)|end of (?:day|week|month))\b/i,
  /\b(?:due|deadline|no later than|at the latest)\b.*\b(?:today|tomorrow|tonight|monday|tuesday|wednesday|thursday|friday|next week|eod)\b/i,
  /\beod\b/i, /\bend of day\b/i, /\bwithin (?:an|one|two|\d+) hours?\b/i,
  /\b\d{1,2}(?::\d{2})?\s?(?:am|pm)\b/i,
]
export const EXPLICIT_REQUEST_PATTERNS = [
  /\b(?:please|kindly|could you|can you|would you)\b/i,
  /\b(?:need|requires?|expecting)\s+(?:you|this|it)\b/i,
  /\b(?:let me know|get back to me|reply|respond|rsvp|confirm|approve|review|sign)\b/i,
  /\baction required\b/i, /\bwaiting (?:on|for) (?:you|your)\b/i,
]
export const QUESTION_MARKER = /\?|^(?:who|what|when|where|why|how|which|can|could|would|do|does|did|is|are|will|should)\b/i
export const PROMISE_PATTERNS = [
  /\bI(?:'ll| will| shall)\s+\w+/i,
  /\bwe(?:'ll| will)\s+\w+/i,
  /\bI(?:'m| am) going to\s+\w+/i,
  /\bleave it (?:with|to) me\b/i,
  /\bconsider it done\b/i,
]
export const ASSIGNMENT_PATTERNS = [
  /\b(?:could|can|would)\s+you\s+(?:please\s+)?(?:review|check|handle|prepare|send|draft|fix|look into|update|ship)\b/i,
  /\b(?:assigned to|owner:|owner is)\b/i,
  /\byou(?:'re| are) (?:on|responsible for)\b/i,
]
export const APPROVAL_PATTERNS = [
  /\b(?:awaiting|needs?|waiting for)\s+(?:your|the)\s+(?:approval|sign-?off|confirmation|go-?ahead|ok|signatures?)\b/i,
  /\b(?:please approve|please confirm|need your (?:approval|ok|sign-?off))\b/i,
]
export const MEETING_PATTERNS = [
  /\b(?:meeting|call|standup|sync|1:1|one-?on-?one|demo|interview)\b/i,
  /\b(?:calendar|invite|zoom|meet|teams)\b/i,
  /\b(?:reschedul|postpon|moved? to)\w*\b/i,
]
export const FOLLOWUP_PATTERNS = [
  /\b(?:following up|follow up|circling back|bumping this|gentle reminder|just a reminder)\b/i,
]
export const DECLINE_MARKERS = ['no', 'not able', "can't", 'cannot', 'unavailable', 'decline', 'pass']
export const NOISE_PATTERNS = [
  /\b(?:newsletter|digest|unsubscribe|subscription|promo|discount|deal of|limited offer)\b/i,
  /\b(?:auto-?notification|weekly report|your weekly|monthly summary)\b/i,
]

export const senderIsImportant = (sender: string, importantContacts: string[]): boolean => {
  const s = sender.toLowerCase()
  return importantContacts.some((c) => {
    const k = c.toLowerCase().trim()
    if (k.length === 0) return false
    // Exact, substring, or first-token match (e.g. "Alice" matches "Alice Chen").
    const firstToken = k.split(/\s+/)[0]
    return s === k || s.includes(k) || (firstToken.length > 1 && s.includes(firstToken))
  })
}

export const daysUntil = (due: Date, now: Date = new Date()): number =>
  Math.max(0, Math.floor((due.getTime() - now.getTime()) / 86_400_000))
