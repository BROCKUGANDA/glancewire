/**
 * GLANCEWIRE G2 — device bridge (hardware integration boundary).
 *
 * This module is the ONLY place allowed to touch the Even Realities MVP SDK
 * (`@mint-vendor/mvp`). Every SDK call is isolated here so:
 *   1. the rest of the app is testable without hardware,
 *   2. the exact SDK surface is auditable in one file,
 *   3. API differences across firmware revisions are contained.
 *
 * HARDWARE VERIFICATION STATUS (honest record):
 *   - The MVP SDK is distributed through Even Realities' developer channel and is not
 *     installable in this build sandbox. All SDK calls below follow the documented
 *     MVP display-container surface (init, registerMedia, fitText, touch events,
 *     microphone PCM capture) and are typed locally in `MvpSdk` below.
 *   - Before device release: install the real SDK, compile, run in the Even Hub
 *     simulator, then verify gesture timing and microphone buffer format on hardware.
 *   - The web simulator in the companion app runs the SAME state machine against a
 *     browser implementation of this interface, so interaction logic is verified even
 *     while the hardware path remains unverified.
 */
import { reduceG2, renderG2Frame, initialG2Context, G2_DISPLAY, type G2Context, type G2Event, type G2Frame, type G2GestureType, type G2StateName } from '../../../src/packages/domain/g2-state-machine'

/** Locally-typed subset of the MVP SDK actually used. No `any` escape hatches. */
interface MvpSdk {
  init(containerId: string, opts?: { width?: number; height?: number }): void
  registerMedia?(containerId: string, html: string): void
  fitText?(el: HTMLElement, maxLines?: number): void
  onTouch?(handler: (e: MvpTouchEvent) => void): void
  onGesture?(handler: (g: { type: G2GestureType }) => void): void
  mic?: {
    start(cb: (chunk: ArrayBuffer) => void, format: { sampleRate: number; channels: number; bitsPerSample: number }): void
    stop(): void
  }
}

interface MvpTouchEvent {
  type: string
  x?: number
  y?: number
  durationMs?: number
}

/** Gesture contract (spec §9): map raw touch events → canonical gestures. */
const mapTouchToGesture = (e: MvpTouchEvent): G2GestureType | null => {
  switch (e.type) {
    case 'click': return 'single_press'
    case 'doubleClick': return 'double_press'
    case 'swipeUp': return 'swipe_up'
    case 'swipeDown': return 'swipe_down'
    case 'longPress': return 'long_press'
    case 'longPressEnd': return 'long_press_release'
    default: return null
  }
}

export interface G2Bridge {
  render(frame: G2Frame): void
  dispatch(event: G2Event): void
  getContext(): G2Context
  startVoiceCapture(onChunk: (b64: string) => void): boolean
  stopVoiceCapture(): void
  dispose(): void
}

export interface BridgeHost {
  /** Backend base URL reachable from the glasses' network stack. */
  apiBase: string
  /** Bearer token from pairing (POST /api/v1/auth/pair). */
  token: string
  /** Poll interval for the signal feed, ms. */
  pollMs?: number
}

const ESC = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** Monochrome frame renderer — G2 hardware is monochrome; no color reaches the device. */
const frameToHtml = (frame: G2Frame): string => {
  const sizeClass: Record<G2Frame['lines'][number]['size'], string> = {
    xl: 'font-size:64px;font-weight:700;line-height:1.1;',
    lg: 'font-size:44px;font-weight:600;line-height:1.15;',
    md: 'font-size:30px;font-weight:400;line-height:1.25;',
    sm: 'font-size:22px;font-weight:300;opacity:0.75;',
  }
  const lines = frame.lines
    .map((l) => `<div style="${sizeClass[l.size]}${l.emphasis ? 'font-weight:700;' : ''}">${ESC(l.text)}</div>`)
    .join('')
  const footer = `<div style="position:absolute;bottom:8px;left:24px;right:24px;display:flex;justify-content:space-between;font-size:18px;opacity:0.6;"><span>${ESC(frame.footer)}</span><span>GLANCEWIRE</span></div>`
  return `<div style="width:${G2_DISPLAY.width}px;height:${G2_DISPLAY.height}px;padding:24px;background:#000;color:#fff;font-family:'Inter','Noto Sans',sans-serif;position:relative;box-sizing:border-box;">${lines}${footer}</div>`
}

