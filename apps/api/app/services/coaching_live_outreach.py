"""During-live outreach DMs — welcome + discount while a session is still live.

Enabled per session via env ``LIVE_OUTREACH_SESSION_IDS`` (comma-separated UUIDs).
Defaults to Jesse's July 18 launch session when unset.

When a configured session goes live, a background poller waits
``LIVE_OUTREACH_DELAY_SECONDS`` (default 60) then sends DMs to everyone who has
joined, and keeps polling every ``LIVE_OUTREACH_POLL_SECONDS`` until the session
ends. Individual joins also enqueue a send once the go-live + delay window has
passed (so late joiners don't wait for the next poll tick).

Idempotent via ``notification_log`` — safe across API replicas and retries.
"""

from __future__ import annotations

import logging
import os
import time
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Set

from app.services.background_tasks import submit_background
from app.services.coaching_db import get_coaching_supabase
from app.services import subscription_state

_LOG = logging.getLogger(__name__)

DEFAULT_DELAY_SECONDS = 60
DEFAULT_POLL_SECONDS = 60
DEFAULT_DISCOUNT_CODE = "COACHING20"
JESSE_LAUNCH_SESSION_ID = "7df08aec-82eb-48c0-8124-27f822b45be1"
JESSE_COACH_ID = "3ef00ea6-a318-4c0c-a5a1-1cbc3e91dac0"

LIVE_JOIN_MESSAGE = (
    "Yo {name}, glad you made it on the live. If you're thinking about joining "
    "the community, here's 20% off your first month while we're on: "
    "https://fitfo.app/jesse?discount={code}"
)


def _env(*names: str) -> Optional[str]:
    for name in names:
        val = os.getenv(name)
        if val:
            return val.strip()
    return None


def configured_session_ids() -> Set[str]:
    raw = _env("LIVE_OUTREACH_SESSION_IDS") or ""
    ids = {part.strip() for part in raw.split(",") if part.strip()}
    if not ids:
        ids.add(JESSE_LAUNCH_SESSION_ID)
    return ids


def is_outreach_enabled_for_session(session_id: str) -> bool:
    """True when this session should get during-live DMs."""
    sid = str(session_id or "").strip()
    if not sid:
        return False
    if sid in configured_session_ids():
        return True
    if (_env("LIVE_OUTREACH_DISABLE_JESSE_AUTO") or "").lower() in ("1", "true", "yes"):
        return False
    session = _get_session(sid)
    if not session:
        return False
    if str(session.get("coach_id")) != JESSE_COACH_ID:
        return False
    if not bool(session.get("is_public")):
        return False
    return str(session.get("status") or "").lower() == "live"


def delay_seconds() -> int:
    raw = _env("LIVE_OUTREACH_DELAY_SECONDS")
    if not raw:
        return DEFAULT_DELAY_SECONDS
    try:
        return max(0, int(raw))
    except ValueError:
        return DEFAULT_DELAY_SECONDS


def poll_seconds() -> int:
    raw = _env("LIVE_OUTREACH_POLL_SECONDS")
    if not raw:
        return DEFAULT_POLL_SECONDS
    try:
        return max(15, int(raw))
    except ValueError:
        return DEFAULT_POLL_SECONDS


def discount_code() -> str:
    return (_env("LIVE_OUTREACH_DISCOUNT_CODE") or DEFAULT_DISCOUNT_CODE).upper()


def discount_url(*, handle: str = "jesse", code: Optional[str] = None) -> str:
    from app.services import coaching_promo

    return coaching_promo.discount_link_url(handle=handle, code=code or discount_code())


def _notification_kind(session_id: str) -> str:
    return f"live-outreach-{session_id}"


