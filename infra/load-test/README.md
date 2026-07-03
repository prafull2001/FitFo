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

## 14k concurrent user test

This reproduces the burst you saw in production:

```bash
chmod +x scripts/run-load-test.sh

# Against local HAProxy stack
./scripts/run-load-test.sh --users 14000 --spawn-rate 500 --duration 5m

# Against production (careful — run off-peak)
LOAD_TEST_HOST=https://api.fitfo.app \
LOAD_TEST_TOKEN="your-jwt-here" \
  ./scripts/run-load-test.sh --users 14000 --spawn-rate 500 --duration 5m
```

Optional env vars:

| Variable | Default | Purpose |
|----------|---------|---------|
| `LOAD_TEST_HOST` | `http://localhost:8080` | Target URL (HAProxy frontend) |
| `LOAD_TEST_TOKEN` | — | Backend JWT for authenticated endpoints |
| `LOAD_TEST_USERS` | `1000` | Concurrent users |
| `LOAD_TEST_SPAWN_RATE` | `100` | Users spawned per second |
| `LOAD_TEST_DURATION` | `3m` | Test duration |

## What to watch

1. **HAProxy stats** (`http://localhost:8404/stats`) — backend health, queue depth, error rate
2. **503 responses** on `/health/ready` — backends failing Supabase or Redis checks
3. **p95/p99 latency** in Locust — should stay under 500ms for read endpoints
4. **Error rate** — target < 1% for `/health`, `/saved-workouts`, `/auth/me`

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
