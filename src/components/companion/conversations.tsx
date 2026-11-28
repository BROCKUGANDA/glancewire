'use client'

/**
 * Conversations — conversation list + inspector: full thread, AI thread summary
 * with open questions, commitment extraction. Summary statements are traceable
 * to messages (every inbound message is shown verbatim below the summary).
 */
import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { api } from './api-client'
import { useWearer } from './wearer-store'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { ScrollArea } from '@/components/ui/scroll-area'
import { cn } from '@/lib/utils'
import { GitBranch, ListChecks, RefreshCw, Sparkles } from 'lucide-react'
import type { SectionKey } from './shell'

interface ConversationRow {
  id: string; title: string; channel: string; externalId: string
  unreadCount: number; lastMessageAt: string | null
  summary: string | null; summaryUpdatedAt: string | null
  participants: Array<{ id?: string; name: string }>
}
interface MessageRow {
  id: string; senderName: string; direction: string; content: string; sentAt: string; status: string
}
interface SummaryResult {
  summary: string; decisions: string[]; openQuestions: string[]
  topics: string[]; contradictions: string[]; generatedBy: string; evidenceCount: number
}

export function Conversations({ go }: { go: (s: SectionKey) => void }) {
  const { activeConversationId, setActive } = useWearer()
  const qc = useQueryClient()
  const [selected, setSelected] = useState<string | null>(activeConversationId)

  const list = useQuery<{ conversations: ConversationRow[] }>({
    queryKey: ['conversations'],
    queryFn: () => api.get('/api/v1/conversations'),
    refetchInterval: 6000,
  })
  const detail = useQuery<{ conversation: ConversationRow; messages: MessageRow[] }>({
    queryKey: ['conversation', selected],
    queryFn: () => api.get(`/api/v1/conversations/${selected}`),
    enabled: selected != null,
  })
  const summarize = useMutation<SummaryResult, Error>({
    mutationFn: () => api.post(`/api/v1/conversations/${selected}/summarize`),
    onSuccess: (r) => {
      toast.success(`Summary ready (${r.generatedBy === 'ai' ? 'AI' : 'deterministic engine'})`)
      void qc.invalidateQueries({ queryKey: ['conversation', selected] })
    },
    onError: (e) => toast.error(e.message),
  })
  const extract = useMutation<{ added: number; generatedBy: string }, Error>({
    mutationFn: () => api.post('/api/v1/commitments/extract', { conversationId: selected }),
    onSuccess: (r) => {
      toast.success(r.added > 0 ? `${r.added} commitment${r.added === 1 ? '' : 's'} extracted (${r.generatedBy})` : 'No new commitments found')
      void qc.invalidateQueries({ queryKey: ['commitments'] })
    },
    onError: (e) => toast.error(e.message),
  })

  const conversations = list.data?.conversations ?? []

  return (
    <div className="space-y-5 max-w-6xl">
      <div>
        <h1 className="text-xl font-semibold tracking-wide">Conversations</h1>
        <p className="gw-mono mt-1">Thread intelligence with source-linked evidence</p>
      </div>

      <div className="grid lg:grid-cols-[280px_1fr] gap-4">
        {/* List */}
        <div className="gw-panel rounded-lg p-2 max-h-[540px] overflow-y-auto gw-scroll" role="list" aria-label="Conversations">
          {list.isLoading ? (
            <div className="p-2 space-y-2">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-12" />)}</div>
          ) : conversations.length === 0 ? (
            <p className="text-sm text-muted-foreground p-3">No conversations yet. Feed the pipeline via Telegram Connections.</p>
          ) : (
            conversations.map((c) => (
              <button
                key={c.id}
                role="listitem"
                onClick={() => setSelected(c.id)}
                className={cn(
                  'w-full text-left px-3 py-2.5 rounded-md transition-colors mb-1',
                  selected === c.id ? 'bg-accent border border-signal/30' : 'hover:bg-accent/50 border border-transparent',
                )}
                aria-current={selected === c.id ? 'true' : undefined}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm truncate font-medium">{c.title}</span>
                  {c.unreadCount > 0 && <Badge className="bg-signal/20 text-signal hover:bg-signal/20">{c.unreadCount}</Badge>}
                </div>
                <div className="gw-mono normal-case mt-0.5">{c.channel} · {c.participants.length} participant{c.participants.length === 1 ? '' : 's'}</div>
              </button>
            ))
          )}
        </div>

        {/* Inspector */}
        <div className="gw-panel rounded-lg p-5 min-h-[420px]">
          {!selected ? (
            <p className="text-sm text-muted-foreground">Select a conversation to inspect its thread.</p>
          ) : detail.isLoading ? (
            <div className="space-y-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-10" />)}</div>
          ) : detail.data ? (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold">{detail.data.conversation.title}</h2>
                  <div className="gw-mono normal-case mt-0.5">
                    {detail.data.conversation.channel}
                    {detail.data.conversation.channel === 'SIMULATOR' && <Badge variant="outline" className="ml-2 border-warn/40 text-warn">SIMULATED</Badge>}
                  </div>
                </div>
                <div className="flex gap-2">
                  <Button size="sm" variant="outline" onClick={() => summarize.mutate()} disabled={summarize.isPending}>
                    <Sparkles className="h-3.5 w-3.5" aria-hidden /> {summarize.isPending ? 'Summarizing…' : 'Summarize thread'}
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => extract.mutate()} disabled={extract.isPending}>
                    <GitBranch className="h-3.5 w-3.5" aria-hidden /> Extract commitments
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => {
                    setActive({ activeConversationId: selected })
                    go('reply')
                  }}>
                    Draft reply
                  </Button>
                </div>
              </div>

              {summarize.data && (
                <div className="rounded-md border border-signal/25 bg-accent/30 p-4 space-y-2" aria-label="Thread summary">
                  <div className="flex items-center justify-between">
                    <h3 className="gw-mono">THREAD SUMMARY · {summarize.data.generatedBy === 'ai' ? 'AI' : 'RULES'}</h3>
                    <span className="gw-mono normal-case">{summarize.data.evidenceCount} source message{summarize.data.evidenceCount === 1 ? '' : 's'}</span>
                  </div>
                  <p className="text-sm">{summarize.data.summary}</p>
                  {summarize.data.decisions.length > 0 && (
                    <div className="text-xs"><span className="gw-mono">decisions:</span><ul className="list-disc ml-5 mt-1 space-y-0.5">{summarize.data.decisions.map((d, i) => <li key={i}>{d}</li>)}</ul></div>
                  )}
                  {summarize.data.openQuestions.length > 0 && (
                    <div className="text-xs"><span className="gw-mono">open questions:</span><ul className="list-disc ml-5 mt-1 space-y-0.5">{summarize.data.openQuestions.map((d, i) => <li key={i}>{d}</li>)}</ul></div>
                  )}
                  {summarize.data.contradictions.length > 0 && (
                    <div className="text-xs text-warn"><span className="gw-mono">contradictions:</span><ul className="list-disc ml-5 mt-1 space-y-0.5">{summarize.data.contradictions.map((d, i) => <li key={i}>{d}</li>)}</ul></div>
                  )}
                </div>
              )}
              {summarize.error && <p className="text-xs text-crit" role="alert">Summary failed: {summarize.error.message} — the deterministic engine answers when AI is unavailable; retry.</p>}

              <div className="gw-divider" aria-hidden />
              <ScrollArea className="h-[300px] pr-3">
                <ol className="space-y-2.5">
                  {detail.data.messages.map((m) => (
                    <li key={m.id} className={cn('rounded-md border p-3 max-w-[92%]', m.direction === 'OUTBOUND' ? 'ml-auto border-signal/30 bg-signal/5' : 'border-border')}>
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-xs font-medium">{m.senderName}</span>
                        <span className="gw-mono normal-case">{new Date(m.sentAt).toLocaleTimeString()}</span>
                      </div>
                      <p className="text-sm whitespace-pre-wrap break-words">{m.content}</p>
                    </li>
                  ))}
                </ol>
              </ScrollArea>
              {detail.data.messages.length === 0 && (
                <p className="text-xs text-muted-foreground flex items-center gap-1"><ListChecks className="h-3.5 w-3.5" aria-hidden /> Empty conversation — nothing to summarize yet.</p>
              )}
            </div>
          ) : (
            <p className="text-sm text-crit" role="alert">Conversation failed to load: {detail.error?.message}</p>
          )}
        </div>
      </div>
      <p className="gw-mono normal-case flex items-center gap-1"><RefreshCw className="h-3 w-3" aria-hidden /> unread counts reset when a thread is opened.</p>
    </div>
  )
}
