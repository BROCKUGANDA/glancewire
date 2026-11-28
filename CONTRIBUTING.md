# Contributing to GLANCEWIRE

## Ground rules

1. **Contracts first.** `src/packages/contracts` and `src/packages/domain` are the shared
   vocabulary. Never redefine them from a feature branch — extend them deliberately and update
   both consumers (companion + G2 app) in the same change.
2. **Determinism before AI.** Anything that gates delivery, authorization or safety must be
   deterministic. The AI layer refines; it never decides safety alone.
3. **Honesty is a feature.** Simulator data is labeled; fallbacks are labeled (`generatedBy`);
   limitations are documented. Never present simulated behavior as live functionality.
4. **Every action auditable.** New side-effect endpoints must route through the Action Guard
   and write audit events.

## Workflow

```bash
bun install
bun run lint        # eslint (react-hooks rules are strict — no refs during render)
bunx tsc --noEmit   # strict TypeScript
bun run test        # vitest suites
bun run db:push     # apply prisma schema changes
```

PRs must pass lint, typecheck and tests (CI enforces all three). Keep new API endpoints on the
`withApi` wrapper so error contracts, rate limits and correlation IDs stay uniform.

## Module boundaries

- `src/packages/domain` — pure, no I/O. Shared with `apps/g2-app` via relative import.
- Server-only: `src/lib/*`, `src/packages/{signal-engine,ai-engine,security,telemetry,telegram-adapter,voice-engine}`.
- Client-safe: `src/packages/contracts`, `src/components/companion/*`.
