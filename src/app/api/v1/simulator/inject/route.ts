import { NextRequest } from 'next/server'
import { withApi, ok, parseJsonBody, GwError } from '@/lib/http'
import { injectScenario, type SimulatorScenario } from '@/packages/telegram-adapter/simulator'
import { simulatorInjectSchema } from '@/packages/contracts'
import { db } from '@/lib/db'
import { recordAudit } from '@/packages/telemetry/audit'

/**
 * POST /api/v1/simulator/inject — push a labeled scenario through the REAL pipeline.
 * Everything produced is channel=SIMULATOR and is labeled as simulated in the UI.
 * No real Telegram traffic is involved and no delivery receipts are fabricated.
 */
export async function POST(req: NextRequest) {
  return withApi(req, { auth: 'required', rateLimit: { key: 'simulator', limit: 60, windowMs: 60_000 }, maxBytes: 1_024 }, async ({ auth, corr }) => {
    if (!auth) throw new GwError('UNAUTHORIZED', 'unreachable')
    const integration = await db.integration.findFirst({
      where: { tenantId: auth.tenantId, provider: 'SIMULATOR', status: 'CONNECTED' },
    })
    if (!integration) throw new GwError('FORBIDDEN', 'Simulator disabled by configuration')
    const body = await parseJsonBody(req, simulatorInjectSchema)
    const result = await injectScenario(auth.tenantId, body.scenario)
    await recordAudit({
      tenantId: auth.tenantId, actor: `user:${auth.userId}`, actorKind: 'user',
      action: 'simulator.injected', targetType: 'simulator', targetId: body.scenario,
      summary: `Simulator scenario "${body.scenario}" injected through the real pipeline`,
    })
    return ok({ scenario: body.scenario, ...result, simulated: true }, corr)
  })
}
