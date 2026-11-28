import { NextRequest } from 'next/server'
import { withApi, ok, GwError } from '@/lib/http'
import { diagnose } from '@/packages/telegram-adapter/adapter'

/** GET /api/v1/integrations/telegram/diagnostics?connectionId= — connection diagnostics screen data. */
export async function GET(req: NextRequest) {
  return withApi(req, { auth: 'required', rateLimit: { key: 'tg-diag', limit: 20, windowMs: 60_000 } }, async ({ auth, corr }) => {
    if (!auth) throw new GwError('UNAUTHORIZED', 'unreachable')
    const connectionId = new URL(req.url).searchParams.get('connectionId')
    if (!connectionId) throw new GwError('VALIDATION_ERROR', 'connectionId is required')
    const checks = await diagnose(auth.tenantId, connectionId)
    return ok({ checks, checkedAt: new Date().toISOString() }, corr)
  })
}
