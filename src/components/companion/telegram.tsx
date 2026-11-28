'use client'

/**
 * Telegram Connections — real bot pairing, explicit chat selection, delivery mode
 * (webhook / long-poll), diagnostics. Simulator scenarios are clearly labeled and
 * flow through the same ingestion pipeline as real updates.
 */
import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { api } from './api-client'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'
import { CheckCircle2, CircleDashed, FlaskConical, PlugZap, Radio, ShieldCheck, Stethoscope } from 'lucide-react'

interface IntegrationRow {
  id: string; provider: string; displayName: string; status: string
  permissions: string[]
  telegram: { connectionId: string; botUsername: string | null; botId: string | null; tokenFingerprint: string | null; mode: string; healthStatus: string; healthDetail: string | null; lastHealthCheckAt: string | null } | null
}

const SCENARIOS: Array<{ key: string; label: string }> = [
  { key: 'urgent_client', label: 'Urgent client incident' },
  { key: 'community_question', label: 'Community question' },
  { key: 'meeting_request', label: 'Meeting request' },
  { key: 'deadline_change', label: 'Deadline change' },
  { key: 'commitment_request', label: 'Task + approval request' },
  { key: 'noise', label: 'Newsletter noise' },
  { key: 'prompt_injection_attempt', label: 'Prompt-injection attempt' },
]

