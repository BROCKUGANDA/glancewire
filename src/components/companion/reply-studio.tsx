'use client'

/**
 * Reply Studio — AI drafting workspace (EPIC 04). Read, regenerate, shorten,
 * change tone, edit (text or voice), approve, cancel. Approval never sends:
 * it creates a confirmation request that must be confirmed with an explicit action.
 */
import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { api } from './api-client'
import { useWearer } from './wearer-store'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'
import { Ban, CheckCheck, PenLine, RefreshCw, Scissors, Wand2 } from 'lucide-react'

interface ConversationRow { id: string; title: string; channel: string; lastMessageAt: string | null }
interface DraftResult { draftId: string; body: string; generatedBy: string }
interface ApproveResult { actionId: string; status: string; expiresAt: string; replayed: boolean; destination: string; snippet: string }
interface ConfirmResult { actionId: string; status: string; externalRef: string | null; simulated: boolean }

const STYLES: Array<{ key: string; label: string; hint: string }> = [
  { key: 'concise', label: 'Concise', hint: 'minimal words, direct' },
  { key: 'professional', label: 'Professional', hint: 'formal, complete' },
  { key: 'friendly', label: 'Friendly', hint: 'warm, casual' },
  { key: 'direct', label: 'Direct', hint: 'blunt, efficient' },
  { key: 'acknowledgment', label: 'Acknowledgment', hint: 'received, will follow up' },
  { key: 'clarification', label: 'Clarification', hint: 'ask for detail' },
  { key: 'decline', label: 'Decline', hint: 'polite no' },
  { key: 'custom', label: 'Custom', hint: 'your instruction' },
]

