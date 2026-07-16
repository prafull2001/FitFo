"""Batched API telemetry for the public status-page health score."""

from __future__ import annotations

import logging
import threading
import time
from collections import defaultdict
from datetime import datetime, timezone
from typing import Dict

from app.services.supabase_db import get_supabase

_LOG = logging.getLogger(__name__)
_FLUSH_INTERVAL_SECONDS = 30.0
_LOCK = threading.Lock()
_PENDING: Dict[str, Dict[str, int]] = defaultdict(
    lambda: {"api_requests": 0, "api_server_errors": 0, "successful_logins": 0}
)
_last_flush = time.monotonic()
_flush_in_progress = False

_LOGIN_PATHS = {
    "/auth/verify-otp",
    "/auth/verify-email-otp",
    "/auth/apple",
    "/auth/google",
    "/auth/email/login",
    "/auth/password/login",
}
_IGNORED_PATHS = {"/health", "/status/public", "/docs", "/openapi.json"}


def _hour_key() -> str:
    return datetime.now(timezone.utc).replace(minute=0, second=0, microsecond=0).isoformat()


def classify_successful_login(path: str, method: str, status_code: int) -> bool:
    return method.upper() == "POST" and path in _LOGIN_PATHS and 200 <= status_code < 300


def observe_api_response(*, path: str, method: str, status_code: int) -> None:
    """Record a response locally and occasionally flush one aggregate DB update."""
    if method.upper() == "OPTIONS" or path in _IGNORED_PATHS:
        return

    global _last_flush, _flush_in_progress
    should_flush = False
    with _LOCK:
        bucket = _PENDING[_hour_key()]
        bucket["api_requests"] += 1
        if status_code >= 500:
            bucket["api_server_errors"] += 1
        if classify_successful_login(path, method, status_code):
            bucket["successful_logins"] += 1
        if (
            not _flush_in_progress
            and time.monotonic() - _last_flush >= _FLUSH_INTERVAL_SECONDS
        ):
            _flush_in_progress = True
            _last_flush = time.monotonic()
            should_flush = True

    if should_flush:
        threading.Thread(target=_flush_pending, name="health-metrics", daemon=True).start()


def _flush_pending() -> None:
    global _flush_in_progress
    with _LOCK:
        snapshot = {hour: values.copy() for hour, values in _PENDING.items()}
        _PENDING.clear()

    failed: Dict[str, Dict[str, int]] = {}
    for hour, values in snapshot.items():
        try:
            get_supabase().rpc(
                "increment_system_health_hour",
                {
                    "p_hour_start": hour,
                    "p_api_requests": values["api_requests"],
                    "p_api_server_errors": values["api_server_errors"],
                    "p_successful_logins": values["successful_logins"],
                },
            ).execute()
        except Exception:
            failed[hour] = values
            _LOG.warning("Could not flush system health metrics", exc_info=True)

    with _LOCK:
        for hour, values in failed.items():
            bucket = _PENDING[hour]
            for key, value in values.items():
                bucket[key] += value
        _flush_in_progress = False
