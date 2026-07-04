"""Ad-hoc custom push broadcasts targeted at a chosen user segment.

Unlike the fixed campaigns (winback / app-update / v2-active), this lets an
admin pick a segment, type a custom title + body, and send it.

Performance matters here: a segment can be thousands of users, and the request
is proxied through a gateway with a ~60s timeout. So:

* Preview (dry_run) only *counts* the segment — no per-user work.
* The real send fans out in the background (FastAPI BackgroundTasks) using a
  bulk token fetch + chunked Expo requests, so the HTTP response returns
  immediately and never times out.

Trigger via POST /admin/notifications/custom (dry_run=true to preview counts).
"""
from __future__ import annotations

import logging
import re
import uuid
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any, Callable, Dict, List, Mapping, Optional

from app.services import expo_push
from app.services.supabase_db import (
    list_active_paying_user_ids,
    list_churned_winback_user_ids,
    list_primary_expo_push_tokens_for_users,
    list_user_ids_with_push_tokens,
)

_LOG = logging.getLogger(__name__)

# Expo recommends <=100 messages per request.
_EXPO_BATCH = 100

# Segment key -> (human label, candidate-id resolver). Resolvers take an
# optional ``limit`` and return the user ids to target. All three resolvers
# already filter to users who have at least one registered push token.
SEGMENTS: Dict[str, tuple[str, Callable[[Optional[int]], List[str]]]] = {
    "all": (
        "All users (push enabled)",
        lambda limit: list_user_ids_with_push_tokens(limit=limit),
    ),
    "active_paying": (
        "Active & paying / recently active",
        lambda limit: list_active_paying_user_ids(limit=limit),
    ),
    "churned": (
        "Lapsed / churned (winback)",
        lambda limit: list_churned_winback_user_ids(limit=limit),
    ),
}


def list_segments() -> List[Dict[str, str]]:
    """Segment options for the admin UI dropdown."""
    return [{"key": key, "label": label} for key, (label, _) in SEGMENTS.items()]


@dataclass(frozen=True)
class CustomBroadcastResult:
    segment: str
    kind: str
    candidates: int
    sent: int
    dry_run: bool
    queued: bool


def custom_broadcast_result_to_dict(result: CustomBroadcastResult) -> Mapping[str, Any]:
    return {
        "segment": result.segment,
        "kind": result.kind,
        "candidates": result.candidates,
        "sent": result.sent,
        "dry_run": result.dry_run,
        "queued": result.queued,
    }


def validate_message(*, title: str, body: str) -> tuple[str, str]:
    """Trim and validate. Raises ValueError on empty title/body."""
    title = (title or "").strip()
    body = (body or "").strip()
    if not title or not body:
        raise ValueError("Both title and body are required.")
    return title, body


def resolve_segment(segment: str, *, limit: Optional[int] = None) -> List[str]:
    """User ids for ``segment``. Raises ValueError for unknown segments."""
    if segment not in SEGMENTS:
        raise ValueError(f"Unknown segment: {segment!r}")
    _label, resolver = SEGMENTS[segment]
    return resolver(limit)


def make_kind(*, title: str) -> str:
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d%H%M%S")
    return f"custom-{stamp}-{_slugify(title)}-{uuid.uuid4().hex[:6]}"


def run_broadcast(
    *,
    user_ids: List[str],
    title: str,
    body: str,
    deep_link: Optional[str],
    kind: str,
) -> int:
    """Fan out the push to every user. Meant to run in the background.

    Sends one notification per user (most recently updated device token).
    Returns the number of device tokens pushed. Best-effort: never raises.
    """
    token_map = list_primary_expo_push_tokens_for_users(user_ids)
    all_tokens: List[str] = []
    seen_tokens: set[str] = set()
    for uid in user_ids:
        token = token_map.get(uid)
        if not token or token in seen_tokens:
            continue
        seen_tokens.add(token)
        all_tokens.append(token)

    if not all_tokens:
        _LOG.info("custom-broadcast: kind=%s no device tokens to send", kind)
        return 0

    data: Dict[str, Any] = {"kind": kind}
    if deep_link:
        data["deepLink"] = deep_link

    sent = 0
    for offset in range(0, len(all_tokens), _EXPO_BATCH):
        chunk = all_tokens[offset : offset + _EXPO_BATCH]
        expo_push.send_push(
            expo_push_tokens=chunk,
            title=title,
            body=body,
            data=data,
            log_label=f"custom:{kind}:batch={offset // _EXPO_BATCH}",
        )
        sent += len(chunk)

    _LOG.info(
        "custom-broadcast: kind=%s recipients=%s tokens=%s done",
        kind,
        len(all_tokens),
        sent,
    )
    return sent


def _slugify(text: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")
    return slug[:24] or "msg"
