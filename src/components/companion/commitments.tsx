'use client'

/**
 * Commitments — commitment radar timeline (EPIC 05). Inferred due dates are always
 * labeled; ambiguous detections show confidence and can be acknowledged or rejected.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { api } from './api-client'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'
import { CheckCircle2, Clock, Eye, XCircle } from 'lucide-react'

interface CommitmentRow {
  id: string; description: string; kind: string; responsibleParty: string
  dueDate: string | null; dueDateInferred: boolean; dueLabel: string | null
  confidence: number; status: string; extractedBy: string
  conversationId: string; conversationTitle: string | null; channel: string | null
  createdAt: string
}

const KIND_LABELS: Record<string, string> = {
  PROMISE: 'Promise', ASSIGNED_TASK: 'Assigned task', APPROVAL_REQUEST: 'Approval requested',
  MEETING: 'Meeting', DEADLINE: 'Deadline', QUESTION_AWAITING: 'Question awaiting reply', FOLLOWUP: 'Follow-up',
}

export function Commitments() {
  const qc = useQueryClient()
  const { data, isLoading, error, refetch, isRefetching } = useQuery<{ commitments: CommitmentRow[] }>({
    queryKey: ['commitments'],
    queryFn: () => api.get('/api/v1/commitments'),
    refetchInterval: 8000,
  })

  const update = useMutation({
    mutationFn: ({ id, status }: { id: string; status: string }) => api.patch(`/api/v1/commitments/${id}`, { status }),
    onSuccess: (_d, v) => {
      toast.success(`Commitment marked ${v.status.toLowerCase()}`)
      void qc.invalidateQueries({ queryKey: ['commitments'] })
      void qc.invalidateQueries({ queryKey: ['overview'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const groups: Array<{ label: string; match: (c: CommitmentRow) => boolean }> = [
    { label: 'Open', match: (c) => c.status === 'OPEN' || c.status === 'ACKNOWLEDGED' },
    { label: 'Done', match: (c) => c.status === 'DONE' },
    { label: 'Cancelled / expired', match: (c) => c.status === 'CANCELLED' || c.status === 'EXPIRED' },
  ]

  return (
    <div className="space-y-5 max-w-6xl">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div>
          <h1 className="text-xl font-semibold tracking-wide">Commitments</h1>
          <p className="gw-mono mt-1">Detected obligations — never confirmed silently</p>
        </div>
        <Button size="sm" variant="outline" onClick={() => void refetch()} disabled={isRefetching}>Refresh</Button>
      </div>

      {isLoading ? (
        <div className="space-y-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-16 rounded-lg" />)}</div>
      ) : error ? (
        <p className="text-sm text-crit" role="alert">Failed to load commitments: {error.message}</p>
      ) : !data || data.commitments.length === 0 ? (
        <div className="gw-panel rounded-lg p-8 text-center text-sm text-muted-foreground">
          No commitments detected yet. Promises, tasks, approvals, meetings and deadlines are extracted from real threads with explicit confidence labeling.
        </div>
      ) : (
        groups.map((g) => {
          const rows = data.commitments.filter(g.match)
          if (rows.length === 0) return null
          return (
            <section key={g.label} aria-label={g.label} className="space-y-2">
              <h2 className="gw-mono">{g.label.toUpperCase()} ({rows.length})</h2>
              <ul className="space-y-2.5">
                {rows.map((c) => (
                  <li key={c.id} className={cn('gw-panel rounded-lg p-4', g.label !== 'Open' && 'opacity-70')}>
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2 mb-1">
                          <Badge variant="outline" className="border-signal/30 text-signal">{KIND_LABELS[c.kind] ?? c.kind}</Badge>
                          <Badge variant="outline" className="border-border text-muted-foreground">{c.extractedBy === 'ai' ? 'AI-extracted' : 'rule-matched'}</Badge>
                          {c.channel === 'SIMULATOR' && <Badge variant="outline" className="border-warn/40 text-warn">SIMULATED</Badge>}
                        </div>
                        <p className="text-sm">{c.description}</p>
                        <div className="gw-mono normal-case mt-1">
                          from {c.conversationTitle ?? 'unknown thread'} · responsible: {c.responsibleParty.toLowerCase()} · confidence {c.confidence}%
                          {c.dueLabel && <> · due {c.dueLabel}{c.dueDateInferred ? ' (inferred — verify before relying on it)' : ''}</>}
                        </div>
                      </div>
                      {g.label === 'Open' && (
                        <div className="flex gap-1.5 shrink-0">
                          <Button size="sm" variant="outline" onClick={() => update.mutate({ id: c.id, status: 'ACKNOWLEDGED' })}>
                            <Eye className="h-3.5 w-3.5" aria-hidden /> Acknowledge
                          </Button>
                          <Button size="sm" variant="outline" onClick={() => update.mutate({ id: c.id, status: 'DONE' })}>
                            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden /> Done
                          </Button>
                          <Button size="sm" variant="ghost" onClick={() => update.mutate({ id: c.id, status: 'CANCELLED' })}>
                            <XCircle className="h-3.5 w-3.5" aria-hidden />
                          </Button>
                        </div>
                      )}
                    </div>
                    {c.dueDate && (
                      <div className="gw-mono normal-case mt-2 flex items-center gap-1 text-[10px]"><Clock className="h-3 w-3" aria-hidden /> parsed due: {new Date(c.dueDate).toLocaleString()}</div>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )
        })
      )}
    </div>
  )
}
