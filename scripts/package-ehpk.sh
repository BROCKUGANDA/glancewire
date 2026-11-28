#!/usr/bin/env bash
# Build and package the G2 app with the official Even Hub toolchain.
# Produces dist/glancewire-g2-<version>.ehpk.
set -euo pipefail
cd "$(dirname "$0")/.."

test -f apps/g2-app/app.json
VERSION="$(node -p "require('./apps/g2-app/app.json').version")"
SDK_VERSION="$(node -p "require('./apps/g2-app/node_modules/@evenrealities/even_hub_sdk/package.json').version")"
OUT="dist/glancewire-g2-${VERSION}.ehpk"

echo "[glancewire] building G2 app..."
(cd apps/g2-app && npm run build)

mkdir -p dist
rm -f "$OUT"

if command -v evenhub >/dev/null 2>&1; then
  PACK_CMD=(evenhub)
elif command -v bunx >/dev/null 2>&1; then
  PACK_CMD=(bunx --bun @evenrealities/evenhub-cli)
else
  PACK_CMD=(npx --yes @evenrealities/evenhub-cli)
fi

echo "[glancewire] packing ${OUT}..."
(cd apps/g2-app && "${PACK_CMD[@]}" pack app.json dist --sdk-ver "$SDK_VERSION" -o "../../${OUT}")

echo "[glancewire] packaged ${OUT}"
