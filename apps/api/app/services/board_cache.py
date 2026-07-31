"""TTL + stale-while-revalidate cache for admin data-board sections.

Every board section recomputes a large SQL function (plus, for the daily
ledger, a live RevenueCat Charts fetch) at request time — correct, but slow,
and the all-time window makes it slower still. This cache makes the board
feel instant without giving up freshness guarantees the UI can't see:

* fresh (< FRESH_SECONDS): serve from cache.
* stale (< SERVE_STALE_SECONDS): serve the stale copy IMMEDIATELY and kick a
  background recompute, so the next request is fresh. The served payload is
  labeled (``cache_stale`` / ``cache_age_seconds``) and keeps its original
  ``generated_at``, so the UI always states what moment it describes.
* older than SERVE_STALE_SECONDS, cache miss, or ``refresh=1``: compute
  inline.

Only payloads with ``available: True`` are stored for the normal TTL — a
missing migration must retry on the next request, not stick.

Exception: statement-timeout / circuit-open failures are negative-cached so
the admin board and warm sweep cannot re-hammer Postgres every request.
Negative entries never trigger background refresh.
"""

from __future__ import annotations

import logging
import threading
import time
from typing import Any, Callable, Dict, Hashable, Tuple

from app.services.board_rpc import is_timeout_error

_LOG = logging.getLogger(__name__)

FRESH_SECONDS = 180
SERVE_STALE_SECONDS = 3600
# Keep timeout failures out of the hot path long enough for the DB to recover.
NEGATIVE_CACHE_SECONDS = 900

_cache: Dict[Hashable, Tuple[float, Dict[str, Any]]] = {}
_lock = threading.Lock()
_inflight: set[Hashable] = set()


def _timeout_blob(payload: Dict[str, Any]) -> str:
    return " ".join(
        str(payload.get(k) or "")
        for k in (
            "unavailable_reason",
            "degraded_reason",
            "cache_negative_reason",
            "rpc_error",
        )
    )


def _is_negative(payload: Dict[str, Any]) -> bool:
    if payload.get("cache_negative"):
        return True
    if payload.get("available"):
        return False
    return is_timeout_error(_timeout_blob(payload))


def _is_cacheable(payload: Any) -> bool:
    if not isinstance(payload, dict):
        return False
    if payload.get("available"):
        return True
    return _is_negative(payload)


def _store(key: Hashable, payload: Any) -> None:
    if not _is_cacheable(payload):
        return
    stored = payload
    if isinstance(payload, dict) and _is_negative(payload) and not payload.get("cache_negative"):
        stored = {**payload, "cache_negative": True}
    with _lock:
        _cache[key] = (time.monotonic(), stored)


def _refresh_async(key: Hashable, compute: Callable[[], Dict[str, Any]]) -> None:
    with _lock:
        if key in _inflight:
            return
        _inflight.add(key)

    def run() -> None:
        try:
            _store(key, compute())
        except Exception:  # noqa: BLE001 — background refresh must never crash
            _LOG.exception("board cache background refresh failed key=%s", key)
        finally:
            with _lock:
                _inflight.discard(key)

    threading.Thread(target=run, name="board-cache-refresh", daemon=True).start()


def render_cached(
    key: Hashable,
    compute: Callable[[], Dict[str, Any]],
    *,
    refresh: bool = False,
) -> Dict[str, Any]:
    """Serve ``compute()``'s payload through the cache policy above."""
    now = time.monotonic()
    if not refresh:
        with _lock:
            entry = _cache.get(key)
        if entry is not None:
            age = now - entry[0]
            cached = entry[1]
            if _is_negative(cached):
                if age < NEGATIVE_CACHE_SECONDS:
                    return {
                        **cached,
                        "cache_age_seconds": int(age),
                        "cache_stale": False,
                    }
            else:
                if age < FRESH_SECONDS:
                    return {
                        **cached,
                        "cache_age_seconds": int(age),
                        "cache_stale": False,
                    }
                if age < SERVE_STALE_SECONDS:
                    _refresh_async(key, compute)
                    return {
                        **cached,
                        "cache_age_seconds": int(age),
                        "cache_stale": True,
                    }

    payload = compute()
    _store(key, payload)
    if (
        isinstance(payload, dict)
        and _is_negative(payload)
        and not payload.get("cache_negative")
    ):
        payload = {**payload, "cache_negative": True}
    return payload


def warm_key(key: Hashable, compute: Callable[[], Dict[str, Any]]) -> bool:
    """Synchronously recompute ``key`` unless it is still fresh.

    Used by the scheduler's warm sweep so admins land on a hot cache. Returns
    True when a recompute actually ran. Skips keys that recently timed out.
    """
    now = time.monotonic()
    with _lock:
        entry = _cache.get(key)
    if entry is not None:
        age = now - entry[0]
        if _is_negative(entry[1]):
            if age < NEGATIVE_CACHE_SECONDS:
                return False
        elif age < FRESH_SECONDS:
            return False
    try:
        _store(key, compute())
        return True
    except Exception:  # noqa: BLE001 — warm sweeps must never crash the scheduler
        _LOG.exception("board cache warm failed key=%s", key)
        return False


def clear() -> None:
    """Test helper."""
    with _lock:
        _cache.clear()
        _inflight.clear()
