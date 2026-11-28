'use client'

/**
 * Help & Diagnostics — supported voice commands, G2 interaction guide, live system
 * diagnostics and the honest implementation-status matrix.
 */
import { useMutation, useQuery } from '@tanstack/react-query'
import { toast } from 'sonner'
import { api } from './api-client'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { SUPPORTED_COMMANDS } from '@/packages/voice-engine/intents'

const STATUS_MATRIX: Array<{ area: string; status: 'REAL' | 'REAL (verified in sandbox)' | 'REAL (hardware verification pending)' | 'REAL (live bot pending)' | 'SIMULATOR'; note: string }> = [
  { area: 'Signal pipeline (ingest → normalize → dedupe → classify → score → deliver)', status: 'REAL (verified in sandbox)', note: 'Deterministic core; exercised end-to-end including dedup and suppression.' },
  { area: 'AI summarization, drafting, commitment extraction', status: 'REAL (verified in sandbox)', note: 'z-ai LLM with schema validation + deterministic fallbacks when the provider is unavailable.' },
  { area: 'Speech-to-text voice commands', status: 'REAL (verified in sandbox)', note: 'z-ai ASR on 16kHz WAV; typed fallback always available.' },
  { area: 'Telegram Bot API (pairing, discovery, webhooks, long-poll, send)', status: 'REAL (live bot pending)', note: 'Full client implemented against api.telegram.org; chat discovery/selection and long-poll offset handling are tested. A real token + reachable host is needed for a live round-trip.' },
  { area: 'G2 display + gesture logic', status: 'REAL (hardware verification pending)', note: 'Official Even Hub SDK 0.0.16; the shared state machine and API payloads are verified, but touch timing and display composition need a physical G2.' },
  { area: 'Action Guard (authorization, confirmation, atomic execution)', status: 'REAL (verified in sandbox)', note: 'Consent + permission gates, conditional confirmation/execution, replay refusal — covered by tests including concurrent execution.' },
  { area: 'Data export / deletion / consent', status: 'REAL (verified in sandbox)', note: 'JSON export, FK-safe retention/full wipe, real consent GET state and revocation effects — all audited.' },
  { area: '.ehpk packaging', status: 'REAL (hardware verification pending)', note: 'Built with the official evenhub packer against SDK 0.0.16; produced dist/glancewire-g2-1.0.0.ehpk.' },
]

export function Help() {
  const overview = useQuery({
    queryKey: ['overview'],
    queryFn: () => api.get('/api/v1/overview'),
    refetchInterval: 10000,
  })
  const device = useQuery<{ devices: Array<{ status: string; name: string }>; hardwareNote: string }>({
    queryKey: ['device-status'],
    queryFn: () => api.get('/api/v1/device/status'),
  })
  const brief = useMutation({
    mutationFn: () => api.post('/api/v1/brief'),
    onSuccess: () => toast.success('Brief composed — see Overview'),
  })

  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <h1 className="text-xl font-semibold tracking-wide">Help & Diagnostics</h1>
        <p className="gw-mono mt-1">Everything you can say and do — and exactly what is verified</p>
      </div>

      <section className="gw-panel rounded-lg p-5 space-y-3" aria-label="Voice commands">
        <h2 className="text-sm font-semibold tracking-wider">SUPPORTED VOICE COMMANDS</h2>
        <ul className="grid sm:grid-cols-2 gap-x-6 gap-y-1.5 text-sm">
          {SUPPORTED_COMMANDS.map((c) => (
            <li key={c.intent} className="flex items-start gap-2">
              <span className="text-signal">›</span>
              <span>{c.phrase}</span>
            </li>
          ))}
        </ul>
        <p className="text-xs text-muted-foreground">Voice works from the command bar, the Reply Studio context and the G2 simulator. Unknown utterances are answered honestly, never guessed.</p>
      </section>

      <section className="gw-panel rounded-lg p-5 space-y-3" aria-label="G2 interaction guide">
        <h2 className="text-sm font-semibold tracking-wider">G2 INTERACTION GUIDE</h2>
        <table className="w-full text-sm">
          <tbody>
            {[
              ['Single press', 'select / confirm send'],
              ['Double press', 'save signal / regenerate draft'],
              ['Swipe ↓ / ↑', 'next signal / previous or back'],
              ['Hold (long press)', 'voice command / contextual action'],
              ['Hold release', 'complete draft request / stop capture'],
              ['From idle', 'swipe ↓ opens signals · hold starts voice'],
            ].map(([g, m]) => (
              <tr key={g} className="border-b border-border/50 last:border-0">
                <td className="py-1.5 pr-4 whitespace-nowrap font-medium">{g}</td>
                <td className="py-1.5 text-muted-foreground">{m}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="gw-panel rounded-lg p-5 space-y-3" aria-label="System diagnostics">
        <h2 className="text-sm font-semibold tracking-wider">LIVE DIAGNOSTICS</h2>
        <div className="grid sm:grid-cols-2 gap-3 text-sm">
          <div className="rounded-md border border-border p-3">
            <div className="gw-mono mb-1">backend</div>
            <p>{overview.data ? 'API reachable · counts updating' : 'API unreachable'}{overview.isError ? ` — ${overview.error.message}` : ''}</p>
          </div>
          <div className="rounded-md border border-border p-3">
            <div className="gw-mono mb-1">device</div>
            <p>{device.data?.devices.map((d) => `${d.name}: ${d.status.toLowerCase()}`).join(', ') || 'no devices'}</p>
          </div>
        </div>
        <Button size="sm" variant="outline" onClick={() => brief.mutate()} disabled={brief.isPending}>Run brief composition check</Button>
        {brief.error && <p className="text-xs text-crit" role="alert">{brief.error.message}</p>}
      </section>

      <section className="gw-panel rounded-lg p-5 space-y-3" aria-label="Implementation status">
        <h2 className="text-sm font-semibold tracking-wider">HONEST IMPLEMENTATION STATUS</h2>
        <ul className="space-y-2.5">
          {STATUS_MATRIX.map((row) => (
            <li key={row.area} className="flex flex-wrap items-start gap-2 text-sm">
              <Badge variant="outline" className={
                row.status.startsWith('SIMULATOR') ? 'border-warn/40 text-warn shrink-0'
                  : row.status.includes('pending') ? 'border-mossline text-mossline shrink-0'
                  : 'border-signal/40 text-signal shrink-0'
              }>{row.status}</Badge>
              <div className="min-w-0">
                <div className="font-medium">{row.area}</div>
                <div className="text-xs text-muted-foreground">{row.note}</div>
              </div>
            </li>
          ))}
        </ul>
      </section>
    </div>
  )
}
