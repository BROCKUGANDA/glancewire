import { NextRequest } from 'next/server'
import { withApi, ok, parseJsonBody, GwError } from '@/lib/http'
import { executeVoiceCommand } from '@/packages/voice-engine/voice'
import { voiceTextSchema } from '@/packages/contracts'

/** POST /api/v1/voice/command — transcript (ASR or typed) → intent → execution. */
export async function POST(req: NextRequest) {
  return withApi(req, { auth: 'required', allow: ['OPERATOR', 'DEVICE'], rateLimit: { key: 'voice-command', limit: 40, windowMs: 60_000 }, maxBytes: 4_096 }, async ({ auth, corr }) => {
    if (!auth) throw new GwError('UNAUTHORIZED', 'unreachable')
    const body = await parseJsonBody(req, voiceTextSchema)
    const contextRaw = await req.headers.get('x-gw-voice-context')
    let ctx: { conversationId?: string | null; signalId?: string | null; replyDraftId?: string | null } = {}
    if (contextRaw) {
      try {
        const parsed = JSON.parse(contextRaw) as Record<string, unknown>
        ctx = {
          conversationId: typeof parsed.conversationId === 'string' ? parsed.conversationId : null,
          signalId: typeof parsed.signalId === 'string' ? parsed.signalId : null,
          replyDraftId: typeof parsed.replyDraftId === 'string' ? parsed.replyDraftId : null,
        }
      } catch { /* malformed context header is ignored — commands still work globally */ }
    }
    const result = await executeVoiceCommand(auth.tenantId, auth.userId, body.transcript, ctx, body.source)
    return ok(result, corr)
  })
}
