import { NextRequest } from 'next/server'
import { withApi, ok, GwError } from '@/lib/http'
import { summarizeThread } from '@/packages/ai-engine/tasks'
import { rateLimiter } from '@/lib/rate-limit'

/** POST /api/v1/conversations/:id/summarize — EPIC 03 thread intelligence (AI, schema-validated). */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return withApi(req, { auth: 'required', allow: ['OPERATOR', 'DEVICE'], rateLimit: { key: 'summarize', limit: 30, windowMs: 60_000 }, maxBytes: 1_024 }, async ({ auth, corr }) => {
    if (!auth) throw new GwError('UNAUTHORIZED', 'unreachable')
    const verdict = rateLimiter.check(`summarize-tenant:${auth.tenantId}`, 20, 60_000)
    if (!verdict.allowed) throw new GwError('RATE_LIMITED', 'Summarize rate limit reached — wait a moment')
    const summary = await summarizeThread(auth.tenantId, id)
    return ok(summary, corr)
  })
}
