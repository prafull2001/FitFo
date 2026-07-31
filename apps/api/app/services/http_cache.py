"""HTTP caching helpers for public read endpoints (CDN + in-process TTL)."""

from __future__ import annotations

import time
from typing import Any, Callable, Generic, TypeVar

from fastapi.responses import JSONResponse

T = TypeVar("T")

# Cache-Control profiles tuned for Cloudflare in front of api.fitfo.app.
CACHE_VERSION = "public, max-age=300, s-maxage=300, stale-while-revalidate=600"
CACHE_COMMUNITY_STATS = "public, max-age=300, s-maxage=300, stale-while-revalidate=600"
CACHE_APP_USERS = "public, max-age=300, s-maxage=300, stale-while-revalidate=600"
CACHE_COACHES = "public, max-age=120, s-maxage=120, stale-while-revalidate=300"
CACHE_CREATOR_WORKOUTS = (
    "public, max-age=300, s-maxage=300, stale-while-revalidate=600"
)
CACHE_PUBLIC_LIVE = "public, max-age=10, s-maxage=10, stale-while-revalidate=20"


def cached_json_response(
    content: Any,
    *,
    cache_control: str,
    status_code: int = 200,
) -> JSONResponse:
    return JSONResponse(
        content,
        status_code=status_code,
        headers={"Cache-Control": cache_control},
    )


class TtlCache(Generic[T]):
    """Single-value per-process TTL cache."""

    def __init__(self, ttl_sec: float) -> None:
        self.ttl_sec = ttl_sec
        self._value: T | None = None
        self._loaded_at: float = 0.0

    def get_or_load(self, loader: Callable[[], T]) -> T:
        now = time.monotonic()
        if self._value is not None and (now - self._loaded_at) < self.ttl_sec:
            return self._value
        self._value = loader()
        self._loaded_at = now
        return self._value

    def clear(self) -> None:
        self._value = None
        self._loaded_at = 0.0


class TtlCacheMap(Generic[T]):
    """Per-key per-process TTL cache.

    Bounded and self-evicting: without this, a map keyed by an unbounded id
    space (user_id, phone number) would retain one entry per distinct key ever
    seen for the process lifetime — a slow memory leak on a growing user base.
    We drop expired entries on write and cap total size with insertion-order
    (approx-LRU) eviction.
    """

    #: Backstop so a single map can't grow without bound between sweeps.
    DEFAULT_MAX_ENTRIES = 10_000

    def __init__(self, ttl_sec: float, max_entries: int | None = None) -> None:
        self.ttl_sec = ttl_sec
        self.max_entries = max_entries or self.DEFAULT_MAX_ENTRIES
        # dict preserves insertion order (py3.7+), so the first key is oldest.
        self._entries: dict[str, tuple[T, float]] = {}

    def _evict(self, now: float) -> None:
        # Drop everything past its TTL — cheap amortized sweep on each miss.
        expired = [k for k, (_, ts) in self._entries.items() if (now - ts) >= self.ttl_sec]
        for key in expired:
            self._entries.pop(key, None)
        # If still over the cap (e.g. a burst of live keys), evict oldest-first.
        while len(self._entries) > self.max_entries:
            oldest_key = next(iter(self._entries), None)
            if oldest_key is None:
                break
            self._entries.pop(oldest_key, None)

    def get_or_load(self, key: str, loader: Callable[[], T]) -> T:
        now = time.monotonic()
        cached = self._entries.get(key)
        if cached is not None and (now - cached[1]) < self.ttl_sec:
            return cached[0]
        value = loader()
        self._entries[key] = (value, now)
        self._evict(now)
        return value

    def clear(self) -> None:
        self._entries.clear()

    def invalidate(self, key: str) -> None:
        self._entries.pop(key, None)
