# Production HAProxy deployment

Replace the single uvicorn instance behind nginx with **4 API replicas + HAProxy**.

## Prerequisites

- DigitalOcean droplet running FitFo API at `/opt/FitFo/apps/api`
- Existing `CELERY_BROKER_URL` pointing at DO Valkey (shared across replicas)
- Cloudflare in front of `api.fitfo.app` (TLS termination stays at Cloudflare)

## Step 1 — Install HAProxy

```bash
sudo apt update && sudo apt install -y haproxy
```

## Step 2 — Deploy config

```bash
sudo cp infra/haproxy/haproxy.cfg /etc/haproxy/haproxy.cfg
sudo haproxy -c -f /etc/haproxy/haproxy.cfg   # validate
```

Update nginx (or remove it) so traffic flows:

```
Cloudflare → nginx (:443) → HAProxy (:80) → api@8001..8004
```

Minimal nginx upstream change:

```nginx
upstream fitfo_api {
    server 127.0.0.1:80;  # HAProxy frontend
    keepalive 64;
}
```

## Step 3 — Multi-instance systemd

```bash
sudo cp infra/production/systemd/fitfo-api@.service /etc/systemd/system/
sudo cp -r infra/production/systemd/fitfo-api@8001.service.d /etc/systemd/system/
sudo cp infra/production/systemd/haproxy.service /etc/systemd/system/

# Stop the old single-instance service
sudo systemctl stop fitfo-api
sudo systemctl disable fitfo-api

# Start 4 API instances + HAProxy
sudo systemctl daemon-reload
sudo systemctl enable --now fitfo-api@{8001,8002,8003,8004}
sudo systemctl enable --now haproxy
```

## Step 4 — Verify

```bash
curl http://127.0.0.1:8001/health
curl http://127.0.0.1/health/ready          # via HAProxy
curl https://api.fitfo.app/health/ready     # end-to-end
```

HAProxy stats: `http://<droplet-ip>:8404/stats` (restrict to your IP in production).

## Environment variables (per replica)

| Variable | Value | Notes |
|----------|-------|-------|
| `DISABLE_NOTIFICATION_SCHEDULER` | `1` on 8002–8004, `0` on 8001 | Only one scheduler |
| `INSTANCE_ID` | `api-8001` etc. | Shows in `/health/ready` |
| `USE_REDIS_RATE_LIMIT` | `1` (default) | Global rate limits via Valkey |
| `CELERY_BROKER_URL` | existing Valkey URL | Shared across all replicas |

## Capacity planning for 14k concurrent

| Layer | Recommendation |
|-------|----------------|
| HAProxy | `maxconn 25000` (configured) |
| API replicas | 4× uvicorn with `--workers 2` = 8 processes |
| Droplet | Upgrade to 8 vCPU / 16 GB RAM minimum |
| Supabase | Connection pooling via Supavisor (check pool size) |
| Valkey | Already shared — handles rate limits + Celery |

After deploy, run the Locust test against production off-peak:

```bash
LOAD_TEST_HOST=https://api.fitfo.app ./infra/load-test/scripts/run-load-test.sh -u 14000 -r 500 -t 5m
```

## Rollback

```bash
sudo systemctl stop haproxy fitfo-api@{8001,8002,8003,8004}
sudo systemctl enable --now fitfo-api   # original single instance
```
