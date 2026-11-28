/**
 * Signal engine tests — deterministic classification and weighted scoring (EPIC 01/02).
 */
import { describe, expect, it } from 'vitest'
import { classify, detectCommitments } from '@/packages/signal-engine/classify'
import { explainScore, scoreSignal } from '@/packages/signal-engine/score'
import { DEFAULT_WEIGHTS } from '@/packages/domain'

const baseInput = {
  senderName: 'Random Person',
  importantContacts: ['Alice'],
  isDuplicate: false,
  ageMinutes: 5,
  conversationUnreadCount: 1,
}

describe('classify', () => {
  it('flags critical urgency for emergency language', () => {
    const c = classify({ ...baseInput, content: 'This is an EMERGENCY, the server is down, we need help immediately' })
    expect(c.urgency).toBe('CRITICAL')
    expect(c.importance === 'CRITICAL' || c.importance === 'HIGH').toBe(true)
  })

  it('detects explicit requests and questions', () => {
    const c = classify({ ...baseInput, content: 'Could you review the report before tomorrow? We need your sign-off.' })
    expect(c.isExplicitRequest).toBe(true)
    expect(c.isQuestion || c.actionability === 'REPLY_REQUESTED' || c.actionability === 'DECISION_NEEDED').toBe(true)
    expect(c.hasDeadline).toBe(true)
    expect(c.deadlinePhrase).toBeTruthy()
  })

  it('treats newsletters as low importance noise', () => {
    const c = classify({ ...baseInput, content: 'Your weekly digest — 12 new posts. Unsubscribe anytime. Limited offer inside!' })
    expect(c.importance).toBe('LOW')
    expect(c.urgency).toBe('NORMAL')
  })

  it('does not invent urgency for neutral FYI messages', () => {
    const c = classify({ ...baseInput, content: 'FYI, the office will be closed on Friday for maintenance.' })
    expect(c.urgency).toBe('NORMAL')
    expect(c.importance).not.toBe('CRITICAL')
  })

  it('marks stale content older than 4h', () => {
    const c = classify({ ...baseInput, content: 'Quick note about lunch', ageMinutes: 300 })
    expect(c.stale).toBe(true)
  })

  it('honors important contacts via substring match', () => {
    const c = classify({ ...baseInput, content: 'Checking in about the launch', senderName: 'Alice Chen' })
    expect(c.senderImportant).toBe(true)
  })

  it('does not match arbitrary senders as important', () => {
    const c = classify({ ...baseInput, content: 'Checking in about the launch', senderName: 'Sketchy_666' })
    expect(c.senderImportant).toBe(false)
  })
})

describe('scoreSignal', () => {
  const score = (content: string, overrides?: Partial<Parameters<typeof classify>[0]>) => {
    const cls = classify({ ...baseInput, content, ...overrides })
    return scoreSignal({
      classification: cls,
      userRelevanceEstimate: cls.userMentioned ? 90 : 35,
      conversationImportanceEstimate: 30,
      deadlineInHours: cls.hasDeadline ? 20 : null,
    })
  }

  it('produces 0–100 normalized priorities', () => {
    for (const content of ['hello there', 'URGENT incident: production is down, action required now', 'newsletter digest unsubscribe']) {
      const { priority } = score(content)
      expect(priority).toBeGreaterThanOrEqual(0)
      expect(priority).toBeLessThanOrEqual(100)
    }
  })

  it('ranks an urgent explicit request above noise', () => {
    const urgent = score('URGENT: production is down — please respond immediately, action required')
    const noise = score('Your weekly newsletter digest — unsubscribe anytime')
    expect(urgent.priority).toBeGreaterThan(noise.priority)
  })

  it('applies the duplicate penalty', () => {
    const c = classify({ ...baseInput, content: 'Please review this by Friday', isDuplicate: true })
    const result = scoreSignal({
      classification: c,
      userRelevanceEstimate: 50,
      conversationImportanceEstimate: 30,
      deadlineInHours: 48,
    })
    expect(result.contributions.find((x) => x.key === 'duplicatePenalty')?.raw).toBe(-DEFAULT_WEIGHTS.duplicatePenalty)
  })

  it('supports custom weights (configurable model)', () => {
    const cls = classify({ ...baseInput, content: 'Please approve this by tomorrow' })
    const defaultScore = scoreSignal({ classification: cls, userRelevanceEstimate: 50, conversationImportanceEstimate: 30, deadlineInHours: 20 })
    const custom = scoreSignal({ classification: cls, userRelevanceEstimate: 50, conversationImportanceEstimate: 30, deadlineInHours: 20, weights: { explicitRequest: 40, urgency: 10 } })
    expect(custom.priority).not.toBe(defaultScore.priority)
  })

  it('explains the score with top contributions', () => {
    const result = score('URGENT incident — could you respond immediately?')
    const explanation = explainScore(result)
    expect(explanation).toContain('Urgency')
  })
})

describe('detectCommitments (deterministic radar)', () => {
  it('detects a promise by the wearer', () => {
    const [c] = detectCommitments("I'll send the press kit by Friday", 'Alice')
    expect(c.kind).toBe('PROMISE')
    expect(c.duePhrase).toBeTruthy()
    expect(c.confidence).toBeGreaterThanOrEqual(50)
  })

  it('detects assigned tasks', () => {
    const [c] = detectCommitments('Could you review the regression report before the weekend?', 'Ravi')
    expect(c.kind).toBe('ASSIGNED_TASK')
  })

  it('detects approval requests', () => {
    const [c] = detectCommitments('Waiting for your approval on the rollback plan', 'Ravi')
    expect(c.kind).toBe('APPROVAL_REQUEST')
  })

  it('returns nothing for pure noise', () => {
    expect(detectCommitments('lol 😄', 'Someone')).toHaveLength(0)
  })
})
