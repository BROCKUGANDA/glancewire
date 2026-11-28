# GLANCEWIRE API Documentation

Base URL: `/api/v1` · All requests/responses JSON · Envelope: `{ ok: true, data, correlationId }` or `{ ok: false, error: { code, message, retryable, details?, correlationId }, correlationId }`.

Auth: `Authorization: Bearer <token>` (operator or device session) unless noted. Operator-only
routes include settings, profiles, integrations, audit, privacy and pairing-code issuance; device
sessions are limited to feed, signals, threads, drafts, actions and voice. Rate limits apply per
endpoint (429 + `Retry-After`). CORS preflights for the Even Hub WebView are answered on `/api/*`;
CORS is separate from bearer authorization. Error codes: `VALIDATION_ERROR, UNAUTHORIZED, FORBIDDEN, NOT_FOUND, CONFLICT, DUPLICATE, RATE_LIMITED, PAYLOAD_TOO_LARGE, CONFIRMATION_EXPIRED, ACTION_DENIED, IDEMPOTENCY_CONFLICT, TELEGRAM_API_ERROR, TELEGRAM_INVALID_TOKEN, TELEGRAM_UNREACHABLE, WEBHOOK_SECRET_MISMATCH, AI_TIMEOUT, AI_INVALID_OUTPUT, AI_UNAVAILABLE, ASR_FAILED, VOICE_INTENT_UNKNOWN, UPSTREAM_TIMEOUT, INTERNAL`.

## Auth & devices

| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| POST | `/auth/session` | none (rate-limited, `GLANCEWIRE_DEMO_MODE`) | Demo operator bootstrap: provisions tenant, profiles, consents, simulator. Returns `{ token, expiresAt }`. Disabled in production unless explicitly enabled. |
| POST | `/auth/pair` | none (rate-limited) | G2 pairing: `{ pairingCode(6 digits), deviceName }` → `{ paired, token?, expiresAt? }` (30-day DEVICE session). |
| POST | `/devices/pairing-code` | bearer | Issues 6-digit code, 5-minute TTL. |

## Signals

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/signals?status=&actionability=&limit=` | Feed sorted by priority desc; `actionability=REPLY_REQUESTED` drives the "Needs reply" filter; expired NEW signals are expired lazily. |
| GET | `/signals/:id` | Detail + evidence quotes + conversation ref; NEW → SEEN on read. |
| POST | `/signals/:id/dismiss` | Status → DISMISSED (audited). |
| POST | `/signals/:id/save` | Status → SAVED (audited). |

## Conversations

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/conversations` | List with unread counts + stored summaries. |
| POST | `/conversations` | Resets unread counts. |
| GET | `/conversations/:id` | Message history (≤100, asc). |
| POST | `/conversations/:id/summarize` | EPIC 03 — AI summary + decisions/open questions/contradictions; `generatedBy: ai|rules`. |

## Replies & actions

| Method | Path | Notes |
| --- | --- | --- |
| POST | `/replies/draft` | `{ conversationId, signalId?, style, instruction? }` → `{ draftId, body, generatedBy }`. Styles: concise, professional, friendly, direct, acknowledgment, clarification, decline, custom. |
| GET | `/replies/:id` | Draft detail. |
| PATCH | `/replies/:id` | Edit body (1–4000 chars). Refuses after send. |
| POST | `/replies/:id/approve` | Creates ActionRequest `AWAITING_CONFIRMATION` (15s TTL). **Never sends.** Idempotent per draft+body. |
| POST | `/actions/:id/confirm` | Confirms AND executes via registered executor. Errors: `CONFIRMATION_EXPIRED`, `DUPLICATE` (replay), `ACTION_DENIED`. |
| POST | `/actions/:id/cancel` | Cancels pending confirmation; linked draft → CANCELLED. |

## Commitments (EPIC 05)

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/commitments?status=` | Radar timeline with confidence + inferred-date labels. |
| PATCH | `/commitments/:id` | `{ status, dueDate?, note? }` — explicit due-date correction clears `inferred`. |
| POST | `/commitments/extract` | `{ conversationId }` — AI refinement pass. |

## Integrations (EPIC 07)

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/integrations` | Registry; token fingerprints only. |
| POST | `/integrations/telegram/pair` | `{ botToken }` verified via real `getMe`; encrypted at rest; consent recorded. |
| GET | `/integrations/telegram/chats` | Discovered chats + selection state. |
| POST | `/integrations/telegram/chats` | `{ chatIds, selected }` — explicit opt-in only. |
| POST | `/integrations/telegram/mode` | `{ mode: WEBHOOK|LONGPOLL|OFF, webhookBaseUrl? }` — registers/deletes webhook or starts/stops long-poll. |
| GET | `/integrations/telegram/diagnostics?connectionId=` | getMe + webhookInfo + chat counts + health. |
| DELETE | `/integrations/:id` | Disconnect: permissions revoked, loops stopped, consent revoked (audited). |
| POST | `/integrations/telegram/webhook` | **Telegram-only.** Validates `X-Telegram-Bot-Api-Secret-Token`; 401 on mismatch; oversized → 413; duplicates → pipeline dedupe. |

## Voice (EPIC 06)

| Method | Path | Notes |
| --- | --- | --- |
| POST | `/voice/transcribe` | `{ audioBase64 (WAV 16k mono), mimeType }` → `{ transcript }`. Audio never persisted. |
| POST | `/voice/command` | `{ transcript, source: asr|text }` + optional `x-gw-voice-context` header (conversation/signal/draft ids) → `{ intent, spoken, requiresConfirmation? }`. |

## Overview, brief, profiles, settings, audit, privacy

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/overview` | Dashboard aggregates (counts, top signals, delivery stats, device, integrations). |
| POST | `/brief` | EPIC 09 daily brief — facts-only narrative + evidence-linked items; empty day states "no events". |
| GET / PATCH | `/profiles` | EPIC 08 profiles; `activate: true` switches exclusively (audited). |
| GET / PATCH | `/intelligence/settings` | Scoring weights, AI budget/day, retention days, redaction toggle. Audio storage hard-OFF. |
| GET | `/audit?limit=` | Redacted audit trail with correlation ids. |
| GET | `/consent` | Latest state per subject: `{ states: { subject: { granted, at } } }`. |
| POST | `/consent` | `{ subject, granted }` — revoking voice consent disables ASR and voice on active profiles; outbound revocation blocks new sends; AI revocation forces deterministic fallbacks. |
| POST | `/privacy/export` | Full JSON export (own tenant). |
| POST | `/privacy/delete` | `{ mode: retention|all }` — purge or full wipe (audited). |
| POST | `/simulator/inject` | `{ scenario }` — labeled scenario through the real pipeline. |
| GET | `/device/status` | Device registry + delivery counts. |
| GET | `/g2/feed` | Compact signal list for the G2 state machine. Device sessions receive only `deliveredToG2` signals; the operator simulator also sees suppressed signals for debugging. |

## Pagination & errors

List endpoints accept `limit` (1–200) and return bounded arrays; cursor pagination is stubbed in the
envelope (`correlationId`) for future extension. Retryable errors (`RATE_LIMITED`, `UPSTREAM_TIMEOUT`,
`TELEGRAM_UNREACHABLE`, `AI_TIMEOUT`, `AI_UNAVAILABLE`, `INTERNAL`) include `Retry-After`.
