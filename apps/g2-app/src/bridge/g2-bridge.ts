/**
 * GlanceWire G2 bridge — the only module that talks to the Even Hub SDK.
 *
 * Display: one full-canvas text container (576x288) driven by the shared reducer
 * in src/packages/domain/g2-state-machine.ts.
 * Input: text-container clicks + sysEvent long-press pairs.
 * Voice: G2 microphone PCM (16 kHz, S16LE, mono) → WAV → backend ASR.
 * Network: bearer-token API calls; the manifest whitelists the backend origin.
 */
import {
  AudioInputSource,
  CreateStartUpPageContainer,
  OsEventTypeList,
  TextContainerProperty,
  TextContainerUpgrade,
  type EvenAppBridge,
  type EvenHubEvent,
} from '@evenrealities/even_hub_sdk'
import {
  initialG2Context,
  reduceG2,
  renderG2Frame,
  type G2Context,
  type G2Event,
  type G2GestureType,
  type G2SignalItem,
} from '../../../../src/packages/domain/g2-state-machine'
import type { HostConfig } from '../config'
import { clearHostConfig } from '../config'

const CONTAINER_ID = 1
const CONTAINER_NAME = 'glancewire'
const MAX_VOICE_MS = 8_000

interface FeedPayload {
  signals: G2SignalItem[]
  focusProfile: string
  voiceEnabled: boolean
}

interface DraftPayload {
  draftId: string
  body: string
  generatedBy: string
}

interface ApprovePayload {
  actionId: string
  status: string
  expiresAt: string
  destination: string
  snippet: string
  replayed?: boolean
}

interface VoicePayload {
  spoken: string
  intent: string
  requiresConfirmation?: { actionId: string; destination: string; snippet: string; expiresAt: string }
}

const gestureFromEventType = (type: OsEventTypeList | undefined): G2GestureType | null => {
  switch (type) {
    case OsEventTypeList.CLICK_EVENT:
    case undefined:
      return 'single_press'
    case OsEventTypeList.DOUBLE_CLICK_EVENT:
      return 'double_press'
    case OsEventTypeList.SCROLL_TOP_EVENT:
      return 'swipe_up'
    case OsEventTypeList.SCROLL_BOTTOM_EVENT:
      return 'swipe_down'
    default:
      return null
  }
}

const gestureFromSystemEvent = (type: OsEventTypeList | undefined): G2GestureType | null => {
  if (type === OsEventTypeList.LONG_PRESS_EVENT) return 'long_press'
  if (type === OsEventTypeList.LONG_PRESS_RELEASE_EVENT) return 'long_press_release'
  return null
}

const toBase64 = (bytes: Uint8Array): string => {
  let binary = ''
  const chunk = 0x8000
  for (let offset = 0; offset < bytes.length; offset += chunk) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunk))
  }
  return btoa(binary)
}

/** PCM is already 16 kHz S16LE mono; only a RIFF header is needed. */
const pcmToWav = (chunks: Uint8Array[]): Uint8Array => {
  const dataLength = chunks.reduce((total, chunk) => total + chunk.length, 0)
  const buffer = new ArrayBuffer(44 + dataLength)
  const view = new DataView(buffer)
  const writeAscii = (offset: number, value: string): void => {
    for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i))
  }
  writeAscii(0, 'RIFF')
  view.setUint32(4, 36 + dataLength, true)
  writeAscii(8, 'WAVE')
  writeAscii(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, 16_000, true)
  view.setUint32(28, 32_000, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  writeAscii(36, 'data')
  view.setUint32(40, dataLength, true)
  const target = new Uint8Array(buffer, 44)
  let offset = 0
  for (const chunk of chunks) {
    target.set(chunk, offset)
    offset += chunk.length
  }
  return new Uint8Array(buffer)
}

class ApiFailure extends Error {
  readonly code: string
  readonly status: number
  constructor(code: string, message: string, status: number) {
    super(message)
    this.code = code
    this.status = status
  }
}

export class GlanceWireApp {
  private ctx: G2Context = initialG2Context()
  private readonly audio: Uint8Array[] = []
  private capturing = false
  private voiceTimer: number | null = null
  private pollTimer: number | null = null
  private feedInFlight = false
  private lastFrame = ''
  private configured: boolean

  constructor(
    private readonly bridge: EvenAppBridge,
    private readonly config: HostConfig | null,
    private readonly log: (message: string, meta?: Record<string, unknown>) => void = () => undefined,
  ) {
    this.configured = config != null
  }

