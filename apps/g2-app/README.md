# GLANCEWIRE — G2 Client (apps/g2-app)

Even Realities G2 / Even Hub display-container app implementing the wearable
experience: startup, signal count, signal detail, thread summary, reply preview,
voice listening/processing, action confirmation, success/failure, error recovery,
offline, help and controlled shutdown.

## Canonical interaction contract

The screen logic lives in `src/packages/domain/g2-state-machine.ts` at the repo root
and is **shared verbatim** with the companion's web simulator — there is exactly one
state machine. This folder only contains the device bridge and host glue.

| Gesture | Mapping |
| --- | --- |
| Single press | select / confirm |
| Double press | secondary (save signal, regenerate draft) |
| Swipe up/down | navigate / back |
| Long press | contextual action (voice, draft) |
| Long press release | complete or cancel per state contract |

## Hardware verification status (honest)

- `src/bridge/g2-bridge.ts` isolates every `@mint-vendor/mvp` SDK call. The SDK is
  distributed through Even Realities' developer channel and was **not installable in
  this build environment**, so the calls are typed locally from the documented
  surface and marked for verification.
- Verified in this build: the full state machine, gesture mapping and API payloads
  (exercised by the companion's G2 Simulator, which runs the same reducer).
- Unverified until hardware access: SDK handshake, gesture timing on real firmware,
  microphone PCM buffer format, display-container rendering.

## Build & package

```bash
cd apps/g2-app
bun install && bun run typecheck
bash ../../scripts/package-ehpk.sh   # produces dist/glancewire-g2-<version>.ehpk
```

Pairing flow: companion → Device Management → "Issue pairing code" → the phone-side
setup calls `POST /api/v1/auth/pair` → device token stored by Even Hub → the app
boots with `window.GLANCEWIRE_HOST = { apiBase, token }`.
