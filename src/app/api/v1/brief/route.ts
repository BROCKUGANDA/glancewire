import { NextRequest } from 'next/server'
import { withApi, ok, GwError } from '@/lib/http'
import { composeDailyBrief } from '@/packages/ai-engine/tasks'

/** POST /api/v1/brief — EPIC 09 daily signal brief (evidence-linked, never invented). */
export async function POST(req: NextRequest) {
  return withApi(req, { auth: 'required', rateLimit: { key: 'brief', limit: 12, windowMs: 60_000 }, maxBytes: 1_024 }, async ({ auth, corr }) => {
    if (!auth) throw new GwError('UNAUTHORIZED', 'unreachable')
    const brief = await composeDailyBrief(auth.tenantId)
    return ok(brief, corr)
  })
}
