'use client'

/**
 * GLANCEWIRE companion — single-route application.
 * Boot: session bootstrap → SIGNAL ATLAS shell → active section.
 */
import { useEffect, useState } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { Shell, type SectionKey } from '@/components/companion/shell'
import { VoiceBar } from '@/components/companion/voice-bar'
import { Overview } from '@/components/companion/overview'
import { SignalInbox } from '@/components/companion/signal-inbox'
import { Conversations } from '@/components/companion/conversations'
import { Commitments } from '@/components/companion/commitments'
import { ReplyStudio } from '@/components/companion/reply-studio'
import { TelegramConnections } from '@/components/companion/telegram'
import { Profiles } from '@/components/companion/profiles'
import { Intelligence } from '@/components/companion/intelligence'
import { Privacy } from '@/components/companion/privacy'
import { History } from '@/components/companion/history'
import { DeviceManagement } from '@/components/companion/device'
import { Help } from '@/components/companion/help'
import { ensureSession } from '@/components/companion/api-client'

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: 1, refetchOnWindowFocus: false, staleTime: 2_000 },
    mutations: { retry: 0 },
  },
})

function Boot({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<'booting' | 'ready' | 'error'>('booting')
  const [message, setMessage] = useState('')

  useEffect(() => {
    ensureSession()
      .then(() => setState('ready'))
      .catch((err: Error) => {
        setMessage(err.message)
        setState('error')
      })
  }, [])

  if (state === 'booting') {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-4" role="status" aria-live="polite">
        <div className="relative flex h-20 w-20 items-center justify-center">
          <span className="absolute inset-3 rounded-2xl bg-signal/15 blur-2xl" aria-hidden />
          <img src="/logo-mark.svg" alt="" width={72} height={72} className="relative h-[72px] w-[72px] rounded-[16px] border border-signal/25 gw-pulse" />
        </div>
        <div className="text-center">
          <div className="font-semibold tracking-[0.24em] text-lg">GLANCEWIRE</div>
          <div className="gw-mono mt-1">Your digital world. Only what matters.</div>
          <div className="gw-mono mt-3 normal-case">establishing session…</div>
        </div>
      </div>
    )
  }
  if (state === 'error') {
    return (
      <div className="min-h-screen flex items-center justify-center p-6" role="alert">
        <div className="gw-panel rounded-lg p-6 max-w-md text-center space-y-3">
          <div className="font-semibold tracking-widest text-crit">SESSION FAILED</div>
          <p className="text-sm text-muted-foreground">{message}</p>
          <button
            className="gw-mono text-signal underline underline-offset-4"
            onClick={() => { setState('booting'); ensureSession().then(() => setState('ready')).catch((e: Error) => { setMessage(e.message); setState('error') }) }}
          >
            Retry
          </button>
        </div>
      </div>
    )
  }
  return <>{children}</>
}

function Companion() {
  const [section, setSection] = useState<SectionKey>('overview')
  return (
    <Shell section={section} onSection={setSection} voiceBar={<VoiceBar />}>
      {section === 'overview' && <Overview go={setSection} />}
      {section === 'inbox' && <SignalInbox go={setSection} />}
      {section === 'conversations' && <Conversations go={setSection} />}
      {section === 'commitments' && <Commitments />}
      {section === 'reply' && <ReplyStudio />}
      {section === 'telegram' && <TelegramConnections />}
      {section === 'profiles' && <Profiles />}
      {section === 'intelligence' && <Intelligence />}
      {section === 'privacy' && <Privacy />}
      {section === 'history' && <History />}
      {section === 'device' && <DeviceManagement />}
      {section === 'help' && <Help />}
    </Shell>
  )
}

export default function Page() {
  return (
    <QueryClientProvider client={queryClient}>
      <Boot>
        <Companion />
      </Boot>
    </QueryClientProvider>
  )
}
