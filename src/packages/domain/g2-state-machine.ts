/**
 * GLANCEWIRE — G2 display state machine (CANONICAL interaction contract).
 *
 * Pure, dependency-free reducer shared by:
 *   - apps/g2-app (Even Realities G2 client — display-container API)
 *   - companion G2 simulator (576×288 canvas)
 *
 * Touch mapping (verify against installed SDK + firmware before hardware release):
 *   single press            → select / primary confirm
 *   double press            → context-sensitive secondary action
 *   swipe up / down         → navigate
 *   long press              → open contextual action (voice / draft)
 *   long press release      → complete or cancel per the state's contract below
 *
 * Rendering contract: the reducer emits a `G2Frame` (text lines + emphasis). Pixel
 * rendering is per-surface; the G2 hardware renders monochrome only — colors never
 * reach the device frame model.
 */

import type { Urgency } from './index'

export const G2_DISPLAY = { width: 576, height: 288 } as const

export type G2StateName =
  | 'startup' | 'idle' | 'signalCount' | 'signalDetail' | 'threadSummary'
  | 'replyPreview' | 'voiceListening' | 'voiceProcessing' | 'actionConfirm'
  | 'actionDone' | 'actionFailed' | 'error' | 'offline' | 'help' | 'shutdown'

export type G2GestureType =
  | 'single_press' | 'double_press' | 'swipe_up' | 'swipe_down'
  | 'long_press' | 'long_press_release'

export interface G2SignalItem {
  id: string
  sender: string
  title: string
  priority: number
  urgency: Urgency
  conversationId: string | null
}

export interface G2DraftItem {
  replyDraftId: string
  body: string
  destination: string
}

export interface G2Context {
  state: G2StateName
  signals: G2SignalItem[] // sorted by priority desc
  cursor: number // index into signals for signalDetail
  focusProfile: string
  voiceEnabled: boolean
  draft: G2DraftItem | null
  summary: { conversationId: string; lines: G2Line[] } | null
  voice: { mode: 'command' | 'reply_edit'; startedAt: number } | null
  processing: { what: string; startedAt: number } | null
  pendingAction: { actionId: string; destination: string; snippet: string; expiresAt: number } | null
  toast: { text: string; kind: 'success' | 'failure' | 'info' } | null
  error: { code: string; hint: string } | null
  online: boolean
  lastGestureHint: string | null
  returnTo: G2StateName | null // where voice/error flows return to
}

export type G2Event =
  | { kind: 'gesture'; gesture: G2GestureType }
  | { kind: 'signals_updated'; signals: G2SignalItem[] }
  | { kind: 'summary_ready'; conversationId: string; lines: G2Line[] }
  | { kind: 'draft_ready'; draft: G2DraftItem }
  | { kind: 'voice_started'; mode: 'command' | 'reply_edit' }
  | { kind: 'voice_transcript'; transcript: string }
  | { kind: 'voice_failed'; reason: string }
  | { kind: 'action_requested'; actionId: string; destination: string; snippet: string; expiresAt: number }
  | { kind: 'action_executed'; ok: boolean; message: string }
  | { kind: 'connectivity'; online: boolean }
  | { kind: 'timeout'; scope: 'confirm' | 'processing' }
  | { kind: 'toast'; text: string; level: 'success' | 'failure' | 'info' }
  | { kind: 'error'; code: string; hint: string }
  | { kind: 'boot_done' }
  | { kind: 'shutdown' }

export interface G2Line {
  text: string
  size: 'xl' | 'lg' | 'md' | 'sm'
  emphasis?: boolean
}

export interface G2Frame {
  state: G2StateName
  lines: G2Line[]
  footer: string
  pulse: 'none' | 'arrival' | 'listening' | 'processing' | 'success' | 'failure' | 'offline'
}

// ───────────────────────── helpers ─────────────────────────

const clampCursor = (c: G2Context, idx: number): number =>
  Math.max(0, Math.min(idx, Math.max(0, c.signals.length - 1)))

const backTarget = (c: G2Context): G2StateName => {
  if (c.returnTo) return c.returnTo
  return c.signals.length > 0 ? 'signalCount' : 'idle'
}

const sortSignals = (signals: G2SignalItem[]): G2SignalItem[] =>
  [...signals].sort((a, b) => b.priority - a.priority)

const urgencyBadge = (u: Urgency): string =>
  u === 'CRITICAL' ? '!!!' : u === 'HIGH' ? '!!' : u === 'NORMAL' ? '!' : '-'

// ───────────────────────── reducer ─────────────────────────

