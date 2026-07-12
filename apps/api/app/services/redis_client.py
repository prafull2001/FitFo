"""Shared Redis/Valkey client built from ``CELERY_BROKER_URL``.

The service already runs Redis as the Celery broker; this reuses that same
instance as a small key-value store so state (email OTP codes, OTP rate-limit
counters) is shared across the 4 API workers instead of living per-process.

Keys are namespaced by the caller (``email_otp:``, ``otp:rl:`` …) so they never
collide with Celery's own keys. Connection settings mirror
``routers/health.py::_check_redis`` so both agree on how the broker URL parses.
"""

from __future__ import annotations

import os
from functools import lru_cache
from typing import Any, Optional
from urllib.parse import urlparse


class RedisNotConfiguredError(RuntimeError):
    """Raised when ``CELERY_BROKER_URL`` is unset — no shared store available."""


def _broker_url() -> str:
    url = (os.environ.get("CELERY_BROKER_URL") or "").strip()
    if not url:
        raise RedisNotConfiguredError(
            "CELERY_BROKER_URL is not configured; shared Redis store unavailable."
        )
    return url


def redis_configured() -> bool:
    return bool((os.environ.get("CELERY_BROKER_URL") or "").strip())


@lru_cache(maxsize=4)
def _client_for(url: str, *, decode_responses: bool) -> Any:
    from redis import Redis

    parsed = urlparse(url)
    db = int(parsed.path.lstrip("/") or 0) if parsed.path and parsed.path != "/" else 0
    kwargs: dict[str, Any] = {
        "host": parsed.hostname or "localhost",
        "port": parsed.port or 6379,
        "db": db,
        "socket_connect_timeout": 2,
        "socket_timeout": 2,
        "decode_responses": decode_responses,
    }
    if parsed.password:
        kwargs["password"] = parsed.password
    if parsed.username:
        kwargs["username"] = parsed.username
    if parsed.scheme == "rediss":
        kwargs["ssl"] = True
        kwargs["ssl_cert_reqs"] = None
    return Redis(**kwargs)


def get_client(*, decode_responses: bool = True) -> Any:
    """Return a process-cached Redis client. Raises if the broker is unset.

    ``decode_responses=True`` (the default) returns ``str`` values, which is what
    the OTP store and rate-limit counters want.
    """
    return _client_for(_broker_url(), decode_responses=decode_responses)


def try_get_client(*, decode_responses: bool = True) -> Optional[Any]:
    """Like :func:`get_client` but returns ``None`` instead of raising when the
    broker is not configured. Callers that can degrade gracefully use this."""
    if not redis_configured():
        return None
    return _client_for(_broker_url(), decode_responses=decode_responses)
