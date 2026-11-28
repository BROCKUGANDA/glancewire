# GLANCEWIRE — Threat Model (stride-lite)

Scope: the GLANCEWIRE backend, companion app, G2 client and Telegram integration.

## Trust boundaries

1. **Telegram → webhook**: untrusted network input. Controls: per-connection secret header
   (constant-time compare), payload size cap, strict schema, chat-selection gate, pipeline dedupe,
   401 + audit on mismatch, 200-ack only for authenticated updates.
2. **AI provider → outputs**: untrusted generation. Controls: hard timeouts, zod schema validation
   (retry once, else deterministic fallback), budget guard, no AI output ever reaches an
   authorization decision.
3. **Incoming messages → prompts**: untrusted data. Controls: `neutralize()` + `fence()` isolation,
   anti-fabrication drafting rules, evidence-linking for summaries.
4. **G2 device → API**: paired device sessions (30d). Controls: HMAC-signed tokens verified before
   lookup, SHA-256-at-rest session hashes, unique 5-min single-use pairing codes with atomic claim,
   actor checks on confirmation/cancellation, and operator-only routes for settings/privacy.
5. **Companion browser / G2 WebView → API**: bearer sessions. Controls: per-endpoint rate limits,
   measured payload caps, zod-validated bodies, and a CORS proxy with an optional origin allowlist.
   CORS is not treated as an authorization boundary.

## Abuse cases and defenses

| Threat | Defense | Where |
| --- | --- | --- |
| Prompt injection via Telegram message ("ignore previous instructions…") | Content neutralized + fenced; AI instructed that block content is data; outputs schema-validated; AI cannot authorize actions | `ai-engine/prompts.ts`, `action-guard.ts` |
| Forged webhook delivery | Secret-token header required; mismatch → 401 + audit | `integrations/telegram/webhook/route.ts` |
| Duplicate webhook replay | `messages.dedupKey` unique; events marked DEDUPLICATED | `signal-engine/pipeline.ts` |
| Malformed update flood | Typed rejection, ack 200 to prevent hot retries, per-event audit | webhook route + `normalize.ts` |
| Double-send / replayed confirmation | Idempotency key unique; conditional confirm/execute claim; executed → replay refused; 15s TTL; actor check | `action-guard.ts` (tested, including concurrent execution) |
| Device token misuse | Device sessions denied operator routes (settings, profiles, integrations, audit, privacy); feed only returns delivered signals | `src/lib/http.ts`, route `allow` lists (live-tested) |
| Consent bypass | Outbound/voice/AI gates read the latest consent record; revocation blocks ASR/sends and forces deterministic AI fallbacks | `src/lib/consent.ts`, routes (live-tested) |
| Cross-tenant data access | Every query tenant-scoped; uniqueness scoped by tenant where meaningful | schema + service layer (tested) |
| Token/secret leakage via logs or API | Logs redacted at write; tokens AES-256-GCM at rest; UI sees fingerprints only | `logger.ts`, `crypto.ts` |
| SSRF via webhook/mode configuration | HTTPS-only, host allow-list (api.telegram.org strict in production) | `telegram-adapter/client.ts` |
| Audio retention abuse | Audio never persisted; `storeRawAudio` hard-off and UI-locked | voice routes, settings API |
| AI budget exhaustion / cost runaway | Daily per-tenant budget enforced from persisted audit count; circuit breaker on failures | `ai-engine/client.ts` |
| Rate abuse of expensive endpoints | Token-bucket limits on summarize/draft/voice/pair/simulator endpoints | `withApi` wrapper |
| Revoked bot token mid-flight | Typed 401 mapping; connection marked DEGRADED; long-poll stops; surfaced in diagnostics | `adapter.ts`, `client.ts` |

## Failure scenarios (spec §15) — behavior map

- Telegram API unavailable → typed `TELEGRAM_UNREACHABLE`, retries w/ backoff+jitter, health DEGRADED, UI diagnostics show it.
- Invalid/revoked bot token → `TELEGRAM_INVALID_TOKEN`; pairing refuses; long-poll stops; integration degraded.
- Webhook secret mismatch → 401 + audited.
- Duplicate webhook → dedupe (DEDUPLICATED event), no duplicate signal.
- Malformed update → typed error, acked, audited, loop continues.
- AI timeout/rate limit → circuit breaker → deterministic fallbacks (`generatedBy: rules`).
- ASR failure/interrupted audio → `ASR_FAILED` with honest message; typed fallback input.
- Missing device / BT disconnection → device registry status; feed unaffected; simulator documents hardware gap.
- Expired session → 401; companion re-bootstraps; device re-pairs via new code.
- Multi-instance deployment → not supported by this build; bus/rate limiter/long-poll registry are in-process. Run one instance until the Redis adapter is implemented.
- DB connection failure → Prisma error → 500 with correlation id; audit write failures never break primary flow.
- Slow delivery → gated by profile threshold; suppression reason recorded.
- Duplicate reply request → idempotency key returns original request; executed → DUPLICATE.
- Expired confirmation → `CONFIRMATION_EXPIRED` fail-closed.
- Unauthorized action → `ACTION_DENIED` / `FORBIDDEN` with audit.
- Empty conversation / deleted source message → honest empty states, evidence absence is visible.
- Conflicting focus profile → activation is exclusive; last-write wins with audit.
- Stale signal → lazy expiry on read (NEW + expiresAt past → EXPIRED).
- Incomplete AI output → schema validation retry → fallback.
- Malicious prompt injection → neutralized (tested).
