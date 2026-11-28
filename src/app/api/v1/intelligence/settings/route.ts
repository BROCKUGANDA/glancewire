import { NextRequest } from 'next/server'
import { db } from '@/lib/db'
import { withApi, ok, parseJsonBody, GwError } from '@/lib/http'
import { scoringSettingsSchema } from '@/packages/contracts'
import { recordAudit } from '@/packages/telemetry/audit'
import { DEFAULT_WEIGHTS } from '@/packages/domain'

/** GET /api/v1/intelligence/settings — scoring weights and AI/privacy guardrails. */
export async function GET(req: NextRequest) {
  return withApi(req, { auth: 'required' }, async ({ auth, corr }) => {
    if (!auth) throw new GwError('UNAUTHORIZED', 'unreachable')
    const prefs = await db.userPreferences.findFirst({ where: { user: { tenantId: auth.tenantId } } })
    return ok({
      weights: DEFAULT_WEIGHTS,
      aiBudgetPerDay: prefs?.aiBudgetPerDay ?? 400,
      retentionDays: prefs?.retentionDays ?? 30,
      redactLogs: prefs?.redactLogs ?? true,
      storeRawAudio: prefs?.storeRawAudio ?? false,
    }, corr)
  })
}

/** PATCH /api/v1/intelligence/settings — persisted guardrail updates (audited). */
export async function PATCH(req: NextRequest) {
  return withApi(req, { auth: 'required', maxBytes: 4_096 }, async ({ auth, corr }) => {
    if (!auth) throw new GwError('UNAUTHORIZED', 'unreachable')
    const body = await parseJsonBody(req, scoringSettingsSchema)
    const prefs = await db.userPreferences.upsert({
      where: { userId: auth.userId },
      create: { userId: auth.userId },
      update: {},
    })
    const updated = await db.userPreferences.update({
      where: { id: prefs.id },
      data: {
        ...(body.aiBudgetPerDay !== undefined ? { aiBudgetPerDay: body.aiBudgetPerDay } : {}),
        ...(body.retentionDays !== undefined ? { retentionDays: body.retentionDays } : {}),
        ...(body.redactLogs !== undefined ? { redactLogs: body.redactLogs } : {}),
        // Hard product invariant: audio storage stays disabled; the flag exists for the
        // production opt-in path only and is refused while running in sandbox demo.
        storeRawAudio: false,
      },
    })
    await recordAudit({
      tenantId: auth.tenantId, actor: `user:${auth.userId}`, actorKind: 'user',
      action: 'settings.updated', targetType: 'user_preferences', targetId: updated.id,
      summary: 'Intelligence settings updated',
      detail: {
        aiBudgetPerDay: updated.aiBudgetPerDay,
        retentionDays: updated.retentionDays,
        redactLogs: updated.redactLogs,
      },
    })
    return ok({
      aiBudgetPerDay: updated.aiBudgetPerDay,
      retentionDays: updated.retentionDays,
      redactLogs: updated.redactLogs,
      storeRawAudio: updated.storeRawAudio,
    }, corr)
  })
}