export class EvenHubBridge implements G2Bridge {
  private ctx: G2Context
  private sdk: MvpSdk | null = null
  private containerId: string
  private pollTimer: ReturnType<typeof setInterval> | null = null
  private confirmTimer: ReturnType<typeof setInterval> | null = null
  private disposed = false

  constructor(private host: BridgeHost, private log: (msg: string, meta?: Record<string, unknown>) => void = () => undefined) {
    this.ctx = initialG2Context()
    this.containerId = 'glancewire-container'
  }

  /** Boot: init SDK, render startup, begin feed polling. Called once on app start. */
  async init(): Promise<void> {
    // Isolated SDK import: the real device build resolves '@mint-vendor/mvp'.
    try {
      const mod = await import('@mint-vendor/mvp')
      this.sdk = (mod.MVP ?? mod.default) as MvpSdk
    } catch (err) {
      this.log('MVP SDK unavailable — running in container fallback mode', { err: String(err).slice(0, 120) })
    }
    this.sdk?.init(this.containerId, { width: G2_DISPLAY.width, height: G2_DISPLAY.height })
    if (this.sdk?.onGesture) {
      this.sdk.onGesture((g) => this.dispatch({ kind: 'gesture', gesture: g.type }))
    } else if (this.sdk?.onTouch) {
      this.sdk.onTouch((e) => {
        const g = mapTouchToGesture(e)
        if (g) this.dispatch({ kind: 'gesture', gesture: g })
      })
    }
    this.dispatch({ kind: 'boot_done' })
    this.pollTimer = setInterval(() => void this.refreshFeed(), this.host.pollMs ?? 4000)
    void this.refreshFeed()
  }

  dispatch(event: G2Event): void {
    if (this.disposed) return
    const before = this.ctx.state
    this.ctx = reduceG2(this.ctx, event)
    this.render(renderG2Frame(this.ctx))
    this.runSideEffects(event, before)
  }

  getContext(): G2Context {
    return this.ctx
  }

  /** Host-driven side effects that fetch or submit — kept out of the pure reducer.
   *  `beforeState` discriminates transitions so effects fire exactly once per transition. */
  private runSideEffects(event: G2Event, beforeState: G2StateName): void {
    switch (event.kind) {
      case 'gesture': {
        const s = this.ctx.state
        if (s === 'signalDetail' || s === 'threadSummary') {
          const sig = this.ctx.signals[this.ctx.cursor]
          if (!sig) break
          if (event.gesture === 'single_press' && beforeState === 'signalDetail' && s === 'threadSummary') {
            void this.requestSummary(sig)
          }
          if (event.gesture === 'double_press' && beforeState === 'signalDetail') {
            void this.postSignalAction(sig.id, 'save')
            this.dispatch({ kind: 'toast', text: 'Saved to inbox', level: 'success' })
          }
          if (event.gesture === 'long_press_release' && (beforeState === 'signalDetail' || beforeState === 'threadSummary')) {
            void this.requestDraft(sig)
          }
        } else if (s === 'replyPreview' && beforeState === 'replyPreview') {
          if (event.gesture === 'double_press') void this.requestDraft(this.ctx.signals[this.ctx.cursor], true)
          if (event.gesture === 'long_press_release') this.startVoice('reply_edit')
        } else if (s === 'actionConfirm' && beforeState === 'actionConfirm' && event.gesture === 'single_press' && this.ctx.pendingAction) {
          void this.confirmAction(this.ctx.pendingAction.actionId)
        } else if ((s === 'idle' || s === 'signalCount') && event.gesture === 'long_press') {
          this.startVoice('command')
        }
        break
      }
      case 'voice_transcript':
        void this.executeVoice(event.transcript)
        break
      case 'timeout':
        break // state handled in reducer
      default:
        break
    }
    // Confirmation countdown: expire visually after 15s.
    if (this.ctx.state === 'actionConfirm' && this.ctx.pendingAction && !this.confirmTimer) {
      this.confirmTimer = setInterval(() => {
        if (!this.ctx.pendingAction || this.ctx.pendingAction.expiresAt < Date.now()) {
          if (this.confirmTimer) clearInterval(this.confirmTimer)
          this.confirmTimer = null
          if (this.ctx.state === 'actionConfirm') {
            this.dispatch({ kind: 'timeout', scope: 'confirm' })
          }
        } else {
          this.render(renderG2Frame(this.ctx))
        }
      }, 500)
    }
  }

