'use client'

/**
 * Intelligence Settings — scoring weights (with live contribution preview via the
 * domain scorer), AI budget, retention, redaction. Audio storage is a hard OFF.
 */
import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { api } from './api-client'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { DEFAULT_WEIGHTS, type WeightKey } from '@/packages/domain'

interface SettingsData {
  weights: typeof DEFAULT_WEIGHTS
  aiBudgetPerDay: number
  retentionDays: number
  redactLogs: boolean
  storeRawAudio: boolean
}

const WEIGHT_LABELS: Record<WeightKey, string> = {
  urgency: 'Urgency contribution',
  senderImportance: 'Sender importance',
  userRelevance: 'User relevance',
  explicitRequest: 'Explicit request detection',
  deadlineProximity: 'Deadline proximity',
  conversationImportance: 'Conversation importance',
  duplicatePenalty: 'Duplicate penalty',
  stalePenalty: 'Stale content penalty',
}

export function Intelligence() {
  const qc = useQueryClient()
  const { data, isLoading } = useQuery<SettingsData>({
    queryKey: ['intelligence'],
    queryFn: () => api.get('/api/v1/intelligence/settings'),
  })
  const [localWeights, setLocalWeights] = useState<Partial<Record<WeightKey, number>>>({})

  const save = useMutation<Partial<SettingsData>, Error>({
    mutationFn: () => api.patch('/api/v1/intelligence/settings', {
      weights: localWeights,
    }),
    onSuccess: () => {
      toast.success('Scoring weights updated — future signals use them immediately')
      void qc.invalidateQueries({ queryKey: ['intelligence'] })
      void qc.invalidateQueries({ queryKey: ['audit'] })
    },
    onError: (e) => toast.error(e.message),
  })
  const saveGuardrail = useMutation<Partial<SettingsData>, Error, Partial<SettingsData>>({
    mutationFn: (patch) => api.patch('/api/v1/intelligence/settings', patch),
    onSuccess: (_d, v) => {
      toast.success('Guardrails updated')
      void qc.invalidateQueries({ queryKey: ['intelligence'] })
      void v
    },
    onError: (e) => toast.error(e.message),
  })

  if (isLoading || !data) return <div className="space-y-3 max-w-3xl">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-20 rounded-lg" />)}</div>

  const w = { ...data.weights, ...localWeights }
  const maxPositive = Math.max(w.urgency + w.senderImportance + w.userRelevance + w.explicitRequest + w.deadlineProximity + w.conversationImportance, 1)

  return (
    <div className="space-y-5 max-w-3xl">
      <div>
        <h1 className="text-xl font-semibold tracking-wide">Intelligence Settings</h1>
        <p className="gw-mono mt-1">Configurable priority model — normalized to 0–100, fully explainable</p>
      </div>

      <section className="gw-panel rounded-lg p-5 space-y-4" aria-label="Priority weights">
        <h2 className="text-sm font-semibold tracking-wider">PRIORITY WEIGHTS</h2>
        {(Object.keys(WEIGHT_LABELS) as WeightKey[]).map((k) => (
          <label key={k} className="block space-y-1">
            <span className="gw-mono flex justify-between">
              <span>{WEIGHT_LABELS[k]} {k.includes('Penalty') ? '(penalty)' : ''}</span>
              <span className="gw-count normal-case">{w[k]}</span>
            </span>
            <input
              type="range" min={0} max={k.includes('Penalty') ? 40 : 60}
              value={w[k]}
              onChange={(e) => setLocalWeights((prev) => ({ ...prev, [k]: Number(e.target.value) }))}
              className="w-full accent-[#83E5B4]"
              aria-label={WEIGHT_LABELS[k]}
            />
          </label>
        ))}
        <div className="gw-divider" aria-hidden />
        <p className="gw-mono normal-case">sample: critical request from an important contact with a 3h deadline → ≈ {Math.round(Math.min(100, ((w.urgency * 1 + w.senderImportance * 1 + w.userRelevance * 0.9 + w.explicitRequest * 1 + w.deadlineProximity * 0.96) / maxPositive) * 100))}/100</p>
        <Button size="sm" onClick={() => save.mutate()} disabled={save.isPending || Object.keys(localWeights).length === 0}>
          {save.isPending ? 'Saving…' : 'Save weights'}
        </Button>
        {Object.keys(localWeights).length > 0 && (
          <Button size="sm" variant="ghost" onClick={() => setLocalWeights({})}>Reset to saved</Button>
        )}
      </section>

      <section className="gw-panel rounded-lg p-5 space-y-4" aria-label="Guardrails">
        <h2 className="text-sm font-semibold tracking-wider">GUARDRAILS</h2>
        <label className="block space-y-1">
          <span className="gw-mono">Daily AI call budget: {data.aiBudgetPerDay}</span>
          <input
            type="range" min={0} max={1000} step={50} defaultValue={data.aiBudgetPerDay}
            onMouseUp={(e) => saveGuardrail.mutate({ aiBudgetPerDay: Number((e.target as HTMLInputElement).value) })}
            onTouchEnd={(e) => saveGuardrail.mutate({ aiBudgetPerDay: Number((e.target as HTMLInputElement).value) })}
            className="w-full accent-[#83E5B4]"
            aria-label="Daily AI budget"
          />
        </label>
        <label className="block space-y-1">
          <span className="gw-mono">Retention window: {data.retentionDays} days</span>
          <input
            type="range" min={1} max={365} defaultValue={data.retentionDays}
            onMouseUp={(e) => saveGuardrail.mutate({ retentionDays: Number((e.target as HTMLInputElement).value) })}
            onTouchEnd={(e) => saveGuardrail.mutate({ retentionDays: Number((e.target as HTMLInputElement).value) })}
            className="w-full accent-[#83E5B4]"
            aria-label="Retention days"
          />
        </label>
        <div className="flex items-center justify-between">
          <div>
            <span className="gw-mono">Redact logs</span>
            <p className="text-xs text-muted-foreground">Message content and secrets never reach logs.</p>
          </div>
          <Switch checked={data.redactLogs} onCheckedChange={(v) => saveGuardrail.mutate({ redactLogs: v })} aria-label="Toggle log redaction" />
        </div>
        <div className="flex items-center justify-between opacity-70">
          <div>
            <span className="gw-mono">Store raw audio</span>
            <p className="text-xs text-muted-foreground">Hard product default: OFF. Audio is processed in memory and never persisted.</p>
          </div>
          <Switch checked={false} disabled aria-label="Audio storage permanently disabled" />
        </div>
      </section>
    </div>
  )
}
