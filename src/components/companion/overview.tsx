'use client'

/**
 * Overview — the dashboard: counts, priority distribution, delivery stats, daily
 * brief. Real data only; empty states say "no events" rather than faking signal.
 */
import { useMutation, useQuery } from '@tanstack/react-query'
import { api } from './api-client'
import { Skeleton } from '@/components/ui/skeleton'
import { AlertTriangle, Inbox, MessageSquareReply, Radio, Smartphone, Sparkles } from 'lucide-react'
import type { SectionKey } from './shell'

interface OverviewData {
  counts: { activeSignals: number; urgent: number; replyNeeded: number; openCommitments: number; conversations: number; messages24h: number }
  topSignals: Array<{ id: string; title: string; senderName: string; priority: number; urgency: string; sourceChannel: string }>
  deliveries: { delivered: number; suppressed: number; reasons: string[] }
  device: { id: string; name: string; status: string; lastSeenAt: string | null } | null
  integrations: Array<{ id: string; provider: string; status: string; displayName: string }>
}

interface BriefData {
  narrative: string
  importantEvents: Array<{ id: string; title: string; priority: number; source: string; at: string }>
  unansweredQuestions: Array<{ id: string; description: string; at: string }>
  outstandingCommitments: Array<{ id: string; description: string; dueLabel: string | null; inferred: boolean; confidence: number }>
  followUps: string[]
  generatedBy: string
  evidenceNote: string
}

const StatCard = (p: { label: string; value: number; icon: React.ReactNode; onClick?: () => void; tone?: 'default' | 'warn' | 'crit' }) => (
  <button
    onClick={p.onClick}
    className={`gw-panel rounded-lg p-4 text-left flex flex-col gap-2 hover:border-signal/40 transition-colors ${p.onClick ? 'cursor-pointer' : 'cursor-default'}`}
    aria-label={`${p.label}: ${p.value}`}
  >
    <div className="flex items-center justify-between">
      <span className="gw-mono">{p.label}</span>
      <span className={p.tone === 'crit' ? 'text-crit' : p.tone === 'warn' ? 'text-warn' : 'text-signal'}>{p.icon}</span>
    </div>
    <span className={`gw-count text-3xl ${p.tone === 'crit' ? 'text-crit' : p.tone === 'warn' ? 'text-warn' : 'text-foreground'}`}>{p.value}</span>
  </button>
)

