/**
 * Voice intent grammar tests — all 13 supported commands + honest unknowns (EPIC 06).
 */
import { describe, expect, it } from 'vitest'
import { parseIntent, SUPPORTED_COMMANDS } from '@/packages/voice-engine/intents'

describe('parseIntent — full command surface', () => {
  const cases: Array<[string, string]> = [
    ['What matters?', 'what_matters'],
    ['what is important right now', 'what_matters'],
    ['Summarize my messages', 'summarize_messages'],
    ['give me the briefing', 'summarize_messages'],
    ['What needs a reply?', 'what_needs_reply'],
    ['who is waiting on me', 'what_needs_reply'],
    ['Read the latest important message', 'read_latest'],
    ['read the newest one', 'read_latest'],
    ['Summarize this conversation', 'summarize_conversation'],
    ['Draft a reply', 'draft_reply'],
    ['write a reply', 'draft_reply'],
    ['Make it shorter', 'make_shorter'],
    ['shorten that', 'make_shorter'],
    ['Change the tone to professional', 'change_tone'],
    ['make it more friendly', 'change_tone'],
    ['Save this', 'save_this'],
    ['Remind me later', 'remind_later'],
    ['remind me tomorrow morning', 'remind_later'],
    ['Mark as important', 'mark_important'],
    ['mark this important', 'mark_important'],
    ['Send this reply', 'send_reply'],
    ['yes, send', 'send_reply'],
    ['Cancel', 'cancel'],
    ['never mind', 'cancel'],
  ]

  it.each(cases)('"%s" → %s', (utterance, expected) => {
    expect(parseIntent(utterance).intent).toBe(expected)
  })

  it('extracts tone slots', () => {
    expect(parseIntent('change the tone to friendly').slots.tone).toBe('friendly')
    expect(parseIntent('make it more direct').slots.tone).toBe('direct')
    expect(parseIntent('change the tone to conciser').slots.tone).toBe('concise')
  })

  it('reports unknown utterances honestly instead of guessing', () => {
    const parsed = parseIntent('order me a pizza with extra cheese')
    expect(parsed.intent).toBe('unknown')
  })

  it('handles empty and punctuation noise', () => {
    expect(parseIntent('').intent).toBe('unknown')
    expect(parseIntent('   ').intent).toBe('unknown')
    expect(parseIntent('What matters?!').intent).toBe('what_matters')
  })

  it('declares exactly the 13 spec commands', () => {
    const intents = new Set(SUPPORTED_COMMANDS.map((c) => c.intent))
    expect(intents.size).toBe(13)
    expect(intents.has('cancel')).toBe(true)
    expect(intents.has('send_reply')).toBe(true)
  })
})
