'use client'

/**
 * Device Management — G2 pairing (real pairing codes + real device sessions),
 * device status, and the embedded G2 simulator.
 */
import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { api } from './api-client'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { G2Simulator } from './g2-simulator'
import { Glasses, KeyRound, Radio } from 'lucide-react'

interface DeviceData {
  devices: Array<{ id: string; kind: string; name: string; status: string; pairedAt: string | null; lastSeenAt: string | null; pairingActive: boolean }>
  deliveredLast24h: number
  hardwareNote: string
}

export function DeviceManagement() {
  const qc = useQueryClient()
  const { data, isLoading } = useQuery<DeviceData>({
    queryKey: ['device-status'],
    queryFn: () => api.get('/api/v1/device/status'),
    refetchInterval: 8000,
  })

  const issueCode = useMutation<{ pairingCode: string; expiresInSeconds: number }, Error>({
    mutationFn: () => api.post('/api/v1/devices/pairing-code'),
    onSuccess: () => {
      toast.success('Pairing code issued — valid for 5 minutes')
      void qc.invalidateQueries({ queryKey: ['device-status'] })
      void qc.invalidateQueries({ queryKey: ['audit'] })
    },
    onError: (e) => toast.error(e.message),
  })
  const pairDevice = useMutation<{ paired: boolean; reason?: string }, Error, { code: string }>({
    mutationFn: ({ code }) => api.post('/api/v1/auth/pair', { pairingCode: code, deviceName: 'Even Realities G2' }),
    onSuccess: (r) => {
      if (r.paired) toast.success('Device paired — DEVICE session issued (30 days)')
      else toast.warning(`Pairing failed: ${r.reason}`)
      void qc.invalidateQueries({ queryKey: ['device-status'] })
    },
    onError: (e) => toast.error(e.message),
  })
  const [code, setCode] = useState('')

  const g2 = data?.devices.find((d) => d.kind === 'G2')

  return (
    <div className="space-y-6 max-w-5xl">
      <div>
        <h1 className="text-xl font-semibold tracking-wide">Device Management</h1>
        <p className="gw-mono mt-1">Pairing, status and the wearable experience simulator</p>
      </div>

      <section className="gw-panel rounded-lg p-5 space-y-3" aria-label="G2 device">
        <h2 className="text-sm font-semibold tracking-wider flex items-center gap-2"><Glasses className="h-4 w-4 text-signal" aria-hidden /> EVEN REALITIES G2</h2>
        {isLoading ? (
          <Skeleton className="h-16 rounded-md" />
        ) : g2 ? (
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <Radio className={`h-4 w-4 ${g2.status === 'ONLINE' ? 'text-signal' : 'text-muted-foreground'}`} aria-hidden />
            <span>{g2.name}</span>
            <Badge variant="outline" className={g2.status === 'ONLINE' ? 'border-signal/40 text-signal' : 'border-border text-muted-foreground'}>{g2.status}</Badge>
            {g2.lastSeenAt && <span className="gw-mono normal-case">last seen {new Date(g2.lastSeenAt).toLocaleTimeString()}</span>}
            <span className="gw-mono normal-case">{data?.deliveredLast24h ?? 0} deliveries in 24h</span>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">No G2 device registered.</p>
        )}

        <div className="flex flex-wrap items-end gap-3 pt-2">
          <Button size="sm" variant="outline" onClick={() => issueCode.mutate()} disabled={issueCode.isPending}>
            <KeyRound className="h-3.5 w-3.5" aria-hidden /> {issueCode.isPending ? 'Issuing…' : 'Issue pairing code'}
          </Button>
          {issueCode.data && (
            <div className="flex items-center gap-2">
              <span className="gw-count text-lg tracking-[0.3em] text-signal">{issueCode.data.pairingCode}</span>
              <span className="gw-mono">expires in {issueCode.data.expiresInSeconds}s</span>
            </div>
          )}
          <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); pairDevice.mutate({ code }) }}>
            <input
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
              placeholder="Enter code (device-side sim)"
              aria-label="Pairing code to submit"
              className="bg-transparent border border-border rounded-md px-3 py-1.5 text-sm font-mono w-56"
              inputMode="numeric"
            />
            <Button size="sm" type="submit" variant="ghost" disabled={code.length !== 6}>Pair now</Button>
          </form>
        </div>
        <p className="text-xs text-muted-foreground">{data?.hardwareNote}</p>
      </section>

      <section className="gw-panel rounded-lg p-5 space-y-3" aria-label="G2 simulator">
        <h2 className="text-sm font-semibold tracking-wider">G2 EXPERIENCE SIMULATOR</h2>
        <p className="text-xs text-muted-foreground">
          Runs the canonical state machine against live backend data — the same reducer that ships to hardware in
          <span className="gw-mono normal-case"> apps/g2-app</span>. Gesture timing on real firmware remains a documented verification step.
        </p>
        <G2Simulator />
      </section>
    </div>
  )
}