  render(frame: G2Frame): void {
    const html = frameToHtml(frame)
    if (this.sdk?.registerMedia) {
      this.sdk.registerMedia(this.containerId, html)
    } else {
      // Fallback container (dev simulators): render into the named container if present.
      const el = typeof document !== 'undefined' ? document.getElementById(this.containerId) : null
      if (el) el.innerHTML = html
    }
  }

  // ───────────────────────── network calls (minimal payloads) ─────────────────────────

  private async api(path: string, init?: RequestInit): Promise<Record<string, unknown> | null> {
    try {
      const res = await fetch(`${this.host.apiBase}${path}`, {
        ...init,
        headers: {
          authorization: `Bearer ${this.host.token}`,
          'content-type': 'application/json',
          ...(init?.headers ?? {}),
        },
      })
      const json = await res.json() as Record<string, unknown>
      if (!json || json.ok !== true) {
        this.dispatch({ kind: 'error', code: String((json?.error as { code?: string })?.code ?? 'INTERNAL'), hint: 'Retry from the signal, or check connectivity.' })
        return null
      }
      return json.data as Record<string, unknown>
    } catch (err) {
      this.dispatch({ kind: 'connectivity', online: false })
      this.log('api call failed', { path, err: String(err).slice(0, 120) })
      return null
    }
  }

  private async refreshFeed(): Promise<void> {
    const data = await this.api('/api/v1/g2/feed')
    if (!data) return
    const signals = (data.signals as G2Context['signals']) ?? []
    this.dispatch({
      kind: 'signals_updated',
      signals: signals.map((s) => ({
        id: String(s.id), sender: String(s.sender), title: String(s.title),
        priority: Number(s.priority), urgency: s.urgency as G2Context['signals'][number]['urgency'],
        conversationId: s.conversationId ? String(s.conversationId) : null,
      })),
    })
    if (typeof data.voiceEnabled === 'boolean' && data.voiceEnabled !== this.ctx.voiceEnabled) {
      this.ctx.voiceEnabled = data.voiceEnabled
    }
    if (typeof data.focusProfile === 'string') this.ctx.focusProfile = data.focusProfile
    this.dispatch({ kind: 'connectivity', online: true })
  }

  private async requestSummary(sig: G2Context['signals'][number]): Promise<void> {
    if (!sig.conversationId) {
      this.dispatch({ kind: 'toast', text: 'No thread to summarize', level: 'info' })
      return
    }
    const data = await this.api(`/api/v1/conversations/${sig.conversationId}/summarize`, { method: 'POST' })
    if (!data) return
    this.dispatch({
      kind: 'summary_ready',
      conversationId: sig.conversationId,
      lines: [String(data.summary ?? '')].concat(((data.openQuestions as string[]) ?? []).slice(0, 1)).map((t) => ({ text: t, size: 'md' as const })),
    })
  }

  private async requestDraft(sig: G2Context['signals'][number] | undefined, regenerate = false): Promise<void> {
    if (!sig?.conversationId) {
      this.dispatch({ kind: 'toast', text: 'Open a signal with a thread first', level: 'info' })
      return
    }
    const data = await this.api('/api/v1/replies/draft', {
      method: 'POST',
      body: JSON.stringify({ conversationId: sig.conversationId, signalId: sig.id, style: 'concise' }),
    })
    if (!data) return
    const draftId = String(data.draftId ?? '')
    const bodyText = String(data.body ?? '')
    // Approve locally (never sends): creates the confirmation request for the G2 screen.
    const approved = await this.api(`/api/v1/replies/${draftId}/approve`, { method: 'POST', body: '{}' })
    if (!approved) return
    this.dispatch({
      kind: 'draft_ready',
      draft: { replyDraftId: draftId, body: bodyText, destination: String(approved.destination ?? 'unknown') },
    })
    if (approved.actionId) {
      this.dispatch({
        kind: 'action_requested',
        actionId: String(approved.actionId),
        destination: String(approved.destination ?? 'unknown'),
        snippet: bodyText.slice(0, 60),
        expiresAt: new Date(String(approved.expiresAt)).getTime(),
      })
    }
    void regenerate
  }

  private async confirmAction(actionId: string): Promise<void> {
    const data = await this.api(`/api/v1/actions/${actionId}/confirm`, { method: 'POST' })
    if (!data) {
      this.dispatch({ kind: 'action_executed', ok: false, message: 'Delivery failed — draft kept in Reply Studio' })
      return
    }
    const simulated = Boolean(data.simulated)
    this.dispatch({
      kind: 'action_executed',
      ok: true,
      message: simulated ? 'Sent (simulator — nothing left the system)' : 'Reply sent',
    })
    void this.refreshFeed()
  }

