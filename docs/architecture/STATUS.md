# Honest Implementation Status

Last updated: 2026-11-28 (v1.0.0). Principle: never present simulated functionality as live.

## Verified in this environment (real execution)

| Capability | Evidence |
| --- | --- |
| Signal pipeline end-to-end (ingest → normalize → dedupe → classify → score → gate → persist → audit) | 89 automated tests; live API runs through the production build |
| Explainable priority scoring with configurable weights | Unit tests + live `reason` fields |
| Deterministic commitment radar | Unit + integration tests, live commitments after scenario injection |
| AI summaries, reply drafting, brief narrative | AI path is schema-validated with deterministic fallback; this sandbox had no provider credentials, so live verification exercised the fallback composers |
| Voice command execution (13 intents) | Intent grammar tests + live typed command API; ASR consent gate verified live |
| Action Guard: permission, consent, confirmation TTL, idempotency, atomic execution, replay refusal, cancellation | Integration tests incl. concurrent execution; live approve → confirm → EXECUTED → replay CONFLICT |
| Telegram chat discovery, normalization, webhook secret verification, SSRF guard | Chat-discovery integration test + unit tests; live bot round-trip still needs a token |
| G2 interaction logic (15 states, 6 gestures) | Canonical state-machine tests + companion simulator |
| G2 packaging | Official `@evenrealities/even_hub_sdk@0.0.16`, Vite build, `evenhub pack` → `dist/glancewire-g2-1.0.0.ehpk` |
| Privacy: consent GET/POST, JSON export, FK-safe retention/full wipe | Live API deletion run + audit |
| Device pairing (6-digit codes → least-privilege DEVICE sessions) | Live pairing + device-scope denial checks |
| CORS for the Even Hub WebView | Live preflight `204` with allow headers |

## Real integrations implemented, pending external verification

| Integration | What is real | Remaining gap |
| --- | --- | --- |
| Telegram Bot API | Pairing via `getMe`, encrypted token storage, chat discovery/selection, webhook + long-poll, send executor | A real bot token and a reachable host were not available. Steps: `docs/operations/TELEGRAM.md`. |
| z-ai LLM + ASR | Client, timeout, schema validation, budget, fallbacks | Provider credentials/rate-limit behavior not exercised in this sandbox. |
| Even G2 hardware | Official SDK surface, packaging, state machine, gesture/PCM mapping | No physical device: gesture timing, display composition and mic behavior still need on-hardware verification. |

## Simulator (clearly labeled, never mixed with real data)

- The Signal Simulator pushes Telegram-shaped updates through the exact production pipeline.
  All artifacts are `channel=SIMULATOR` and tagged "SIMULATED".
- Simulator sends are recorded locally with `simulated: true`; no Telegram receipts are fabricated.

## Deliberate scope decisions

- Single runnable Next.js process (modular monolith). Bus, rate limiter and long-poll registry are
  in-process; the Redis adapter is a documented target, not shipped.
- SQLite is the runtime database (persistent volume in Docker). The previous PostgreSQL DDL path
  was invalid for this Prisma client and has been removed rather than left misleading.
- Demo session bootstrap is gated by `GLANCEWIRE_DEMO_MODE`; real identity-provider login is out
  of scope for the hackathon build.
