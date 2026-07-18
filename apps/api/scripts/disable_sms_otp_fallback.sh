#!/usr/bin/env bash
# Turn OFF automated phone OTP email fallback on the FitFo API droplet.
# Run ON THE SERVER after SSH:
#   bash /opt/FitFo/apps/api/scripts/disable_sms_otp_fallback.sh

set -euo pipefail

ENV_FILE="${ENV_FILE:-/opt/FitFo/apps/api/.env}"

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

set_kv SMS_OTP_FALLBACK_ENABLED 0
set_kv SMS_OTP_FALLBACK_ON_TWILIO_ERROR 0
set_kv EMAIL_OTP_ENABLED 0

echo "Updated $ENV_FILE:"
grep -E '^(SMS_OTP_FALLBACK|EMAIL_OTP_ENABLED)=' "$ENV_FILE" || true

echo ""
echo "Restarting API instances..."
if systemctl list-units 'fitfo-api@*' --no-legend 2>/dev/null | grep -q fitfo-api; then
  sudo systemctl restart 'fitfo-api@8001' 'fitfo-api@8002' 'fitfo-api@8003' 'fitfo-api@8004'
elif systemctl is-active --quiet fitfo-api 2>/dev/null; then
  sudo systemctl restart fitfo-api
else
  echo "WARN: no fitfo-api systemd units found — restart the API manually."
  exit 0
fi

echo "Done. Phone OTP now shows support@fitfo.app instead of sending auto-emails."
