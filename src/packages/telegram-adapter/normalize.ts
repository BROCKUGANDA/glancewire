/**
 * Telegram adapter — update normalization (EPIC 07 / pipeline step 3).
 * Malformed updates are rejected with typed errors; text is sanitized downstream.
 * Bot-visibility honesty: a bot only sees chats it is a member of; normalization
 * carries the chat type through so the UI can never imply arbitrary chat access.
 */
import type { TgChat, TgUpdate, TgUser } from './client'
import type { CanonicalIncomingMessage } from '@/packages/signal-engine/pipeline'

export class MalformedUpdateError extends Error {
  readonly updateId?: number
  constructor(message: string, updateId?: number) {
    super(message)
    this.updateId = updateId
  }
}

export interface NormalizedContext {
  tenantId: string
  integrationId: string
  simulated: boolean
}

const chatType = (t: TgChat['type']): 'PRIVATE' | 'GROUP' | 'CHANNEL' =>
  t === 'private' ? 'PRIVATE' : t === 'channel' ? 'CHANNEL' : 'GROUP'

const senderNameOf = (from: TgUser | undefined, chat: TgChat): string => {
  if (from) return from.username ? `@${from.username}` : from.first_name || `user${from.id}`
  return chat.title ?? 'unknown'
}

const extractText = (msg: TgUpdate['message']): string => {
  const text = msg?.text ?? msg?.caption
  if (!text || !text.trim()) return ''
  return text
}

/**
 * Normalize a Telegram update into the canonical pipeline message.
 * Returns null when the update is legitimately not ingestable (e.g. service messages) —
 * distinct from malformed updates, which throw.
 */
export const normalizeTelegramUpdate = (
  update: TgUpdate,
  ctx: NormalizedContext,
): CanonicalIncomingMessage | null => {
  if (update == null || typeof update !== 'object') {
    throw new MalformedUpdateError('Update is not an object')
  }
  if (typeof update.update_id !== 'number') {
    throw new MalformedUpdateError('Missing update_id', undefined)
  }
  const msg = update.message ?? update.edited_message ?? update.channel_post
  if (!msg) {
    // my_chat_member etc. — not a communication event; legitimately skipped.
    return null
  }
  if (typeof msg.message_id !== 'number' || !msg.chat || typeof msg.chat.id !== 'number' || typeof msg.date !== 'number') {
    throw new MalformedUpdateError('Missing message_id, chat or date', update.update_id)
  }
  // Service messages (member joined/left) carry no text — skip silently but honestly.
  const text = extractText(msg)
  if (!text) return null

  const isEdited = Boolean(update.edited_message)
  return {
    tenantId: ctx.tenantId,
    channel: ctx.simulated ? 'SIMULATOR' : 'TELEGRAM',
    integrationId: ctx.integrationId,
    externalConversationId: String(msg.chat.id),
    conversationTitle: msg.chat.title ?? (msg.chat.type === 'private' ? senderNameOf(msg.from, msg.chat) : null),
    conversationType: chatType(msg.chat.type),
    externalMessageId: `${msg.message_id}${isEdited ? ':e' : ''}`,
    senderExternalId: msg.from ? String(msg.from.id) : null,
    senderName: senderNameOf(msg.from, msg.chat),
    content: text,
    sentAt: new Date(msg.date * 1000),
    meta: {
      chatType: msg.chat.type,
      edited: isEdited,
      viaBot: Boolean(msg.from?.is_bot),
    },
  }
}

/** Chat discovery record from an update (for the explicit chat-selection UI). */
export const chatFromUpdate = (update: TgUpdate): { telegramChatId: string; title: string | null; type: string } | null => {
  const msg = update.message ?? update.edited_message ?? update.channel_post
  if (!msg?.chat) return null
  return {
    telegramChatId: String(msg.chat.id),
    title: msg.chat.title ?? msg.chat.first_name ?? msg.chat.username ?? null,
    type: chatType(msg.chat.type),
  }
}
