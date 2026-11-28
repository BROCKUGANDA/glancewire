import { NextRequest } from 'next/server'
import { db } from '@/lib/db'
import { withApi, ok, GwError } from '@/lib/http'

/** GET /api/v1/device/status — G2 device state for Device Management. */
export async function GET(req: NextRequest) {
  return withApi(req, { auth: 'required' }, async ({ auth, corr }) => {
    if (!auth) throw new GwError('UNAUTHORIZED', 'unreachable')
    const devices = await db.device.findMany({ where: { tenantId: auth.tenantId } })
    const delivered24h = await db.notificationDelivery.count({
      where: { tenantId: auth.tenantId, status: 'DELIVERED', createdAt: { gte: new Date(Date.now() - 86_400_000) } },
    })
    return ok({
      devices: devices.map((d) => ({
        id: d.id, kind: d.kind, name: d.name, status: d.status,
        pairedAt: d.pairedAt?.toISOString() ?? null,
        lastSeenAt: d.lastSeenAt?.toISOString() ?? null,
        pairingActive: Boolean(d.pairingCode && d.pairingExpiresAt && d.pairingExpiresAt.getTime() > Date.now()),
      })),
      deliveredLast24h: delivered24h,
      hardwareNote: 'Device status reflects the pairing registry. Live G2 hardware connection is unverified in this environment — see Help & Diagnostics.',
    }, corr)
  })
}