export const initialG2Context = (opts?: Partial<G2Context>): G2Context => ({
  state: 'startup',
  signals: [],
  cursor: 0,
  focusProfile: 'DEEP_WORK',
  voiceEnabled: true,
  draft: null,
  summary: null,
  voice: null,
  processing: null,
  pendingAction: null,
  toast: null,
  error: null,
  online: true,
  lastGestureHint: null,
  returnTo: null,
  ...opts,
})

export const reduceG2 = (c: G2Context, e: G2Event): G2Context => {
  switch (e.kind) {
    case 'boot_done':
      return { ...c, state: c.online ? 'idle' : 'offline', error: null }
    case 'signals_updated':
      // Arrival pulse only elevates state when idle or already listing signals.
      const next: G2Context = { ...c, signals: sortSignals(e.signals) }
      if (c.state === 'idle' && e.signals.length > 0) next.state = 'signalCount'
      if (c.state === 'signalCount' && e.signals.length === 0) next.state = 'idle'
      next.cursor = clampCursor(next, c.cursor)
      return next
    case 'connectivity':
      if (e.online) {
        return { ...c, online: true, state: c.state === 'offline' ? backTarget(c) : c.state, error: null }
      }
      // Connectivity loss interrupts voice and confirmation flows immediately.
      return { ...c, online: false, voice: null, processing: null, state: 'offline', returnTo: null }
    case 'voice_started':
      if (!c.voiceEnabled || !c.online) {
        return { ...c, toast: { text: !c.online ? 'Offline — voice unavailable' : 'Voice disabled by profile', kind: 'failure' } }
      }
      return { ...c, voice: { mode: e.mode, startedAt: Date.now() }, state: 'voiceListening', returnTo: c.state === 'replyPreview' ? 'replyPreview' : backTarget(c) }
    case 'voice_transcript':
      return { ...c, voice: null, processing: { what: e.transcript, startedAt: Date.now() }, state: 'voiceProcessing' }
    case 'voice_failed':
      return { ...c, voice: null, state: 'error', error: { code: 'ASR_FAILED', hint: e.reason }, returnTo: c.returnTo }
    case 'summary_ready':
      return { ...c, summary: { conversationId: e.conversationId, lines: e.lines }, processing: null, state: c.state === 'voiceProcessing' ? 'threadSummary' : c.state === 'threadSummary' ? 'threadSummary' : c.state }
    case 'draft_ready':
      return { ...c, draft: e.draft, pendingAction: null, processing: null, state: 'replyPreview', returnTo: null }
    case 'action_requested':
      return { ...c, pendingAction: { actionId: e.actionId, destination: e.destination, snippet: e.snippet, expiresAt: e.expiresAt }, state: 'actionConfirm' }
    case 'action_executed':
      return { ...c, pendingAction: null, state: e.ok ? 'actionDone' : 'actionFailed', toast: { text: e.message, kind: e.ok ? 'success' : 'failure' } }
    case 'timeout':
      if (e.scope === 'confirm') {
        return { ...c, pendingAction: null, state: 'error', error: { code: 'CONFIRMATION_EXPIRED', hint: 'Confirm within 15s — open Reply Studio to retry.' }, returnTo: null }
      }
      return { ...c, processing: null, state: 'error', error: { code: 'AI_TIMEOUT', hint: 'Retry from the signal.' }, returnTo: c.returnTo }
    case 'toast':
      return { ...c, toast: { text: e.text, kind: e.level } }
    case 'error':
      return { ...c, state: 'error', error: { code: e.code, hint: e.hint } }
    case 'shutdown':
      return { ...c, state: 'shutdown' }
    case 'gesture':
      return reduceGesture(c, e.gesture)
  }
}