  async start(): Promise<void> {
    const created = await this.bridge.createStartUpPageContainer(new CreateStartUpPageContainer({
      containerTotalNum: 1,
      textObject: [new TextContainerProperty({
        xPosition: 0,
        yPosition: 0,
        width: 576,
        height: 288,
        borderWidth: 0,
        borderColor: 0,
        paddingLength: 4,
        containerID: CONTAINER_ID,
        containerName: CONTAINER_NAME,
        content: 'GLANCEWIRE\nStarting...',
        textColor: 4,
        isEventCapture: 1,
      })],
    }))
    if (created !== 0) {
      this.log('startup page rejected', { created })
      return
    }

    this.bridge.onEvenHubEvent((event) => this.onEvent(event))

    if (!this.config) {
      this.renderText(
        'GLANCEWIRE\n\nSetup required\nOpen setup.html on your phone and pair with the 6-digit code from the companion.\n\nThen reopen GlanceWire.',
      )
      return
    }

    this.dispatch({ kind: 'boot_done' })
    this.pollTimer = window.setInterval(() => { void this.refreshFeed() }, 4_000)
    await this.refreshFeed()
  }

  stop(): void {
    if (this.pollTimer) clearInterval(this.pollTimer)
    this.pollTimer = null
    this.stopVoiceCapture()
  }

  private onEvent(event: EvenHubEvent): void {
    const audio = event.audioEvent
    if (audio) {
      if (this.capturing) this.audio.push(new Uint8Array(audio.audioPcm))
      return
    }

    const textType = event.textEvent?.eventType
    if (event.textEvent) {
      const gesture = gestureFromEventType(textType)
      if (gesture) this.dispatch({ kind: 'gesture', gesture })
      return
    }

    const systemGesture = gestureFromSystemEvent(event.sysEvent?.eventType)
    if (systemGesture) this.dispatch({ kind: 'gesture', gesture: systemGesture })
  }

  private dispatch(event: G2Event): void {
    if (!this.configured) return
    const previous = this.ctx
    this.ctx = reduceG2(this.ctx, event)
    this.render()
    void this.runSideEffects(previous, event)
  }

  private async runSideEffects(previous: G2Context, event: G2Event): Promise<void> {
    if (event.kind === 'gesture') {
      const before = previous.state
      const after = this.ctx.state
      const gesture = event.gesture

      if (gesture === 'long_press' && after === 'voiceListening') {
        await this.beginVoice()
        return
      }
      if (gesture === 'long_press_release' && before === 'voiceListening') {
        await this.finishVoice()
        return
      }
      if (gesture === 'swipe_up' && before === 'voiceListening') {
        this.stopVoiceCapture()
        return
      }
      if (before === 'idle' && gesture === 'double_press') {
        await this.bridge.shutDownPageContainer(1)
        return
      }

      const signal = this.ctx.signals[this.ctx.cursor]
      if (before === 'signalDetail' && gesture === 'single_press' && after === 'threadSummary' && signal) {
        await this.requestSummary(signal)
        return
      }
      if (before === 'signalDetail' && gesture === 'double_press' && signal) {
        await this.request(`/api/v1/signals/${signal.id}/save`, 'POST')
        this.dispatch({ kind: 'toast', text: 'Saved to inbox', level: 'success' })
        return
      }
      if ((before === 'signalDetail' || before === 'threadSummary') && gesture === 'long_press_release' && signal) {
        await this.requestDraft(signal, false)
        return
      }
      if (before === 'replyPreview' && gesture === 'double_press' && signal) {
        if (previous.pendingAction) await this.request(`/api/v1/actions/${previous.pendingAction.actionId}/cancel`, 'POST').catch(() => undefined)
        await this.requestDraft(signal, true)
        return
      }
      if (before === 'replyPreview' && gesture === 'single_press' && !previous.pendingAction) {
        this.dispatch({ kind: 'toast', text: 'Approve the draft from the companion first', level: 'info' })
        return
      }
      if (before === 'actionConfirm' && gesture === 'single_press' && previous.pendingAction) {
        await this.confirmAction(previous.pendingAction.actionId)
        return
      }
      if (before === 'actionConfirm' && (gesture === 'double_press' || gesture === 'swipe_up') && previous.pendingAction) {
        await this.request(`/api/v1/actions/${previous.pendingAction.actionId}/cancel`, 'POST').catch(() => undefined)
        this.dispatch({ kind: 'toast', text: 'Nothing sent', level: 'info' })
      }
      return
    }

    if (event.kind === 'voice_transcript') {
      await this.executeVoice(event.transcript)
    }
  }