export function ReplyStudio() {
  const qc = useQueryClient()
  const { activeConversationId, activeSignalId, setActive } = useWearer()
  const [conversationId, setConversationId] = useState<string | null>(activeConversationId)
  const [lastStoreValue, setLastStoreValue] = useState<string | null>(activeConversationId)
  // Adjust derived state when the store changes (React-recommended render-time pattern).
  if (activeConversationId !== lastStoreValue) {
    setLastStoreValue(activeConversationId)
    setConversationId(activeConversationId)
  }
  const [style, setStyle] = useState('concise')
  const [instruction, setInstruction] = useState('')
  const [editedBody, setEditedBody] = useState<string | null>(null)
  const [currentDraft, setCurrentDraft] = useState<{ id: string; body: string; generatedBy: string } | null>(null)
  const [confirmCountdown, setConfirmCountdown] = useState<number | null>(null)

  const conversations = useQuery<{ conversations: ConversationRow[] }>({
    queryKey: ['conversations'],
    queryFn: () => api.get('/api/v1/conversations'),
  })

  const applyDraft = (d: DraftResult) => {
    setEditedBody(d.body)
    setCurrentDraft({ id: d.draftId, body: d.body, generatedBy: d.generatedBy })
    setActive({ activeDraftId: d.draftId, activeDraftBody: d.body })
  }

  const generate = useMutation<DraftResult, Error>({
    mutationFn: () => api.post('/api/v1/replies/draft', {
      conversationId,
      signalId: activeSignalId ?? undefined,
      style,
      instruction: style === 'custom' && instruction.trim() ? instruction.trim() : undefined,
    }),
    onSuccess: (d) => {
      applyDraft(d)
      toast.success(`Draft ready (${d.generatedBy === 'ai' ? 'AI' : 'deterministic composer'})`)
    },
    onError: (e) => toast.error(e.message),
  })

  const mutateDraft = useMutation<DraftResult, Error, { op: 'shorten' | 'retone'; tone?: string }>({
    mutationFn: ({ op, tone }) => {
      if (!conversationId) throw new Error('Select a conversation first')
      return api.post('/api/v1/replies/draft', {
        conversationId,
        signalId: activeSignalId ?? undefined,
        style: op === 'shorten' ? 'concise' : (tone ?? 'professional'),
      })
    },
    onSuccess: (d, v) => {
      applyDraft(d)
      toast.success(v.op === 'shorten' ? 'Shorter draft created' : `Tone changed to ${v.tone ?? 'professional'}`)
    },
    onError: (e) => toast.error(e.message),
  })

  const saveEdit = useMutation<{ id: string; body: string; status: string }, Error>({
    mutationFn: () => api.patch(`/api/v1/replies/${currentDraft!.id}`, { body: editedBody ?? '' }),
    onSuccess: () => toast.success('Edit saved'),
    onError: (e) => toast.error(e.message),
  })

  const approve = useMutation<ApproveResult, Error>({
    mutationFn: () => api.post(`/api/v1/replies/${currentDraft!.id}/approve`, editedBody && editedBody !== currentDraft?.body ? { body: editedBody } : {}),
    onSuccess: (a) => {
      toast.success(a.replayed ? 'Confirmation request already existed — confirm or cancel it' : 'Approved — awaiting your confirmation to send')
      void qc.invalidateQueries({ queryKey: ['actions'] })
      setConfirmCountdown(Math.max(0, Math.ceil((new Date(a.expiresAt).getTime() - Date.now()) / 1000)))
    },
    onError: (e) => toast.error(e.message),
  })

  const confirm = useMutation<ConfirmResult, Error>({
    mutationFn: () => api.post(`/api/v1/actions/${approve.data?.actionId}/confirm`),
    onSuccess: (r) => {
      toast.success(r.simulated ? 'Sent — SIMULATOR mode: no real message left the system' : 'Sent — delivered via Telegram Bot API')
      setConfirmCountdown(null)
      void qc.invalidateQueries({ queryKey: ['overview'] })
      void qc.invalidateQueries({ queryKey: ['audit'] })
    },
    onError: (e) => {
      toast.error(e.message)
      setConfirmCountdown(null)
    },
  })

  const cancel = useMutation<{ status: string }, Error>({
    mutationFn: () => api.post(`/api/v1/actions/${approve.data?.actionId}/cancel`),
    onSuccess: () => {
      toast.success('Action cancelled — nothing was sent')
      setConfirmCountdown(null)
    },
    onError: (e) => toast.error(e.message),
  })

  // Confirmation countdown
  useEffect(() => {
    if (confirmCountdown == null) return
    if (confirmCountdown <= 0) {
      toast.warning('Confirmation window elapsed — approve again to retry')
      return
    }
    const t = setTimeout(() => setConfirmCountdown((c) => (c ?? 1) - 1), 1000)
    return () => clearTimeout(t)
  }, [confirmCountdown])

  const body = editedBody ?? currentDraft?.body ?? ''
  const awaiting = approve.data?.status === 'AWAITING_CONFIRMATION' && confirmCountdown != null && confirmCountdown > 0

  return (
    <div className="space-y-5 max-w-4xl">
      <div>
        <h1 className="text-xl font-semibold tracking-wide">Reply Studio</h1>
        <p className="gw-mono mt-1">AI drafts are proposals — nothing sends without explicit confirmation</p>
      </div>

      <div className="gw-panel rounded-lg p-5 space-y-4">
        <div className="grid sm:grid-cols-2 gap-3">
          <label className="block space-y-1.5">
            <span className="gw-mono">Conversation</span>
            <select
              value={conversationId ?? ''}
              onChange={(e) => { setConversationId(e.target.value || null); setCurrentDraft(null); setEditedBody(null) }}
              className="w-full bg-transparent border border-border rounded-md px-3 py-2 text-sm"
              aria-label="Choose conversation to reply in"
            >
              <option value="" className="bg-popover">Select…</option>
              {(conversations.data?.conversations ?? []).map((c) => (
                <option key={c.id} value={c.id} className="bg-popover">{c.title}{c.channel === 'SIMULATOR' ? ' (SIMULATED)' : ''}</option>
              ))}
            </select>
          </label>
          <div className="space-y-1.5">
            <span className="gw-mono">Style</span>
            <div className="flex flex-wrap gap-1.5">
              {STYLES.map((s) => (
                <button
                  key={s.key}
                  onClick={() => setStyle(s.key)}
                  title={s.hint}
                  aria-pressed={style === s.key}
                  className={cn('gw-mono px-2.5 py-1.5 rounded-md border', style === s.key ? 'border-signal/50 text-signal bg-accent' : 'border-border text-muted-foreground hover:text-foreground')}
                >
                  {s.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {style === 'custom' && (
          <label className="block space-y-1.5">
            <span className="gw-mono">Custom instruction</span>
            <Textarea
              value={instruction}
              onChange={(e) => setInstruction(e.target.value)}
              placeholder="e.g. Confirm the demo time and ask about the press kit"
              className="min-h-[60px] text-sm"
              maxLength={500}
            />
          </label>
        )}

        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={() => generate.mutate()} disabled={!conversationId || generate.isPending}>
            <Wand2 className="h-3.5 w-3.5" aria-hidden /> {generate.isPending ? 'Drafting…' : 'Generate draft'}
          </Button>
          <Button size="sm" variant="outline" onClick={() => mutateDraft.mutate({ op: 'shorten' })} disabled={!currentDraft || mutateDraft.isPending}>
            <Scissors className="h-3.5 w-3.5" aria-hidden /> Shorten
          </Button>
          <Button size="sm" variant="outline" onClick={() => mutateDraft.mutate({ op: 'retone', tone: 'professional' })} disabled={!currentDraft || mutateDraft.isPending}>
            Change tone → professional
          </Button>
          <Button size="sm" variant="outline" onClick={() => mutateDraft.mutate({ op: 'retone', tone: 'friendly' })} disabled={!currentDraft || mutateDraft.isPending}>
            Change tone → friendly
          </Button>
          <Button size="sm" variant="ghost" onClick={() => generate.mutate()} disabled={!conversationId || generate.isPending}>
            <RefreshCw className="h-3.5 w-3.5" aria-hidden /> Another version
          </Button>
        </div>
        {generate.error && <p className="text-xs text-crit" role="alert">Drafting failed: {generate.error.message}</p>}
        {mutateDraft.error && <p className="text-xs text-crit" role="alert">{mutateDraft.error.message}</p>}

        <div className="gw-divider" aria-hidden />

        {generate.isPending || mutateDraft.isPending ? (
          <Skeleton className="h-28 rounded-md" />
        ) : body && currentDraft ? (
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="gw-mono">DRAFT · {currentDraft.generatedBy === 'ai' ? 'AI PROPOSAL' : 'DETERMINISTIC COMPOSER'}</span>
              <span className="gw-mono normal-case">{body.length} chars</span>
            </div>
            <Textarea
              value={body}
              onChange={(e) => setEditedBody(e.target.value)}
              className="min-h-[120px] text-sm"
              aria-label="Reply draft (editable)"
              maxLength={4000}
            />
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" onClick={() => saveEdit.mutate()} disabled={!editedBody || editedBody === currentDraft.body || saveEdit.isPending}>
                <PenLine className="h-3.5 w-3.5" aria-hidden /> Save edit
              </Button>
              <Button size="sm" onClick={() => approve.mutate()} disabled={approve.isPending}>
                <CheckCheck className="h-3.5 w-3.5" aria-hidden /> Approve → confirm to send
              </Button>
              <Button size="sm" variant="ghost" onClick={() => { setCurrentDraft(null); setEditedBody(null); setActive({ activeDraftId: null, activeDraftBody: null }) }}>
                <Ban className="h-3.5 w-3.5" aria-hidden /> Discard
              </Button>
            </div>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">Generate a draft to begin. The composer is grounded in the actual thread and never invents commitments on your behalf.</p>
        )}

        {approve.data && (
          <div className={cn('rounded-md border p-4 space-y-2', awaiting ? 'border-warn/50 bg-warn/5' : 'border-border')}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-medium">
                  {awaiting ? `Confirmation required — ${confirmCountdown}s remaining` : confirm.data ? (confirm.data.simulated ? 'Executed in SIMULATOR mode' : 'Executed via Telegram') : 'Confirmation window elapsed'}
                </h3>
                <p className="gw-mono normal-case mt-0.5">action {approve.data.actionId.slice(0, 12)}… → {approve.data.destination}</p>
                <p className="text-xs text-muted-foreground mt-1">“{approve.data.snippet}…”</p>
              </div>
              {awaiting && (
                <div className="flex gap-2">
                  <Button size="sm" onClick={() => confirm.mutate()} disabled={confirm.isPending}>Confirm & send</Button>
                  <Button size="sm" variant="outline" onClick={() => cancel.mutate()} disabled={cancel.isPending}>Cancel</Button>
                </div>
              )}
            </div>
            {confirm.error && <p className="text-xs text-crit" role="alert">Send failed: {confirm.error.message} — the draft remains in Reply Studio.</p>}
          </div>
        )}
      </div>
    </div>
  )
}
