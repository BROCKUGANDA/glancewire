# GLANCEWIRE — G2 Even Hub App

The wearable surface for GlanceWire: one prioritized signal at a time, thread summaries,
voice commands, AI-drafted replies, and tap-to-confirm sending. Built on the official
`@evenrealities/even_hub_sdk` 0.0.16.

## Structure

```
apps/g2-app/
├── app.json               # Even Hub manifest (network + g2-microphone permissions)
├── index.html             # app entry
├── setup.html             # phone-side pairing page
├── src/main.ts            # waits for the bridge, resolves host config, starts the app
├── src/config.ts          # URL token / pairing code / localStorage resolution
└── src/bridge/g2-bridge.ts# SDK boundary: display, gestures, voice, API calls
```

The screen logic lives in `src/packages/domain/g2-state-machine.ts` at the repository root and is
shared with the companion simulator — one reducer, two surfaces.

## Gestures

| Gesture | Behaviour |
| --- | --- |
| Press | open signal / confirm send |
| Double press | save signal / regenerate draft |
| Swipe up / down | back / next |
| Long press | start voice capture |
| Long press release | stop capture and transcribe |

## Pairing / host config

The app stores `gw.g2.apiBase` and `gw.g2.token` in `localStorage`. Two ways to populate them:

1. **Setup page (recommended):** companion → Device Management → Issue pairing code; open
   `setup.html` on the phone; enter API base + code. It calls `POST /api/v1/auth/pair`.
2. **Launch URL:** `index.html?apiBase=https://host&pairCode=123456` (or `&token=…`).

The backend must allow the WebView origin (`GLANCEWIRE_ALLOWED_ORIGINS`) and the manifest must
whitelist the API origin in `app.json` → `permissions[network].whitelist`.

## Build, test, package

```bash
cd apps/g2-app
npm install
npm run typecheck
npm run dev                         # Vite
npx evenhub-simulator http://localhost:5173
bash ../../scripts/package-ehpk.sh  # → dist/glancewire-g2-1.0.0.ehpk
```

`package-ehpk.sh` uses the official `evenhub pack` command and pins `--sdk-ver` to the installed
SDK.

## Verification status

- Verified: TypeScript, Vite production build, official `.ehpk` pack, shared reducer tests,
  API payloads, and the companion simulator running the same state machine.
- Pending physical-device verification: touch timing on firmware, display composition, and the
  glasses' four-mic PCM behavior. The PCM contract is 16 kHz S16LE mono, matching the SDK docs.
