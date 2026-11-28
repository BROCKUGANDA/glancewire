# GLANCEWIRE — Test Report

**Command**: `node node_modules/vitest/vitest.mjs run` (same suite as `bun run test`)
**Environment**: Windows 11, Node 22 via Bun, Prisma 6.19 / SQLite
**Date of run**: 2026-11-28 · **Result: 5 files, 89 tests, 89 passed, 0 failed, 0 skipped (3.64 s)**

```
 ✓ tests/integration.test.ts
 ✓ tests/signal-engine.test.ts
 ✓ tests/security.test.ts
 ✓ tests/voice-intents.test.ts
 ✓ tests/g2-state-machine.test.ts

 Test Files  5 passed (5)
      Tests  89 passed (89)
```

## Coverage by epic

| Suite | What it proves |
| --- | --- |
| `tests/signal-engine.test.ts` | EPIC 01/02 — classification, weighted scoring, explainable reasons, deterministic commitment radar. |
| `tests/g2-state-machine.test.ts` | G2 interaction contract — boot, arrival, navigation, summary, draft → approval → confirmation, expiry, voice states, offline/reconnect, frame limits. |
| `tests/voice-intents.test.ts` | EPIC 06 — all 13 commands, tone slots, honest unknown handling. |
| `tests/security.test.ts` | Prompt-injection neutralization, Telegram normalization, deadline parsing, constant-time webhook secret verification. |
| `tests/integration.test.ts` | Real-DB pipeline, dedupe, evidence/audit; Telegram chat discovery before opt-in; Action Guard permission/idempotency/expiry/cancellation, concurrent-execution single side effect, consent revocation; tenant isolation; voice execution. |

## End-to-end verification against the production build

The standalone production server was exercised live:

| Step | Result |
| --- | --- |
| `GET /api` | `200`, DB round-trip ok |
| CORS preflight for `/api/v1/g2/feed` | `204` with allow headers |
| Demo session | operator token issued |
| Simulator urgent-client | ingested, P83 CRITICAL signal created |
| Overview + feed | counts and compact feed rendered with real data |
| Draft → approve → confirm | `EXECUTED` (simulator); outbound message mirrored; replay `CONFLICT` |
| Device pairing + device token | feed allowed; settings/profiles/export/pairing-code all `403` |
| Profile threshold 100 | signal suppressed; operator feed sees it, device feed excludes it |
| Voice consent revoke | transcribe and ASR command `403`; typed command still works |
| Retention + full wipe | FK-safe, all communication tables cleared, audit retained |
| Companion UI | Overview, Privacy, Device Management/G2 simulator visually inspected |

## Not covered (honest)

- Live Telegram round-trip (requires a real bot token + reachable host).
- Physical G2 hardware (gesture timing, display composition, microphone on firmware).
- AI provider behavior under real credentials; this run verified deterministic fallbacks.
- Load/soak testing and multi-instance Redis behavior (adapter not shipped).
