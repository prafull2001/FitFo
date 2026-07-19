#!/usr/bin/env bash
# Point SUPABASE_DB_URL at the Supavisor pooler instead of the direct db host.
# Run ON THE SERVER (SSH in first):
#   bash /opt/FitFo/apps/api/scripts/fix_supabase_db_url_pooler.sh
#
# Why: db.<ref>.supabase.co is IPv6-only, and the droplet has no IPv6 route,
# so Program Agent V2's direct-Postgres paths fail with "Network is
# unreachable". The pooler hostname resolves over IPv4. The pooler requires
# the tenant-qualified username (postgres.<ref>) instead of plain postgres.
#
# What it does:
#   1. Rewrites the direct-host DB URL in /opt/FitFo/apps/api/.env to the
#      us-east-1 Supavisor pooler (transaction mode, port 6543)
#   2. Verifies a psycopg connection with the new URL before restarting
#   3. Restarts all API instances

set -euo pipefail

ENV_FILE="${ENV_FILE:-/opt/FitFo/apps/api/.env}"
PROJECT_REF="nxfiwraocvmlrubabcbi"
POOLER_HOST="aws-0-us-east-1.pooler.supabase.com"
POOLER_PORT="6543"

if [[ ! -f "$ENV_FILE" ]]; then
  echo "ERROR: $ENV_FILE not found. Are you on the API droplet?" >&2
  exit 1
fi

rewritten=""
for key in SUPABASE_DB_URL DATABASE_URL POSTGRES_URL; do
  line="$(grep "^${key}=" "$ENV_FILE" || true)"
  [[ -z "$line" ]] && continue
  value="${line#*=}"
  if [[ "$value" != *"db.${PROJECT_REF}.supabase.co"* ]]; then
    echo "$key does not use the direct db host; leaving as is."
    continue
  fi
  new_value="$(python3 - "$value" <<PY
import sys
from urllib.parse import urlsplit, urlunsplit
u = urlsplit(sys.argv[1])
user = u.username or "postgres"
if "." not in user:
    user = f"{user}.${PROJECT_REF}"
password = f":{u.password}" if u.password else ""
netloc = f"{user}{password}@${POOLER_HOST}:${POOLER_PORT}"
print(urlunsplit((u.scheme, netloc, u.path, u.query, u.fragment)))
PY
)"
  python3 - "$ENV_FILE" "$key" "$new_value" <<'PY'
import sys
path, key, new_value = sys.argv[1:4]
lines = open(path).read().splitlines(keepends=True)
with open(path, "w") as f:
    for line in lines:
        if line.startswith(f"{key}="):
            f.write(f"{key}={new_value}\n")
        else:
            f.write(line)
PY
  echo "$key rewritten to pooler host."
  rewritten="$new_value"
done

if [[ -z "$rewritten" ]]; then
  echo "No direct-host DB URL found in $ENV_FILE; nothing to do." >&2
  exit 1
fi

echo "Verifying connection via pooler..."
/opt/FitFo/apps/api/venv/bin/python - "$rewritten" <<'PY'
import sys
import psycopg
with psycopg.connect(sys.argv[1], connect_timeout=10) as conn:
    with conn.cursor() as cur:
        cur.execute("select 1")
        cur.fetchone()
print("Connection OK.")
PY

echo "Restarting API instances..."
systemctl restart fitfo-api@{8001,8002,8003,8004}
echo "Done. Retry Regenerate in the coach dashboard."