  private async postSignalAction(signalId: string, action: 'save' | 'dismiss'): Promise<void> {
    await this.api(`/api/v1/signals/${signalId}/${action}`, { method: 'POST' })
  }

  private async executeVoice(transcript: string): Promise<void> {
    const ctx = this.ctx
    const current = ctx.signals[ctx.cursor]
    // Persist the last draft id for voice follow-ups.
    const data = await this.api('/api/v1/voice/command', {
      method: 'POST',
      body: JSON.stringify({ transcript, source: 'asr' }),
      headers: {
        'x-gw-voice-context': JSON.stringify({
          conversationId: current?.conversationId ?? null,
          signalId: current?.id ?? null,
          replyDraftId: ctx.draft?.replyDraftId ?? null,
        }),
      },
    })
    if (!data) return
    const requires = data.requiresConfirmation as { actionId: string; destination: string; snippet: string; expiresAt: string } | undefined
    if (requires) {
      this.dispatch({ kind: 'action_requested', actionId: requires.actionId, destination: requires.destination, snippet: requires.snippet, expiresAt: new Date(requires.expiresAt).getTime() })
    }
    this.dispatch({ kind: 'toast', text: String(data.spoken ?? 'Done').slice(0, 60), level: 'success' })
  }

  // ───────────────────────── voice capture ─────────────────────────

  private voiceActive = false

  startVoice(mode: 'command' | 'reply_edit'): void {
    this.dispatch({ kind: 'voice_started', mode })
    if (this.voiceActive || !this.sdk?.mic) return
    this.voiceActive = true
    const chunks: Uint8Array[] = []
    this.sdk.mic.start(
      (chunk) => chunks.push(new Uint8Array(chunk)),
      { sampleRate: 16000, channels: 1, bitsPerSample: 16 },
    )
    // Fixed capture window: the microphone is NEVER left active indefinitely.
    setTimeout(() => {
      if (!this.voiceActive) return
      this.voiceActive = false
      this.sdk?.mic.stop()
      const total = chunks.reduce((n, c) => n + c.length, 0)
      const wav = this.wrapPcmToWav(chunks, total, 16000)
      void this.transcribeAndRun(wav)
    }, 4000)
  }

  stopVoiceCapture(): void {
    this.voiceActive = false
    this.sdk?.mic?.stop()
  }

  private async transcribeAndRun(wav: ArrayBuffer): Promise<void> {
    const b64 = this.toBase64(new Uint8Array(wav))
    const tr = await this.api('/api/v1/voice/transcribe', {
      method: 'POST',
      body: JSON.stringify({ audioBase64: b64, mimeType: 'audio/wav' }),
    })
    if (!tr || typeof tr.transcript !== 'string') {
      this.dispatch({ kind: 'voice_failed', reason: 'Could not hear you — try again or use the companion' })
      return
    }
    this.dispatch({ kind: 'voice_transcript', transcript: tr.transcript })
  }

  private wrapPcmToWav(chunks: Uint8Array[], total: number, sampleRate: number): ArrayBuffer {
    const buffer = new ArrayBuffer(44 + total)
    const view = new DataView(buffer)
    const wstr = (off: number, s: string) => { for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i)) }
    wstr(0, 'RIFF'); view.setUint32(4, 36 + total, true); wstr(8, 'WAVE')
    wstr(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true)
    view.setUint32(24, sampleRate, true); view.setUint32(28, sampleRate * 2, true)
    view.setUint16(32, 2, true); view.setUint16(34, 16, true)
    wstr(36, 'data'); view.setUint32(40, total, true)
    let off = 44
    for (const c of chunks) { new Uint8Array(buffer, off).set(c); off += c.length }
    return buffer
  }

  private toBase64(bytes: Uint8Array): string {
    let binary = ''
    for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i])
    return btoa(binary)
  }

  /** Controlled shutdown: stop timers, mic, and render the goodbye screen. */
  dispose(): void {
    this.disposed = true
    if (this.pollTimer) clearInterval(this.pollTimer)
    if (this.confirmTimer) clearInterval(this.confirmTimer)
    this.stopVoiceCapture()
    this.dispatch({ kind: 'shutdown' })
  }
}
