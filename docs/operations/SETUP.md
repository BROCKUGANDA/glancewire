# Setup & Installation Guide

## Prerequisites

- Bun 1.1+ (or Node 20+ with npm/pnpm equivalents) — the sandbox ships Bun
- SQLite (bundled via Prisma) for local/demo; PostgreSQL for production
- A Telegram bot token (optional at first — the labeled simulator works without one)

## Local demo (5 minutes)

```bash
git clone <repo-url> glancewire && cd glancewire
bun install
cp .env.example .env          # defaults work for local demo
bun run db:push               # create SQLite schema
bun run dev                   # http://localhost:3000
```

Open the app: the operator session bootstraps automatically (tenant, six focus profiles, consent
baseline, simulator integration). Go to **Telegram Connections → Signal Simulator** and inject a
labeled scenario; the signal appears in the inbox and on the G2 simulator under **Device Management**.

## Connecting a real Telegram bot

1. Create a bot with @BotFather, copy the token.
2. Companion → **Telegram Connections** → paste token → **Pair bot** (verified via Telegram `getMe`,
   encrypted AES-256-GCM at rest).
3. Send any message to the bot (or add it to a group) → the chat appears under **Chat Selection** →
   select it (only selected chats are ingested).
4. Choose delivery:
   - **Long-poll** (simplest): "Use long-poll" — the server pulls `getUpdates`; no public host needed.
   - **Webhook** (production): needs a public HTTPS host:
     ```bash
     scripts/telegram-setup.sh https://your-host.example
     ```
     The script registers the webhook with a per-connection secret; every delivery is authenticated
     via the `X-Telegram-Bot-Api-Secret-Token` header.
5. Verify in **Telegram Connections → diagnostics** (bot identity, webhook info, chat counts).

## Running the G2 app

```bash
cd apps/g2-app && bun install && bun run typecheck
bash ../../scripts/package-ehpk.sh        # → dist/glancewire-g2-1.0.0.ehpk
```

Validate the archive with the official Even Hub toolchain (not available in this environment).
Pairing: companion → **Device Management** → "Issue pairing code" → enter the code device-side →
`POST /api/v1/auth/pair` → 30-day DEVICE session. Even Hub host configuration:
`window.GLANCEWIRE_HOST = { apiBase, token }`.

## Production deployment

```bash
docker compose -f infrastructure/docker/docker-compose.yml up -d   # app + postgres
bunx prisma db push                                                # against DATABASE_URL
```

- Set `GLANCEWIRE_APP_SECRET` (32+ chars) — required in production.
- Apply `infrastructure/database/postgres/schema.sql` (or `prisma db push` with the PG datasource).
- Run one worker instance with long-poll enabled OR register the webhook; keep app instances stateless.
- Redis adapters: see `infrastructure/redis/README.md` (bus + rate limiter interfaces are unchanged).

## Scripts

| Command | Purpose |
| --- | --- |
| `bun run dev` | Dev server (port 3000) |
| `bun run lint` | ESLint |
| `bunx tsc --noEmit` | Strict typecheck |
| `bun run test` | vitest suites (86 tests) |
| `bun run db:push` / `db:generate` | Prisma schema apply / client generate |
| `bash scripts/package-ehpk.sh` | Package the G2 app archive |
| `bash scripts/telegram-setup.sh <base-url>` | Register the Telegram webhook with a fresh secret |
