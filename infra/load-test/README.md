# Load testing with HAProxy + Locust

Local stack that mirrors production: **4 API replicas → HAProxy → Locust**.

## Quick start

```bash
# 1. Ensure apps/api/.env is populated (copy from .env.example)
cp apps/api/.env.example apps/api/.env

# 2. Start the stack (HAProxy on :8080, stats on :8404)
cd infra/load-test
docker compose up --build -d

# 3. Verify backends are healthy
curl http://localhost:8080/health
curl http://localhost:8080/health/ready
open http://localhost:8404/stats

# 4. Run Locust UI
docker compose --profile locust up locust
open http://localhost:8089
```

Set **Host** in the Locust UI to `http://haproxy:80` (default when running in Docker).

## 5,000 concurrent users

```bash
chmod +x scripts/run-load-test.sh scripts/run-5k-test.sh

# Local HAProxy stack (4 API replicas)
./scripts/run-5k-test.sh

# Web UI — set users/spawn rate in http://localhost:8089
./scripts/run-5k-test.sh --ui

# Production (smoke test only — max 50 users enforced by script)
LOAD_TEST_HOST=https://api.fitfo.app \
LOAD_TEST_TOKEN="your-backend-jwt" \
  ./scripts/run-5k-test.sh
```

Without Docker (Locust only, e.g. against production):

```bash
pip install -r locust/requirements.txt
locust -f locust/locustfile.py -H https://api.fitfo.app
# or headless:
locust -f locust/locustfile.py --headless --users 5000 --spawn-rate 100 --run-time 5m -H https://api.fitfo.app
```

For 5k+ users from one machine, watch CPU on the Locust runner. If spawn stalls, use [distributed mode](https://docs.locust.io/en/stable/running-distributed.html) or lower `--spawn-rate`.

## 14k concurrent user test

This reproduces the burst you saw in production:

```bash
chmod +x scripts/run-load-test.sh

# Against local HAProxy stack
./scripts/run-load-test.sh --users 14000 --spawn-rate 500 --duration 5m

# Against production (smoke test only — script caps at 50 users)
LOAD_TEST_HOST=https://api.fitfo.app \
LOAD_TEST_TOKEN="your-jwt-here" \
  ./scripts/run-load-test.sh --users 50 --spawn-rate 10 --duration 2m
```

Optional env vars:

| Variable | Default | Purpose |
|----------|---------|---------|
| `LOAD_TEST_HOST` | `http://localhost:8080` | Target URL (HAProxy frontend) |
| `LOAD_TEST_TOKEN` | — | Backend JWT for authenticated endpoints |
| `LOAD_TEST_REVIEWER_PHONE` | — | Must match API `REVIEWER_PHONE` for full OTP flow |
| `LOAD_TEST_REVIEWER_CODE` | — | Must match API `REVIEWER_OTP_CODE` |
| `LOAD_TEST_ENABLE_SEND_OTP` | `0` | Set `1` to hit `/auth/send-otp` (uses Twilio — avoid on prod unless intentional) |
| `LOAD_TEST_ENABLE_HEALTH_PROBES` | `0` | Set `1` to simulate LB `/health` traffic (off by default — wastes RPS on Python) |
| `LOAD_TEST_PROD_MAX_USERS` | `50` | Hard cap when target host is `api.fitfo.app` |
| `LOAD_TEST_USERS` | `1000` | Concurrent users |
| `LOAD_TEST_SPAWN_RATE` | `100` | Users spawned per second |
| `LOAD_TEST_DURATION` | `3m` | Test duration |

## Livestream 5k (guest-join + Agora token mint)

Signaling-only burst (not WebRTC media). See `docs/livestream-test-environment.md` §8.

```bash
# No Docker — FakeSupabase stress (run from apps/api)
python -m scripts.stress_live_signaling --users 5000

# Full HAProxy stack
docker compose up --build -d
# start public live, then:
LOAD_TEST_LIVE_SESSION_ID=<uuid> ./scripts/run-5k-live-test.sh
```

## Scenarios in locustfile.py

| User class | What it simulates |
|------------|-------------------|
| `FitFoStartupAuthUser` | App open → `/app/version` → `/auth/account-status` → optional OTP |
| `FitFoReturningUser` | Version gate once on start + `/auth/me` + saved/completed/scheduled workouts |
| `FitFoHealthProbeUser` | `/health` and `/health/ready` — **only if** `LOAD_TEST_ENABLE_HEALTH_PROBES=1` |

`live_locustfile.py`: `LiveGuestJoinUser` (public guest-join / leave) + optional authed join/chat.

The 8% failures you saw were from invalid `+1555000xxxx` phones on `/auth/account-status`. The locustfile now uses valid US 555-01xx test numbers.

To test **full login OTP** (send + verify without Twilio SMS), set reviewer creds on the API **and** in Locust:

```bash
LOAD_TEST_ENABLE_SEND_OTP=1 \
LOAD_TEST_REVIEWER_PHONE="+15555551234" \
LOAD_TEST_REVIEWER_CODE="424242" \
  python3 -m locust -f locust/locustfile.py -H https://api.fitfo.app
```

## What to watch

1. **HAProxy stats** (`http://localhost:8404/stats`) — backend health, queue depth, error rate
2. **503 responses** on `/health/ready` — backends failing Supabase or Redis checks
3. **p95/p99 latency** in Locust — should stay under 500ms for read endpoints
4. **Error rate** — target < 1% for `/auth/account-status`, `/saved-workouts`, `/auth/me`

## Architecture

```
Locust ──► HAProxy (:8080) ──┬── api-1 (:8000)
                              ├── api-2 (:8000)
                              ├── api-3 (:8000)
                              └── api-4 (:8000)  ← runs notification scheduler
         └── Redis (local broker for rate limits)
```

HAProxy uses `leastconn` balancing and `/health/ready` probes to drain unhealthy backends.

## Production deployment

See `infra/production/README.md` for deploying HAProxy on the DigitalOcean droplet.