export function TelegramConnections() {
  const qc = useQueryClient()
  const [botToken, setBotToken] = useState('')
  const [webhookBase, setWebhookBase] = useState('')

  const integrations = useQuery<{ integrations: IntegrationRow[] }>({
    queryKey: ['integrations'],
    queryFn: () => api.get('/api/v1/integrations'),
    refetchInterval: 8000,
  })

  const tg = integrations.data?.integrations.find((i) => i.provider === 'TELEGRAM')
  const sim = integrations.data?.integrations.find((i) => i.provider === 'SIMULATOR')

  const pair = useMutation<{ connectionId: string; botUsername: string; botId: string }, Error>({
    mutationFn: () => api.post('/api/v1/integrations/telegram/pair', { botToken: botToken.trim() }),
    onSuccess: (r) => {
      toast.success(`Paired bot @${r.botUsername} — token verified via Telegram getMe`)
      setBotToken('')
      void qc.invalidateQueries({ queryKey: ['integrations'] })
    },
    onError: (e) => toast.error(e.message),
  })

  const setMode = useMutation<{ mode: string; detail: string }, Error, { mode: 'WEBHOOK' | 'LONGPOLL' | 'OFF' }>({
    mutationFn: ({ mode }) => api.post('/api/v1/integrations/telegram/mode', {
      mode,
      webhookBaseUrl: mode === 'WEBHOOK' && webhookBase ? webhookBase : undefined,
    }),
    onSuccess: (r) => {
      toast.success(`Delivery mode → ${r.mode}: ${r.detail}`)
      void qc.invalidateQueries({ queryKey: ['integrations'] })
    },
    onError: (e) => toast.error(e.message),
  })

  const disconnect = useMutation<{ status: string }, Error, string>({
    mutationFn: (id) => api.delete(`/api/v1/integrations/${id}`),
    onSuccess: () => {
      toast.success('Integration disconnected — permissions revoked and audited')
      void qc.invalidateQueries({ queryKey: ['integrations'] })
    },
    onError: (e) => toast.error(e.message),
  })

  const inject = useMutation<{ scenario: string; signalCreated?: boolean; error?: string }, Error, string>({
    mutationFn: (scenario) => api.post('/api/v1/simulator/inject', { scenario }),
    onSuccess: (r) => {
      if (r.signalCreated) toast.success(`Scenario "${r.scenario}" flowed through the real pipeline → signal created`)
      else if (r.error) toast.warning(`Scenario "${r.scenario}" was skipped: ${r.error}`)
      else toast.success(`Scenario "${r.scenario}" ingested (below signal threshold or deduplicated)`)
      void qc.invalidateQueries()
    },
    onError: (e) => toast.error(e.message),
  })

  const chats = useQuery<{ chats: Array<{ telegramChatId: string; title: string | null; type: string; selected: boolean }> }>({
    queryKey: ['tg-chats'],
    queryFn: () => api.get('/api/v1/integrations/telegram/chats'),
    enabled: Boolean(tg?.telegram),
  })
  const selectChats = useMutation<{ chats: unknown[] }, Error, { chatIds: string[]; selected: boolean }>({
    mutationFn: (body) => api.post('/api/v1/integrations/telegram/chats', body),
    onSuccess: () => {
      toast.success('Chat selection updated — only selected chats are ingested')
      void qc.invalidateQueries({ queryKey: ['tg-chats'] })
    },
    onError: (e) => toast.error(e.message),
  })

  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <h1 className="text-xl font-semibold tracking-wide">Telegram Connections</h1>
        <p className="gw-mono mt-1">Real Bot API integration · explicit chat selection only</p>
      </div>

      {/* Pairing */}
      <section className="gw-panel rounded-lg p-5 space-y-3" aria-label="Pair Telegram bot">
        <h2 className="text-sm font-semibold tracking-wider flex items-center gap-2"><PlugZap className="h-4 w-4 text-signal" aria-hidden /> PAIR A BOT</h2>
        {tg && tg.status === 'CONNECTED' && tg.telegram ? (
          <div className="flex flex-wrap items-center gap-3">
            <CheckCircle2 className="h-4 w-4 text-signal" aria-hidden />
            <span className="text-sm">Connected: @{tg.telegram.botUsername ?? tg.telegram.botId} <span className="gw-mono normal-case">token {tg.telegram.tokenFingerprint}</span></span>
            <Badge variant="outline" className="border-signal/30 text-signal">permissions: {tg.permissions.join(', ')}</Badge>
            <Button size="sm" variant="ghost" onClick={() => disconnect.mutate(tg.id)} disabled={disconnect.isPending}>Disconnect</Button>
          </div>
        ) : (
          <div className="space-y-2">
            <label htmlFor="bot-token" className="gw-mono">Bot token (from @BotFather)</label>
            <div className="flex flex-wrap gap-2">
              <Input
                id="bot-token"
                type="password"
                value={botToken}
                onChange={(e) => setBotToken(e.target.value)}
                placeholder="1234567890:AA…"
                className="max-w-md font-mono text-sm"
                autoComplete="off"
              />
              <Button size="sm" onClick={() => pair.mutate()} disabled={!botToken.trim() || pair.isPending}>
                {pair.isPending ? 'Verifying via Telegram…' : 'Pair bot'}
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              The token is verified against the real <span className="gw-mono normal-case">getMe</span> endpoint, then encrypted (AES-256-GCM) at rest. Never stored in logs.
            </p>
          </div>
        )}
        {pair.error && <p className="text-xs text-crit" role="alert">Pairing failed: {pair.error.message}</p>}
      </section>

      {/* Delivery mode */}
      {tg?.telegram && (
        <section className="gw-panel rounded-lg p-5 space-y-3" aria-label="Delivery mode">
          <h2 className="text-sm font-semibold tracking-wider flex items-center gap-2"><Radio className="h-4 w-4 text-signal" aria-hidden /> DELIVERY MODE</h2>
          <div className="flex flex-wrap items-center gap-2">
            <span className="gw-mono">current: {tg.telegram.mode} · health: {tg.telegram.healthStatus}</span>
            {tg.telegram.healthDetail && <span className="text-xs text-warn">{tg.telegram.healthDetail.slice(0, 120)}</span>}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => setMode.mutate({ mode: 'LONGPOLL' })} disabled={setMode.isPending}>Use long-poll</Button>
            <Button size="sm" variant="ghost" onClick={() => setMode.mutate({ mode: 'OFF' })} disabled={setMode.isPending}>Stop delivery</Button>
          </div>
          <div className="flex flex-wrap gap-2 items-end">
            <label className="block space-y-1 flex-1 min-w-[240px]">
              <span className="gw-mono">Public base URL (for webhook mode)</span>
              <Input value={webhookBase} onChange={(e) => setWebhookBase(e.target.value)} placeholder="https://your-host.example" className="font-mono text-sm" />
            </label>
            <Button size="sm" variant="outline" onClick={() => setMode.mutate({ mode: 'WEBHOOK' })} disabled={setMode.isPending || !webhookBase}>Register webhook</Button>
          </div>
          <p className="text-xs text-muted-foreground">Webhook deliveries authenticate via the per-connection secret header; duplicates are neutralized by pipeline deduplication.</p>
        </section>
      )}

      {/* Chat selection */}
      {tg?.telegram && (
        <section className="gw-panel rounded-lg p-5 space-y-3" aria-label="Chat selection">
          <h2 className="text-sm font-semibold tracking-wider">CHAT SELECTION</h2>
          {chats.data && chats.data.chats.length > 0 ? (
            <ul className="space-y-2">
              {chats.data.chats.map((c) => (
                <li key={c.telegramChatId} className="flex items-center justify-between gap-3 text-sm">
                  <div className="min-w-0">
                    <span className="truncate">{c.title ?? c.telegramChatId}</span>
                    <span className="gw-mono normal-case ml-2">{c.type.toLowerCase()}</span>
                  </div>
                  <Button
                    size="sm"
                    variant={c.selected ? 'outline' : 'ghost'}
                    onClick={() => selectChats.mutate({ chatIds: [c.telegramChatId], selected: !c.selected })}
                    disabled={selectChats.isPending}
                  >
                    {c.selected ? 'Ingesting — click to stop' : 'Select for ingestion'}
                  </Button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-xs text-muted-foreground">No chats discovered yet. Send a message to the bot (or add it to a group) — chats appear here after the first delivery, and ingestion only starts after you select them.</p>
          )}
          {chats.error && <p className="text-xs text-crit" role="alert">{chats.error.message}</p>}
        </section>
      )}

      {/* Simulator */}
      <section className="gw-panel rounded-lg p-5 space-y-3" aria-label="Signal simulator">
        <h2 className="text-sm font-semibold tracking-wider flex items-center gap-2"><FlaskConical className="h-4 w-4 text-warn" aria-hidden /> SIGNAL SIMULATOR <Badge variant="outline" className="border-warn/40 text-warn">SIMULATED</Badge></h2>
        {sim?.status === 'CONNECTED' ? (
          <>
            <p className="text-xs text-muted-foreground">
              Injects Telegram-shaped updates through the exact production pipeline (validate → normalize → dedupe → classify → score → deliver). Everything produced is labeled SIMULATED — no real messages are sent, no fake receipts are created.
            </p>
            <div className="flex flex-wrap gap-2">
              {SCENARIOS.map((s) => (
                <button
                  key={s.key}
                  onClick={() => inject.mutate(s.key)}
                  disabled={inject.isPending}
                  className={cn('gw-mono px-3 py-1.5 rounded-md border border-border text-muted-foreground hover:border-warn/40 hover:text-warn disabled:opacity-50')}
                >
                  {s.label}
                </button>
              ))}
            </div>
          </>
        ) : (
          <p className="text-sm text-muted-foreground">Simulator disabled by configuration.</p>
        )}
      </section>

      {integrations.isLoading && <Skeleton className="h-20 rounded-lg" />}
      {integrations.data && integrations.data.integrations.length === 0 && (
        <p className="text-sm text-muted-foreground flex items-center gap-2"><CircleDashed className="h-4 w-4" aria-hidden /> No integrations configured.</p>
      )}
      <p className="gw-mono normal-case flex items-center gap-1"><ShieldCheck className="h-3 w-3" aria-hidden /> A bot only ever reads chats you explicitly select — never arbitrary personal chats.</p>
    </div>
  )
}
