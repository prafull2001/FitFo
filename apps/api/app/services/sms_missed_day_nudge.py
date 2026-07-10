"""SMS re-engagement for coaching members who skip logging workouts.

MyFitnessPal-style evening nudge: if a linked coaching client has not logged a
workout today (in their local timezone), text them to open FitFo.

Audience (all required):
  * coaching_clients.status = active
  * profile_id set (app member)
  * phone available (client or profile)
  * not SMS opted-out
  * coaching_notification_preferences.missed_day_nudge_enabled (default true)
  * coaching_notification_preferences.sms_enabled (default true)
  * has logged at least one workout ever (skip brand-new empty accounts)

Idempotency: notification_log kind ``sms-missed-workout-YYYY-MM-DD`` (local date).
Audit: coaching_sms_log outbound rows.
"""

from __future__ import annotations

import logging
import re
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Mapping, Optional

from app.services import subscription_state, twilio_sms, user_activity
from app.services.coaching_db import fetch_all_rows, get_coaching_supabase
from app.services.push_send_window import is_local_missed_day_sms_window
from app.services.supabase_db import get_profile_timezone, get_supabase
from app.services.twilio_verify import TwilioNotConfiguredError

_LOG = logging.getLogger(__name__)

TEMPLATE_MISSED_WORKOUT = "missed_workout_today"
KIND_PREFIX = "sms-missed-workout-"
IDLE_3D_KIND = "sms-idle-3d"
IDLE_3D_MIN_HOURS = 72
IDLE_3D_WINDOW_HOURS = 24

_STOP_FOOTER = "Reply STOP to opt out."
_E164_RE = re.compile(r"^\+[1-9]\d{7,14}$")


@dataclass(frozen=True)
class MissedDayCandidate:
    client_id: str
    profile_id: str
    phone: str
    display_name: str
    timezone_name: Optional[str]


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


def _normalize_phone(raw: Optional[str]) -> Optional[str]:
    if not raw:
        return None
    text = str(raw).strip()
    if not text:
        return None
    if _E164_RE.match(text):
        return text
    digits = re.sub(r"\D", "", text)
    if len(digits) == 10:
        return f"+1{digits}"
    if len(digits) == 11 and digits.startswith("1"):
        return f"+{digits}"
    if text.startswith("+") and digits:
        return f"+{digits}"
    return None


def _display_name(row: Mapping[str, Any]) -> str:
    preferred = str(row.get("preferred_name") or "").strip()
    if preferred:
        return preferred.split()[0]
    name = str(row.get("name") or "").strip()
    if name:
        return name.split()[0]
    return "there"


def _prefs_allow_nudge(client_id: str) -> bool:
    try:
        rows = (
            get_coaching_supabase()
            .table("coaching_notification_preferences")
            .select("sms_enabled, missed_day_nudge_enabled")
            .eq("client_id", client_id)
            .limit(1)
            .execute()
            .data
            or []
        )
    except Exception as exc:
        _LOG.warning("sms nudge prefs lookup failed client=%s: %s", client_id, exc)
        return True
    if not rows:
        return True
    row = rows[0]
    if row.get("sms_enabled") is False:
        return False
    if row.get("missed_day_nudge_enabled") is False:
        return False
    return True


def _profile_phones(profile_ids: List[str]) -> Dict[str, str]:
    if not profile_ids:
        return {}
    out: Dict[str, str] = {}
    # Chunk to keep query URLs reasonable.
    for i in range(0, len(profile_ids), 100):
        chunk = profile_ids[i : i + 100]
        try:
            rows = (
                get_supabase()
                .table("profiles")
                .select("id, phone")
                .in_("id", chunk)
                .execute()
                .data
                or []
            )
        except Exception as exc:
            _LOG.warning("sms nudge profile phone lookup failed: %s", exc)
            continue
        for row in rows:
            phone = _normalize_phone(row.get("phone"))
            pid = str(row.get("id") or "")
            if phone and pid:
                out[pid] = phone
    return out


def list_missed_day_candidates() -> List[MissedDayCandidate]:
    """Active coaching clients eligible for missed-day SMS."""
    try:
        rows = fetch_all_rows(
            lambda: (
                get_coaching_supabase()
                .table("coaching_clients")
                .select("id, profile_id, phone, name, preferred_name, status, opt_out_sms_at")
                .eq("status", "active")
                .not_.is_("profile_id", "null")
            )
        )
    except Exception as exc:
        _LOG.warning("sms nudge audience query failed: %s", exc)
        return []

    active = [
        row
        for row in rows
        if row.get("profile_id") and not row.get("opt_out_sms_at")
    ]
    profile_ids = [str(row["profile_id"]) for row in active]
    profile_phones = _profile_phones(profile_ids)

    candidates: List[MissedDayCandidate] = []
    for row in active:
        client_id = str(row["id"])
        profile_id = str(row["profile_id"])
        if not _prefs_allow_nudge(client_id):
            continue
        phone = _normalize_phone(row.get("phone")) or profile_phones.get(profile_id)
        if not phone:
            continue
        tz = get_profile_timezone(profile_id)
        candidates.append(
            MissedDayCandidate(
                client_id=client_id,
                profile_id=profile_id,
                phone=phone,
                display_name=_display_name(row),
                timezone_name=tz,
            )
        )
    return candidates


def build_missed_workout_sms(*, name: str) -> str:
    first = (name or "there").strip() or "there"
    return (
        f"Hey {first} — you haven't logged today's workout on FitFo yet. "
        f"Open the app and knock one out when you're ready. {_STOP_FOOTER}"
    )


