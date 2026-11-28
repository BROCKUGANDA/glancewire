'use client'

/**
 * G2 Simulator — 576×288 monochrome canvas running the CANONICAL G2 state machine
 * (src/packages/domain/g2-state-machine.ts — the same reducer apps/g2-app ships to
 * hardware) against real backend data. Gestures via buttons, canvas clicks and
 * keyboard. This is the honest stand-in for hardware verification of interaction
 * logic: one reducer, two surfaces.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from './api-client'
import { useWearer } from './wearer-store'
import { G2_DISPLAY, initialG2Context, reduceG2, renderG2Frame, type G2Context, type G2Event, type G2GestureType, type G2SignalItem } from '@/packages/domain/g2-state-machine'
import { useVoice } from './use-voice'
import { Button } from '@/components/ui/button'

interface FeedData {
  signals: Array<{ id: string; sender: string; title: string; priority: number; urgency: string; conversationId: string | null }>
  focusProfile: string
  voiceEnabled: boolean
}

const gestureOrder: Array<{ g: G2GestureType; label: string; key: string }> = [
  { g: 'single_press', label: 'Press', key: 'Enter' },
  { g: 'double_press', label: '2× Press', key: 'd' },
  { g: 'swipe_down', label: 'Swipe ↓', key: 'ArrowDown' },
  { g: 'swipe_up', label: 'Swipe ↑', key: 'ArrowUp' },
  { g: 'long_press', label: 'Hold', key: 'h' },
  { g: 'long_press_release', label: 'Release', key: 'r' },
]

export function G2Simulator() {
  const qc = useQueryClient()
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const lastSpeech = useRef<string | null>(null)
  const wearer = useWearer()
  const voice = useVoice()

  // Machine context lives in React state — the reducer is pure, so this is safe.
  const [ctx, setCtx] = useState<G2Context>(initialG2Context())
  const [lastEvent, setLastEvent] = useState<G2Event | null>(null)
  const [tick, setTick] = useState(0)

  const dispatch = useCallback((e: G2Event) => {
    setCtx((prev) => reduceG2(prev, e))
    setLastEvent(e)
  }, [])

  const feed = useQuery<FeedData>({
    queryKey: ['g2-feed'],
    queryFn: () => api.get('/api/v1/g2/feed'),
    refetchInterval: 3000,
  })

  // Boot once (deferred off the effect body — the reducer is pure).
  useEffect(() => {
    queueMicrotask(() => dispatch({ kind: 'boot_done' }))
  }, [dispatch])

  // Host-side side effects for gesture events (network + store writes), mirroring
  // apps/g2-app's runSideEffects. Discriminates on the PREVIOUS state (state before the
  // event was reduced) so transitions fire exactly once; runs post-commit.
  const prevStateRef = useRef<G2Context['state'] | null>(null)
  useEffect(() => {
    if (!lastEvent || lastEvent.kind !== 'gesture') return
    const e = lastEvent
    const run = async (): Promise<void> => {
      const after = ctx
      const before = prevStateRef.current ?? after.state
      const sig = after.signals[after.cursor]
      if (before === 'signalDetail' && after.state === 'threadSummary' && sig?.conversationId) {
        wearer.setActive({ activeSignalId: sig.id, activeConversationId: sig.conversationId })
        try {
          const r = await api.post<{ summary: string; openQuestions: string[] }>(`/api/v1/conversations/${sig.conversationId}/summarize`)
          dispatch({
            kind: 'summary_ready',
            conversationId: sig.conversationId,
            lines: [r.summary, ...(r.openQuestions.slice(0, 1))].map((t) => ({ text: t, size: 'md' as const })),
          })
        } catch (err) {
          dispatch({ kind: 'error', code: 'AI_TIMEOUT', hint: err instanceof Error ? err.message.slice(0, 60) : 'Summary failed' })
        }
        return
      }
      if (e.gesture === 'double_press' && before === 'signalDetail' && sig) {
        await api.post(`/api/v1/signals/${sig.id}/save`)
        dispatch({ kind: 'toast', text: 'Saved to inbox', level: 'success' })
        void qc.invalidateQueries({ queryKey: ['g2-feed'] })
        return
      }
      if (e.gesture === 'long_press_release' && (before === 'signalDetail' || before === 'threadSummary')) {
        if (sig?.conversationId) {
          try {
            const r = await api.post<{ draftId: string; body: string; generatedBy: string }>('/api/v1/replies/draft', {
              conversationId: sig.conversationId, signalId: sig.id, style: 'concise',
            })
            const approved = await api.post<{ actionId: string; destination: string; expiresAt: string; snippet: string }>(`/api/v1/replies/${r.draftId}/approve`, {})
            wearer.setActive({ activeDraftId: r.draftId, activeDraftBody: r.body })
            dispatch({ kind: 'draft_ready', draft: { replyDraftId: r.draftId, body: r.body, destination: approved.destination } })
            dispatch({ kind: 'action_requested', actionId: approved.actionId, destination: approved.destination, snippet: approved.snippet, expiresAt: new Date(approved.expiresAt).getTime() })
          } catch (err) {
            dispatch({ kind: 'error', code: 'INTERNAL', hint: err instanceof Error ? err.message.slice(0, 60) : 'Draft failed' })
          }
        }
        return
      }
      if (before === 'replyPreview' && e.gesture === 'double_press' && sig?.conversationId) {
        try {
          if (after.pendingAction) {
            await api.post(`/api/v1/actions/${after.pendingAction.actionId}/cancel`).catch(() => undefined)
          }
          const r = await api.post<{ draftId: string; body: string }>('/api/v1/replies/draft', {
            conversationId: sig.conversationId, signalId: sig.id, style: 'concise',
          })
          const approved = await api.post<{ actionId: string; destination: string; expiresAt: string; snippet: string }>(`/api/v1/replies/${r.draftId}/approve`, {})
          wearer.setActive({ activeDraftId: r.draftId, activeDraftBody: r.body })
          dispatch({ kind: 'draft_ready', draft: { replyDraftId: r.draftId, body: r.body, destination: approved.destination } })
          dispatch({ kind: 'action_requested', actionId: approved.actionId, destination: approved.destination, snippet: approved.snippet, expiresAt: new Date(approved.expiresAt).getTime() })
        } catch (err) {
          dispatch({ kind: 'error', code: 'INTERNAL', hint: err instanceof Error ? err.message.slice(0, 60) : 'Regenerate failed' })
        }
        return
      }
      if (before === 'actionConfirm' && e.gesture === 'single_press' && after.pendingAction) {
        try {
          const r = await api.post<{ simulated: boolean }>(`/api/v1/actions/${after.pendingAction.actionId}/confirm`)
          dispatch({ kind: 'action_executed', ok: true, message: r.simulated ? 'Sent (simulator)' : 'Reply sent' })
          void qc.invalidateQueries()
        } catch (err) {
          dispatch({ kind: 'action_executed', ok: false, message: err instanceof Error ? err.message.slice(0, 50) : 'Send failed' })
        }
      }
    }
    void run()

  }, [lastEvent])

  // Track the pre-event state for transition discrimination. Declared AFTER the gesture
  // effect so that, within the same commit, the gesture handler reads the previous value.
  useEffect(() => {
    prevStateRef.current = ctx.state
  }, [ctx.state])

  // Map voice hook phase → machine events (deferred: external system → reducer).
  useEffect(() => {
    queueMicrotask(() => {
      if (voice.phase === 'listening') {
        dispatch({ kind: 'voice_started', mode: 'command' })
      } else if (voice.phase === 'transcribing' || voice.phase === 'executing') {
        if (voice.transcript) dispatch({ kind: 'voice_transcript', transcript: voice.transcript })
      } else if (voice.error) {
        dispatch({ kind: 'voice_failed', reason: voice.error })
      }
    })
  }, [voice.phase, voice.transcript, voice.error, dispatch])

  // Voice results surface as toasts.
  useEffect(() => {
    if (voice.spoken && voice.spoken !== lastSpeech.current) {
      lastSpeech.current = voice.spoken
      const spoken = voice.spoken
      queueMicrotask(() => dispatch({ kind: 'toast', text: spoken.slice(0, 60), level: 'success' }))
      void qc.invalidateQueries()
    }
  }, [voice.spoken, dispatch, qc])

  // Feed → machine (deferred subscription to external data).
  useEffect(() => {
    if (!feed.data) return
    queueMicrotask(() => dispatch({
      kind: 'signals_updated',
      signals: feed.data.signals.map((s) => ({
        id: s.id, sender: s.sender, title: s.title, priority: s.priority,
        urgency: s.urgency as G2SignalItem['urgency'], conversationId: s.conversationId,
      })),
    }))
  }, [feed.data, dispatch])

  // Render loop: redraw on machine updates + on countdown ticks.
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx2d = canvas.getContext('2d')
    if (!ctx2d) return
    const frame = renderG2Frame(ctx)
    ctx2d.fillStyle = '#000000'
    ctx2d.fillRect(0, 0, G2_DISPLAY.width, G2_DISPLAY.height)
    ctx2d.strokeStyle = 'rgba(255,255,255,0.18)'
    ctx2d.strokeRect(0.5, 0.5, G2_DISPLAY.width - 1, G2_DISPLAY.height - 1)

    const sizes: Record<string, number> = { xl: 44, lg: 30, md: 21, sm: 15 }
    let y = 42
    ctx2d.textBaseline = 'top'
    for (const line of frame.lines) {
      ctx2d.font = `${line.emphasis ? '700' : '400'} ${sizes[line.size]}px Inter, system-ui, sans-serif`
      ctx2d.fillStyle = line.emphasis ? '#FFFFFF' : 'rgba(255,255,255,0.85)'
      const maxWidth = G2_DISPLAY.width - 56
      let text = line.text
      if (ctx2d.measureText(text).width > maxWidth) {
        while (text.length > 0 && ctx2d.measureText(text + '…').width > maxWidth) text = text.slice(0, -1)
        text += '…'
      }
      ctx2d.fillText(text, 28, y)
      y += sizes[line.size] + (line.size === 'sm' ? 8 : 14)
    }
    ctx2d.font = '300 13px Inter, system-ui, sans-serif'
    ctx2d.fillStyle = 'rgba(255,255,255,0.5)'
    ctx2d.fillText(frame.footer, 28, G2_DISPLAY.height - 26)
    ctx2d.fillText('GLANCEWIRE', G2_DISPLAY.width - 118, G2_DISPLAY.height - 26)

    if (frame.pulse !== 'none') {
      const r = frame.pulse === 'listening' ? 5 + 2 * Math.sin(Date.now() / 180) : frame.pulse === 'processing' ? 4 + 1.6 * Math.sin(Date.now() / 220) : 5
      ctx2d.beginPath()
      ctx2d.arc(G2_DISPLAY.width - 24, 24, Math.max(2.4, r), 0, Math.PI * 2)
      ctx2d.fillStyle = 'rgba(255,255,255,0.9)'
      ctx2d.fill()
    }
    if (frame.pulse === 'listening') {
      ctx2d.fillStyle = 'rgba(255,255,255,0.75)'
      for (let i = 0; i < 9; i++) {
        const h = 6 + Math.abs(Math.sin(Date.now() / 140 + i)) * 12
        ctx2d.fillRect(28 + i * 8, y + 6, 4, h)
      }
    }
  }, [ctx, tick])

  // Countdown ticker for confirm/listening visuals.
  useEffect(() => {
    const t = setInterval(() => setTick((n) => n + 1), 500)
    return () => clearInterval(t)
  }, [])

  const gesture = useCallback((g: G2GestureType) => dispatch({ kind: 'gesture', gesture: g }), [dispatch])

  // Keyboard bindings.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT' || (e.target as HTMLElement)?.tagName === 'TEXTAREA') return
      const match = gestureOrder.find((g) => g.key === e.key)
      if (match) {
        e.preventDefault()
        gesture(match.g)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [gesture])

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <p className="gw-mono">576 × 288 · monochrome · canonical state machine (shared with apps/g2-app)</p>
        <span className="gw-mono normal-case">state: {ctx.state}</span>
      </div>
      <div className="mx-auto" style={{ maxWidth: G2_DISPLAY.width }}>
        <canvas
          ref={canvasRef}
          width={G2_DISPLAY.width}
          height={G2_DISPLAY.height}
          className="w-full rounded-lg border border-white/20 shadow-[0_0_40px_rgba(131,229,180,0.08)]"
          role="img"
          aria-label={`G2 simulator display, state ${ctx.state}. ${renderG2Frame(ctx).lines.map((line) => line.text).join('. ')}`}
          onClick={() => gesture('single_press')}
          onDoubleClick={() => gesture('double_press')}
        />
      </div>
      <div className="flex flex-wrap justify-center gap-2" aria-label="Gesture controls">
        {gestureOrder.map(({ g, label, key }) => (
          <Button key={g} size="sm" variant="outline" onClick={() => gesture(g)}>
            {label} <kbd className="gw-mono ml-1 opacity-60">{key}</kbd>
          </Button>
        ))}
        <Button size="sm" variant="outline" onClick={() => dispatch({ kind: 'connectivity', online: !ctx.online })}>
          {ctx.online ? 'Simulate offline' : 'Simulate reconnect'}
        </Button>
      </div>
      <div className="flex flex-wrap justify-center gap-2">
        <Button size="sm" onClick={() => voice.startListening()} disabled={!ctx.voiceEnabled || voice.isActive} className={!ctx.voiceEnabled ? 'opacity-50' : ''}>
          {voice.phase === 'listening' ? 'Listening…' : 'Hold-to-talk (voice)'}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => voice.cancel()} disabled={!voice.isActive}>Cancel voice</Button>
      </div>
      {voice.spoken && <p className="text-center text-sm text-signal" role="status">“{voice.spoken}”</p>}
      {voice.error && <p className="text-center text-xs text-warn" role="alert">{voice.error}</p>}
    </div>
  )
}
