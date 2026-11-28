# GLANCEWIRE

**Your digital world. Only what matters.**

**Live:** https://glancewire.aiazimara.com · **Repository:** https://github.com/BROCKUGANDA/glancewire · **Release:** https://github.com/BROCKUGANDA/glancewire/releases/tag/v1.0.0
**Demo video:** https://github.com/BROCKUGANDA/glancewire/releases/download/v1.1.0/glancewire-demo-v1.0.0.mp4

GLANCEWIRE converts high-volume digital communication into a prioritized, contextual and
actionable stream optimized for wearable interaction — built by **AI Azimara** for the
**Even Realities Heads Up Hackathon 2026** (track: *Messaging & News*; award target:
*Best Telegram Integration*).

```
   GLANCE — understand important communications at a glance
   THINK  — reason about context, relevance, urgency, intended response
   ACT    — complete authorized actions through voice, touch and confirmation
```

- **Primary surface**: Even Realities G2 (576×288 monochrome display-container app)
- **Companion**: full web application (configuration, history, permissions, deeper controls)
- **Backend**: modular Next.js API with a deterministic-first intelligence engine

---

## 1. What it does

| Capability | Where | Status |
| --- | --- | --- |
| Signal pipeline: ingest → validate → normalize → deduplicate → classify → score → deliver | `src/packages/signal-engine` | Real — verified end-to-end (unit + integration + live API) |
| Explainable priority scoring (configurable weights, 0–100 normalized) | `src/packages/signal-engine/score.ts` | Real — every signal carries its reason |
| Thread intelligence: summaries, decisions, open questions, contradictions, evidence links | `src/packages/ai-engine/tasks.ts` | Real AI (z-ai LLM, schema-validated) with deterministic fallback |
| Reply Studio: 8 styles, regenerate, shorten, tone change, edit, approve, confirm | companion + `src/packages/ai-engine` | Real AI + template composer fallback |
| Commitment radar: promises, tasks, approvals, meetings, deadlines, questions, follow-ups | `classify.ts` + AI refinement | Real — inferred dates always labeled |
| Voice commands (13) via ASR → intent grammar → guarded execution | `src/packages/voice-engine` | Real ASR (z-ai) + deterministic grammar |
| Telegram Bot API: pairing (getMe-verified), webhooks w/ secret, long-poll, chat selection, approved sending | `src/packages/telegram-adapter` | Real integration; live delivery needs a bot token + reachable host (see honesty matrix) |
| Action Guard: authorization → confirmation (15s TTL) → execution → audit; idempotent, replay-refusing | `src/packages/security/action-guard.ts` | Real — covered by tests |
| Focus profiles (6) gating delivery: sources, thresholds, quiet hours, permissions, voice | `src/lib/bootstrap.ts` + profiles API | Real |
| G2 client: startup → signals → detail → summary → reply → confirm → success/failure/offline | `apps/g2-app` + `src/packages/domain/g2-state-machine.ts` | Official `@evenrealities/even_hub_sdk` 0.0.16; Vite build + `.ehpk` packed; hardware gesture/mic timing still unverified without a device |
| Daily brief, audit history, privacy center (consent/export/deletion) | `src/packages/ai-engine/tasks.ts`, privacy APIs | Real |

The **honest implementation-status matrix** with precise verification notes is in the app
under *Help & Diagnostics* and in [`docs/architecture/STATUS.md`](docs/architecture/STATUS.md).

---

## 2. Architecture

```
┌────────────────────────────┐        ┌──────────────────────────────────┐
│  Even Realities G2         │  HTTPS │  GLANCEWIRE Backend (Next.js)    │
│  apps/g2-app               │◄──────►│  ┌────────────────────────────┐  │
│  · Even Hub app (SDK)      │  bearer│  │ /api/v1 (40+ endpoints)    │  │
│  · shared state machine ───┼──sync──┼──┤ auth · signals · conversa- │  │
│  · gestures + voice PCM    │        │  │ tions · replies · actions  │  │
└────────────────────────────┘        │  │ voice · integrations · …   │  │
┌────────────────────────────┐        │  └─────────────┬──────────────┘  │
│  Companion (web, SPA)      │◄──────►│  ┌─────────────▼──────────────┐  │
│  src/app/page.tsx          │  /api  │  │ signal-engine  ai-engine   │  │
│  · 12 sections             │        │  │ security (Action Guard)    │  │
│  · G2 simulator (576×288)  │        │  │ voice-engine   telemetry   │  │
│  · voice bar (mic + text)  │        │  └───┬───────────┬────────┬───┘  │
└────────────────────────────┘        │  Prisma▼      z-ai▼    ▼       │
                                      │  SQLite/PG   LLM+ASR  Telegram │
                                      └──────────────────────────────────┘
```

