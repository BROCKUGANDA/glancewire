/**
 * G2 state machine tests — the canonical interaction contract (spec §9).
 */
import { describe, expect, it } from 'vitest'
import {
  initialG2Context, reduceG2, renderG2Frame,
  type G2Context, type G2Event, type G2SignalItem,
} from '@/packages/domain/g2-state-machine'

const signal = (id: string, priority: number, urgency: G2SignalItem['urgency'] = 'HIGH'): G2SignalItem => ({
  id, sender: `Sender ${id}`, title: `Signal ${id}`, priority, urgency, conversationId: `conv-${id}`,
})

const feed = (signals: G2SignalItem[]): G2Event => ({ kind: 'signals_updated', signals })

describe('reducer — boot and idle', () => {
  it('boots into idle', () => {
    let c = initialG2Context()
    c = reduceG2(c, { kind: 'boot_done' })
    expect(c.state).toBe('idle')
  })

  it('signal arrival elevates idle → signalCount (arrival pulse contract)', () => {
    let c = initialG2Context()
    c = reduceG2(c, { kind: 'boot_done' })
    c = reduceG2(c, feed([signal('a', 60)]))
    expect(c.state).toBe('signalCount')
    const frame = renderG2Frame(c)
    expect(frame.pulse).toBe('arrival')
    expect(frame.lines[0].text).toContain('1 signal')
  })

  it('keeps the wearer in detail when new signals arrive mid-reading', () => {
    let c = initialG2Context()
    c = reduceG2(c, { kind: 'boot_done' })
    c = reduceG2(c, feed([signal('a', 60), signal('b', 50)]))
    c = reduceG2(c, { kind: 'gesture', gesture: 'single_press' })
    expect(c.state).toBe('signalDetail')
    c = reduceG2(c, feed([signal('c', 90)]))
    expect(c.state).toBe('signalDetail') // no jarring transition
    expect(c.signals[0].id).toBe('c') // sorted by priority
  })
})

describe('reducer — navigation', () => {
  const start = (): G2Context => {
    let c = initialG2Context()
    c = reduceG2(c, { kind: 'boot_done' })
    c = reduceG2(c, feed([signal('a', 80), signal('b', 60), signal('c', 40)]))
    c = reduceG2(c, { kind: 'gesture', gesture: 'single_press' })
    return c
  }

  it('swipe down advances, swipe up returns, cursor clamps', () => {
    let c = start()
    expect(c.cursor).toBe(0)
    c = reduceG2(c, { kind: 'gesture', gesture: 'swipe_down' })
    expect(c.cursor).toBe(1)
    c = reduceG2(c, { kind: 'gesture', gesture: 'swipe_down' })
    c = reduceG2(c, { kind: 'gesture', gesture: 'swipe_down' })
    expect(c.cursor).toBe(2) // clamped at last
    c = reduceG2(c, { kind: 'gesture', gesture: 'swipe_up' })
    expect(c.cursor).toBe(1)
  })

  it('single press opens thread summary (processing state)', () => {
    let c = start()
    c = reduceG2(c, { kind: 'gesture', gesture: 'single_press' })
    expect(c.state).toBe('threadSummary')
    c = reduceG2(c, { kind: 'summary_ready', conversationId: 'conv-a', lines: [{ text: 'Summary line', size: 'md' }] })
    expect(c.state).toBe('threadSummary')
    expect(c.summary?.lines.map((l) => l.text)).toEqual(['Summary line'])
    c = reduceG2(c, { kind: 'gesture', gesture: 'single_press' })
    expect(c.state).toBe('signalDetail') // back
  })
})

