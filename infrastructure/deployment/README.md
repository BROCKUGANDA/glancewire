# Deployment

## Sandbox/demo (this repository's runnable state)

```bash
bun install && bun run db:push && bun run dev   # port 3000
```

## Production (docker compose)

```bash
export GLANCEWIRE_APP_SECRET=$(openssl rand -base64 48)
docker compose -f infrastructure/docker/docker-compose.yml up -d --build
# then, inside the app container (first boot):
bunx prisma db push   # against the composed PostgreSQL
```

Topology: `app` (stateless Next.js standalone) + `db` (PostgreSQL 16, schema auto-applied on first
init) + `redis` (for the documented adapters). Put a TLS-terminating proxy in front; register the
Telegram webhook against the public base URL:

```bash
scripts/telegram-setup.sh https://glancewire.example
```

Run exactly one long-poll worker (or none if webhook mode) — the registry is single-instance until
the Redis adapter is enabled.
