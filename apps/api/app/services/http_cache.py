"""HTTP caching helpers for public read endpoints (CDN + in-process TTL)."""

from __future__ import annotations

import time
from typing import Any, Callable, Generic, TypeVar

from fastapi.responses import JSONResponse

T = TypeVar("T")

# Cache-Control profiles tuned for Cloudflare in front of api.fitfo.app.
CACHE_VERSION = "public, max-age=300, s-maxage=300, stale-while-revalidate=600"
CACHE_COMMUNITY_STATS = "public, max-age=300, s-maxage=300, stale-while-revalidate=600"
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
    """Per-key per-process TTL cache."""

    def __init__(self, ttl_sec: float) -> None:
        self.ttl_sec = ttl_sec
        self._entries: dict[str, tuple[T, float]] = {}

    def get_or_load(self, key: str, loader: Callable[[], T]) -> T:
        now = time.monotonic()
        cached = self._entries.get(key)
        if cached is not None and (now - cached[1]) < self.ttl_sec:
            return cached[0]
        value = loader()
        self._entries[key] = (value, now)
        return value

    def clear(self) -> None:
        self._entries.clear()

    def invalidate(self, key: str) -> None:
        self._entries.pop(key, None)
