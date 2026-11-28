import { NextRequest } from 'next/server'
import { bootstrap } from '@/lib/bootstrap'
import { createOperatorSession } from '@/lib/auth'
import { withApi, ok, GwError } from '@/lib/http'
import { env } from '@/lib/env'

/**
 * POST /api/v1/auth/session
 * Demo-mode operator session bootstrap. In a multi-tenant production deployment this
 * endpoint is replaced by the org SSO flow; device pairing (POST /auth/pair) is unchanged.
 */
export async function POST(req: NextRequest) {
  return withApi(req, { auth: 'none', rateLimit: { key: 'auth-session', limit: 30, windowMs: 60_000 }, maxBytes: 8_192 }, async ({ corr }) => {
    if (!env.demoMode) {
      throw new GwError('FORBIDDEN', 'Demo bootstrap is disabled. This deployment requires its configured identity provider.')
    }
    const { tenantId, userId } = await bootstrap()
    const session = await createOperatorSession(tenantId, userId)
    return ok({ token: session.token, expiresAt: session.expiresAt.toISOString(), tenantId, userId }, corr)
  })
}