  private render(): void {
    const frame = renderG2Frame(this.ctx)
    const text = frame.lines.map((line) => line.text).join('\n') + '\n\n' + frame.footer
    this.renderText(text)
  }

  private renderText(text: string): void {
    if (text === this.lastFrame) return
    this.lastFrame = text
    void this.bridge.textContainerUpgrade(new TextContainerUpgrade({
      containerID: CONTAINER_ID,
      containerName: CONTAINER_NAME,
      content: text.slice(0, 1_000),
    }))
  }

  private async api<T>(path: string, init?: RequestInit): Promise<T> {
    if (!this.config) throw new ApiFailure('UNAUTHORIZED', 'Device is not paired', 401)
    const response = await fetch(`${this.config.apiBase}${path}`, {
      ...init,
      headers: {
        authorization: `Bearer ${this.config.token}`,
        ...(init?.body ? { 'content-type': 'application/json' } : {}),
        ...(init?.headers ?? {}),
      },
    })
    const json = await response.json().catch(() => null) as {
      ok?: boolean
      data?: T
      error?: { code?: string; message?: string }
    } | null
    if (!response.ok || !json?.ok) {
      const code = json?.error?.code ?? 'INTERNAL'
      if (response.status === 401) {
        clearHostConfig()
        this.configured = false
        this.renderText('GLANCEWIRE\n\nSession expired\nOpen setup.html on your phone, pair again, then reopen GlanceWire.')
      }
      throw new ApiFailure(code, json?.error?.message ?? `Request failed (${response.status})`, response.status)
    }
    return json.data as T
  }

  private request<T = Record<string, unknown>>(
    path: string,
    method: string,
    body?: unknown,
    headers?: Record<string, string>,
  ): Promise<T> {
    return this.api<T>(path, {
      method,
      headers,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    })
  }

  private async refreshFeed(): Promise<void> {
    if (!this.configured || this.feedInFlight) return
    this.feedInFlight = true
    try {
      const data = await this.api<FeedPayload>('/api/v1/g2/feed')
      this.ctx = {
        ...this.ctx,
        voiceEnabled: data.voiceEnabled,
        focusProfile: data.focusProfile,
      }
      this.dispatch({
        kind: 'signals_updated',
        signals: data.signals.map((signal) => ({
          id: String(signal.id),
          sender: String(signal.sender),
          title: String(signal.title),
          priority: Number(signal.priority),
          urgency: signal.urgency,
          conversationId: signal.conversationId ? String(signal.conversationId) : null,
        })),
      })
      if (!this.ctx.online) this.dispatch({ kind: 'connectivity', online: true })
    } catch (error) {
      const failure = error as Error
      this.log('feed failed', { err: failure.message.slice(0, 160) })
      if (this.ctx.online) this.dispatch({ kind: 'connectivity', online: false })
    } finally {
      this.feedInFlight = false
    }
  }

  private async requestSummary(signal: G2SignalItem): Promise<void> {
    if (!signal.conversationId) {
      this.dispatch({ kind: 'toast', text: 'No thread to summarize', level: 'info' })
      this.dispatch({ kind: 'gesture', gesture: 'swipe_up' })
      return
    }
    try {
      const data = await this.request<{ summary: string; openQuestions: string[] }>(
        `/api/v1/conversations/${signal.conversationId}/summarize`, 'POST',
      )
      this.dispatch({
        kind: 'summary_ready',
        conversationId: signal.conversationId,
        lines: [data.summary, ...(data.openQuestions.slice(0, 1))].map((text) => ({ text, size: 'md' as const })),
      })
    } catch (error) {
      this.dispatch({ kind: 'error', code: (error as ApiFailure).code ?? 'AI_TIMEOUT', hint: (error as Error).message.slice(0, 60) })
    }
  }