describe('reducer — reply and confirmation', () => {
  it('draft ready → reply preview → approved action → single press arms confirmation', () => {
    let c = initialG2Context()
    c = reduceG2(c, feed([signal('a', 80)]))
    c = reduceG2(c, { kind: 'draft_ready', draft: { replyDraftId: 'd1', body: 'Hello!', destination: 'telegram:123' } })
    expect(c.state).toBe('replyPreview')
    // A draft alone cannot be confirmed; approval must create an action request.
    c = reduceG2(c, { kind: 'gesture', gesture: 'single_press' })
    expect(c.state).toBe('replyPreview')
    expect(c.toast?.kind).toBe('info')
    c = reduceG2(c, { kind: 'action_requested', actionId: 'a1', destination: 'telegram:123', snippet: 'Hello!', expiresAt: Date.now() + 15_000 })
    c = reduceG2(c, { kind: 'gesture', gesture: 'swipe_up' })
    c = reduceG2(c, { kind: 'draft_ready', draft: { replyDraftId: 'd1', body: 'Hello!', destination: 'telegram:123' } })
    expect(c.pendingAction).toBeNull()
    c = reduceG2(c, { kind: 'action_requested', actionId: 'a1', destination: 'telegram:123', snippet: 'Hello!', expiresAt: Date.now() + 15_000 })
    c = reduceG2(c, { kind: 'gesture', gesture: 'single_press' })
    expect(c.state).toBe('actionConfirm')
    expect(c.pendingAction?.destination).toBe('telegram:123')
  })

  it('confirmation expires after TTL event', () => {
    let c = initialG2Context()
    c = reduceG2(c, { kind: 'action_requested', actionId: 'a1', destination: 'telegram:1', snippet: 'hi', expiresAt: Date.now() + 15_000 })
    c = reduceG2(c, { kind: 'timeout', scope: 'confirm' })
    expect(c.state).toBe('error')
    expect(c.error?.code).toBe('CONFIRMATION_EXPIRED')
    expect(c.pendingAction).toBeNull()
  })

  it('double press cancels confirmation', () => {
    let c = initialG2Context()
    c = reduceG2(c, { kind: 'action_requested', actionId: 'a1', destination: 'telegram:1', snippet: 'hi', expiresAt: Date.now() + 15_000 })
    c = reduceG2(c, { kind: 'gesture', gesture: 'double_press' })
    expect(c.pendingAction).toBeNull()
    expect(c.state).not.toBe('actionConfirm')
  })

  it('execution success and failure render distinct feedback', () => {
    let c = initialG2Context()
    c = reduceG2(c, { kind: 'action_executed', ok: true, message: 'Reply sent' })
    expect(c.state).toBe('actionDone')
    expect(renderG2Frame(c).pulse).toBe('success')
    c = reduceG2(c, { kind: 'action_executed', ok: false, message: 'Delivery failed' })
    expect(c.state).toBe('actionFailed')
    expect(renderG2Frame(c).pulse).toBe('failure')
  })
})

describe('reducer — voice', () => {
  it('long press opens voice only when enabled and online', () => {
    let c = initialG2Context()
    c = reduceG2(c, { kind: 'boot_done' })
    c = reduceG2(c, { kind: 'gesture', gesture: 'long_press' })
    expect(c.state).toBe('voiceListening')
    expect(c.voice?.mode).toBe('command')
  })

  it('refuses voice when the profile disables it (no state change)', () => {
    let c = initialG2Context({ voiceEnabled: false })
    c = reduceG2(c, { kind: 'boot_done' })
    c = reduceG2(c, { kind: 'gesture', gesture: 'long_press' })
    expect(c.state).toBe('idle')
    expect(c.toast?.kind).toBe('failure')
  })

  it('swipe cancels listening and returns to the origin', () => {
    let c = initialG2Context()
    c = reduceG2(c, { kind: 'boot_done' })
    c = reduceG2(c, feed([signal('a', 80)]))
    c = reduceG2(c, { kind: 'gesture', gesture: 'long_press' })
    expect(c.state).toBe('voiceListening')
    c = reduceG2(c, { kind: 'gesture', gesture: 'swipe_up' })
    expect(c.state).toBe('signalCount') // back to origin
    expect(c.voice).toBeNull()
  })

  it('voice failure lands in error recovery with ASR code', () => {
    let c = initialG2Context()
    c = reduceG2(c, { kind: 'voice_started', mode: 'command' })
    c = reduceG2(c, { kind: 'voice_failed', reason: 'Could not hear you' })
    expect(c.state).toBe('error')
    expect(c.error?.code).toBe('ASR_FAILED')
  })
})

describe('reducer — connectivity', () => {
  it('offline interrupts voice and shows offline state', () => {
    let c = initialG2Context()
    c = reduceG2(c, { kind: 'voice_started', mode: 'command' })
    c = reduceG2(c, { kind: 'connectivity', online: false })
    expect(c.state).toBe('offline')
    expect(c.voice).toBeNull()
    expect(renderG2Frame(c).pulse).toBe('offline')
  })

  it('reconnect returns to the feed', () => {
    let c = initialG2Context()
    c = reduceG2(c, { kind: 'connectivity', online: false })
    c = reduceG2(c, { kind: 'connectivity', online: true })
    expect(c.state).toBe('idle')
  })
})

describe('frame rendering contract', () => {
  it('never exceeds the display-friendly line count and always has a footer', () => {
    const frame = renderG2Frame(initialG2Context({ state: 'signalDetail', signals: [signal('a', 90)] }))
    expect(frame.lines.length).toBeLessThanOrEqual(4)
    expect(frame.footer).toBeTruthy()
    for (const line of frame.lines) expect(line.text.length).toBeLessThanOrEqual(48)
  })
})
