'use client'

/**
 * Voice command bar — global wearable-style voice input (EPIC 06) with typed
 * fallback. Mic permission denied (common in preview iframes) degrades gracefully.
 */
import { useState } from 'react'
import { useWearer } from './wearer-store'
import { useVoice } from './use-voice'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import { Mic, MicOff, Send } from 'lucide-react'

export function VoiceBar() {
  const voice = useVoice()
  const wearer = useWearer()
  const [text, setText] = useState('')

  const send = async () => {
    if (!text.trim()) return
    const result = await voice.sendText(text.trim())
    setText('')
    if (result?.requiresConfirmation) {
      wearer.setActive({ activeDraftId: null })
    }
  }

  const phaseLabel = voice.phase === 'listening' ? 'Listening…'
    : voice.phase === 'transcribing' ? 'Transcribing…'
    : voice.phase === 'executing' ? 'Working…'
    : voice.phase === 'denied' ? 'Mic unavailable — type instead'
    : null

  return (
    <div className="gw-panel border-t px-4 py-2.5" role="region" aria-label="Voice commands">
      <div className="flex items-center gap-3 max-w-4xl mx-auto">
        <Button
          size="sm"
          variant={voice.phase === 'listening' ? 'default' : 'outline'}
          onClick={() => (voice.phase === 'listening' ? voice.cancel() : void voice.startListening())}
          aria-label={voice.phase === 'listening' ? 'Stop listening' : 'Start voice command'}
        >
          {voice.phase === 'listening' ? <MicOff className="h-4 w-4" aria-hidden /> : <Mic className="h-4 w-4" aria-hidden />}
          {phaseLabel ?? 'Voice command'}
        </Button>

        {voice.phase === 'listening' && (
          <span className="gw-listening" aria-hidden>
            {[0, 1, 2, 3, 4, 5, 6].map((i) => (
              <span key={i} className="gw-wave-bar w-1 rounded bg-signal" style={{ height: `${8 + (i % 3) * 4}px`, animationDelay: `${i * 90}ms` }} />
            ))}
          </span>
        )}
        {voice.spoken && voice.phase === 'idle' && (
          <span className={cn('text-sm truncate', voice.spoken.includes('did not catch') ? 'text-warn' : 'text-signal')} role="status">
            “{voice.spoken}”
          </span>
        )}
        {voice.error && <span className="text-xs text-warn" role="alert">{voice.error}</span>}

        <form
          className="ml-auto flex gap-2 flex-1 max-w-md"
          onSubmit={(e) => { e.preventDefault(); void send() }}
        >
          <Input
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder='Type a command — "What matters?" · "Draft a reply" · "Send this reply"'
            aria-label="Typed voice command"
            className="text-sm h-9"
            maxLength={400}
          />
          <Button size="sm" variant="outline" type="submit" disabled={!text.trim() || voice.phase === 'executing'} aria-label="Send command">
            <Send className="h-4 w-4" aria-hidden />
          </Button>
        </form>
      </div>
    </div>
  )
}
