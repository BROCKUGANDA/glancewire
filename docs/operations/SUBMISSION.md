# Submission Notes

## Public repository

The canonical public repository for this submission lives at the AI Azimara GitHub account
(`glancewire`). This tree is the source of truth; the push procedure:

```bash
git remote add origin git@github.com:<org-or-user>/glancewire.git
git add -A && git commit -m "GLANCEWIRE v1.0.0 — Even Realities Heads Up Hackathon 2026"
git push -u origin main
```

Secrets audit before pushing (already enforced): `.env` is git-ignored; `.env.example` contains
placeholders only; bot tokens exist only as AES-GCM ciphertext inside the local database file
(also git-ignored). CI (`.github/workflows/ci.yml`) runs lint, typecheck, unit + integration tests
and the G2 app typecheck on every push.

## Deliverable index

| # | Deliverable | Path |
| --- | --- | --- |
| 1 | Public GitHub repository | this repo |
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
| 12 | Demo video (≤3 min) | recorded per script; do not exceed 3:00 |
| 13 | Packaged .ehpk | `bash scripts/package-ehpk.sh` → validate with the official Even Hub toolchain |
| 14 | API feature requests (≤5) | `docs/product/API-REQUESTS.md` |
| 15 | Honest implementation limitations | `docs/architecture/STATUS.md` + in-app Help & Diagnostics matrix |

## Provenance statement

All first-party code in this repository was produced during the hackathon. Third-party open-source
work is consumed as declared dependencies (see README §7) and is not embedded as project code. The
Even Realities MVP SDK is referenced by its documented surface only and is not vendored.
