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
SQLite in the sandbox; `infrastructure/database/postgres/` ships the production schema where the
`*Json` columns map to JSONB.

## 5. AI engine

- Client wrapper (`ai-engine/client.ts`): hard timeouts, transient retry, circuit breaker (30s
  cooldown), zod-validated JSON extraction, daily per-tenant budget enforced from the audit trail.
- Tasks: thread summary (with decisions/open questions/contradictions), reply drafting (8 styles,
  anti-fabrication rules), commitment refinement (ISO-date validation), brief narrative (facts-only).
- Isolation (`ai-engine/prompts.ts`): `neutralize()` strips delimiter forging and override
  patterns; `fence()` wraps untrusted data; outputs validated regardless of prompt compliance.

## 6. G2 integration boundary

`apps/g2-app/src/bridge/g2-bridge.ts` is the only module touching `@mint-vendor/mvp` (typed
locally, documented surface, no escape hatches). Rendering is HTML into the display container;
gestures map to the canonical reducer; voice uses fixed-window PCM capture (never indefinite)
wrapped to 16kHz WAV. The web simulator implements the same interface against a canvas.

## 7. Runtime topology

- Sandbox: single Next.js process (port 3000) + SQLite; in-memory bus/rate-limiter/long-poll registry.
- Production target (documented in infrastructure/): PostgreSQL, Redis for pub/sub + rate limits,
  worker process for long-poll/digest jobs, Docker compose provided.
