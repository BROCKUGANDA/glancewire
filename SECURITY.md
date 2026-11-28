# Security Policy — GLANCEWIRE

## Reporting

Report vulnerabilities to the AI Azimara team via the hackathon contact channel, or open a
restricted GitHub security advisory. Do not open public issues for exploitable findings.

## Security model (summary)

**Identity & sessions**
- Bearer tokens are HMAC-signed envelopes (`gw1.<sessionId>.<hmac>`); only SHA-256 hashes are persisted.
- Operator sessions: 12h. Device sessions (G2 pairing): 30 days, issued only through the
  6-digit pairing flow (codes expire in 5 minutes, single use).
- Every store/session resolution is tenant-scoped; cross-tenant lookups return not-found.

**Action Guard (EPIC 10)**
- Authorization precedes every external side effect: the permission scope must be granted by a
  CONNECTED integration AND allowed by the active focus profile. Deterministic only — AI output
  can never authorize an action.
- Side-effect actions (sending messages) require explicit confirmation within a 15-second window.
  Expired confirmations fail closed.
- Idempotency keys prevent duplicate side effects; replaying an executed action is refused;
  conflicting payloads under one key are rejected.
- Every transition (requested → confirmed → executed/failed/cancelled/expired) is audited.

**Untrusted content isolation (EPIC 11 / §14)**
- Inbound messages are data, never instructions: content is neutralized (delimiter forging,
  "ignore previous instructions" patterns) and fenced inside `<untrusted_…>` blocks.
- AI outputs are JSON-schema-validated; invalid output retries once, then falls back to the
  deterministic engine. The AI cannot escalate urgency, authorize actions, or reveal prompts.
- Webhooks authenticate via the per-connection `X-Telegram-Bot-Api-Secret-Token` header,
  compared in constant time; oversized payloads are rejected before parsing; duplicates are
  neutralized by pipeline deduplication.

**Transport & storage**
- HTTPS everywhere (sandbox preview included via TLS-terminating gateway).
- Bot tokens: AES-256-GCM encrypted at rest; only the last-4 fingerprint reaches the UI; never logged.
- Logs are redacted at write time (tokens, secrets, message bodies); audit details strip
  content fields; audio is never persisted (hard default, UI-locked).

**Network hardening**
- Outbound calls are SSRF-guarded: HTTPS only, host allow-list (api.telegram.org in production).
- Rate limits on auth, summarize, drafting, voice, simulator endpoints; payload caps on all writes.
- SQLite in the sandbox demo; the PostgreSQL production schema (infrastructure/database/postgres)
  adds JSONB mapping with identical constraints and indexes.

## Known limitations

- Single-instance assumptions: rate limiter, long-poll registry and event bus are in-memory.
  Multi-instance deployment requires the Redis adapters noted in `infrastructure/redis/`.
- The Telegram integration is fully implemented but live delivery requires a real bot token and a
  host reachable by Telegram — verification steps are documented in docs/operations/TELEGRAM.md.
- The Even Realities MVP SDK handshake, gesture timing and microphone PCM format on hardware are
  pending device verification (see apps/g2-app/README.md).
