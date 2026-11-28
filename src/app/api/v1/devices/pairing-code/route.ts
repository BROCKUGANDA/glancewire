import { NextRequest } from 'next/server'
import { db } from '@/lib/db'
import { withApi, ok, GwError } from '@/lib/http'
import { issuePairingCode } from '@/lib/auth'

/** POST /api/v1/devices/pairing-code — issue a 6-digit pairing code for the G2. */
export async function POST(req: NextRequest) {
  return withApi(req, { auth: 'required', rateLimit: { key: 'devices-code', limit: 10, windowMs: 60_000 } }, async ({ auth, corr }) => {
    if (!auth) throw new GwError('UNAUTHORIZED', 'unreachable')
    let device = await db.device.findFirst({
      where: { tenantId: auth.tenantId, userId: auth.userId, kind: 'G2' },
    })
    if (!device) {
      device = await db.device.create({
        data: { tenantId: auth.tenantId, userId: auth.userId, kind: 'G2', name: 'Even Realities G2', status: 'OFFLINE' },
      })
    }
    const code = await issuePairingCode(auth.tenantId, auth.userId, device.id)
    return ok({ deviceId: device.id, pairingCode: code, expiresInSeconds: 300 }, corr)
  })
}
