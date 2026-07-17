"""Push funnel after a user's first coaching livestream view.

1. First audience join → thank-you push with COACHING20 (20% off first month).
2. Opened that push but still no Pro ~2 days later → COACHING1W follow-up ($1 week).

Sends are idempotent via notification_log (subscription_state_id=NULL).
Opens are tracked in notification_open_events (mobile reports taps).
"""

from __future__ import annotations

import logging
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Mapping, Optional

from app.services.background_tasks import submit_background
from app.services import expo_push, fitfo_pro_access, notification_events, subscription_state
from app.services.coaching_db import get_coaching_supabase
from app.services.push_send_window import is_local_daytime
from app.services.supabase_db import get_profile_by_id, list_expo_push_tokens_for_user_delivery, get_profile_timezone

_LOG = logging.getLogger(__name__)

DEEP_LINK_SUBSCRIBE = "fitfo://subscribe"
COACHING20_PROMO_CODE = "COACHING20"
COACHING1W_PROMO_CODE = "COACHING1W"

COACHING_FIRST_STREAM_KIND = "coaching-first-stream-coaching20"
COACHING_ONE_WEEK_KIND = "coaching-stream-1week-offer"

FOLLOWUP_MIN_HOURS = 46.0
FOLLOWUP_MAX_HOURS = 50.0


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


def is_first_audience_stream(user_id: str) -> bool:
    """True when ``user_id`` has never joined a live as audience before."""
    uid = str(user_id or "").strip()
    if not uid:
        return False
    try:
        rows = (
            get_coaching_supabase()
            .table("coaching_live_attendees")
            .select("id")
            .eq("user_id", uid)
            .eq("role", "audience")
            .limit(1)
            .execute()
            .data
            or []
        )
    except Exception as exc:
        _LOG.warning("coaching_stream_funnel: audience lookup failed user=%s: %s", uid, exc)
        return False
    return not rows


def _user_has_pro_or_trial(user_id: str) -> bool:
    if subscription_state.user_has_active_pro(user_id):
        return True
    profile = get_profile_by_id(user_id)
    if not profile:
        return False
    if fitfo_pro_access.profile_has_active_creator_code_trial(profile):
        return True
    if fitfo_pro_access.profile_has_active_coaching_entitlement(profile):
        return True
    return False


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
            "coaching_stream_funnel: notification_log unavailable (sends won't be deduped): %s",
            exc,
        )
        return False


def _already_sent(*, user_id: str, kind: str) -> bool:
    try:
        return subscription_state.has_notification_log(
            user_id=user_id,
            kind=kind,
            subscription_state_id=None,
        )
    except Exception:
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
            sent_payload=dict(sent_payload),
            expo_response=expo_response,
        )
    except Exception as exc:
        _LOG.warning(
            "coaching_stream_funnel: failed to write notification_log user=%s kind=%s: %s",
            user_id,
            kind,
            exc,
        )


def _send_offer_push(
    *,
    user_id: str,
    kind: str,
    title: str,
    body: str,
    promo_code: str,
) -> bool:
    if _user_has_pro_or_trial(user_id):
        return False
    if _already_sent(user_id=user_id, kind=kind):
        return False

    now = _utc_now()
    profile_tz = get_profile_timezone(user_id)
    if not is_local_daytime(moment=now, timezone_name=profile_tz):
        return False

    tokens = list_expo_push_tokens_for_user_delivery(user_id)
    data: Dict[str, Any] = {
        "kind": kind,
        "deepLink": DEEP_LINK_SUBSCRIBE,
        "promoCode": promo_code,
    }
    if not tokens:
        _record_send(
            user_id=user_id,
            kind=kind,
            sent_payload={"skipped": "no_push_tokens", "promoCode": promo_code},
            expo_response=None,
        )
        return False

    expo_response = expo_push.send_push(
        expo_push_tokens=tokens,
        title=title,
        body=body,
        data=data,
        log_label=f"coaching-stream:{kind}:user_id={user_id}",
    )
    _record_send(
        user_id=user_id,
        kind=kind,
        sent_payload={"title": title, "body": body, "data": data},
        expo_response=expo_response,
    )
    return True


def send_first_stream_offer(user_id: str) -> bool:
    """Send the COACHING20 push after a user's first livestream view."""
    uid = str(user_id or "").strip()
    if not uid:
        return False
    return _send_offer_push(
        user_id=uid,
        kind=COACHING_FIRST_STREAM_KIND,
        title="Thanks for joining your first stream",
        body=f"Here's 20% off your first month — code {COACHING20_PROMO_CODE}.",
        promo_code=COACHING20_PROMO_CODE,
    )


def enqueue_first_stream_offer(user_id: str) -> None:
    """Fire-and-forget first-stream offer — keeps live join latency low."""
    uid = str(user_id or "").strip()
    if not uid:
        return
    # Bounded pool rather than a raw thread per join — the join path can burst.
    submit_background(send_first_stream_offer, uid)


def _followup_window(now: datetime) -> tuple[datetime, datetime]:
    start = now - timedelta(hours=FOLLOWUP_MAX_HOURS)
    end = now - timedelta(hours=FOLLOWUP_MIN_HOURS)
    return start, end


def fire_coaching_stream_followups(*, now: Optional[datetime] = None) -> int:
    """Send COACHING1W to users who opened COACHING20 ~2 days ago without buying."""
    moment = now or _utc_now()
    opened_after, opened_before = _followup_window(moment)
    candidates = notification_events.list_user_ids_opened_between(
        kind=COACHING_FIRST_STREAM_KIND,
        opened_after=opened_after,
        opened_before=opened_before,
    )
    sent = 0
    for user_id in candidates:
        if _user_has_pro_or_trial(user_id):
            continue
        if _send_offer_push(
            user_id=user_id,
            kind=COACHING_ONE_WEEK_KIND,
            title="Still thinking it over?",
            body=f"Try your first week for $1 — code {COACHING1W_PROMO_CODE}.",
            promo_code=COACHING1W_PROMO_CODE,
        ):
            sent += 1
    if sent:
        _LOG.info(
            "coaching_stream_funnel follow-up: candidates=%s sent=%s window=%s..%s",
            len(candidates),
            sent,
            opened_after.isoformat(),
            opened_before.isoformat(),
        )
    return sent
