#!/usr/bin/env bash
# 5,000 concurrent livestream guest-joins (FitFo signaling + Agora token mint).
#
# Prerequisites:
#   1. Separate Agora TEST project in apps/api/.env (never prod App ID)
#   2. Local HAProxy stack:  cd infra/load-test && docker compose up --build -d
#   3. Public live session:
#        cd apps/api && python -m scripts.setup_livestream_test --start-public
#      Copy the printed session_id.
#
# Usage:
#   LOAD_TEST_LIVE_SESSION_ID=<uuid> ./scripts/run-5k-live-test.sh
#
# Optional:
#   LOAD_TEST_HOST=http://localhost:8080
#   LOAD_TEST_USERS=5000 LOAD_TEST_SPAWN_RATE=200 LOAD_TEST_DURATION=3m
#   LOAD_TEST_TOKEN=<jwt>   # also exercise authenticated public join/chat
#
# For a no-Docker signaling stress (FakeSupabase), from apps/api:
#   python -m scripts.stress_live_signaling --users 5000

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

if [[ -z "${LOAD_TEST_LIVE_SESSION_ID:-}" ]]; then
  echo "ERROR: LOAD_TEST_LIVE_SESSION_ID is required."
  echo "  cd apps/api && python -m scripts.setup_livestream_test --start-public"
  exit 1
fi

export LOAD_TEST_USERS="${LOAD_TEST_USERS:-5000}"
export LOAD_TEST_SPAWN_RATE="${LOAD_TEST_SPAWN_RATE:-200}"
export LOAD_TEST_DURATION="${LOAD_TEST_DURATION:-3m}"
HOST="${LOAD_TEST_HOST:-http://localhost:8080}"
TOKEN="${LOAD_TEST_TOKEN:-}"
HEADLESS="${LOAD_TEST_HEADLESS:-1}"

_is_production_host() {
  case "$1" in
    *api.fitfo.app*) return 0 ;;
    *) return 1 ;;
  esac
}

if _is_production_host "$HOST"; then
  echo "ERROR: Refusing live 5k burst against production ($HOST)."
  echo "       Use the local HAProxy stack or a staging API + test Agora project."
  exit 1
fi

echo "Live signaling load test"
echo "  host:       $HOST"
echo "  session:    $LOAD_TEST_LIVE_SESSION_ID"
echo "  users:      $LOAD_TEST_USERS @ ${LOAD_TEST_SPAWN_RATE}/s for $LOAD_TEST_DURATION"
echo "  plane:      HTTP guest-join + Agora token mint (not WebRTC media)"
echo ""

ARGS=()
if [[ "$HEADLESS" == "1" ]]; then
  docker compose -f "$ROOT_DIR/docker-compose.yml" --profile locust run --rm \
    -e LOAD_TEST_TOKEN="$TOKEN" \
    -e LOAD_TEST_LIVE_SESSION_ID="$LOAD_TEST_LIVE_SESSION_ID" \
    locust \
    -f /mnt/locust/live_locustfile.py \
    --headless \
    --users "$LOAD_TEST_USERS" \
    --spawn-rate "$LOAD_TEST_SPAWN_RATE" \
    --run-time "$LOAD_TEST_DURATION" \
    --host "$HOST" \
    --csv /tmp/locust-live-results \
    "${ARGS[@]}"
  echo ""
  echo "CSV written to /tmp/locust-live-results_*.csv inside the container."
  echo "Pass bar: failure rate < 1%, guest-join p95 ideally < 500ms."
else
  docker compose -f "$ROOT_DIR/docker-compose.yml" --profile locust run --rm -p 8089:8089 \
    -e LOAD_TEST_TOKEN="$TOKEN" \
    -e LOAD_TEST_LIVE_SESSION_ID="$LOAD_TEST_LIVE_SESSION_ID" \
    -e LOCUST_HOST="$HOST" \
    locust \
    -f /mnt/locust/live_locustfile.py \
    --host "$HOST"
fi
