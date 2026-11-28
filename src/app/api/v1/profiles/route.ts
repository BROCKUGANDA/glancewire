import { NextRequest } from 'next/server'
import { db } from '@/lib/db'
import { withApi, ok, parseJsonBody, GwError } from '@/lib/http'
import { profileUpdateSchema } from '@/packages/contracts'
import { recordAudit } from '@/packages/telemetry/audit'

/** GET /api/v1/profiles — focus profiles (EPIC 08). */
export async function GET(req: NextRequest) {
  return withApi(req, { auth: 'required' }, async ({ auth, corr }) => {
    if (!auth) throw new GwError('UNAUTHORIZED', 'unreachable')
    const profiles = await db.focusProfile.findMany({
      where: { tenantId: auth.tenantId, userId: auth.userId },
      orderBy: { key: 'asc' },
    })
    return ok({
      profiles: profiles.map((p) => ({
        id: p.id, key: p.key, name: p.name, active: p.active,
        allowedSources: JSON.parse(p.allowedSourcesJson) as string[],
        priorityThreshold: p.priorityThreshold,
        quietStart: p.quietStart, quietEnd: p.quietEnd,
        importantContacts: JSON.parse(p.importantContactsJson) as string[],
        digestFrequency: p.digestFrequency, verbosity: p.verbosity,
        voiceEnabled: p.voiceEnabled,
        actionPermissions: JSON.parse(p.actionPermissionsJson) as string[],
        isDefault: p.isDefault,
      })),
    }, corr)
  })
}

/** PATCH /api/v1/profiles — update a profile; activate=true switches exclusively. */
export async function PATCH(req: NextRequest) {
  return withApi(req, { auth: 'required', maxBytes: 8_192 }, async ({ auth, corr }) => {
    if (!auth) throw new GwError('UNAUTHORIZED', 'unreachable')
    const body = await parseJsonBody(req, profileUpdateSchema)
    const profile = await db.focusProfile.findFirst({
      where: { tenantId: auth.tenantId, userId: auth.userId, key: body.key },
    })
    if (!profile) throw new GwError('NOT_FOUND', `Profile ${body.key} not found`)
    const updated = await db.focusProfile.update({
      where: { id: profile.id },
      data: {
        ...(body.name ? { name: body.name } : {}),
        ...(body.allowedSources ? { allowedSourcesJson: JSON.stringify(body.allowedSources) } : {}),
        ...(body.priorityThreshold !== undefined ? { priorityThreshold: body.priorityThreshold } : {}),
        ...(body.quietStart !== undefined ? { quietStart: body.quietStart } : {}),
        ...(body.quietEnd !== undefined ? { quietEnd: body.quietEnd } : {}),
        ...(body.importantContacts ? { importantContactsJson: JSON.stringify(body.importantContacts) } : {}),
        ...(body.digestFrequency ? { digestFrequency: body.digestFrequency } : {}),
        ...(body.verbosity ? { verbosity: body.verbosity } : {}),
        ...(body.voiceEnabled !== undefined ? { voiceEnabled: body.voiceEnabled } : {}),
        ...(body.actionPermissions ? { actionPermissionsJson: JSON.stringify(body.actionPermissions) } : {}),
      },
    })
    if (body.activate) {
      await db.focusProfile.updateMany({ where: { userId: auth.userId, active: true }, data: { active: false } })
      await db.focusProfile.update({ where: { id: updated.id }, data: { active: true } })
    }
    await recordAudit({
      tenantId: auth.tenantId, actor: `user:${auth.userId}`, actorKind: 'user',
      action: body.activate ? 'profile.activated' : 'profile.updated',
      targetType: 'focus_profile', targetId: updated.id,
      summary: `Profile ${body.key} ${body.activate ? 'activated' : 'updated'}`,
      detail: { key: body.key, priorityThreshold: updated.priorityThreshold, verbosity: updated.verbosity },
    })
    return ok({ id: updated.id, key: updated.key, active: body.activate ? true : updated.active }, corr)
  })
}
