'use client'

/**
 * Voice capture hook (EPIC 06 client side): getUserMedia → 16kHz mono PCM →
 * WAV encode (in-memory) → POST /voice/transcribe → POST /voice/command.
 * Falls back to typed input when the microphone is unavailable (e.g. iframe
 * permission policies). Raw audio is never persisted anywhere.
 */
import { useCallback, useRef, useState } from 'react'
import { api } from './api-client'
import { useWearer } from './wearer-store'

export type VoicePhase = 'idle' | 'listening' | 'transcribing' | 'executing' | 'denied'

interface VoiceState {
  phase: VoicePhase
  transcript: string | null
  spoken: string | null
  error: string | null
}

export const useVoice = () => {
  const [state, setState] = useState<VoiceState>({ phase: 'idle', transcript: null, spoken: null, error: null })
  const ctxRef = useRef<{ stream: MediaStream | null; audioCtx: AudioContext | null; processor: ScriptProcessorNode | null; chunks: Float32Array[]; sampleRate: number }>({ stream: null, audioCtx: null, processor: null, chunks: [], sampleRate: 16_000 })
  const timeoutRef = useRef<number | null>(null)
  const wearer = useWearer()

  const encodeWav = (samples: Float32Array[], sampleRate: number): ArrayBuffer => {
    const total = samples.reduce((n, c) => n + c.length, 0)
    const buffer = new ArrayBuffer(44 + total * 2)
    const view = new DataView(buffer)
    const wstr = (off: number, s: string) => { for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i)) }
    wstr(0, 'RIFF'); view.setUint32(4, 36 + total * 2, true); wstr(8, 'WAVE')
    wstr(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true)
    view.setUint32(24, sampleRate, true); view.setUint32(28, sampleRate * 2, true)
    view.setUint16(32, 2, true); view.setUint16(34, 16, true)
    wstr(36, 'data'); view.setUint32(40, total * 2, true)
    let off = 44
    for (const chunk of samples) {
      for (let i = 0; i < chunk.length; i++, off += 2) {
        const s = Math.max(-1, Math.min(1, chunk[i]))
        view.setInt16(off, s < 0 ? s * 0x8000 : s * 0x7FFF, true)
      }
    }
    return buffer
  }

  const stopCapture = useCallback((): { chunks: Float32Array[]; sampleRate: number } => {
    const { stream, audioCtx, processor, chunks, sampleRate } = ctxRef.current
    processor?.disconnect()
    stream?.getTracks().forEach((t) => t.stop())
    void audioCtx?.close()
    ctxRef.current = { stream: null, audioCtx: null, processor: null, chunks: [], sampleRate: 16_000 }
    return { chunks, sampleRate }
  }, [])

  const toBase64 = (buf: ArrayBuffer): string => {
    const bytes = new Uint8Array(buf)
    let binary = ''
    const CHUNK = 0x8000
    for (let i = 0; i < bytes.length; i += CHUNK) {
      binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK))
    }
    return btoa(binary)
  }

  /** Execute a transcript (from ASR or typed text) through the voice command endpoint. */
  const executeTranscript = useCallback(async (transcript: string, source: 'asr' | 'text') => {
    setState((s) => ({ ...s, phase: 'executing', transcript, error: null }))
    const headers: Record<string, string> = {
      'x-gw-voice-context': JSON.stringify({
        conversationId: wearer.activeConversationId,
        signalId: wearer.activeSignalId,
        replyDraftId: wearer.activeDraftId,
      }),
    }
    const result = await api.post<{
      intent: string; spoken: string; detail?: Record<string, unknown>
      requiresConfirmation?: { actionId: string; destination: string; snippet: string; expiresAt: string }
    }>('/api/v1/voice/command', { transcript, source }, headers)
    setState((s) => ({ ...s, phase: 'idle', spoken: result.spoken }))
    wearer.setActive({ activeDraftId: null, activeDraftBody: null })
    return result
  }, [wearer])

  const startListening = useCallback(async (maxMs = 6000): Promise<void> => {
    if (ctxRef.current.stream) return
    setState({ phase: 'listening', transcript: null, spoken: null, error: null })
    ctxRef.current.chunks = []
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true } })
      const audioCtx = new AudioContext()
      const source = audioCtx.createMediaStreamSource(stream)
      const processor = audioCtx.createScriptProcessor(4096, 1, 1)
      processor.onaudioprocess = (e) => {
        ctxRef.current.chunks.push(new Float32Array(e.inputBuffer.getChannelData(0)))
      }
      source.connect(processor)
      processor.connect(audioCtx.destination)
      ctxRef.current = { stream, audioCtx, processor, chunks: [], sampleRate: audioCtx.sampleRate }
      // Hard cap: the microphone is never left active indefinitely.
      timeoutRef.current = window.setTimeout(async () => {
        timeoutRef.current = null
        const captured = stopCapture()
        if (captured.chunks.length === 0) {
          setState((s) => s.phase === 'listening' ? { ...s, phase: 'idle', error: null } : s)
          return
        }
        const wav = encodeWav(captured.chunks, captured.sampleRate)
        if (wav.byteLength < 2000) {
          setState((s) => ({ ...s, phase: 'idle', error: 'Heard nothing long enough to transcribe — use the text box.' }))
          return
        }
        setState((s) => ({ ...s, phase: 'transcribing' }))
        try {
          const tr = await api.post<{ transcript: string }>('/api/v1/voice/transcribe', { audioBase64: toBase64(wav), mimeType: 'audio/wav' })
          await executeTranscript(tr.transcript, 'asr')
        } catch (err) {
          setState((s) => ({ ...s, phase: 'idle', error: err instanceof Error ? err.message : 'Transcription failed' }))
        }
      }, maxMs)
    } catch {
      setState((s) => ({ ...s, phase: 'denied', error: 'Microphone unavailable — type your command below instead.' }))
    }
  }, [executeTranscript, stopCapture])

  const cancel = useCallback(() => {
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current)
      timeoutRef.current = null
    }
    stopCapture()
    setState({ phase: 'idle', transcript: null, spoken: null, error: null })
  }, [stopCapture])

  const sendText = useCallback(async (text: string) => {
    setState((s) => ({ ...s, error: null }))
    try {
      return await executeTranscript(text, 'text')
    } catch (err) {
      setState((s) => ({ ...s, phase: 'idle', error: err instanceof Error ? err.message : 'Command failed' }))
      return null
    }
  }, [executeTranscript])

  return { ...state, startListening, cancel, sendText, isActive: state.phase !== 'idle' }
}