export function Overview({ go }: { go: (s: SectionKey) => void }) {
  const { data, isLoading } = useQuery<OverviewData>({
    queryKey: ['overview'],
    queryFn: () => api.get('/api/v1/overview'),
    refetchInterval: 5000,
  })
  const brief = useMutation<BriefData, Error>({
    mutationFn: () => api.post('/api/v1/brief'),
  })

  return (
    <div className="space-y-6 max-w-6xl">
      <div>
        <h1 className="text-xl font-semibold tracking-wide">Overview</h1>
        <p className="gw-mono mt-1">One important signal at a time — here is the shape of your day.</p>
      </div>

      {isLoading ? (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-24 rounded-lg" />)}
        </div>
      ) : data ? (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <StatCard label="Active signals" value={data.counts.activeSignals} icon={<Sparkles className="h-4 w-4" />} onClick={() => go('inbox')} />
            <StatCard label="Urgent" value={data.counts.urgent} icon={<AlertTriangle className="h-4 w-4" />} tone={data.counts.urgent > 0 ? 'crit' : 'default'} onClick={() => go('inbox')} />
            <StatCard label="Replies needed" value={data.counts.replyNeeded} icon={<MessageSquareReply className="h-4 w-4" />} tone={data.counts.replyNeeded > 0 ? 'warn' : 'default'} onClick={() => go('reply')} />
            <StatCard label="Open commitments" value={data.counts.openCommitments} icon={<Inbox className="h-4 w-4" />} onClick={() => go('commitments')} />
          </div>

          <div className="grid lg:grid-cols-2 gap-4">
            {/* Daily brief */}
            <section className="gw-panel rounded-lg p-5" aria-label="Daily signal brief">
              <div className="flex items-center justify-between mb-3">
                <h2 className="text-sm font-semibold tracking-wider">DAILY SIGNAL BRIEF</h2>
                <button
                  onClick={() => brief.mutate()}
                  disabled={brief.isPending}
                  className="gw-mono border border-signal/40 text-signal rounded px-2.5 py-1 hover:bg-accent disabled:opacity-50"
                >
                  {brief.isPending ? 'Composing…' : 'Compose brief'}
                </button>
              </div>
              {brief.data ? (
                <div className="space-y-3 text-sm">
                  <p className="text-foreground/90">{brief.data.narrative}</p>
                  <div className="gw-divider" aria-hidden />
                  <ul className="space-y-1.5 gw-mono normal-case">
                    <li>Important events: {brief.data.importantEvents.length}</li>
                    <li>Unanswered questions: {brief.data.unansweredQuestions.length}</li>
                    <li>Outstanding commitments: {brief.data.outstandingCommitments.length}</li>
                  </ul>
                  {brief.data.outstandingCommitments.slice(0, 3).map((c) => (
                    <div key={c.id} className="text-xs text-muted-foreground">
                      • {c.description.slice(0, 90)} {c.dueLabel ? `— due ${c.dueLabel}` : ''} <span className="gw-mono">(confidence {c.confidence}%)</span>
                    </div>
                  ))}
                  <p className="gw-mono normal-case text-[10px]">{brief.data.evidenceNote}</p>
                  <p className="gw-mono normal-case text-[10px]">Generated by: {brief.data.generatedBy === 'ai' ? 'AI narrative over real data' : 'deterministic engine'}</p>
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">Compose a brief to aggregate the last 24h — built strictly from real events, evidence-linked.</p>
              )}
              {brief.error && <p className="text-xs text-crit mt-2" role="alert">Brief failed: {brief.error.message}</p>}
            </section>

            {/* Delivery + systems */}
            <section className="gw-panel rounded-lg p-5" aria-label="Delivery and systems">
              <h2 className="text-sm font-semibold tracking-wider mb-3">WEARABLE DELIVERY · LAST 24H</h2>
              <div className="grid grid-cols-2 gap-3 text-sm mb-4">
                <div className="rounded-md border border-signal/25 p-3">
                  <div className="gw-count text-2xl text-signal">{data.deliveries.delivered}</div>
                  <div className="gw-mono mt-1">delivered to G2</div>
                </div>
                <div className="rounded-md border border-border p-3">
                  <div className="gw-count text-2xl text-muted-foreground">{data.deliveries.suppressed}</div>
                  <div className="gw-mono mt-1">suppressed by profiles</div>
                </div>
              </div>
              {data.deliveries.reasons.length > 0 && (
                <p className="text-xs text-muted-foreground mb-4">
                  Suppression reasons: {[...new Set(data.deliveries.reasons)].slice(0, 2).join(' · ')}
                </p>
              )}
              <div className="gw-divider my-3" aria-hidden />
              <h2 className="text-sm font-semibold tracking-wider mb-2">SYSTEMS</h2>
              <ul className="space-y-1.5 text-sm">
                {data.device && (
                  <li className="flex items-center gap-2">
                    <Smartphone className="h-3.5 w-3.5 text-signal" aria-hidden />
                    {data.device.name} <span className="gw-mono normal-case">{data.device.status.toLowerCase()}</span>
                  </li>
                )}
                {data.integrations.map((i) => (
                  <li key={i.id} className="flex items-center gap-2">
                    <Radio className={`h-3.5 w-3.5 ${i.status === 'CONNECTED' ? 'text-signal' : 'text-muted-foreground'}`} aria-hidden />
                    {i.displayName} <span className="gw-mono normal-case">{i.status.toLowerCase()}</span>
                  </li>
                ))}
              </ul>
            </section>
          </div>

          {/* Top signals */}
          <section className="gw-panel rounded-lg p-5" aria-label="Top signals">
            <h2 className="text-sm font-semibold tracking-wider mb-3">TOP SIGNALS</h2>
            {data.topSignals.length === 0 ? (
              <p className="text-sm text-muted-foreground">No active signals. Inject a clearly-labeled simulator scenario from Telegram Connections, or connect a real bot.</p>
            ) : (
              <ol className="space-y-2">
                {data.topSignals.map((s, idx) => (
                  <li key={s.id} className="flex items-start gap-3">
                    <span className="gw-count text-lg text-signal w-8">{s.priority}</span>
                    <div className="min-w-0">
                      <div className="text-sm truncate">{s.senderName} — {s.title}</div>
                      <div className="gw-mono normal-case">P{s.priority} · {s.urgency.toLowerCase()} · {s.sourceChannel.toLowerCase()}{idx === 0 ? ' · highest priority' : ''}</div>
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </section>
        </>
      ) : (
        <p className="text-sm text-crit" role="alert">Failed to load overview — retry shortly.</p>
      )}
    </div>
  )
}
