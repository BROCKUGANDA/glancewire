import { NextRequest } from 'next/server'
import { db } from '@/lib/db'
import { withApi, ok, parseJsonBody, GwError } from '@/lib/http'
import { consentSchema } from '@/packages/contracts'
import { recordAudit } from '@/packages/telemetry/audit'
import { consentStates } from '@/lib/consent'

/** GET /api/v1/consent — latest state per consent subject. */
export async function GET(req: NextRequest) {
  return withApi(req, { auth: 'required' }, async ({ auth, corr }) => {
    if (!auth) throw new GwError('UNAUTHORIZED', 'unreachable')
    return ok({ states: await consentStates(auth.tenantId, auth.userId) }, corr)
  })
}

/** POST /api/v1/consent — grant or revoke a processing consent (EPIC 11). */
export async function POST(req: NextRequest) {
  return withApi(req, { auth: 'required', maxBytes: 1_024 }, async ({ auth, corr }) => {
    if (!auth) throw new GwError('UNAUTHORIZED', 'unreachable')
    const body = await parseJsonBody(req, consentSchema)
    if (body.granted) {
      await db.consentRecord.create({
        data: {
          tenantId: auth.tenantId, userId: auth.userId, subject: body.subject,
          scope: `Granted via Privacy Center at ${new Date().toISOString()}`, granted: true,
        },
      })
    } else {
      await db.consentRecord.updateMany({
        where: { tenantId: auth.tenantId, userId: auth.userId, subject: body.subject, revokedAt: null },
        data: { revokedAt: new Date() },
      })
      if (body.subject === 'voice_processing') {
        // Revoking voice consent must disable voice on every active profile immediately.
        await db.focusProfile.updateMany({ where: { userId: auth.userId, active: true }, data: { voiceEnabled: false } })
      }
    }
    await recordAudit({
      tenantId: auth.tenantId, actor: `user:${auth.userId}`, actorKind: 'user',
      action: body.granted ? 'consent.granted' : 'consent.revoked',
      targetType: 'consent', targetId: body.subject,
      summary: `Consent ${body.granted ? 'granted' : 'revoked'}: ${body.subject}`,
    })
    const states = await consentStates(auth.tenantId, auth.userId)
    return ok({ subject: body.subject, granted: states[body.subject].granted, states }, corr)
  })
}
