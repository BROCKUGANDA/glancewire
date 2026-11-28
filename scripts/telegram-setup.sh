#!/usr/bin/env bash
# Register the GLANCEWIRE Telegram webhook for a paired bot.
# Usage: scripts/telegram-setup.sh https://your-public-host
# The server must be running and a bot already paired (Companion → Telegram Connections).
set -euo pipefail
BASE="${1:?Usage: telegram-setup.sh <public-base-url>}"
TOKEN="${GLANCEWIRE_OPERATOR_TOKEN:?Export GLANCEWIRE_OPERATOR_TOKEN=<operator session token>}"
API="${GLANCEWIRE_API_BASE:-http://localhost:3000}"

echo "[telegram-setup] registering webhook at ${BASE}/api/v1/integrations/telegram/webhook"
curl -sS -X POST "${API}/api/v1/integrations/telegram/mode" \
  -H "authorization: Bearer ${TOKEN}" \
  -H "content-type: application/json" \
  -d "{\"mode\":\"WEBHOOK\",\"webhookBaseUrl\":\"${BASE}\"}"

echo
echo "[telegram-setup] verifying…"
CONN=$(curl -sS "${API}/api/v1/integrations" -H "authorization: Bearer ${TOKEN}" \
  | python3 -c "import json,sys; d=json.load(sys.stdin)['data']['integrations']; print(next(i['telegram']['connectionId'] for i in d if i['provider']=='TELEGRAM' and i['telegram']))")
curl -sS "${API}/api/v1/integrations/telegram/diagnostics?connectionId=${CONN}" -H "authorization: Bearer ${TOKEN}" | python3 -m json.tool
echo "[telegram-setup] done — send a message to the bot and watch the Signal Inbox."
