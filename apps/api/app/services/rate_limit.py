"""Tiny in-process sliding-window rate limiter.

There is no shared rate-limiting infrastructure in this service yet, and the
voice-draft endpoint is the first one that calls two paid OpenAI models per
request, so it needs a guard. This keeps per-key request timestamps in memory
and is intentionally minimal.

Scope/caveats: state is per process. With a single API instance (the current
deployment) that's exactly the user-facing limit. If this scales to multiple
workers, move the window to Redis/Valkey (already a dependency via Celery) so
the limit is global — the call sites won't change.
"""

from __future__ import annotations

import threading
import time
from collections import defaultdict, deque
from typing import Deque, Dict


class RateLimiter:
    def __init__(self) -> None:
        self._hits: Dict[str, Deque[float]] = defaultdict(deque)
        self._lock = threading.Lock()

    def check(self, key: str, *, limit: int, window_seconds: float, now: float | None = None) -> bool:
        """Record a hit for ``key`` and return True if it is within the limit.

        Returns False when the caller has already made ``limit`` requests inside
        the trailing ``window_seconds`` (the rejected hit is not recorded).
        """
        current = time.monotonic() if now is None else now
        cutoff = current - window_seconds
        with self._lock:
            bucket = self._hits[key]
            while bucket and bucket[0] < cutoff:
                bucket.popleft()
            if len(bucket) >= limit:
                return False
            bucket.append(current)
            return True

    def reset(self, key: str | None = None) -> None:
        with self._lock:
            if key is None:
                self._hits.clear()
            else:
                self._hits.pop(key, None)


# Shared instance for the voice-draft endpoint.
voice_draft_limiter = RateLimiter()

# Nutrition photo/voice logging endpoints (each calls a paid OpenAI model).
nutrition_media_limiter = RateLimiter()

# Coach-inbox AI reply suggestions (one paid OpenAI call per draft).
coach_suggest_reply_limiter = RateLimiter()

# Public find-account recovery lookups (anti-enumeration / scrape).
find_account_limiter = RateLimiter()

# Audience live-chat posts (1 message / 10s per viewer).
live_chat_limiter = RateLimiter()
