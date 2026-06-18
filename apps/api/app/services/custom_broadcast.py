"""Ad-hoc custom push broadcasts targeted at a chosen user segment.

Unlike the fixed campaigns (winback / app-update / v2-active), this lets an
admin pick a segment, type a custom title + body, and send it. Each broadcast
gets a unique ``kind`` (``custom-<timestamp>-<slug>``) so sends are recorded in
notification_log for audit without ever deduping against earlier broadcasts.

Trigger via POST /admin/notifications/custom (dry_run=true to preview counts).
"""
from __future__ import annotations

import logging
import re
import uuid
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any, Callable, Dict, List, Mapping, Optional

from app.services import expo_push, subscription_state
from app.services.supabase_db import (
    list_active_paying_user_ids,
    list_churned_winback_user_ids,
    list_expo_push_tokens_for_user,
    list_user_ids_with_push_tokens,
)

_LOG = logging.getLogger(__name__)

# Segment key -> (human label, candidate-id resolver). Resolvers take an
# optional ``limit`` and return the user ids to target.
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
    skipped_no_tokens: int
    dry_run: bool


def _slugify(text: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")
    return slug[:24] or "msg"


def _make_kind(*, title: str) -> str:
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d%H%M%S")
    return f"custom-{stamp}-{_slugify(title)}-{uuid.uuid4().hex[:6]}"


def send_custom_broadcast(
    *,
    segment: str,
    title: str,
    body: str,
    deep_link: Optional[str] = None,
    dry_run: bool = True,
    limit: Optional[int] = None,
) -> CustomBroadcastResult:
    """Send (or preview) a custom push to every user in ``segment``."""
    if segment not in SEGMENTS:
        raise ValueError(f"Unknown segment: {segment!r}")

    title = (title or "").strip()
    body = (body or "").strip()
    if not title or not body:
        raise ValueError("Both title and body are required.")

    kind = _make_kind(title=title)
    _label, resolver = SEGMENTS[segment]
    notification_log_available = _notification_log_available()

    try:
        user_ids = resolver(limit)
    except Exception as exc:
        _LOG.warning("custom_broadcast: candidate query failed (%s): %s", segment, exc)
        return CustomBroadcastResult(
            segment=segment,
            kind=kind,
            candidates=0,
            sent=0,
            skipped_no_tokens=0,
            dry_run=dry_run,
        )

    sent = 0
    skipped_no_tokens = 0
    data: Dict[str, Any] = {"kind": kind}
    if deep_link:
        data["deepLink"] = deep_link

    for user_id in user_ids:
        tokens = list_expo_push_tokens_for_user(user_id)
        if not tokens:
            skipped_no_tokens += 1
            continue

        if dry_run:
            sent += 1
            continue

        expo_response = expo_push.send_push(
            expo_push_tokens=tokens,
            title=title,
            body=body,
            data=data,
            log_label=f"custom:{kind}:user_id={user_id}",
        )
        if notification_log_available:
            _record_send(
                user_id=user_id,
                kind=kind,
                sent_payload={"title": title, "body": body, "data": data},
                expo_response=expo_response,
            )
        sent += 1

    _LOG.info(
        "custom-broadcast: segment=%s kind=%s candidates=%s sent=%s skipped_tokens=%s dry_run=%s",
        segment,
        kind,
        len(user_ids),
        sent,
        skipped_no_tokens,
        dry_run,
    )

    return CustomBroadcastResult(
        segment=segment,
        kind=kind,
        candidates=len(user_ids),
        sent=sent,
        skipped_no_tokens=skipped_no_tokens,
        dry_run=dry_run,
    )


def custom_broadcast_result_to_dict(result: CustomBroadcastResult) -> Mapping[str, Any]:
    return {
        "segment": result.segment,
        "kind": result.kind,
        "candidates": result.candidates,
        "sent": result.sent,
        "skipped_no_tokens": result.skipped_no_tokens,
        "dry_run": result.dry_run,
    }


def _notification_log_available() -> bool:
    try:
        subscription_state.has_notification_log(
            user_id="00000000-0000-0000-0000-000000000000",
            kind="probe",
            subscription_state_id=None,
        )
        return True
    except Exception as exc:
        _LOG.warning(
            "custom_broadcast: notification_log unavailable (sends won't be logged): %s",
            exc,
        )
        return False


def _record_send(
    *,
    user_id: str,
    kind: str,
    sent_payload: Mapping[str, Any],
    expo_response: Optional[Mapping[str, Any]],
) -> None:
    try:
        subscription_state.insert_notification_log(
            user_id=user_id,
            kind=kind,
            subscription_state_id=None,
            sent_payload=sent_payload,
            expo_response=expo_response,
        )
    except Exception as exc:
        _LOG.warning(
            "custom_broadcast: failed to write notification_log user=%s: %s",
            user_id,
            exc,
        )
