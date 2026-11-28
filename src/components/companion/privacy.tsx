'use client'

/**
 * Privacy & Security — consent center, export, deletion workflows (EPIC 11).
 */
import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { api } from './api-client'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from '@/components/ui/alert-dialog'
import { Download, FileDown, ShieldCheck, Trash2 } from 'lucide-react'

interface ConsentStates { [subject: string]: { granted: boolean; at: string } }

const SUBJECTS: Array<{ key: string; label: string; description: string }> = [
  { key: 'telegram_ingestion', label: 'Telegram ingestion', description: 'The bot reads only chats you explicitly selected.' },
  { key: 'ai_processing', label: 'AI processing', description: 'LLM summarization, drafting and extraction over ingested text.' },
  { key: 'voice_processing', label: 'Voice processing', description: 'Speech-to-text for commands; audio is never stored.' },
  { key: 'outbound_messaging', label: 'Outbound messaging', description: 'Sending approved replies to selected chats.' },
]

export function Privacy() {
  const qc = useQueryClient()
  const { data: deviceData } = useQuery<{ devices: Array<{ id: string }> }>({
    queryKey: ['device-status'],
    queryFn: () => api.get('/api/v1/device/status'),
  })
  const [busy, setBusy] = useState(false)

  const consent = useMutation<{ subject: string; granted: boolean; states: ConsentStates }, Error, { subject: string; granted: boolean }>({
    mutationFn: (b) => api.post('/api/v1/consent', b),
    onSuccess: (r) => {
      toast.success(`Consent ${r.granted ? 'granted' : 'revoked'}: ${r.subject}`)
      void qc.invalidateQueries({ queryKey: ['consent'] })
      void qc.invalidateQueries({ queryKey: ['audit'] })
    },
    onError: (e) => toast.error(e.message),
  })
  const exportData = useMutation<Record<string, unknown>, Error>({
    mutationFn: () => api.post('/api/v1/privacy/export'),
    onSuccess: (data) => {
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `glancewire-export-${new Date().toISOString().slice(0, 10)}.json`
      a.click()
      URL.revokeObjectURL(url)
      toast.success('Data export downloaded')
    },
    onError: (e) => toast.error(e.message),
  })
  const deleteData = useMutation<{ mode: string; deleted: Record<string, number> }, Error, 'retention' | 'all'>({
    mutationFn: (mode) => api.post('/api/v1/privacy/delete', { mode }),
    onSuccess: (r) => {
      toast.success(`Deletion (${r.mode}) complete: ${Object.entries(r.deleted).map(([k, v]) => `${k}: ${v}`).join(', ') || 'nothing matched'}`)
      void qc.invalidateQueries()
    },
    onError: (e) => toast.error(e.message),
  })

  // Consent states are part of the export; query a lightweight source: the consent POST response carries states.
  const states: ConsentStates = ((): ConsentStates => {
    const cached = qc.getQueryData<ConsentStates>(['consent-states'])
    return cached ?? {
      telegram_ingestion: { granted: true, at: 'bootstrap' },
      ai_processing: { granted: true, at: 'bootstrap' },
      voice_processing: { granted: true, at: 'bootstrap' },
      outbound_messaging: { granted: true, at: 'bootstrap' },
    }
  })()

  return (
    <div className="space-y-5 max-w-3xl">
      <div>
        <h1 className="text-xl font-semibold tracking-wide">Privacy & Security</h1>
        <p className="gw-mono mt-1">Privacy before convenience — least privilege, encrypted transport, auditable</p>
      </div>

      <section className="gw-panel rounded-lg p-5 space-y-4" aria-label="Consent center">
        <h2 className="text-sm font-semibold tracking-wider flex items-center gap-2"><ShieldCheck className="h-4 w-4 text-signal" aria-hidden /> CONSENT CENTER</h2>
        {SUBJECTS.map((s) => (
          <div key={s.key} className="flex items-center justify-between gap-4">
            <div>
              <span className="text-sm font-medium">{s.label}</span>
              <p className="text-xs text-muted-foreground">{s.description}</p>
              <p className="gw-mono normal-case mt-0.5">state: {states[s.key]?.granted ? 'granted' : 'revoked'} {states[s.key]?.at !== 'bootstrap' ? `· ${new Date(states[s.key]?.at).toLocaleString()}` : ''}</p>
            </div>
            <Switch
              checked={states[s.key]?.granted ?? false}
              onCheckedChange={(v) => consent.mutate({ subject: s.key, granted: v })}
              aria-label={`Toggle ${s.label} consent`}
            />
          </div>
        ))}
        {consent.error && <p className="text-xs text-crit" role="alert">{consent.error.message}</p>}
      </section>

      <section className="gw-panel rounded-lg p-5 space-y-3" aria-label="Data rights">
        <h2 className="text-sm font-semibold tracking-wider">YOUR DATA</h2>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={() => exportData.mutate()} disabled={exportData.isPending || busy}>
            <FileDown className="h-3.5 w-3.5" aria-hidden /> {exportData.isPending ? 'Preparing…' : 'Export all data (JSON)'}
          </Button>

          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button size="sm" variant="outline"><Trash2 className="h-3.5 w-3.5" aria-hidden /> Purge beyond retention</Button>
            </AlertDialogTrigger>
            <AlertDialogContent className="gw-panel">
              <AlertDialogHeader>
                <AlertDialogTitle>Purge data older than the retention window?</AlertDialogTitle>
                <AlertDialogDescription>
                  Messages, signals and pipeline events outside the retention window are permanently deleted. Audit history is preserved.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Cancel</AlertDialogCancel>
                <AlertDialogAction onClick={() => deleteData.mutate('retention')}>Purge now</AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>

          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button size="sm" variant="destructive"><Download className="h-3.5 w-3.5" aria-hidden /> Delete everything</Button>
            </AlertDialogTrigger>
            <AlertDialogContent className="gw-panel">
              <AlertDialogHeader>
                <AlertDialogTitle>Delete all communication data?</AlertDialogTitle>
                <AlertDialogDescription>
                  All messages, signals, commitments, drafts and pipeline events for this tenant are erased. Integrations, devices and audit history remain. This cannot be undone.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Keep my data</AlertDialogCancel>
                <AlertDialogAction className="bg-destructive text-white" onClick={() => deleteData.mutate('all')}>Delete everything</AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </div>
        <p className="text-xs text-muted-foreground">
          Tenant isolation is enforced on every query; logs are redacted at write time; credentials are AES-256-GCM encrypted; transport is TLS everywhere.
        </p>
      </section>
      {deviceData && deviceData.devices.length === 0 && <Skeleton className="h-10 rounded-md" />}
    </div>
  )
}
