# Telegram Integration Guide (EPIC 07)

## What is real

GLANCEWIRE integrates the **Telegram Bot API** directly (`https://api.telegram.org`) with no proxy
SDK: `getMe`, `sendMessage`, `getUpdates` (long-poll), `setWebhook`/`deleteWebhook`/`getWebhookInfo`.
The client implements per-call timeouts, exponential backoff with jitter, `retry_after` handling on
429, and typed error mapping (`TELEGRAM_INVALID_TOKEN`, `TELEGRAM_UNREACHABLE`, `TELEGRAM_API_ERROR`).

## Pairing flow

1. Operator pastes the bot token in **Telegram Connections**.
2. Server calls `getMe` **before** storing anything — invalid/revoked tokens never persist.
3. Token is encrypted (AES-256-GCM envelope `v1:iv:tag:ct`); only `…last4` reaches the UI.
4. Integration + permissions (`telegram:read_selected_chats`, `telegram:send_messages`,
   `telegram:webhook`) and a `telegram_ingestion` consent record are created; the pairing is audited.
   Revoking that consent blocks new real ingestion until re-granted.

## Ingestion contract

- **Explicit chat selection only.** The first update from a chat stores metadata only
  (chat id/title/type) and is skipped, which is what makes the selection UI reachable. Message
  content is persisted only after the wearer selects the chat; other updates remain skipped with an
  auditable reason.
- Updates → `normalizeTelegramUpdate` (strict schema; malformed → typed error, acked 200 so Telegram
  does not hot-retry; service messages skipped) → `ingestMessage` pipeline (same as simulator).
- Long-poll advances `telegramOffset` only after an update is durably handled. Malformed poison
  updates are explicitly acknowledged; transient/DB failures leave the offset unchanged for redelivery.
- Webhook bodies are capped by measured bytes, not only `Content-Length`.
- Group/channel vs private chat type is carried through and shown in the UI.

## Delivery modes

| Mode | Mechanism | Requirements |
| --- | --- | --- |
| `WEBHOOK` | `setWebhook` with per-connection `secret_token`; receiver validates `X-Telegram-Bot-Api-Secret-Token` in constant time | Public HTTPS host; `scripts/telegram-setup.sh <base-url>` |
| `LONGPOLL` | Server-side `getUpdates` loop (25s poll), offset-tracked, health-updated | Outbound network from the server; webhook is deregistered (Telegram forbids both) |
| `OFF` | `deleteWebhook` + poll stop | — |

Health states (`HEALTHY`, `DEGRADED`, `UNREACHABLE`, `INVALID_TOKEN`) are recorded per connection and
surfaced in the diagnostics screen (`GET /integrations/telegram/diagnostics`).

## Outbound (approved replies only)

Sending flows through the **Action Guard**: draft → approve → confirm (15s TTL) → executor
`telegram:send_messages` → real `sendMessage`, mirrored into the conversation as an OUTBOUND message
with the Telegram `message_id` as `externalRef`. Simulator-mode sends are recorded locally and
labeled `simulated: true` — never presented as real deliveries.

## Rate limits & resilience

- 429 responses honor `retry_after` with backoff + jitter; 5xx → retry then `TELEGRAM_UNREACHABLE`.
- Long-poll failures update health (DEGRADED → UNREACHABLE after 3 consecutive) and back off up to 30s.
- Revoked tokens stop the poll loop, mark the integration DEGRADED, and appear in diagnostics.

## Verification checklist (live bot — not executed in this environment)

These boxes are intentionally unchecked: no real bot token/reachable host was available here.

- [ ] Pair bot → toast "Paired bot @name — token verified via Telegram getMe"
- [ ] Message the bot → chat appears in Chat Selection → select it
- [ ] "Use long-poll" → health HEALTHY → send a chat message → signal appears (labeled TELEGRAM, not SIMULATED)
- [ ] Reply Studio → draft → approve → confirm → check Telegram for the delivered message + mirrored OUTBOUND entry
- [ ] Revoke the token via BotFather → diagnostics show INVALID_TOKEN / UNREACHABLE, poll stops
- [ ] Webhook mode: `getWebhookInfo` shows 0 pending updates and the registered URL