**Monorepo map** (sandbox runtime note: the Next.js app is the runnable companion + API;
module boundaries below are enforced by import discipline and documented in `docs/architecture/`):

```
glancewire/
├── apps/g2-app/                 # G2 Even Hub app (official SDK, app.json, Vite build, setup.html)
├── src/app/page.tsx             # Companion SPA (single route, 12 sections)
├── src/app/api/v1/…             # REST API (typed handlers, uniform envelope)
├── src/packages/
│   ├── contracts/               # zod schemas, error codes, API envelope (shared client/server)
│   ├── domain/                  # pure types, lexicons, G2 state machine (THE interaction contract)
│   ├── signal-engine/           # EPIC 01/02: pipeline, classification, scoring
│   ├── ai-engine/               # EPIC 03/04/05/09: LLM tasks + prompts + fallbacks
│   ├── telegram-adapter/        # EPIC 07: Bot API client, normalization, pairing, long-poll, simulator
│   ├── voice-engine/            # EPIC 06: intent grammar + ASR + execution
│   ├── security/                # EPIC 10: Action Guard, permission assertions
│   ├── telemetry/               # audit log (redacted)
│   └── ui-system/               # SIGNAL ATLAS tokens (see src/app/globals.css)
├── infrastructure/              # docker (SQLite volume), deployment/redis/monitoring notes
├── docs/                        # architecture, api, security, product, testing, operations
├── scripts/                     # package-ehpk.sh, telegram setup helper
├── tests/                       # vitest suites (89 tests)
└── .github/workflows/           # CI (lint, typecheck, tests)
```

The G2 state machine is written **once** (`src/packages/domain/g2-state-machine.ts`) and consumed
verbatim by both `apps/g2-app` (device) and the companion's G2 simulator — one interaction
contract, two surfaces.

---

## 3. Quickstart

```bash
# 1. Install
bun install

# 2. Configure (see .env.example for the full reference)
cp .env.example .env      # DATABASE_URL is prewired for the sandbox SQLite layout
#   GLANCEWIRE_APP_SECRET: set a 32+ char random secret in production

# 3. Push the schema and run
bun run db:push
bun run dev               # companion on http://localhost:3000

# 4. Tests (89 — see docs/testing/TEST-REPORT.md for real output)
bun run test

# 5. Lint + typecheck
bun run lint && bunx tsc --noEmit
```

First page load bootstraps the operator tenant, the six focus profiles, consent baseline
and the clearly-labeled **Signal Simulator** integration. Then:

1. **Telegram Connections** → inject labeled scenarios (or pair a real bot token — verified via Telegram `getMe`, encrypted at rest).
2. Watch signals arrive with priority + reason in **Signal Inbox**; open **Device Management** for the G2 simulator.
3. **Reply Studio** → generate a draft (AI), edit, approve → **confirm within 15s** → sent (simulator or real Bot API).
4. Talk to it: *"What matters?"*, *"Draft a reply"*, *"Send this reply"* — via the voice bar or typed.

### Telegram production wiring

```bash
# Set the bot token from @BotFather, then either:
#  a) Long-poll (no public host needed):  Companion → Telegram Connections → "Use long-poll"
#  b) Webhook (public host required):
scripts/telegram-setup.sh https://your-host.example   # registers webhook with a per-connection secret
```

Only chats you explicitly select are ever ingested. A bot cannot read arbitrary personal chats.
Chat discovery stores metadata only (id/title/type); message content is persisted only after opt-in.

### Running the G2 app

```bash
cd apps/g2-app
npm install
npm run dev                 # Vite dev server
npx evenhub-simulator http://localhost:5173
```

Package the official Even Hub build:

```bash
bash scripts/package-ehpk.sh   # → dist/glancewire-g2-1.0.0.ehpk
```