const reduceGesture = (c: G2Context, g: G2GestureType): G2Context => {
  const hint = (t: string): G2Context => ({ ...c, lastGestureHint: t })
  switch (c.state) {
    // ── idle / count ─────────────────────────────
    case 'idle':
      if (g === 'long_press') return reduceG2(c, { kind: 'voice_started', mode: 'command' })
      if (g === 'swipe_down') return c.signals.length > 0 ? { ...c, state: 'signalCount' } : hint('no signals')
      if (g === 'long_press_release') return hint('release-idle')
      return hint('idle')
    case 'signalCount':
      if (g === 'swipe_down' || g === 'single_press') {
        if (c.signals.length === 0) return { ...c, state: 'idle' }
        return { ...c, state: 'signalDetail', cursor: 0 }
      }
      if (g === 'swipe_up') return { ...c, state: 'help' }
      if (g === 'long_press') return reduceG2(c, { kind: 'voice_started', mode: 'command' })
      return hint('count')
    // ── detail & summary ─────────────────────────
    case 'signalDetail':
      if (g === 'swipe_down') return { ...c, cursor: clampCursor(c, c.cursor + 1) }
      if (g === 'swipe_up') return c.cursor > 0 ? { ...c, cursor: c.cursor - 1 } : { ...c, state: 'signalCount' }
      if (g === 'single_press') return { ...c, state: 'threadSummary', processing: { what: 'summary', startedAt: Date.now() } }
      if (g === 'double_press') return hint('saved') // secondary: save for later (host app mirrors to API)
      if (g === 'long_press') return hint('LP-draft')
      if (g === 'long_press_release') return hint('draft-requested') // host requests a reply draft
      return hint('detail')
    case 'threadSummary':
      if (g === 'swipe_up' || g === 'single_press') return { ...c, state: 'signalDetail' }
      if (g === 'long_press') return hint('LP-summary')
      if (g === 'long_press_release') return hint('draft-requested')
      return hint('summary')
    // ── reply flow ───────────────────────────────
    case 'replyPreview':
      if (g === 'single_press') {
        if (!c.draft) return hint('no draft')
        if (!c.pendingAction) {
          return { ...c, toast: { text: 'Approve the draft from the companion first', kind: 'info' } }
        }
        return { ...c, state: 'actionConfirm' }
      }
      if (g === 'double_press') return hint('regenerate') // host requests another version
      if (g === 'long_press') return hint('LP-edit')
      if (g === 'long_press_release') return hint('voice-edit-requested')
      if (g === 'swipe_up') return { ...c, state: backTarget(c), draft: null }
      return hint('reply')
    case 'actionConfirm':
      if (g === 'single_press') return hint('confirm-sent') // host confirms the action
      if (g === 'double_press' || g === 'swipe_up') return { ...c, pendingAction: null, state: backTarget(c) }
      return hint('confirm')
    // ── voice ────────────────────────────────────
    case 'voiceListening':
      if (g === 'long_press_release' || g === 'single_press') return hint('capture-stop') // host stops capture → transcript event follows
      if (g === 'swipe_up') return { ...c, voice: null, state: backTarget(c) } // cancel
      return hint('listening')
    // ── terminal feedback ────────────────────────
    case 'actionDone':
    case 'actionFailed':
      if (g === 'single_press' || g === 'swipe_up' || g === 'swipe_down') return { ...c, state: backTarget(c) }
      return hint(c.state)
    case 'error':
      if (g === 'single_press' || g === 'swipe_up') return { ...c, state: backTarget(c), error: null }
      return hint('error')
    case 'offline':
      if (g === 'long_press') return hint('LP-retry')
      if (g === 'long_press_release' || g === 'single_press') return hint('reconnect-attempt')
      return hint('offline')
    case 'help':
      if (g === 'swipe_up' || g === 'single_press') return { ...c, state: backTarget(c) }
      return hint('help')
    default:
      return hint(c.state)
  }
}

// ───────────────────────── frame rendering contract ─────────────────────────

