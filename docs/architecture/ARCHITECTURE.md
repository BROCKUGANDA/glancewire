# GLANCEWIRE — Architecture

## 1. Design principles

1. **One canonical interaction contract.** `src/packages/domain/g2-state-machine.ts` is the single
   source of truth for every G2 screen transition. Device and simulator both consume it.
2. **Deterministic core, AI at the edges.** Classification, scoring, authorization and delivery
   gating are pure, explainable functions. The AI layer (summarize/draft/extract) is strictly
   schema-validated and falls back to deterministic composers on any failure.
3. **Everything through the same pipeline.** Real Telegram updates, webhook retries and the
   labeled simulator all enter through `ingestTelegramUpdate → ingestMessage`.
4. **Explicit error contracts.** Every API response is `{ ok, data | error{code,message,retryable}, correlationId }`.

## 2. Data flow

```
Telegram webhook / long-poll / simulator
        │ (chat-selection gate)
        ▼
normalizeTelegramUpdate ──► ingestMessage (EPIC 01)
   validate → dedupe(dedupKey sha256) → conversation.upsert → message.create
        ▼
classify (deterministic lexicons) → scoreSignal (weighted model, 0–100)
        ▼
signal.create + evidence → commitment radar (deterministic pass)
        ▼
delivery gating (allowed sources ∧ priority threshold ∧ quiet hours)
   ├─ DELIVERED → signal.deliveredToG2 + NotificationDelivery + bus('signal.created')
   └─ SUPPRESSED → reason recorded
        ▼
G2 feed endpoint → device / simulator state machine → display
```

Reply path: `draftReply` (AI or template) → `approve` → `createAction` (Action Guard:
permission ∧ idempotency) → `confirm` (actor + TTL) → `executeConfirmedAction`
(registered executor: Telegram `sendMessage` or simulator record) → audit.

## 3. Priority model (EPIC 02)

```
priority = clamp01( Σ contributions ) × 100

contributions (defaults):
  urgency ×30        CRITICAL=1.0, HIGH=0.7, NORMAL=0.35, LOW=0.1
  senderImportance ×15   important sender=1.0, else 0.3
  userRelevance ×15      mention=1.0, else relevance estimate
  explicitRequest ×15    detected=1.0
  deadlineProximity ×15  ≤6h=1.0 → 72h→0; phrase-only=0.5
  conversationImportance ×10
  − duplicatePenalty ×20
  − stalePenalty ×10     (>4h)
```

Weights are user-configurable (Intelligence Settings) and validated by zod. Every signal stores
its top contributions as `reason` — prioritization is always inspectable.

## 4. Persistence model

23 entities (see `prisma/schema.prisma`): tenants, users, devices, sessions, integrations +
permissions, telegram connections + chats, conversations, messages, message_events, signals +
evidence, commitments + events, reply_drafts, action_requests + executions, focus_profiles,
user_preferences, consent_records, audit_events, notification_deliveries.

Key constraints: `messages.dedupKey @unique` (retries), `action_requests.idempotencyKey @unique`
(replay), `@unique([conversationId, externalMessageId])`, composite tenant indexes on every hot query.
SQLite is the runtime database for both demo and the packaged container, mounted on a persistent
volume. The Prisma provider is fixed at build time, so no alternate PostgreSQL client is implied.
JSON-bearing columns are stored as `String` JSON and parsed at the package boundary.

## 5. AI engine

- Client wrapper (`ai-engine/client.ts`): hard timeouts, transient retry, circuit breaker (30s
  cooldown), zod-validated JSON extraction, daily per-tenant budget enforced from the audit trail.
- Tasks: thread summary (with decisions/open questions/contradictions), reply drafting (8 styles,
  anti-fabrication rules), commitment refinement (ISO-date validation), brief narrative (facts-only).
- Isolation (`ai-engine/prompts.ts`): `neutralize()` strips delimiter forging and override
  patterns; `fence()` wraps untrusted data; outputs validated regardless of prompt compliance.

## 6. G2 integration boundary

`apps/g2-app/src/bridge/g2-bridge.ts` is the only module touching the official
`@evenrealities/even_hub_sdk` 0.0.16 package. Rendering is a single 576×288 text container;
text-container events and sysEvent long-press pairs map to the canonical reducer; voice uses
G2 microphone PCM (16 kHz S16LE mono) wrapped into a WAV header and posted to the backend ASR.
The build is Vite, the manifest is `app.json`, and `scripts/package-ehpk.sh` runs the official
`evenhub pack` command. The web simulator implements the same reducer against a canvas.

API calls from the WebView are cross-origin: `src/proxy.ts` answers preflights and echoes an
allowlisted origin. Device sessions are restricted by route (`allow: ['OPERATOR','DEVICE']`).

## 7. Runtime topology

- Demo and container: single Next.js process (port 3000) + SQLite on a persistent volume;
  in-memory bus/rate-limiter/long-poll registry.
- Scaling beyond one instance requires replacing those three seams (interfaces documented in
  `infrastructure/redis/`); that adapter is not implemented, so the runbook explicitly keeps the
  deployment single-instance. Docker compose runs the app container only.