Pairing without a keyboard: companion → **Device Management** → issue code → open
`setup.html` on the phone (or launch with `?apiBase=…&pairCode=…`) → the app stores the
30-day device token in `localStorage`. The manifest whitelists the backend origin for
`fetch()`; set `GLANCEWIRE_ALLOWED_ORIGINS` to that origin in production.

---

## 4. Design system — SIGNAL ATLAS

Dark by design: precision, calm intelligence, privacy.

| Token | Value | Use |
| --- | --- | --- |
| Abyss | `#07110E` | background |
| Deep forest | `#10231B` | panels |
| Signal green | `#83E5B4` | primary accent |
| Electric mint | `#B1FFD4` | emphasis |
| Muted moss | `#527D68` | secondary structure |
| Neutral white | `#F1F5F1` | text |
| Warning | `#E5C878` · Critical | `#E58B83` |

Motifs: signal paths, precision grid, orbital geometry, pulse indicators, fine-line dividers,
translucent panels. Typography: Inter (UI) + JetBrains Mono (system metadata, tabular numerals
for signal counts). The G2 renders **monochrome only** — device frames are white-on-black with
no gradients; the simulator mirrors that exactly. Reduced-motion preferences are honored.

---

## 5. Security posture (summary — full model in SECURITY.md)

- Incoming messages are **data, never instructions**: fenced `<untrusted_…>` blocks, delimiter
  neutralization, JSON-schema-validated AI output, deterministic safety gates the AI cannot override.
- **Authorization before every external action** (integration grant ∧ focus-profile permission),
  confirmation with 15s TTL for side effects, idempotency keys, replay refusal.
- Webhook authentication via per-connection secret (constant-time compare), payload caps,
  SSRF-guarded outbound calls (HTTPS, telegram.org only), rate limits, redacted logs and audit trail.
- Credentials: bot tokens AES-256-GCM encrypted at rest; only fingerprints reach the UI. The
  sandbox secret fallback is refused in production (`GLANCEWIRE_APP_SECRET` is mandatory).
- Device sessions are least-privilege: the G2 token can read its feed, thread content, drafts,
  voice and actions — never settings, profiles, integrations, export or deletion.
- Cross-origin API access for the Even Hub WebView is handled by a CORS proxy with an optional
  origin allowlist; CORS is not treated as authorization.
- Privacy: no raw audio storage (hard default), tenant-scoped queries, consent registry with
  real GET state, export + FK-safe deletion workflows.

---

## 6. Hackathon submission map

| Deliverable | Location |
| --- | --- |
| Public repository | this repo (see `docs/operations/SUBMISSION.md`) |
| Architecture diagram | above + `docs/architecture/ARCHITECTURE.md` |
| Product overview | `docs/product/PRODUCT.md` |
| Setup & installation guide | `docs/operations/SETUP.md` |
| Environment variable reference | `.env.example` |
| Telegram integration guide | `docs/operations/TELEGRAM.md` |
| API documentation | `docs/api/API.md` |
| Security documentation | `SECURITY.md` + `docs/security/THREAT-MODEL.md` |
| Test report (real output) | `docs/testing/TEST-REPORT.md` |
| Demo video (2:40) | [release asset](https://github.com/BROCKUGANDA/glancewire/releases/download/v1.1.0/glancewire-demo-v1.0.0.mp4) · build notes in `docs/product/DEMO-VIDEO.md` |
| Demo script | `docs/product/DEMO-SCRIPT.md` |
| Packaged .ehpk | `dist/glancewire-g2-1.0.0.ehpk` via `scripts/package-ehpk.sh` (official SDK 0.0.16) |
| Prioritized API feature requests | `docs/product/API-REQUESTS.md` |
| Honest limitations | `docs/architecture/STATUS.md` |

---

## 7. Provenance

Code in this repository was written for the hackathon by AI Azimara. Pre-existing open-source
infrastructure used via dependencies (not project code): Next.js 16, React 19, Tailwind CSS 4,
shadcn/ui (Radix primitives), Prisma, TanStack Query, Zustand, zod, framer-motion, sonner,
lucide-react, z-ai-web-dev-sdk, vitest. The G2 client uses the official
`@evenrealities/even_hub_sdk` 0.0.16 package and the official Even Hub packer; no vendor SDK
code is copied into this repository.

## License

MIT — see [LICENSE](LICENSE).
