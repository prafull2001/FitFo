"""Nightly dedupe for coach live outreach — one join DM + one thank-you per user per night.

Uses ``notification_log`` with coach-scoped kinds bucketed by US Eastern calendar date
so crash/restart sessions the same evening never double-message attendees.
"""

from __future__ import annotations

import logging
from datetime import datetime, timezone
from typing import Any, Dict, Mapping, Optional
from zoneinfo import ZoneInfo

from app.services import subscription_state

_LOG = logging.getLogger(__name__)

_ET = ZoneInfo("America/New_York")

LIVE_JOIN_PREFIX = "coach-live-join"
THANKYOU_PREFIX = "coach-live-thankyou"


def nightly_date_et(*, now: Optional[datetime] = None) -> str:
    dt = now or datetime.now(timezone.utc)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(_ET).date().isoformat()


def live_join_kind(coach_id: str, *, night: Optional[str] = None) -> str:
    cid = str(coach_id or "").strip()
    return f"{LIVE_JOIN_PREFIX}-{cid}-{night or nightly_date_et()}"


def thankyou_kind(coach_id: str, *, night: Optional[str] = None) -> str:
    cid = str(coach_id or "").strip()
    return f"{THANKYOU_PREFIX}-{cid}-{night or nightly_date_et()}"


def has_sent(user_id: str, kind: str) -> bool:
    uid = str(user_id or "").strip()
    if not uid or not kind:
        return False
    try:
        return subscription_state.has_notification_log(
            user_id=uid,
            kind=kind,
            subscription_state_id=None,
        )
    except Exception:
        return False


def record_sent(
    user_id: str,
    kind: str,
    *,
    payload: Mapping[str, Any],
) -> None:
    uid = str(user_id or "").strip()
    if not uid or not kind:
        return
    try:
        subscription_state.insert_notification_log(
            user_id=uid,
            kind=kind,
            subscription_state_id=None,
            sent_payload=dict(payload),
            expo_response=None,
        )
    except Exception as exc:
        _LOG.debug("nightly outreach notification_log write skipped: %s", exc)


def has_live_join_tonight(user_id: str, coach_id: str, *, night: Optional[str] = None) -> bool:
    return has_sent(user_id, live_join_kind(coach_id, night=night))


def has_thankyou_tonight(user_id: str, coach_id: str, *, night: Optional[str] = None) -> bool:
    return has_sent(user_id, thankyou_kind(coach_id, night=night))


def record_live_join(
    user_id: str,
    coach_id: str,
    *,
    session_id: str,
    message_id: str,
    content: str,
    night: Optional[str] = None,
) -> None:
    record_sent(
        user_id,
        live_join_kind(coach_id, night=night),
        payload={
            "session_id": session_id,
            "message_id": message_id,
            "content_preview": content[:120],
        },
    )


def record_thankyou(
    user_id: str,
    coach_id: str,
    *,
    session_id: str,
    campaign_id: str,
    message_id: str,
    content: str,
    night: Optional[str] = None,
) -> None:
    record_sent(
        user_id,
        thankyou_kind(coach_id, night=night),
        payload={
            "session_id": session_id,
            "campaign_id": campaign_id,
            "message_id": message_id,
            "content_preview": content[:120],
        },
    )
