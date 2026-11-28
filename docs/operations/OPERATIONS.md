# Operations Runbook

## Runtime topology

- **Sandbox/demo**: one Next.js process (port 3000) behind the TLS gateway; SQLite; in-memory bus,
  rate limiter and long-poll registry; simulator enabled.
- **Production**: containerized app (see `infrastructure/docker/`), PostgreSQL
  (`infrastructure/database/postgres/`), Redis for pub/sub + rate limiting
  (`infrastructure/redis/README.md`), dedicated worker for long-poll and digest jobs
  (`infrastructure/deployment/`).

## Environment

See `.env.example`. Critical: `GLANCEWIRE_APP_SECRET` must be 32+ bytes and identical across
instances (it keys session HMACs and credential encryption).

## Observability

- Structured JSON logs (stdout) with scope + level; redaction at write time (`logger.ts`).
- Correlation IDs: every API response echoes one; audit rows store them — use for tracing a request
  across pipeline → action → audit.
- Audit trail doubles as the ops timeline: `GET /api/v1/audit?limit=200`.
- Health probes: `GET /api/v1/integrations/telegram/webhook` (webhook service) and Telegram
  diagnostics for provider health. Monitoring notes: `infrastructure/monitoring/`.

## Routine operations

| Task | How |
| --- | --- |
| Rotate app secret | Re-encrypt stored bot tokens after rotation (tokens are AES-GCM with a secret-derived key); sessions invalidate (users re-pair devices). |
| Rotate a Telegram bot token | Revoke via BotFather → diagnostics flags it → re-pair with the new token (old ciphertext removed on overwrite). |
| Purge old data | Privacy & Security → "Purge beyond retention" (or `POST /privacy/delete {mode:"retention"}`). |
| Full data wipe | "Delete everything" (`mode:"all"`); integrations/devices/audit retained by design. |
| Inspect pipeline health | `messageEvents` states (RECEIVED→PROCESSED / DEDUPLICATED / FAILED) via audit + DB; FAILED rows carry the error. |
| Telegram outage response | Diagnostics → health UNREACHABLE; long-poll backs off; webhook deliveries resume automatically after provider recovery (Telegram retries non-2xx only for auth failures we do not emit). |

## Scaling notes

- The app is stateless except: long-poll registry (move to the worker), rate limiter (Redis adapter),
  event bus (Redis pub/sub adapter). Interfaces are stable — see `infrastructure/redis/README.md`.
- AI budget guard is per-tenant/day and persisted, safe across instances.
- SQLite → PostgreSQL migration: apply the production schema; Prisma datasource swap; JSONB mapping
  documented in the schema file header.
