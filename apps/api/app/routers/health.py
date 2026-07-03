"""Health and readiness probes for HAProxy / orchestrators."""

from __future__ import annotations

import os
import time
from typing import Any

from fastapi import APIRouter, Response

router = APIRouter(tags=["health"])


def _check_redis() -> tuple[bool, str]:
    broker = (os.environ.get("CELERY_BROKER_URL") or "").strip()
    if not broker:
        return True, "skipped"
    try:
        from redis import Redis
        from urllib.parse import urlparse

        parsed = urlparse(broker)
        db = int(parsed.path.lstrip("/") or 0) if parsed.path and parsed.path != "/" else 0
        kwargs: dict = {
            "host": parsed.hostname or "localhost",
            "port": parsed.port or 6379,
            "db": db,
            "socket_connect_timeout": 2,
            "socket_timeout": 2,
        }
        if parsed.password:
            kwargs["password"] = parsed.password
        if parsed.scheme == "rediss":
            kwargs["ssl"] = True
            kwargs["ssl_cert_reqs"] = None

        client = Redis(**kwargs)
        if client.ping():
            return True, "ok"
        return False, "ping failed"
    except Exception as exc:
        return False, str(exc)


def _check_supabase() -> tuple[bool, str]:
    url = (os.environ.get("SUPABASE_URL") or "").strip()
    key = (os.environ.get("SUPABASE_SERVICE_ROLE_KEY") or "").strip()
    if not url or not key:
        return False, "missing credentials"
    try:
        import httpx

        started = time.monotonic()
        resp = httpx.get(
            f"{url.rstrip('/')}/rest/v1/",
            headers={"apikey": key, "Authorization": f"Bearer {key}"},
            timeout=3.0,
        )
        elapsed_ms = int((time.monotonic() - started) * 1000)
        if resp.status_code < 500:
            return True, f"ok ({elapsed_ms}ms)"
        return False, f"HTTP {resp.status_code}"
    except Exception as exc:
        return False, str(exc)


@router.get("/health")
def health_liveness() -> dict[str, str]:
    """Fast liveness probe — always returns 200 if the process is up."""
    return {"status": "ok"}


@router.get("/health/ready")
def health_readiness(response: Response) -> dict[str, Any]:
    """Readiness probe — HAProxy uses this to drain unhealthy backends."""
    checks: dict[str, Any] = {
        "instance": (os.environ.get("INSTANCE_ID") or "unknown"),
    }

    db_ok, db_msg = _check_supabase()
    checks["database"] = {"ok": db_ok, "detail": db_msg}

    redis_ok, redis_msg = _check_redis()
    checks["redis"] = {"ok": redis_ok, "detail": redis_msg}

    ready = db_ok and redis_ok
    checks["status"] = "ready" if ready else "degraded"
    if not ready:
        response.status_code = 503
    return checks
