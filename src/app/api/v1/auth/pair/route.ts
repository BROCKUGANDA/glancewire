import { NextRequest } from 'next/server'
import { pairWithCode } from '@/lib/auth'
import { withApi, ok, parseJsonBody } from '@/lib/http'
import { recordAudit } from '@/packages/telemetry/audit'
import { pairDeviceSchema } from '@/packages/contracts'

/** POST /api/v1/auth/pair — G2 device pairing with a 6-digit code (real session issuance). */
export async function POST(req: NextRequest) {
  return withApi(req, { auth: 'none', rateLimit: { key: 'auth-pair', limit: 10, windowMs: 60_000 }, maxBytes: 4_096 }, async ({ corr }) => {
    const body = await parseJsonBody(req, pairDeviceSchema)
    const result = await pairWithCode(body.pairingCode, body.deviceName)
    if ('error' in result) {
      await recordAudit({
        tenantId: 'unknown', actor: 'device:unknown', actorKind: 'device',
        action: 'auth.pair_failed', summary: `Pairing rejected: ${result.error}`,
      })
      return ok({ paired: false, reason: result.error }, corr)
    }
    return ok({
      paired: true,
      token: result.token,
      expiresAt: result.expiresAt.toISOString(),
      tenantId: result.tenantId,
      deviceId: result.deviceId,
    }, corr)
  })
}
