# GLANCEWIRE — Test Report

**Command**: `bun run test` (vitest run) · **Environment**: Linux sandbox, Node via Bun, Prisma/SQLite
**Date of run**: 2026-11-28 · **Result: 5 files, 86 tests, 86 passed, 0 failed, 0 skipped (957 ms)**

```
 ✓ tests/integration.test.ts (14 tests) 209ms
 ✓ tests/signal-engine.test.ts (16 tests) 12ms
 ✓ tests/security.test.ts (12 tests) 7ms
 ✓ tests/voice-intents.test.ts (28 tests) 7ms
 ✓ tests/g2-state-machine.test.ts (16 tests) 7ms

 Test Files  5 passed (5)
      Tests  86 passed (86)
   Start at  00:52:31
   Duration  957ms
```

## Coverage by epic

| Suite | What it proves |
| --- | --- |
| `tests/signal-engine.test.ts` (16) | EPIC 01/02 — classification (urgency/importance/actionability, deadline + explicit-request detection, noise handling, honest "no invented urgency"), weighted scoring (0–100 normalization, duplicate penalty, custom weights, explainable reasons), deterministic commitment radar (promises, assignments, approvals). |
| `tests/g2-state-machine.test.ts` (16) | EPIC G2 (§5/§9) — boot, arrival pulse, no mid-read transitions, swipe navigation with cursor clamping, summary flow, reply → confirmation → success/failure rendering, 15s confirmation expiry, voice start/refusal/cancel/failure, offline interruption + reconnect, frame rendering contract. |
| `tests/voice-intents.test.ts` (28) | EPIC 06 — all 13 spec commands parse correctly, tone-slot extraction, empty/noise input, unknown utterances answered honestly, command surface matches the spec exactly. |
| `tests/security.test.ts` (12) | §14 — prompt-injection neutralization (delimiter forging, instruction overrides, truncation), Telegram normalization (valid updates, typed malformed rejection, service-message skipping, simulator channel), deadline phrase parsing, constant-time webhook secret verification. |
| `tests/integration.test.ts` (14) | Real-DB flows — pipeline ingestion with evidence + audit, duplicate suppression, redacted event payloads, commitment persistence; Action Guard permission enforcement, idempotency conflicts, execute-only-after-confirmation, replay refusal, expiry, cancellation; tenant isolation; voice execution against live data. |

## End-to-end workflow verification (spec §16 A–L)

Beyond unit/integration suites, the golden path was executed live against the running dev server:

| Step | Result |
| --- | --- |
| A. Connect Telegram bot | Real `getMe` verification path exercised by pairing code-path tests; live pairing requires a token (documented in TELEGRAM.md). Simulator exercises the same ingestion entry point. |
| B. Receive message | ✅ Simulator update → `ingestTelegramUpdate` → 200 |
| C. Normalize event | ✅ chat selection gate → normalization → pipeline |
| D. Generate signal | ✅ `signalCreated: true`, P80 CRITICAL for the urgent-client scenario |
| E. Display signal on G2 | ✅ `/api/v1/g2/feed` → simulator state machine (`signalCount` arrival pulse) |
| F. Request summary | ✅ POST `/conversations/:id/summarize` → AI summary (schema-validated) |
| G. Generate reply | ✅ POST `/replies/draft` → AI body, anti-fabrication observed ("I can't confirm… check with the product team") |
| H. Show draft | ✅ Reply Studio + G2 `replyPreview` frame |
| I. Obtain confirmation | ✅ approve → `AWAITING_CONFIRMATION` (15s TTL) → confirm screen |
| J. Send Telegram reply | ✅ confirm → `EXECUTED` (simulator path; real path requires live bot — same executor code) |
| K. Verify delivery | ✅ execution record + mirrored outbound message + audit event; simulator delivery is labeled `simulated: true` (no fabricated receipts) |
| L. Persist audit event | ✅ `message.ingested`, `reply.approved`, `action.executed` in audit trail |

Negative flows also verified live: double-confirm returns `CONFLICT` (replay protection); duplicate
delivery returns `DEDUPLICATED`; unselected chats are skipped with an explicit reason.

## Not covered by automated tests (honest)

- Live Telegram round-trip (real bot token + reachable host) — code path implemented, documented steps in `docs/operations/TELEGRAM.md`.
- Hardware G2 (MVP SDK handshake, gesture timing, mic PCM format) — interaction logic covered via the shared state machine; device verification pending.
- Load/failure-injection beyond unit-level retries — bounded queues and backoff are implemented but not soak-tested in the sandbox.
