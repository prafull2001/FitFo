#!/usr/bin/env bash
# 5,000 concurrent users — headless burst against HAProxy or production.
#
# Local stack (start first: docker compose up -d from infra/load-test):
#   ./scripts/run-5k-test.sh
#
# Production (smoke test only — script refuses >50 users):
#   LOAD_TEST_HOST=https://api.fitfo.app \
#   LOAD_TEST_TOKEN="your-backend-jwt" \
#     ./scripts/run-5k-test.sh
#
# Locust web UI instead of headless:
#   ./scripts/run-5k-test.sh --ui

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

export LOAD_TEST_USERS="${LOAD_TEST_USERS:-5000}"
export LOAD_TEST_SPAWN_RATE="${LOAD_TEST_SPAWN_RATE:-100}"
export LOAD_TEST_DURATION="${LOAD_TEST_DURATION:-5m}"

exec "$SCRIPT_DIR/run-load-test.sh" "$@"
