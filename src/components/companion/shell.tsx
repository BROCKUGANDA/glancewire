'use client'

/**
 * SIGNAL ATLAS companion shell — sidebar navigation, connection heartbeat topbar,
 * focus profile switcher, sticky footer. Responsive: sidebar collapses to a
 * horizontal rail on mobile. Keyboard navigable, screen-reader labeled.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { api } from './api-client'
import { useWearer } from './wearer-store'
import { cn } from '@/lib/utils'
import {
  Activity, BrainCircuit, GaugeCircle, GitBranch, Headphones, History,
  LayoutDashboard, Mail, MessageSquareText, Mic2, Radar, ShieldCheck,
  Smartphone, Stethoscope, Radio,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'

export type SectionKey =
  | 'overview' | 'inbox' | 'conversations' | 'commitments' | 'reply' | 'telegram'
  | 'profiles' | 'intelligence' | 'privacy' | 'history' | 'device' | 'help'

export const SECTIONS: Array<{ key: SectionKey; label: string; icon: LucideIcon }> = [
  { key: 'overview', label: 'Overview', icon: LayoutDashboard },
  { key: 'inbox', label: 'Signal Inbox', icon: Radar },
  { key: 'conversations', label: 'Conversations', icon: MessageSquareText },
  { key: 'commitments', label: 'Commitments', icon: GitBranch },
  { key: 'reply', label: 'Reply Studio', icon: Mic2 },
  { key: 'telegram', label: 'Telegram Connections', icon: Radio },
  { key: 'profiles', label: 'Focus Profiles', icon: Headphones },
  { key: 'intelligence', label: 'Intelligence Settings', icon: BrainCircuit },
  { key: 'privacy', label: 'Privacy & Security', icon: ShieldCheck },
  { key: 'history', label: 'Activity History', icon: History },
  { key: 'device', label: 'Device Management', icon: Smartphone },
  { key: 'help', label: 'Help & Diagnostics', icon: Stethoscope },
]

interface FeedData {
  signals: Array<{ id: string; priority: number; urgency: string }>
  focusProfile: string
  voiceEnabled: boolean
}

export function Shell(props: {
  section: SectionKey
  onSection: (s: SectionKey) => void
  children: React.ReactNode
  voiceBar: React.ReactNode
}) {
  const qc = useQueryClient()
  const { data: feed } = useQuery<FeedData>({
    queryKey: ['g2-feed'],
    queryFn: () => api.get('/api/v1/g2/feed'),
    refetchInterval: 4000,
  })
  const { activeSignalId } = useWearer()

  const activateProfile = async (key: string) => {
    try {
      await api.patch('/api/v1/profiles', { key, activate: true })
      void qc.invalidateQueries({ queryKey: ['g2-feed'] })
      void qc.invalidateQueries({ queryKey: ['profiles'] })
      void qc.invalidateQueries({ queryKey: ['overview'] })
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Profile switch failed')
    }
  }

  const activeProfile = feed?.focusProfile ?? '—'
  const urgentCount = feed?.signals.filter((s) => s.urgency === 'CRITICAL' || s.urgency === 'HIGH').length ?? 0

  return (
    <div className="min-h-screen flex flex-col" role="application" aria-label="GLANCEWIRE companion">
      {/* Topbar */}
      <header className="gw-panel sticky top-0 z-40 border-b flex items-center gap-3 px-4 h-14">
        <div className="flex items-center gap-2.5 mr-auto">
          <span className="relative flex h-8 w-8 items-center justify-center">
            <img src="/logo-mark.svg" alt="" width={32} height={32} className="h-8 w-8 rounded-[8px] border border-signal/20" />
            {urgentCount > 0 && (
              <span className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full border border-background bg-signal gw-pulse" aria-hidden />
            )}
          </span>
          <div className="leading-tight">
            <div className="font-semibold tracking-[0.18em] text-sm">GLANCEWIRE</div>
            <div className="gw-mono hidden sm:block">Signal Atlas · AI Azimara</div>
          </div>
        </div>

        <div className="hidden md:flex items-center gap-2 gw-mono" aria-live="polite">
          <Activity className="h-3.5 w-3.5 text-signal" aria-hidden />
          <span>{feed?.signals.length ?? 0} signals · {urgentCount} urgent</span>
        </div>

        <div className="flex items-center gap-2">
          <label htmlFor="profile-switcher" className="gw-mono sr-only">Active focus profile</label>
          <select
            id="profile-switcher"
            value={activeProfile}
            onChange={(e) => void activateProfile(e.target.value)}
            className="gw-mono bg-transparent border border-border rounded-md px-2 py-1.5 text-secondary-foreground text-xs focus-visible:ring-2 focus-visible:ring-ring"
            aria-label="Switch focus profile"
          >
            {['DEEP_WORK', 'MEETING', 'WALKING', 'PERSONAL', 'COMMUNITY_MANAGER', 'CUSTOM'].map((k) => (
              <option key={k} value={k} className="bg-popover text-foreground">{k.replace('_', ' ')}</option>
            ))}
          </select>
          {activeSignalId && (
            <span className="gw-mono hidden lg:flex items-center gap-1 text-signal/80">
              <GaugeCircle className="h-3.5 w-3.5" aria-hidden /> active signal selected
            </span>
          )}
        </div>
      </header>

      <div className="flex flex-1 min-h-0">
        {/* Sidebar (desktop) */}
        <nav aria-label="Companion sections" className="hidden lg:flex flex-col gap-0.5 w-60 shrink-0 py-4 px-3 border-r border-border/60 overflow-y-auto gw-scroll">
          {SECTIONS.map(({ key, label, icon: Icon }) => (
            <button
              key={key}
              onClick={() => props.onSection(key)}
              aria-current={props.section === key ? 'page' : undefined}
              className={cn(
                'flex items-center gap-2.5 px-3 py-2 rounded-md text-sm text-left transition-colors',
                props.section === key
                  ? 'bg-accent text-accent-foreground border border-signal/30'
                  : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground border border-transparent',
              )}
            >
              <Icon className="h-4 w-4 shrink-0" aria-hidden />
              {label}
            </button>
          ))}
          <div className="gw-divider my-3" aria-hidden />
          <div className="gw-mono px-3">v1.0.0 · sandbox build</div>
        </nav>

        {/* Mobile rail */}
        <div className="lg:hidden fixed bottom-0 inset-x-0 z-40 gw-panel border-t flex overflow-x-auto gw-scroll" role="navigation" aria-label="Companion sections (mobile)">
          {SECTIONS.map(({ key, label, icon: Icon }) => (
            <button
              key={key}
              onClick={() => props.onSection(key)}
              aria-current={props.section === key ? 'page' : undefined}
              className={cn('flex flex-col items-center gap-1 px-3 py-2 text-[10px] min-w-[72px]', props.section === key ? 'text-signal' : 'text-muted-foreground')}
            >
              <Icon className="h-4 w-4" aria-hidden />
              {label.split(' ')[0]}
            </button>
          ))}
        </div>

        {/* Content */}
        <main className="flex-1 min-w-0 px-4 sm:px-6 py-6 pb-28 lg:pb-24" role="main">
          {props.children}
        </main>
      </div>

      {/* Voice command bar */}
      <div className="sticky bottom-0 z-30 hidden lg:block">{props.voiceBar}</div>

      <footer className="mt-auto border-t border-border/60 py-3 px-6 flex items-center justify-between gw-mono">
        <span>AI Azimara © 2026 — Even Realities Heads Up Hackathon</span>
        <span className="hidden sm:inline">Privacy before convenience · every action auditable</span>
      </footer>
    </div>
  )
}
