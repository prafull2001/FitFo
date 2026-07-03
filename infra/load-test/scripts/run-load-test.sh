#!/usr/bin/env bash
# Run Locust against the local HAProxy stack or production.
#
# Examples:
#   ./scripts/run-load-test.sh                          # UI mode (8089)
#   ./scripts/run-load-test.sh --users 14000 -r 500 -t 5m   # 14k burst
#   LOAD_TEST_HOST=https://api.fitfo.app ./scripts/run-load-test.sh -u 1000 -r 100 -t 2m

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

HOST="${LOAD_TEST_HOST:-http://localhost:8080}"
USERS="${LOAD_TEST_USERS:-1000}"
SPAWN_RATE="${LOAD_TEST_SPAWN_RATE:-100}"
DURATION="${LOAD_TEST_DURATION:-3m}"
HEADLESS="${LOAD_TEST_HEADLESS:-1}"
TOKEN="${LOAD_TEST_TOKEN:-}"

ARGS=()
while [[ $# -gt 0 ]]; do
  case "$1" in
    --users|-u) USERS="$2"; shift 2 ;;
    --spawn-rate|-r) SPAWN_RATE="$2"; shift 2 ;;
    --duration|-t) DURATION="$2"; shift 2 ;;
    --host|-H) HOST="$2"; shift 2 ;;
    --ui) HEADLESS=0; shift ;;
    *) ARGS+=("$1"); shift ;;
  esac
done

echo "Target:  $HOST"
echo "Users:   $USERS @ $SPAWN_RATE/s for $DURATION"
echo ""

if [[ "$HEADLESS" == "1" ]]; then
  docker compose -f "$ROOT_DIR/docker-compose.yml" --profile locust run --rm \
    -e LOAD_TEST_TOKEN="$TOKEN" \
    locust \
    -f /mnt/locust/locustfile.py \
    --headless \
    --users "$USERS" \
    --spawn-rate "$SPAWN_RATE" \
    --run-time "$DURATION" \
    --host "$HOST" \
    --csv /tmp/locust-results \
    "${ARGS[@]}"
  echo ""
  echo "Results written to /tmp/locust-results_*.csv inside the container."
else
  docker compose -f "$ROOT_DIR/docker-compose.yml" --profile locust up locust
fi
