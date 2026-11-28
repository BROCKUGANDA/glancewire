import { NextRequest } from 'next/server'
import { db } from '@/lib/db'
import { withApi, ok, parseJsonBody, GwError } from '@/lib/http'
import { chatSelectionSchema } from '@/packages/contracts'
import { recordAudit } from '@/packages/telemetry/audit'

/** GET /api/v1/integrations/telegram/chats — discovered chats + selection state. */
export async function GET(req: NextRequest) {
  return withApi(req, { auth: 'required' }, async ({ auth, corr }) => {
    if (!auth) throw new GwError('UNAUTHORIZED', 'unreachable')
    const conn = await db.telegramConnection.findFirst({ where: { tenantId: auth.tenantId, integration: { status: 'CONNECTED' } } })
    if (!conn) throw new GwError('NOT_FOUND', 'No Telegram connection — pair a bot first')
    const chats = await db.telegramChat.findMany({ where: { connectionId: conn.id }, orderBy: { title: 'asc' } })
    return ok({
      chats: chats.map((c) => ({
        telegramChatId: c.telegramChatId, title: c.title, type: c.type,
        selected: c.selected, lastSyncedAt: c.lastSyncedAt?.toISOString() ?? null,
      })),
    }, corr)
  })
}

/**
 * POST /api/v1/integrations/telegram/chats — explicit chat selection.
 * Only selected chats are ingested. Unselected chats are never read or stored.
 */
export async function POST(req: NextRequest) {
  return withApi(req, { auth: 'required', maxBytes: 16_384 }, async ({ auth, corr }) => {
    if (!auth) throw new GwError('UNAUTHORIZED', 'unreachable')
    const body = await parseJsonBody(req, chatSelectionSchema)
    const conn = await db.telegramConnection.findFirst({ where: { tenantId: auth.tenantId, integration: { status: 'CONNECTED' } } })
    if (!conn) throw new GwError('NOT_FOUND', 'No Telegram connection — pair a bot first')
    await db.telegramChat.updateMany({
      where: { connectionId: conn.id, telegramChatId: { in: body.chatIds } },
      data: { selected: body.selected },
    })
    const chats = await db.telegramChat.findMany({ where: { connectionId: conn.id }, orderBy: { title: 'asc' } })
    await recordAudit({
      tenantId: auth.tenantId, actor: `user:${auth.userId}`, actorKind: 'user',
      action: 'telegram.chats_selected', targetType: 'telegram_connection', targetId: conn.id,
      summary: `${body.selected ? 'Selected' : 'Deselected'} ${body.chatIds.length} chat(s)`,
    })
    return ok({
      chats: chats.map((c) => ({
        telegramChatId: c.telegramChatId, title: c.title, type: c.type,
        selected: c.selected, lastSyncedAt: c.lastSyncedAt?.toISOString() ?? null,
      })),
    }, corr)
  })
}
