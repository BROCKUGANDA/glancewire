'use client'

/**
 * Focus Profiles — editor for the six profiles (EPIC 08). Each profile controls
 * sources, thresholds, quiet periods, contacts, digest, verbosity, voice and
 * action permissions. Activation switches exclusively (audited).
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { api } from './api-client'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { cn } from '@/lib/utils'
import { useState } from 'react'
import { CheckCircle2 } from 'lucide-react'

interface ProfileRow {
  id: string; key: string; name: string; active: boolean
  allowedSources: string[]; priorityThreshold: number
  quietStart: string | null; quietEnd: string | null
  importantContacts: string[]; digestFrequency: string; verbosity: string
  voiceEnabled: boolean; actionPermissions: string[]; isDefault: boolean
}

const PROFILE_KEYS = ['DEEP_WORK', 'MEETING', 'WALKING', 'PERSONAL', 'COMMUNITY_MANAGER', 'CUSTOM'] as const

export function Profiles() {
  const qc = useQueryClient()
  const [editing, setEditing] = useState<string | null>(null)

  const { data, isLoading } = useQuery<{ profiles: ProfileRow[] }>({
    queryKey: ['profiles'],
    queryFn: () => api.get('/api/v1/profiles'),
  })

  const update = useMutation<{ id: string; key: string; active: boolean }, Error, { key: string; patch: Record<string, unknown> }>({
    mutationFn: ({ key, patch }) => api.patch('/api/v1/profiles', { key, ...patch }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['profiles'] })
      void qc.invalidateQueries({ queryKey: ['g2-feed'] })
      void qc.invalidateQueries({ queryKey: ['audit'] })
    },
    onError: (e) => toast.error(e.message),
  })

  const profiles = data?.profiles ?? []
  const byKey = (k: string) => profiles.find((p) => p.key === k)

  return (
    <div className="space-y-5 max-w-5xl">
      <div>
        <h1 className="text-xl font-semibold tracking-wide">Focus Profiles</h1>
        <p className="gw-mono mt-1">The wearer stays in control — every delivery is gated here</p>
      </div>

      {isLoading ? (
        <div className="space-y-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-24 rounded-lg" />)}</div>
      ) : (
        <div className="grid md:grid-cols-2 gap-4">
          {PROFILE_KEYS.map((k) => {
            const p = byKey(k)
            if (!p) return null
            const isEditing = editing === k
            return (
              <section key={k} className={cn('gw-panel rounded-lg p-5 space-y-3', p.active && 'border-signal/50')}>
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-semibold flex items-center gap-2">
                      {p.name}
                      {p.active && <Badge className="bg-signal/20 text-signal hover:bg-signal/20"><CheckCircle2 className="h-3 w-3 mr-1" aria-hidden />ACTIVE</Badge>}
                    </h2>
                    <p className="gw-mono normal-case mt-0.5">threshold ≥ {p.priorityThreshold} · {p.verbosity.toLowerCase()} · digest {p.digestFrequency.toLowerCase()}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    {!p.active && (
                      <Button size="sm" variant="outline" onClick={() => update.mutate({ key: k, patch: { activate: true } })}>
                        Activate
                      </Button>
                    )}
                    <Button size="sm" variant="ghost" onClick={() => setEditing(isEditing ? null : k)}>
                      {isEditing ? 'Done' : 'Edit'}
                    </Button>
                  </div>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {['TELEGRAM', 'SIMULATOR'].map((src) => {
                    const on = p.allowedSources.includes(src)
                    return (
                      <Badge key={src} variant="outline" className={on ? 'border-signal/30 text-signal' : 'border-border text-muted-foreground line-through'}>
                        {src.toLowerCase()}
                      </Badge>
                    )
                  })}
                  {p.quietStart && p.quietEnd && <Badge variant="outline" className="border-warn/40 text-warn">quiet {p.quietStart}–{p.quietEnd}</Badge>}
                  <Badge variant="outline" className={p.voiceEnabled ? 'border-signal/30 text-signal' : 'border-border text-muted-foreground'}>{p.voiceEnabled ? 'voice on' : 'voice off'}</Badge>
                  {p.actionPermissions.includes('telegram:send_messages')
                    ? <Badge variant="outline" className="border-signal/30 text-signal">can send messages</Badge>
                    : <Badge variant="outline" className="border-crit/40 text-crit">sending blocked</Badge>}
                </div>

                {isEditing && (
                  <div className="space-y-3 border-t border-border/60 pt-3">
                    <label className="block space-y-1">
                      <span className="gw-mono">Priority threshold: {p.priorityThreshold}</span>
                      <input
                        type="range" min={0} max={100} value={p.priorityThreshold}
                        onChange={(e) => update.mutate({ key: k, patch: { priorityThreshold: Number(e.target.value) } })}
                        className="w-full accent-[#83E5B4]"
                        aria-label="Priority threshold"
                      />
                    </label>
                    <div className="flex items-center justify-between">
                      <span className="gw-mono">Voice commands</span>
                      <Switch checked={p.voiceEnabled} onCheckedChange={(v) => update.mutate({ key: k, patch: { voiceEnabled: v } })} aria-label="Toggle voice" />
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="gw-mono">Allow sending messages</span>
                      <Switch
                        checked={p.actionPermissions.includes('telegram:send_messages')}
                        onCheckedChange={(v) => update.mutate({
                          key: k,
                          patch: { actionPermissions: v ? ['telegram:send_messages'] : [] },
                        })}
                        aria-label="Toggle sending permission"
                      />
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="gw-mono">Quiet period 22:00–07:30</span>
                      <Switch
                        checked={Boolean(p.quietStart)}
                        onCheckedChange={(v) => update.mutate({ key: k, patch: v ? { quietStart: '22:00', quietEnd: '07:30' } : { quietStart: null, quietEnd: null } })}
                        aria-label="Toggle quiet period"
                      />
                    </div>
                    <label className="block space-y-1">
                      <span className="gw-mono">Important contacts (comma-separated)</span>
                      <input
                        type="text"
                        defaultValue={p.importantContacts.join(', ')}
                        onBlur={(e) => update.mutate({
                          key: k,
                          patch: { importantContacts: e.target.value.split(',').map((s) => s.trim()).filter(Boolean).slice(0, 50) },
                        })}
                        className="w-full bg-transparent border border-border rounded-md px-3 py-1.5 text-sm"
                        aria-label="Important contacts"
                      />
                    </label>
                  </div>
                )}
              </section>
            )
          })}
        </div>
      )}
    </div>
  )
}
