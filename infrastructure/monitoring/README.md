# Monitoring notes

## What to watch

1. **Pipeline health**: `messageEvents.state` distribution (PROCESSED / DEDUPLICATED / FAILED).
   A rising FAILED count means malformed provider traffic or schema drift — the rows carry `error`.
2. **Action Guard outcomes**: audit actions `action.executed` vs `action.failed` vs
   `action.confirm_denied`; `CONFIRMATION_EXPIRED` rate indicates UI affordance problems.
3. **Telegram health**: `telegramConnections.healthStatus` (HEALTHY/DEGRADED/UNREACHABLE) and
   diagnostics `pending_update_count` from `getWebhookInfo`.
4. **AI budget**: audit action `ai.call` counts per tenant/day vs `aiBudgetPerDay`.
5. **Delivery gating**: `notificationDeliveries` DELIVERED vs SUPPRESSED with reasons — suppression
   spikes mean thresholds/quiet hours are misconfigured for the wearer.

## Suggested probes

- Liveness: `GET /api/v1/integrations/telegram/webhook` (200).
- Readiness: DB round-trip + `GET /api/v1/device/status` with a service session.
- Alert on: consecutive long-poll failures (3+ → UNREACHABLE is already recorded),
  `INTERNAL` errors in audit, audit write failures (stderr `scope:audit`).

## Logs

Structured JSON on stdout: `{ t, level, scope, msg, meta? }`, redacted at write time. Ship to any
log pipeline; correlation IDs tie API responses to audit rows.
