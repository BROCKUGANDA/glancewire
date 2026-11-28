/**
 * Signal engine — configurable weighted priority scoring (EPIC 02).
 * Contributions are returned for explainability ("reason for prioritization").
 * Final score normalized to 0–100. Deterministic; weights are user-configurable.
 */
import { DEFAULT_WEIGHTS, type Classification, type ScoreContribution, type WeightKey } from '@/packages/domain'

export type Weights = Record<WeightKey, number>

export interface ScoreInput {
  classification: Classification
  weights?: Partial<Weights>
  /** 0–100 user-relevance estimate (mentions of user's projects/teams are +relevance). */
  userRelevanceEstimate: number
  /** 0–100 conversation importance (unanswered questions, recent activity). */
  conversationImportanceEstimate: number
  /** Explicit deadline date, if any — drives deadline proximity. */
  deadlineInHours: number | null
}

export interface ScoreResult {
  priority: number // 0–100
  contributions: ScoreContribution[]
}

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v))

export const scoreSignal = (input: ScoreInput): ScoreResult => {
  const w: Weights = { ...DEFAULT_WEIGHTS, ...(input.weights ?? {}) }
  const c = input.classification
  const contributions: ScoreContribution[] = []

  // Urgency contribution scales with classified urgency.
  const urgencyValue = c.urgency === 'CRITICAL' ? 1 : c.urgency === 'HIGH' ? 0.7 : c.urgency === 'NORMAL' ? 0.35 : 0.1
  contributions.push({ key: 'urgency', label: `Urgency (${c.urgency.toLowerCase()})`, raw: round2(w.urgency * urgencyValue) })

  const senderValue = c.senderImportant ? 1 : 0.3
  contributions.push({ key: 'senderImportance', label: c.senderImportant ? 'Important sender' : 'Sender weight', raw: round2(w.senderImportance * senderValue) })

  contributions.push({ key: 'userRelevance', label: c.userMentioned ? 'Directly relevant to you' : 'General relevance', raw: round2(w.userRelevance * (c.userMentioned ? 1 : clamp(input.userRelevanceEstimate / 100, 0.1, 0.8))) })

  contributions.push({ key: 'explicitRequest', label: c.isExplicitRequest ? 'Explicit request detected' : 'No explicit request', raw: round2(w.explicitRequest * (c.isExplicitRequest ? 1 : 0)) })

  // Deadline proximity: full weight ≤ 6h, decaying to zero at 72h.
  let deadlineValue = 0
  if (c.hasDeadline && input.deadlineInHours != null) {
    deadlineValue = input.deadlineInHours <= 0 ? 1 : clamp(1 - input.deadlineInHours / 72, 0.15, 1)
  } else if (c.hasDeadline) {
    deadlineValue = 0.5 // phrase present but no parsable date — honest partial credit
  }
  contributions.push({ key: 'deadlineProximity', label: c.hasDeadline ? (c.deadlinePhrase ? `Deadline: ${c.deadlinePhrase}` : 'Deadline mentioned') : 'No deadline', raw: round2(w.deadlineProximity * deadlineValue) })

  contributions.push({ key: 'conversationImportance', label: 'Conversation weight', raw: round2(w.conversationImportance * clamp(input.conversationImportanceEstimate / 100, 0.1, 1)) })

  if (c.duplicate) contributions.push({ key: 'duplicatePenalty', label: 'Duplicate content', raw: -w.duplicatePenalty })
  if (c.stale) contributions.push({ key: 'stalePenalty', label: 'Older than 4h', raw: -w.stalePenalty })

  const raw = contributions.reduce((sum, x) => sum + x.raw, 0)
  // Normalize: raw range is roughly [-30, +100] → map through sigmoid-ish squash to 0–100.
  const priority = Math.round(clamp(raw <= 0 ? 0 : (raw / 100) * 100, 0, 100))
  return { priority, contributions }
}

const round2 = (v: number): number => Math.round(v * 100) / 100

/** Explainable one-line reason assembled from the top contributions. */
export const explainScore = (result: ScoreResult): string => {
  const ranked = [...result.contributions].sort((a, b) => Math.abs(b.raw) - Math.abs(a.raw)).slice(0, 3)
  return ranked.map((r) => `${r.label} (${r.raw >= 0 ? '+' : ''}${r.raw})`).join(', ')
}
