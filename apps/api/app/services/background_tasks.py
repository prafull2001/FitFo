"""Bounded background-task executor for fire-and-forget work.

Several request paths (livestream joins, coaching funnel/nurture/plan delivery)
kick off short blocking Supabase calls without making the caller wait. Doing
that with a raw ``threading.Thread(...).start()`` per request means a burst
(e.g. a thundering-herd join on a popular livestream) spawns one unbounded OS
thread — plus its Supabase socket — per request, risking thread/FD/socket
exhaustion and memory blowup.

Routing those through a single process-wide ``ThreadPoolExecutor`` caps the
number of concurrent worker threads/sockets; excess work queues cheaply instead
of each spawning its own thread.
"""

from __future__ import annotations

import logging
import os
from concurrent.futures import ThreadPoolExecutor
from typing import Any, Callable

logger = logging.getLogger(__name__)

# Keep this modest — these tasks are short blocking Supabase writes, not CPU work.
_MAX_WORKERS = int(os.getenv("BACKGROUND_TASK_WORKERS", "8"))

_executor = ThreadPoolExecutor(
    max_workers=_MAX_WORKERS,
    thread_name_prefix="bg-task",
)


def _run_guarded(fn: Callable[..., Any], args: tuple, kwargs: dict) -> None:
    try:
        fn(*args, **kwargs)
    except Exception:
        # Fire-and-forget work must never surface — it already ran off the
        # request path. Log so failures are still observable.
        logger.exception("background task %s failed", getattr(fn, "__name__", fn))


def submit_background(fn: Callable[..., Any], /, *args: Any, **kwargs: Any) -> None:
    """Schedule ``fn(*args, **kwargs)`` on the shared bounded pool.

    Drop-in replacement for ``threading.Thread(target=fn, ...).start()`` when the
    caller does not need the result. Never raises to the caller.
    """
    try:
        _executor.submit(_run_guarded, fn, args, kwargs)
    except RuntimeError:
        # Pool shut down (interpreter teardown) — run inline as a last resort.
        _run_guarded(fn, args, kwargs)
