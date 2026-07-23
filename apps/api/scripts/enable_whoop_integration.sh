#!/usr/bin/env bash
# Enable WHOOP integration on the FitFo API droplet.
#
# Run ON THE SERVER (SSH in first):
#   export WHOOP_CLIENT_ID='...'
#   export WHOOP_CLIENT_SECRET='...'
#   bash /opt/FitFo/apps/api/scripts/enable_whoop_integration.sh
#
# Prerequisites:
#   1. Create a WHOOP Developer app: https://developer.whoop.com
#   2. Register redirect URI: https://api.fitfo.app/whoop/callback
#   3. Register webhook URL: https://api.fitfo.app/whoop/webhook
#   4. Request scopes: offline read:profile read:recovery read:sleep read:cycles
#   5. Apply sql/169_whoop_integration.sql to Supabase (this script can do it)

set -euo pipefail

ROOT="${ROOT:-/opt/FitFo/apps/api}"
ENV_FILE="${ENV_FILE:-$ROOT/.env}"

if [[ ! -f "$ENV_FILE" ]]; then
  echo "ERROR: $ENV_FILE not found. Are you on the API droplet?" >&2
  exit 1
fi

set_kv() {
  local key="$1"
  local value="$2"
  if grep -q "^${key}=" "$ENV_FILE"; then
    sed -i.bak "s|^${key}=.*|${key}=${value}|" "$ENV_FILE"
  else
    echo "${key}=${value}" >> "$ENV_FILE"
  fi
}

missing=0
for var in WHOOP_CLIENT_ID WHOOP_CLIENT_SECRET; do
  if [[ -z "${!var:-}" ]]; then
    echo "ERROR: export $var before running this script." >&2
    missing=1
  fi
done
if [[ "$missing" -ne 0 ]]; then
  exit 1
fi

set_kv WHOOP_CLIENT_ID "$WHOOP_CLIENT_ID"
set_kv WHOOP_CLIENT_SECRET "$WHOOP_CLIENT_SECRET"
set_kv WHOOP_REDIRECT_URI "${WHOOP_REDIRECT_URI:-https://api.fitfo.app/whoop/callback}"

if [[ -z "${WHOOP_TOKEN_ENC_KEY:-}" ]]; then
  if grep -q '^WHOOP_TOKEN_ENC_KEY=' "$ENV_FILE"; then
    echo "Keeping existing WHOOP_TOKEN_ENC_KEY in $ENV_FILE"
  else
    WHOOP_TOKEN_ENC_KEY="$(openssl rand -base64 32)"
    set_kv WHOOP_TOKEN_ENC_KEY "$WHOOP_TOKEN_ENC_KEY"
    echo "Generated new WHOOP_TOKEN_ENC_KEY"
  fi
else
  set_kv WHOOP_TOKEN_ENC_KEY "$WHOOP_TOKEN_ENC_KEY"
fi

echo ""
echo "Applying WHOOP database migration (169_whoop_integration.sql)…"
if [[ -f "$ROOT/scripts/apply_sql_files.py" && -f "$ROOT/sql/169_whoop_integration.sql" ]]; then
  (cd "$ROOT" && python3 scripts/apply_sql_files.py sql/169_whoop_integration.sql)
else
  echo "WARN: could not find migration files — apply sql/169_whoop_integration.sql manually in Supabase."
fi

echo ""
echo "Updated $ENV_FILE:"
grep -E '^WHOOP_' "$ENV_FILE" | sed 's/\(SECRET\)=.*/\1=***hidden***/; s/\(ENC_KEY\)=.*/\1=***hidden***/'

echo ""
echo "Restarting API instances..."
if systemctl list-units 'fitfo-api@*' --no-legend 2>/dev/null | grep -q fitfo-api; then
  sudo systemctl restart 'fitfo-api@8001' 'fitfo-api@8002' 'fitfo-api@8003' 'fitfo-api@8004'
elif systemctl is-active --quiet fitfo-api 2>/dev/null; then
  sudo systemctl restart fitfo-api
else
  echo "WARN: no fitfo-api systemd units found — restart the API manually."
fi

echo ""
echo "Done. Verify:"
echo "  curl -sS https://api.fitfo.app/whoop/availability"
echo "  # should return {\"available\":true}"