def _parse_dt(raw: Any) -> Optional[datetime]:
    if not raw:
        return None
    try:
        dt = datetime.fromisoformat(str(raw).replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt
    except ValueError:
        return None


def _seconds_until_live_outreach_window(session_id: str) -> int:
    """Seconds until ``started_at + delay``; 0 once that window has opened."""
    session = _get_session(session_id)
    if not session:
        return delay_seconds()
    started = _parse_dt(session.get("started_at"))
    if not started:
        return delay_seconds()
    opens_at = started.timestamp() + delay_seconds()
    remaining = opens_at - datetime.now(timezone.utc).timestamp()
    return max(0, int(remaining))


def _first_name(full_name: Optional[str]) -> str:
    first = (full_name or "").strip().split()[0] if (full_name or "").strip() else ""
    return first or "bro"


def render_message(*, full_name: Optional[str] = None, code: Optional[str] = None) -> str:
    name = _first_name(full_name)
    promo = code or discount_code()
    out = LIVE_JOIN_MESSAGE.replace("{name}", name).replace("{code}", promo)
    return out


def maybe_enqueue_session_live_poll(session_id: str) -> None:
    """Start the during-live poller once a configured session goes live."""
    sid = str(session_id or "").strip()
    if not sid or not is_outreach_enabled_for_session(sid):
        return
    _ensure_jesse_followup_config(sid)
    submit_background(_live_poll_worker, sid)


def _ensure_jesse_followup_config(session_id: str) -> None:
    """Mirror Jesse launch follow-up config onto whichever session actually goes live."""
    session = _get_session(session_id)
    if not session or str(session.get("coach_id")) != JESSE_COACH_ID:
        return
    try:
        from app.services import webinar_followup

        if webinar_followup.get_config(session_id):
            return
        template = webinar_followup.get_config(JESSE_LAUNCH_SESSION_ID)
        offers = webinar_followup.list_active_offers(JESSE_COACH_ID)
        offer_id = (template or {}).get("coaching_offer_id") or (
            str(offers[0]["id"]) if offers else None
        )
        if not offer_id:
            return
        copy = (template or {}).get("message_copy") or webinar_followup.default_message_copy()
        no_show = (template or {}).get("no_show_message_copy") or webinar_followup.default_no_show_message_copy()
        webinar_followup.upsert_config(
            JESSE_COACH_ID,
            session_id,
            enabled=True,
            coaching_offer_id=str(offer_id),
            message_copy=str(copy),
            no_show_message_copy=str(no_show),
        )
    except Exception:
        _LOG.debug("jesse followup config mirror skipped session=%s", session_id, exc_info=True)


def maybe_enqueue_join_outreach(session_id: str, profile_id: str, *, role: str) -> None:
    """Schedule a during-live DM once the go-live + delay window has opened."""
    if role != "audience":
        return
    sid = str(session_id or "").strip()
    uid = str(profile_id or "").strip()
    if not sid or not uid or not is_outreach_enabled_for_session(sid):
        return
    wait = _seconds_until_live_outreach_window(sid)
    submit_background(_delayed_send_worker, sid, uid, wait)


def _delayed_send_worker(session_id: str, profile_id: str, delay: int) -> None:
    if delay > 0:
        time.sleep(delay)
    try:
        send_live_outreach(session_id, profile_id)
    except Exception:
        _LOG.exception("live outreach delayed send failed session=%s user=%s", session_id, profile_id)


def _live_poll_worker(session_id: str) -> None:
    """Wait for the post-go-live window, then poll until the session ends."""
    sid = str(session_id or "").strip()
    if not sid:
        return

    initial_wait = _seconds_until_live_outreach_window(sid)
    if initial_wait > 0:
        _LOG.info("live outreach poll waiting %ss for session=%s", initial_wait, sid)
        time.sleep(initial_wait)

    interval = poll_seconds()
    _LOG.info("live outreach poll started session=%s interval=%ss", sid, interval)

    while True:
        session = _get_session(sid)
        if not session:
            return
        status = str(session.get("status") or "").lower()
        if status != "live":
            if status in ("ended", "cancelled"):
                return
            time.sleep(min(interval, 15))
            continue
        try:
            result = send_batch_for_session(sid)
            if result.get("sent"):
                _LOG.info(
                    "live outreach poll session=%s sent=%s eligible=%s",
                    sid,
                    result.get("sent"),
                    result.get("eligible_profiles"),
                )
        except Exception:
            _LOG.exception("live outreach poll batch failed session=%s", sid)

        if status == "ended":
            try:
                send_batch_for_session(sid)
            except Exception:
                _LOG.exception("live outreach final batch failed session=%s", sid)
            _LOG.info("live outreach poll finished session=%s", sid)
            return

        time.sleep(interval)


def _get_session(session_id: str) -> Optional[Dict[str, Any]]:
    rows = (
        get_coaching_supabase()
        .table("coaching_live_sessions")
        .select("id, coach_id, status, started_at, title")
        .eq("id", session_id)
        .limit(1)
        .execute()
        .data
        or []
    )
    return rows[0] if rows else None


def _ensure_lead_client(coach_id: str, profile_id: str) -> Optional[str]:
    from app.services.webinar_followup import _ensure_lead_client as ensure

    return ensure(coach_id, profile_id)


def _already_sent(session_id: str, profile_id: str) -> bool:
    kind = _notification_kind(session_id)
    try:
        return subscription_state.has_notification_log(
            user_id=profile_id,
            kind=kind,
            subscription_state_id=None,
        )
    except Exception:
        return False


def _record_sent(session_id: str, profile_id: str, *, message_id: str, content: str) -> None:
    kind = _notification_kind(session_id)
    try:
        subscription_state.insert_notification_log(
            user_id=profile_id,
            kind=kind,
            subscription_state_id=None,
            sent_payload={
                "session_id": session_id,
                "message_id": message_id,
                "content_preview": content[:120],
            },
            expo_response=None,
        )
    except Exception as exc:
        _LOG.debug("live outreach notification_log write skipped: %s", exc)


def send_live_outreach(session_id: str, profile_id: str) -> bool:
    """Send one during-live DM. Returns True if sent (or already sent)."""
    sid = str(session_id or "").strip()
    uid = str(profile_id or "").strip()
    if not sid or not uid:
        return False
    if _already_sent(sid, uid):
        return True

    session = _get_session(sid)
    if not session:
        return False
    if str(session.get("status") or "").lower() != "live":
        return False
    coach_id = str(session.get("coach_id") or "")
    if not coach_id:
        return False

    from app.services import coaching_chat_store, coaching_client_chat, supabase_db

    client_id = _ensure_lead_client(coach_id, uid)
    if not client_id:
        return False

    profile = supabase_db.get_profile_by_id(uid) or {}
    content = render_message(full_name=profile.get("full_name") or profile.get("username"))

    coaching_client_chat.get_or_create_direct_room(coach_id, client_id)
    message = coaching_chat_store.insert_message(
        coach_id=coach_id,
        kind="direct",
        client_id=client_id,
        sender_is_coach=True,
        content=content,
        metadata={
            "type": "live_outreach",
            "live_session_id": sid,
            "discount_code": discount_code(),
        },
    )
    message_id = str(message.get("id") or "")

    try:
        from app.services import coaching_chat_notifications
        from app.services.webinar_followup import _coach_display_name

        coaching_chat_notifications.notify_new_chat_message(
            coach_id=coach_id,
            chat_kind="direct",
            author_name=_coach_display_name(coach_id),
            content=content,
            message_id=message_id or None,
            sender_is_coach=True,
            client_id=client_id,
        )
    except Exception:
        _LOG.debug("live outreach push skipped", exc_info=True)

    _record_sent(sid, uid, message_id=message_id, content=content)
    _LOG.info("live outreach sent session=%s user=%s message=%s", sid, uid, message_id)
    return True


def _audience_profile_ids(session_id: str) -> List[str]:
    rows = (
        get_coaching_supabase()
        .table("coaching_live_attendees")
        .select("user_id, guest_id, role, joined_at")
        .eq("session_id", session_id)
        .execute()
        .data
        or []
    )
    out: List[str] = []
    seen: Set[str] = set()
    for row in rows:
        if str(row.get("role") or "") != "audience":
            continue
        if row.get("guest_id"):
            continue
        uid = str(row.get("user_id") or "").strip()
        if uid and uid not in seen:
            seen.add(uid)
            out.append(uid)
    return out


def send_batch_for_session(
    session_id: str,
    *,
    min_joined_seconds: int = 0,
) -> Dict[str, Any]:
    """Send during-live DMs to all audience members who joined ≥ ``min_joined_seconds`` ago."""
    sid = str(session_id or "").strip()
    session = _get_session(sid)
    if not session:
        raise LookupError("session_not_found")

    now = datetime.now(timezone.utc)
    rows = (
        get_coaching_supabase()
        .table("coaching_live_attendees")
        .select("user_id, guest_id, role, joined_at")
        .eq("session_id", sid)
        .eq("role", "audience")
        .execute()
        .data
        or []
    )

    sent = 0
    skipped = 0
    for row in rows:
        if row.get("guest_id"):
            skipped += 1
            continue
        uid = str(row.get("user_id") or "").strip()
        if not uid:
            skipped += 1
            continue
        if min_joined_seconds > 0:
            joined = _parse_dt(row.get("joined_at"))
            if joined and (now - joined).total_seconds() < min_joined_seconds:
                skipped += 1
                continue
        if send_live_outreach(sid, uid):
            sent += 1

    return {
        "session_id": sid,
        "sent": sent,
        "skipped": skipped,
        "eligible_profiles": len(_audience_profile_ids(sid)),
    }
