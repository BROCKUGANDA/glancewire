# Setup & Installation Guide

## Prerequisites

- Bun 1.1+ and Node 20+ (the G2 app uses npm/Vite; the backend uses Bun scripts)
- SQLite is embedded through Prisma — no database service
- A Telegram bot token (optional; the labeled simulator works without one)
- For the glasses: the Even Hub CLI/simulator (`npm i -g @evenrealities/evenhub-cli @evenrealities/evenhub-simulator`)

## Local demo (5 minutes)

```bash
git clone <repo-url> glancewire && cd glancewire
bun install
cp .env.example .env          # SQLite + demo bootstrap defaults
bun run db:push               # creates prisma/db/custom.db
bun run dev                   # http://localhost:3000
```

Open the app: the operator session bootstraps automatically (tenant, six focus profiles, consent
baseline, simulator integration). Go to **Telegram Connections → Signal Simulator** and inject a
labeled scenario; the signal appears in the inbox and on the G2 simulator under **Device Management**.

`POST /api/v1/auth/session` is an unauthenticated demo bootstrap. It is enabled outside production
and disabled in production unless `GLANCEWIRE_DEMO_MODE=true` is set explicitly.

## Connecting a real Telegram bot

1. Create a bot with @BotFather, copy the token.
2. Companion → **Telegram Connections** → paste token → **Pair bot** (verified via Telegram `getMe`,
   encrypted AES-256-GCM at rest).
3. Send any message to the bot (or add it to a group). The chat appears under **Chat Selection** as
   metadata only; select it. Message content is ingested only after that opt-in.
4. Choose delivery:
   - **Long-poll** (simplest): "Use long-poll" — the server pulls `getUpdates`; no public host needed.
     The offset advances only after an update is durably handled.
   - **Webhook** (production): needs a public HTTPS host:
     ```bash
     scripts/telegram-setup.sh https://your-host.example
     ```
     The script registers the webhook with a per-connection secret; every delivery is authenticated
     via the `X-Telegram-Bot-Api-Secret-Token` header.
5. Verify in **Telegram Connections → diagnostics** (bot identity, webhook info, chat counts).

## Running the G2 app

```bash
cd apps/g2-app
npm install
npm run typecheck
npm run dev                    # Vite dev server
npx evenhub-simulator http://localhost:5173
```

Package the official build:

```bash
bash ../../scripts/package-ehpk.sh   # → dist/glancewire-g2-1.0.0.ehpk
```

Pairing: companion → **Device Management** → "Issue pairing code" → open `setup.html` on the phone
(or launch with `?apiBase=https://host&pairCode=123456`) → `POST /api/v1/auth/pair` returns a
30-day device token stored in `localStorage`. The manifest whitelists the backend origin; set
`GLANCEWIRE_ALLOWED_ORIGINS` to that origin in production.

## Production deployment

```bash
export GLANCEWIRE_APP_SECRET=$(openssl rand -base64 48)
docker compose -f infrastructure/docker/docker-compose.yml up -d --build
```

- The app container creates the SQLite schema on first boot and stores the DB on the
  `glancewire-data` volume.
- Put a TLS-terminating proxy in front and set `GLANCEWIRE_ALLOWED_ORIGINS` to the companion and
  G2 WebView origins.
- Run one app instance. The long-poll registry, event bus and rate limiter are in-process; the
  Redis adapter is a documented target, not a shipped feature.
- Health: `GET /api` performs a database round-trip.

## Scripts

| Command | Purpose |
| --- | --- |
| `bun run dev` | Dev server (port 3000) |
| `bun run lint` | ESLint |
| `bun run typecheck` | Strict TypeScript |
| `bun run test` | Vitest suites (89 tests) |
| `bun run build` | Production standalone build |
| `bun run db:push` / `db:generate` | Prisma schema apply / client generate |
| `bash scripts/package-ehpk.sh` | Build + pack the G2 app |
| `bash scripts/telegram-setup.sh <base-url>` | Register a Telegram webhook |
