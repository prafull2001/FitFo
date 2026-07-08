"""Server-to-server auth: X-API-Key + in-memory sliding-window rate limit.

HMAC request signing is explicitly deferred to Phase 2 (see plan). v1 auth is
a static API key compared in constant time, which is sufficient because
FitFo runs this service inside their own VPC and terminates TLS in front of
it — the key is a shared secret between their backend and this container,
not a public-internet credential.
"""

import hmac
import logging
import threading
import time
from collections import defaultdict

from fastapi import HTTPException, Security
from fastapi.security import APIKeyHeader

from app.config import FITFO_PLANNER_API_KEYS, RATE_LIMIT_RPM

logger = logging.getLogger(__name__)

_api_key_header = APIKeyHeader(name="X-API-Key", auto_error=False)

_WINDOW_SECONDS = 60.0
_lock = threading.Lock()
_hits: dict = defaultdict(list)


def _rate_limit_key(api_key: str) -> str:
    return f"apikey:{api_key[:8]}"


def _check_rate_limit(identity: str) -> None:
    if RATE_LIMIT_RPM <= 0:
        return
    now = time.monotonic()
    cutoff = now - _WINDOW_SECONDS
    with _lock:
        bucket = [t for t in _hits[identity] if t > cutoff]
        if len(bucket) >= RATE_LIMIT_RPM:
            _hits[identity] = bucket
            raise HTTPException(
                status_code=429,
                detail=f"Rate limit exceeded ({RATE_LIMIT_RPM} req/min). Try again shortly.",
            )
        bucket.append(now)
        _hits[identity] = bucket


def _matches_any(candidate: str, keys: frozenset) -> bool:
    """Constant-time compare against every configured key (no early exit on the key list)."""
    return any(hmac.compare_digest(candidate, key) for key in keys)


async def require_api_key(api_key: str = Security(_api_key_header)) -> str:
    """FastAPI dependency: validate X-API-Key and apply per-key rate limiting."""
    if not FITFO_PLANNER_API_KEYS:
        # Misconfiguration, not "dev mode" — this service should never run
        # without an API key configured since it's reachable inside FitFo's VPC.
        logger.error("FITFO_PLANNER_API_KEYS is not configured; refusing all requests")
        raise HTTPException(status_code=503, detail="Service misconfigured: no API keys set")

    if not api_key or not _matches_any(api_key, FITFO_PLANNER_API_KEYS):
        raise HTTPException(status_code=401, detail="Invalid or missing X-API-Key")

    identity = _rate_limit_key(api_key)
    _check_rate_limit(identity)
    return identity
