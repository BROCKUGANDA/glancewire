'use client'

/**
 * Activity History — the audit trail (EPIC 11). Redacted at write time; every
 * consequential decision and action is inspectable here.
 */
import { useQuery } from '@tanstack/react-query'
import { api } from './api-client'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'
import { RefreshCw } from 'lucide-react'

interface AuditRow {
  id: string; actor: string; actorKind: string; action: string
  targetType: string | null; targetId: string | null; summary: string
  detail: Record<string, unknown> | null; correlationId: string | null; createdAt: string
}

const kindColor = (kind: string): string =>
  kind === 'ai' ? 'border-signal/30 text-signal'
  : kind === 'webhook' ? 'border-warn/40 text-warn'
  : kind === 'device' ? 'border-mint/40 text-mint'
  : 'border-border text-muted-foreground'

export function History() {
  const { data, isLoading, error, refetch, isRefetching } = useQuery<{ events: AuditRow[] }>({
    queryKey: ['audit'],
    queryFn: () => api.get('/api/v1/audit?limit=120'),
    refetchInterval: 7000,
  })

  return (
    <div className="space-y-5 max-w-6xl">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div>
          <h1 className="text-xl font-semibold tracking-wide">Activity History</h1>
          <p className="gw-mono mt-1">Every action is auditable — redacted before it is ever stored</p>
        </div>
        <Button size="sm" variant="outline" onClick={() => void refetch()} disabled={isRefetching}>
          <RefreshCw className="h-3.5 w-3.5" aria-hidden /> Refresh
        </Button>
      </div>

      {isLoading ? (
        <div className="space-y-2">{[0, 1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-12 rounded-md" />)}</div>
      ) : error ? (
        <p className="text-sm text-crit" role="alert">Failed to load audit history: {error.message}</p>
      ) : !data || data.events.length === 0 ? (
        <div className="gw-panel rounded-lg p-8 text-center text-sm text-muted-foreground">
          No audit events yet. Ingest a signal or send a reply and the trail begins.
        </div>
      ) : (
        <ul className="space-y-1.5" aria-label="Audit trail">
          {data.events.map((e) => (
            <li key={e.id} className="gw-panel rounded-md px-4 py-2.5 flex flex-wrap items-center gap-2 text-sm">
              <Badge variant="outline" className={cn(kindColor(e.actorKind))}>{e.actorKind}</Badge>
              <span className="gw-mono">{e.action}</span>
              <span className="text-muted-foreground truncate flex-1 min-w-[200px]">{e.summary}</span>
              <span className="gw-mono">{new Date(e.createdAt).toLocaleTimeString()}</span>
              {e.correlationId && <span className="gw-mono text-[10px] text-mossline">{e.correlationId.slice(0, 9)}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
