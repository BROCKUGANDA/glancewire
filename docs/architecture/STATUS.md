# Honest Implementation Status

Last updated: 2026-11-28 (build v1.0.0, sandbox). Principle: never present simulated
functionality as live functionality.

## Verified in this environment (real execution)

| Capability | Evidence |
| --- | --- |
| Signal pipeline end-to-end (ingest → normalize → dedupe → classify → score → gate → persist → audit) | Live API runs (3 scenarios), 86 automated tests incl. real-DB integration |
| Explainable priority scoring with configurable weights | Unit tests + signal `reason` field in live responses |
| Deterministic commitment radar | Unit + integration tests, live commitments after scenario injection |
| AI thread summaries, reply drafting, brief narrative (z-ai LLM, schema-validated) | Live API calls; anti-fabrication behavior observed; deterministic fallback path covered by fallback logic + tests of the deterministic composers |
| Voice command execution (13 intents) | Intent grammar tests + live voice-command API execution |
| Action Guard: permission gate, confirmation TTL, idempotency, replay refusal, cancellation | Live API runs (approve → confirm → EXECUTED → replay CONFLICT) + integration tests |
| Telegram update normalization, webhook secret verification, SSRF guard | Unit tests |
| G2 interaction logic (15 screens/states, 6 gestures) | Canonical state machine tests + companion simulator (same reducer) |
| Privacy: consent registry, JSON export, retention purge, full wipe | API implemented + audited; export exercised |
| Device pairing (6-digit codes → DEVICE sessions) | API implemented; pairing flow testable end-to-end in Device Management |

## Real integrations implemented, pending external verification

| Integration | What is real | What remains unverified | Exact gap |
| --- | --- | --- | --- |
| Telegram Bot API | Full client (getMe, sendMessage, getUpdates long-poll, setWebhook/deleteWebhook/getWebhookInfo), 429 retry-after handling, webhook receiver with secret validation, chat selection, encrypted token storage | Live round-trip with a real bot | Requires a bot token from @BotFather and a host Telegram can reach (webhook) — or long-poll from a machine with outbound access. Steps: `docs/operations/TELEGRAM.md`. |
| z-ai LLM + ASR | Live calls verified in sandbox | Behavior under provider rate limits at scale | Circuit breaker + fallbacks implemented; soak testing pending |

## Simulator (clearly labeled, never mixed with real data)

- The Signal Simulator generates Telegram-shaped updates pushed through the exact production
  pipeline. All artifacts are `channel=SIMULATOR` and the UI tags them "SIMULATED".
- Outbound sends in simulator mode record the message locally with `simulated: true` — no fake
  Telegram receipts are ever created.

## Pending hardware verification (Even Realities G2)

- `@mint-vendor/mvp` SDK is distributed via Even Realities' developer channel and was not
  installable in this environment. `apps/g2-app/src/bridge/g2-bridge.ts` types the documented
  surface and isolates every call.
- Verified without hardware: state machine, gesture mapping, API payloads, voice pipeline,
  rendering contract (via simulator).
- Unverified until device access: SDK handshake, gesture timing on firmware, microphone PCM
  buffer format, display-container rendering, `.ehpk` acceptance by the official toolchain
  (`scripts/package-ehpk.sh` produces the archive; validation step is explicit).

## Deliberate scope decisions

- Single runnable Next.js process (modular monolith) with strict package boundaries — the seams
  (bus, rate limiter, long-poll registry) are documented for Redis-backed multi-instance split.
- SQLite in sandbox; PostgreSQL production schema shipped with identical constraints.
- Demo session bootstrap (`POST /api/v1/auth/session`) stands in for org SSO in this environment;
  device pairing is fully real.