def build_idle_3d_sms(*, name: str) -> str:
    first = (name or "there").strip() or "there"
    return (
        f"Hey {first} — it's been a few days since your last FitFo workout. "
        f"Jump back in — even a short session counts. {_STOP_FOOTER}"
    )


def missed_workout_kind_for_local_date(local_date) -> str:
    return f"{KIND_PREFIX}{local_date.isoformat()}"


def _already_sent(*, user_id: str, kind: str) -> bool:
    try:
        return subscription_state.has_notification_log(
            user_id=user_id,
            kind=kind,
            subscription_state_id=None,
        )
    except Exception:
        return False


def _record_notification_log(
    *,
    user_id: str,
    kind: str,
    sent_payload: Dict[str, Any],
) -> None:
    try:
        subscription_state.insert_notification_log(
            user_id=user_id,
            kind=kind,
            subscription_state_id=None,
            sent_payload=sent_payload,
            expo_response=None,
        )
    except Exception as exc:
        _LOG.warning("sms nudge: notification_log failed user=%s: %s", user_id, exc)


def _log_sms(
    *,
    client_id: str,
    phone: str,
    body: str,
    template_slug: str,
    twilio_sid: Optional[str],
    status: str,
    error: Optional[str] = None,
) -> None:
    try:
        get_coaching_supabase().table("coaching_sms_log").insert(
            {
                "client_id": client_id,
                "direction": "outbound",
                "phone": phone,
                "body": body,
                "twilio_sid": twilio_sid,
                "template_slug": template_slug,
                "status": status,
                "error": error,
            }
        ).execute()
    except Exception as exc:
        _LOG.warning("sms nudge: coaching_sms_log failed client=%s: %s", client_id, exc)


def _send_candidate_sms(
    *,
    candidate: MissedDayCandidate,
    kind: str,
    body: str,
    template_slug: str,
) -> bool:
    if _already_sent(user_id=candidate.profile_id, kind=kind):
        return False
    if not twilio_sms.sms_configured():
        return False

    try:
        message = twilio_sms.send_sms(to=candidate.phone, body=body)
        sid = getattr(message, "sid", None)
        _log_sms(
            client_id=candidate.client_id,
            phone=candidate.phone,
            body=body,
            template_slug=template_slug,
            twilio_sid=str(sid) if sid else None,
            status="sent",
        )
        _record_notification_log(
            user_id=candidate.profile_id,
            kind=kind,
            sent_payload={
                "channel": "sms",
                "template": template_slug,
                "phone": candidate.phone,
                "body": body,
                "twilio_sid": sid,
            },
        )
        return True
    except TwilioNotConfiguredError:
        return False
    except Exception as exc:
        _LOG.warning(
            "sms nudge send failed client=%s phone=%s: %s",
            candidate.client_id,
            candidate.phone,
            exc,
        )
        _log_sms(
            client_id=candidate.client_id,
            phone=candidate.phone,
            body=body,
            template_slug=template_slug,
            twilio_sid=None,
            status="failed",
            error=str(exc)[:500],
        )
        return False


def fire_missed_workout_sms(*, now: Optional[datetime] = None) -> int:
    """Evening SMS for members with no workout logged today. Returns send count."""
    moment = now or _utc_now()
    if not twilio_sms.sms_configured():
        return 0

    sent = 0
    for candidate in list_missed_day_candidates():
        if not is_local_missed_day_sms_window(
            moment=moment,
            timezone_name=candidate.timezone_name,
        ):
            continue

        local_day = user_activity.local_calendar_date(
            moment=moment,
            timezone_name=candidate.timezone_name,
        )
        kind = missed_workout_kind_for_local_date(local_day)
        if _already_sent(user_id=candidate.profile_id, kind=kind):
            continue

        # Skip brand-new members who have never logged — avoid cold spam.
        ctx = user_activity.build_engagement_context(candidate.profile_id)
        if ctx.completed_count <= 0:
            continue

        if user_activity.has_completed_workout_on_local_date(
            candidate.profile_id,
            local_date=local_day,
            timezone_name=candidate.timezone_name,
        ):
            continue

        body = build_missed_workout_sms(name=candidate.display_name)
        if _send_candidate_sms(
            candidate=candidate,
            kind=kind,
            body=body,
            template_slug=TEMPLATE_MISSED_WORKOUT,
        ):
            sent += 1

    if sent:
        _LOG.info("missed_workout_sms tick: sent=%s", sent)
    return sent


def fire_idle_3d_sms(*, now: Optional[datetime] = None) -> int:
    """One-shot SMS after ~3 days with no workout/save activity."""
    moment = now or _utc_now()
    if not twilio_sms.sms_configured():
        return 0

    window_start = moment - timedelta(hours=IDLE_3D_MIN_HOURS + IDLE_3D_WINDOW_HOURS)
    window_end = moment - timedelta(hours=IDLE_3D_MIN_HOURS)

    sent = 0
    for candidate in list_missed_day_candidates():
        if not is_local_missed_day_sms_window(
            moment=moment,
            timezone_name=candidate.timezone_name,
        ):
            continue
        if _already_sent(user_id=candidate.profile_id, kind=IDLE_3D_KIND):
            continue

        last = user_activity.get_last_activity_at(candidate.profile_id)
        if last is None or last < window_start or last >= window_end:
            continue

        body = build_idle_3d_sms(name=candidate.display_name)
        if _send_candidate_sms(
            candidate=candidate,
            kind=IDLE_3D_KIND,
            body=body,
            template_slug="idle_3d",
        ):
            sent += 1

    if sent:
        _LOG.info("idle_3d_sms tick: sent=%s", sent)
    return sent


def fire_sms_engagement_notifications() -> int:
    """Run all SMS re-engagement ticks. Returns total sends."""
    return fire_missed_workout_sms() + fire_idle_3d_sms()