  private async requestDraft(signal: G2SignalItem, regenerate: boolean): Promise<void> {
    if (!signal.conversationId) {
      this.dispatch({ kind: 'toast', text: 'Open a signal with a thread first', level: 'info' })
      return
    }
    try {
      const draft = await this.request<DraftPayload>('/api/v1/replies/draft', 'POST', {
        conversationId: signal.conversationId, signalId: signal.id, style: regenerate ? 'friendly' : 'concise',
      })
      const approved = await this.request<ApprovePayload>(`/api/v1/replies/${draft.draftId}/approve`, 'POST', {})
      if (approved.status !== 'AWAITING_CONFIRMATION' && approved.status !== 'CONFIRMED') {
        throw new ApiFailure('CONFLICT', `Action is ${approved.status} — open Reply Studio`, 409)
      }
      this.dispatch({
        kind: 'draft_ready',
        draft: { replyDraftId: draft.draftId, body: draft.body, destination: approved.destination },
      })
      this.dispatch({
        kind: 'action_requested',
        actionId: approved.actionId,
        destination: approved.destination,
        snippet: approved.snippet,
        expiresAt: new Date(approved.expiresAt).getTime(),
      })
    } catch (error) {
      this.dispatch({ kind: 'error', code: (error as ApiFailure).code ?? 'INTERNAL', hint: (error as Error).message.slice(0, 60) })
    }
  }

  private async confirmAction(actionId: string): Promise<void> {
    try {
      const result = await this.request<{ simulated: boolean }>(`/api/v1/actions/${actionId}/confirm`, 'POST')
      this.dispatch({ kind: 'action_executed', ok: true, message: result.simulated ? 'Sent (simulator)' : 'Reply sent' })
    } catch (error) {
      this.dispatch({ kind: 'action_executed', ok: false, message: (error as Error).message.slice(0, 50) })
    }
  }

  private async beginVoice(): Promise<void> {
    if (this.capturing) return
    if (!this.ctx.voiceEnabled) {
      this.dispatch({ kind: 'toast', text: 'Voice disabled by profile', level: 'failure' })
      return
    }
    this.audio.length = 0
    this.capturing = true
    const started = await this.bridge.audioControl(true, AudioInputSource.Glasses)
    if (!started || !this.capturing) {
      // The user may have released before the host acknowledged the start.
      this.capturing = false
      if (started) void this.bridge.audioControl(false)
      if (!started) this.dispatch({ kind: 'voice_failed', reason: 'Microphone unavailable' })
      return
    }
    this.voiceTimer = window.setTimeout(() => { void this.finishVoice() }, MAX_VOICE_MS)
  }

  private stopVoiceCapture(): void {
    if (this.voiceTimer) clearTimeout(this.voiceTimer)
    this.voiceTimer = null
    if (!this.capturing) return
    this.capturing = false
    void this.bridge.audioControl(false)
  }

  private async finishVoice(): Promise<void> {
    if (!this.capturing) return
    this.stopVoiceCapture()
    const chunks = [...this.audio]
    this.audio.length = 0
    if (chunks.length === 0) {
      this.dispatch({ kind: 'voice_failed', reason: 'Heard nothing — try again' })
      return
    }
    const wav = pcmToWav(chunks)
    if (wav.byteLength < 2_000) {
      this.dispatch({ kind: 'voice_failed', reason: 'Too short — hold while speaking' })
      return
    }
    try {
      const transcription = await this.request<{ transcript: string }>('/api/v1/voice/transcribe', 'POST', {
        audioBase64: toBase64(wav),
        mimeType: 'audio/wav',
      })
      this.dispatch({ kind: 'voice_transcript', transcript: transcription.transcript })
    } catch (error) {
      this.dispatch({ kind: 'voice_failed', reason: (error as Error).message.slice(0, 50) })
    }
  }

  private async executeVoice(transcript: string): Promise<void> {
    try {
      const context = {
        conversationId: this.ctx.signals[this.ctx.cursor]?.conversationId ?? null,
        signalId: this.ctx.signals[this.ctx.cursor]?.id ?? null,
        replyDraftId: this.ctx.draft?.replyDraftId ?? null,
      }
      const result = await this.request<VoicePayload>(
        '/api/v1/voice/command',
        'POST',
        { transcript, source: 'asr' },
        { 'x-gw-voice-context': JSON.stringify(context) },
      )
      if (result.requiresConfirmation) {
        this.dispatch({
          kind: 'action_requested',
          ...result.requiresConfirmation,
          expiresAt: new Date(result.requiresConfirmation.expiresAt).getTime(),
        })
      } else {
        this.dispatch({ kind: 'toast', text: result.spoken.slice(0, 90), level: 'info' })
      }
    } catch (error) {
      this.dispatch({ kind: 'voice_failed', reason: (error as Error).message.slice(0, 50) })
    }
  }
}

export const createGlanceWireApp = (bridge: EvenAppBridge, config: HostConfig | null): GlanceWireApp =>
  new GlanceWireApp(bridge, config)
