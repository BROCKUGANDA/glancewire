# Deployment

## Local demo

```bash
bun install
cp .env.example .env
bun run db:push
bun run dev   # port 3000
```

## Production-local (Docker)

```bash
export GLANCEWIRE_APP_SECRET=$(openssl rand -base64 48)
export GLANCEWIRE_ALLOWED_ORIGINS=https://your-companion-origin
docker compose -f infrastructure/docker/docker-compose.yml up -d --build
```

Topology: one app container (Next.js standalone) with SQLite on the `glancewire-data` volume.
The container creates the schema on first boot. Put a TLS-terminating proxy in front.

Run exactly one instance: the event bus, rate limiter and long-poll registry are in-process. The
Redis adapter is a documented scale-out target, not part of this build.
