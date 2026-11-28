# Operations Runbook

## Runtime topology

- **Live production (aiazimara.com)**: `glancewire.service` on the OVH VPS, standalone Next.js
  bound to `172.23.0.1:3200`, SQLite at `/home/ubuntu/glancewire/data/glancewire.db`. The shared
  Caddy edge serves `glancewire.aiazimara.com` with the wildcard Cloudflare origin certificate;
  the SNI router maps the name to `127.0.0.1:8448`. Cloudflare proxies the A record
  (`57.130.80.158`) with SSL mode Full (strict).
- **Local/container**: one Next.js standalone process + SQLite; in-process bus/rate-limiter/
  long-poll registry.
- **Scale-out is not shipped.** Redis pub/sub and rate-limit adapters are a documented target in
  `infrastructure/redis/`; until they exist, run exactly one instance and one long-poll worker.
- Public demo bootstrap is enabled with `GLANCEWIRE_DEMO_MODE=true`. Data is simulator-labelled;
  do not pair a real bot on the public demo without first adding an access control layer.

## Environment

See `.env.example`.

- `GLANCEWIRE_APP_SECRET` is mandatory in production (32+ chars). Absence fails closed.
- `GLANCEWIRE_DEMO_MODE` defaults to false in production. Set true only for the public demo.
- `GLANCEWIRE_ALLOWED_ORIGINS` controls CORS for the G2 WebView; `*` is development-only.

## Observability

- Structured JSON logs (stdout) with scope + level; redaction at write time (`logger.ts`).
  Prisma SQL query logging is disabled so message content cannot leak into logs.
- Correlation IDs: every API response echoes one; audit rows store them.
- Audit trail: `GET /api/v1/audit?limit=200`.
- Health: `GET /api` (liveness + database round-trip); `GET /api/v1/integrations/telegram/webhook`
  is a webhook-service probe only.
- Telegram diagnostics: `GET /api/v1/integrations/telegram/diagnostics?connectionId=…`.

## Routine operations

| Task | How |
| --- | --- |
| Rotate app secret | Re-encrypt stored bot tokens after rotation (tokens use a secret-derived key); sessions and device tokens invalidate — re-pair devices. |
| Rotate a Telegram bot token | Revoke via BotFather → diagnostics flags it → re-pair with the new token. |
| Purge old data | Privacy & Security → "Purge beyond retention", or `POST /privacy/delete {mode:"retention"}`. |
| Full communication-data wipe | `mode:"all"` removes messages, signals, commitments, drafts, actions, deliveries, events and conversations in FK-safe order; identity, integrations, devices and audit remain. |
| Inspect pipeline health | `messageEvents` states (RECEIVED→PROCESSED / DEDUPLICATED / FAILED); FAILED rows carry the error. |
| Revoke a consent | Privacy center; voice revocation also disables voice on the active profile, outbound revocation blocks new sends, AI revocation forces deterministic fallbacks. |
| Telegram outage | Diagnostics shows UNREACHABLE; long-poll backs off; webhook deliveries resume after provider recovery. |

## Backups

Back up the SQLite file (`/data/glancewire.db`) with the container stopped or via SQLite's online
backup API. Bot tokens are encrypted with `GLANCEWIRE_APP_SECRET`; a backup without the matching
secret cannot decrypt them.
