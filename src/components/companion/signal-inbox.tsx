'use client'

/**
 * Signal Inbox — priority feed with filters, dismiss/save, evidence and
 * conversation handoff. Every signal shows its explainable reason.
 */
import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { api } from './api-client'
import { useWearer } from './wearer-store'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'
import { ArrowRight, Bookmark, ShieldOff, Zap } from 'lucide-react'
import type { SectionKey } from './shell'

interface SignalItem {
  id: string; title: string; explanation: string; senderName: string
  priority: number; urgency: string; importance: string; actionability: string
  confidence: number; reason: string; suggestedAction: string | null
  sourceChannel: string; status: string; generatedBy: string
  conversationId: string | null; createdAt: string; expiresAt: string | null
  deliveredToG2: boolean
}

const urgencyBadge = (u: string): { label: string; className: string } =>
  u === 'CRITICAL' ? { label: 'CRITICAL', className: 'bg-crit/15 text-crit border-crit/40' }
  : u === 'HIGH' ? { label: 'HIGH', className: 'bg-warn/15 text-warn border-warn/40' }
  : { label: u, className: 'bg-signal/10 text-signal border-signal/30' }

export function SignalInbox({ go }: { go: (s: SectionKey) => void }) {
  const [filter, setFilter] = useState<'all' | 'reply' | 'saved'>('all')
  const qc = useQueryClient()
  const { setActive, activeSignalId } = useWearer()

  const path = filter === 'reply' ? '/api/v1/signals?actionability=REPLY_REQUESTED' : filter === 'saved' ? '/api/v1/signals?status=SAVED' : '/api/v1/signals'
  const { data, isLoading, error, refetch, isRefetching } = useQuery<{ signals: SignalItem[]; count: number }>({
    queryKey: ['signals', filter],
    queryFn: () => api.get(path),
    refetchInterval: 6000,
  })

  const act = useMutation({
    mutationFn: ({ id, action }: { id: string; action: 'dismiss' | 'save' }) => api.post(`/api/v1/signals/${id}/${action}`),
    onSuccess: (_d, v) => {
      toast.success(v.action === 'save' ? 'Signal saved' : 'Signal dismissed')
      void qc.invalidateQueries({ queryKey: ['signals'] })
      void qc.invalidateQueries({ queryKey: ['overview'] })
      void qc.invalidateQueries({ queryKey: ['g2-feed'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  return (
    <div className="space-y-5 max-w-6xl">
      <div className="flex flex-wrap items-center gap-3 justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-wide">Signal Inbox</h1>
          <p className="gw-mono mt-1">Priority-ordered · explainable · evidence-linked</p>
        </div>
        <div className="flex gap-1.5" role="tablist" aria-label="Signal filters">
          {(['all', 'reply', 'saved'] as const).map((f) => (
            <button
              key={f}
              role="tab"
              aria-selected={filter === f}
              onClick={() => setFilter(f)}
              className={cn('gw-mono px-3 py-1.5 rounded-md border', filter === f ? 'border-signal/50 text-signal bg-accent' : 'border-border text-muted-foreground hover:text-foreground')}
            >
              {f === 'all' ? 'All' : f === 'reply' ? 'Needs reply' : 'Saved'}
            </button>
          ))}
        </div>
      </div>

      {isLoading ? (
        <div className="space-y-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-24 rounded-lg" />)}</div>
      ) : error ? (
        <div className="gw-panel rounded-lg p-5 text-sm">
          <p className="text-crit" role="alert">Could not load signals: {error.message}</p>
          <Button variant="outline" size="sm" className="mt-3" onClick={() => void refetch()} disabled={isRefetching}>Retry</Button>
        </div>
      ) : !data || data.signals.length === 0 ? (
        <div className="gw-panel rounded-lg p-8 text-center space-y-2">
          <Zap className="h-8 w-8 mx-auto text-mossline" aria-hidden />
          <p className="text-sm text-muted-foreground">
            {filter === 'saved' ? 'No saved signals yet.' : 'No active signals. All quiet — exactly as it should be when nothing matters.'}
          </p>
          <button className="gw-mono text-signal underline-offset-2 hover:underline" onClick={() => go('telegram')}>
            Inject a labeled simulator scenario →
          </button>
        </div>
      ) : (
        <ul className="space-y-3">
          {data.signals.map((s, idx) => {
            const b = urgencyBadge(s.urgency)
            const active = activeSignalId === s.id
            return (
              <li key={s.id} className={cn('gw-panel rounded-lg p-4 gw-arrival', active && 'border-signal/50')} style={{ animationDelay: `${idx * 30}ms` }}>
                <div className="flex items-start gap-4">
                  <div className="text-center shrink-0 w-12">
                    <div className="gw-count text-2xl text-signal">{s.priority}</div>
                    <div className="gw-mono normal-case">priority</div>
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2 mb-1">
                      <Badge variant="outline" className={b.className}>{b.label}</Badge>
                      <Badge variant="outline" className="border-border text-muted-foreground">{s.actionability.replace(/_/g, ' ')}</Badge>
                      <Badge variant="outline" className="border-border text-muted-foreground">{s.sourceChannel}</Badge>
                      {s.sourceChannel === 'SIMULATOR' && <Badge variant="outline" className="border-warn/40 text-warn">SIMULATED</Badge>}
                      {!s.deliveredToG2 && <Badge variant="outline" className="border-border text-muted-foreground">not delivered to G2</Badge>}
                      <span className="gw-mono">{s.generatedBy === 'ai' ? 'AI-refined' : 'rules'}</span>
                    </div>
                    <h2 className="text-sm font-medium truncate">{s.senderName} — {s.title}</h2>
                    <p className="text-sm text-muted-foreground mt-0.5 line-clamp-2">{s.explanation}</p>
                    <p className="gw-mono normal-case mt-1.5 text-[10px]">why: {s.reason}</p>
                    <div className="flex flex-wrap gap-2 mt-3">
                      {s.conversationId && (
                        <Button
                          size="sm" variant="outline"
                          onClick={() => {
                            setActive({ activeSignalId: s.id, activeConversationId: s.conversationId })
                            go('conversations')
                          }}
                        >
                          Open thread <ArrowRight className="h-3.5 w-3.5" aria-hidden />
                        </Button>
                      )}
                      <Button size="sm" variant="outline" onClick={() => act.mutate({ id: s.id, action: 'save' })}>
                        <Bookmark className="h-3.5 w-3.5" aria-hidden /> Save
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => act.mutate({ id: s.id, action: 'dismiss' })}>
                        <ShieldOff className="h-3.5 w-3.5" aria-hidden /> Dismiss
                      </Button>
                      {s.suggestedAction && <span className="gw-mono self-center">suggests: {s.suggestedAction}</span>}
                    </div>
                  </div>
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