export const renderG2Frame = (c: G2Context, now: number = Date.now()): G2Frame => {
  const top = c.signals[0]
  const sig = c.signals[c.cursor]
  const footerFor = (hints: Record<string, string> = {}): string =>
    hints[c.state] ?? 'GW'
  switch (c.state) {
    case 'startup':
      return { state: c.state, lines: [
        { text: 'GLANCEWIRE', size: 'xl', emphasis: true },
        { text: 'Your digital world. Only what matters.', size: 'md' },
        { text: 'Starting...', size: 'sm' },
      ], footer: footerFor(), pulse: 'processing' }
    case 'idle':
      return { state: c.state, lines: [
        { text: 'All quiet', size: 'xl', emphasis: true },
        { text: `Profile: ${c.focusProfile}`, size: 'md' },
        { text: 'Hold for voice | swipe for help', size: 'sm' },
      ], footer: footerFor(), pulse: 'none' }
    case 'signalCount':
      return { state: c.state, lines: [
        { text: `${c.signals.length} signal${c.signals.length === 1 ? '' : 's'}`, size: 'xl', emphasis: true },
        top ? { text: `${urgencyBadge(top.urgency)} ${top.sender}`, size: 'lg' } : { text: ' ', size: 'lg' },
        top ? { text: top.title.slice(0, 44), size: 'md' } : { text: ' ', size: 'md' },
        { text: 'Press: open | Hold: voice', size: 'sm' },
      ], footer: footerFor(), pulse: c.signals.length > 0 ? 'arrival' : 'none' }
    case 'signalDetail':
      return { state: c.state, lines: [
        { text: `${c.cursor + 1}/${c.signals.length} | P${sig?.priority ?? 0}`, size: 'sm' },
        { text: sig?.sender ?? '-', size: 'lg', emphasis: true },
        { text: (sig?.title ?? '').slice(0, 44), size: 'md' },
        { text: 'Press: summary | Hold: draft reply', size: 'sm' },
      ], footer: footerFor(), pulse: 'none' }
    case 'threadSummary':
      return { state: c.state, lines: [
        { text: 'Thread summary', size: 'md', emphasis: true },
        ...(c.summary?.lines ?? [{ text: 'Summarizing...', size: 'md' }]).slice(0, 3).map((l) => ({ text: String(l?.text ?? '').slice(0, 46), size: 'md' as const })),
        { text: 'Press: back | Hold: draft reply', size: 'sm' },
      ], footer: footerFor(), pulse: 'processing' }
    case 'replyPreview':
      return { state: c.state, lines: [
        { text: `Reply -> ${c.draft?.destination ?? '-'}`, size: 'md', emphasis: true },
        { text: (c.draft?.body ?? 'Drafting...').slice(0, 46), size: 'md' },
        { text: (c.draft?.body ?? '').slice(46, 92) || ' ', size: 'md' },
        { text: 'Press: confirm | 2x press: regenerate', size: 'sm' },
      ], footer: footerFor(), pulse: 'none' }
    case 'voiceListening':
      return { state: c.state, lines: [
        { text: 'Listening', size: 'xl', emphasis: true },
        { text: c.voice?.mode === 'reply_edit' ? 'Speak your edit...' : 'Speak your command...', size: 'md' },
        { text: 'Release or press to send | swipe cancels', size: 'sm' },
      ], footer: footerFor(), pulse: 'listening' }
    case 'voiceProcessing':
      return { state: c.state, lines: [
        { text: 'Processing', size: 'xl', emphasis: true },
        { text: c.processing?.what.slice(0, 46) ?? ' ', size: 'md' },
        { text: ' ', size: 'sm' },
      ], footer: footerFor(), pulse: 'processing' }
    case 'actionConfirm': {
      const pa = c.pendingAction
      const secs = pa ? Math.max(0, Math.ceil((pa.expiresAt - now) / 1000)) : 0
      return { state: c.state, lines: [
        { text: 'Confirm send', size: 'xl', emphasis: true },
        { text: `-> ${pa?.destination ?? '-'}`, size: 'md' },
        { text: (pa?.snippet ?? '').slice(0, 46), size: 'md' },
        { text: `Press: send | 2x press: cancel | ${secs}s`, size: 'sm' },
      ], footer: footerFor(), pulse: 'none' }
    }
    case 'actionDone':
      return { state: c.state, lines: [
        { text: 'Sent OK', size: 'xl', emphasis: true },
        { text: c.toast?.text.slice(0, 46) ?? 'Delivered', size: 'md' },
        { text: ' ', size: 'sm' },
      ], footer: footerFor(), pulse: 'success' }
    case 'actionFailed':
      return { state: c.state, lines: [
        { text: 'Not sent', size: 'xl', emphasis: true },
        { text: c.toast?.text.slice(0, 46) ?? 'Delivery failed', size: 'md' },
        { text: 'It is saved in Reply Studio.', size: 'sm' },
      ], footer: footerFor(), pulse: 'failure' }
    case 'error':
      return { state: c.state, lines: [
        { text: 'Heads up', size: 'xl', emphasis: true },
        { text: c.error?.hint.slice(0, 46) ?? 'Something went wrong.', size: 'md' },
        { text: `Code ${c.error?.code ?? '-'} | press to continue`, size: 'sm' },
      ], footer: footerFor(), pulse: 'failure' }
    case 'offline':
      return { state: c.state, lines: [
        { text: 'Offline', size: 'xl', emphasis: true },
        { text: 'Signals resume on reconnect.', size: 'md' },
        { text: 'Hold: retry connection', size: 'sm' },
      ], footer: footerFor(), pulse: 'offline' }
    case 'help':
      return { state: c.state, lines: [
        { text: 'How to use', size: 'md', emphasis: true },
        { text: 'Press: select', size: 'md' },
        { text: 'Swipe: navigate | Hold: act', size: 'md' },
        { text: 'Press to return', size: 'sm' },
      ], footer: footerFor(), pulse: 'none' }
    case 'shutdown':
      return { state: c.state, lines: [
        { text: 'GLANCEWIRE', size: 'lg', emphasis: true },
        { text: 'Signing off - history is kept.', size: 'md' },
      ], footer: footerFor(), pulse: 'none' }
  }
}
