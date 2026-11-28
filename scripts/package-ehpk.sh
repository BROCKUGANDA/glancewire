#!/usr/bin/env bash
# Package the G2 app into an .ehpk archive for Even Hub submission.
# Requires the official Even Realities packaging validation — this script produces the
# archive; run it through the Even Hub simulator/hardware check before submission.
set -euo pipefail
cd "$(dirname "$0")/.."

echo "[glancewire] verifying mvp.json present…"
test -f apps/g2-app/mvp.json

echo "[glancewire] building dist/…"
(cd apps/g2-app && npm run build 2>/dev/null || bun run build)

OUT="dist/glancewire-g2-$(node -p "require('./apps/g2-app/mvp.json').versionName" 2>/dev/null || echo 1.0.0).ehpk"
mkdir -p dist
rm -f "$OUT"
(cd apps/g2-app && zip -qr "../../${OUT}" mvp.json dist)

echo "[glancewire] packaged ${OUT}"
echo "NOTE: validate with the official Even Hub toolchain + device before submission."
