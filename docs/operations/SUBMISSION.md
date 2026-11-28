# DoraHacks Submission Notes

Hackathon: **Heads Up: Even Realities Hackathon by TVM Ventures & Daos Hub**
Track: **01 · Messaging & News** — special prize target: **Best Telegram integration**

## Required by DoraHacks

| Requirement | Status | Location |
| --- | --- | --- |
| Public GitHub repository + setup README | Published | https://github.com/BROCKUGANDA/glancewire |
| Live demo | Running behind Cloudflare on `aiazimara.com` | https://glancewire.aiazimara.com |
| Demo video, ≤3 minutes, simulator or G2 | **Recorded — 2:40**, 1080p30, narrated | [v1.1.0 video asset](https://github.com/BROCKUGANDA/glancewire/releases/download/v1.1.0/glancewire-demo-v1.0.0.mp4) |
| Short description: problem, audience, how it works, track | Ready | `docs/product/PRODUCT.md` + README §1 |
| Up to 5 API feature requests | Ready (5) | `docs/product/API-REQUESTS.md` |
| Optional packaged `.ehpk` | Built with official SDK 0.0.16 | `dist/glancewire-g2-1.0.0.ehpk` |

Judging weights: usefulness on G2 30%, read-and-write 25%, technical execution 20%, UX for
display/voice 15%, business potential and safety 10%. The build speaks to each: one prioritized
signal, voice/touch reply with confirmation, real Telegram pipeline, a hardware-shaped Even Hub
app, and explicit consent/audit controls.

## Repository publication

Published: **https://github.com/BROCKUGANDA/glancewire** · tag **v1.0.0**

The repository is public and MIT-licensed. `.env` is untracked and ignored; `.env.example` contains
placeholders only. Bot tokens exist only as AES-256-GCM ciphertext inside the local SQLite database,
which is ignored. No API keys are bundled into the `.ehpk`.

## Deliverable index

| # | Deliverable | Path |
| --- | --- | --- |
| 1 | Public GitHub repository | https://github.com/BROCKUGANDA/glancewire |
| 2 | Complete README | `README.md` |
| 3 | Architecture diagram | `README.md` §2 + `docs/architecture/ARCHITECTURE.md` |
| 4 | Product overview | `docs/product/PRODUCT.md` |
| 5 | Setup & installation guide | `docs/operations/SETUP.md` |
| 6 | Environment variable reference | `.env.example` |
| 7 | Telegram integration guide | `docs/operations/TELEGRAM.md` |
| 8 | API documentation | `docs/api/API.md` |
| 9 | Security documentation | `SECURITY.md` + `docs/security/THREAT-MODEL.md` |
| 10 | Test report (real output) | `docs/testing/TEST-REPORT.md` |
| 11 | Demo script | `docs/product/DEMO-SCRIPT.md` |
| 12 | Demo video (2:40) | [v1.1.0 video asset](https://github.com/BROCKUGANDA/glancewire/releases/download/v1.1.0/glancewire-demo-v1.0.0.mp4) |
| 13 | Packaged .ehpk | `dist/glancewire-g2-1.0.0.ehpk` + release asset `v1.0.0` |
| 14 | API feature requests (5) | `docs/product/API-REQUESTS.md` |
| 15 | Honest limitations | `docs/architecture/STATUS.md` + in-app Help |

## Verified before submission

- `bun run typecheck` — clean
- `bun run test` — 89 passed
- `bun run build` — Next.js standalone production build
- `bash scripts/package-ehpk.sh` — official `evenhub pack`, SDK 0.0.16
- Live production-server API checks: CORS, ingestion, draft → approve → confirm → send, device-scope
  denials, consent gates, retention/full wipe (see `docs/testing/TEST-REPORT.md`)

## Provenance statement

All first-party code was produced during the hackathon. Third-party open-source work is consumed
as declared dependencies (README §7); the Even Hub SDK is an npm dependency, not copied vendor code.
