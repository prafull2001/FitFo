"""Scheduled 1:1 coach <-> client calls (the appointment, not the live call).

Three call models now exist and they are deliberately separate:

* ``coaching_live_sessions``  broadcast lives to a whole cohort or the app
* ``coaching_private_calls``  an instant 1:1 Agora ring happening right now
* ``coaching_scheduled_calls`` (here) a future 1:1 booked by the coach

A coach books a time with one client. If they asked the client to confirm, the
row starts ``pending`` and needs an accept before it counts as booked; otherwise
it is ``confirmed`` immediately and the client is just notified. At call time
the coach hits start, which delegates to ``coaching_private_calls.start_call``
and stores the resulting call id, so the Agora signaling path is reused as is.
"""

from __future__ import annotations

import logging
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

from app.services.coaching_db import get_coaching_supabase
from app.services.coaching_entitlements import require_entitlement

_LOG = logging.getLogger(__name__)

_CALL_COLS = (
    "id, coach_id, client_id, client_profile_id, title, note, scheduled_start_at, "
    "duration_minutes, requires_approval, status, media_mode, responded_at, "
    "decline_reason, private_call_id, started_at, completed_at, cancelled_at, "
    "cancelled_by, created_by, created_at, updated_at"
)

#: Statuses that still occupy a slot on the calendar.
OPEN_STATUSES = ("pending", "confirmed")

_DEFAULT_DURATION_MINUTES = 30
_MIN_DURATION_MINUTES = 5
_MAX_DURATION_MINUTES = 480
_DEFAULT_TITLE = "Coaching call"

#: How long past its end a call still counts as "upcoming" in the client's
#: list, so one that has just wrapped does not vanish mid-call.
_LIST_GRACE_MINUTES = 30


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _parse_dt(value: Any) -> Optional[datetime]:
    if not value:
        return None
    if isinstance(value, datetime):
        return value if value.tzinfo else value.replace(tzinfo=timezone.utc)
    try:
        dt = datetime.fromisoformat(str(value).strip().replace("Z", "+00:00"))
    except ValueError:
        return None
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def _require_dt(value: Any, *, field: str) -> datetime:
    parsed = _parse_dt(value)
    if not parsed:
        raise ValueError(f"invalid_{field}")
    return parsed


def _clean_duration(value: Any) -> int:
    if value is None:
        return _DEFAULT_DURATION_MINUTES
    try:
        minutes = int(value)
    except (TypeError, ValueError):
        raise ValueError("invalid_duration") from None
    if minutes < _MIN_DURATION_MINUTES or minutes > _MAX_DURATION_MINUTES:
        raise ValueError("invalid_duration")
    return minutes


def _clean_media_mode(value: Any) -> str:
    mode = (str(value or "video")).strip().lower()
    if mode not in {"video", "audio"}:
        raise ValueError("invalid_media_mode")
    return mode


def _clean_text(value: Any, *, limit: int) -> Optional[str]:
    text = (str(value or "")).strip()
    if not text:
        return None
    return text[:limit]


def _db():
    return get_coaching_supabase()


# ─── loading / authorization ────────────────────────────────────────────────


def _load_client_for_coach(coach_id: str, client_id: str) -> Dict[str, Any]:
    """The roster row, asserting it belongs to this coach."""
    rows = (
        _db()
        .table("coaching_clients")
        .select("id, coach_id, profile_id, name, preferred_name, timezone")
        .eq("id", client_id)
        .limit(1)
        .execute()
        .data
        or []
    )
    if not rows:
        raise LookupError("client_not_found")
    client = rows[0]
    if str(client.get("coach_id") or "") != str(coach_id):
        raise PermissionError("not_your_client")
    return client


def _resolve_client_profile_id(coach_id: str, client: Dict[str, Any]) -> str:
    """The client's FitFo profile id, falling back to their entitlement row.

    Mirrors ``coaching_private_calls.start_call``: a roster row can exist before
    the client links their app account, in which case the entitlement carries
    the profile id.
    """
    profile_id = str(client.get("profile_id") or "").strip()
    if profile_id:
        return profile_id
    rows = (
        _db()
        .table("coaching_entitlements")
        .select("profile_id, client_id, coach_id, access_active")
        .eq("coach_id", coach_id)
        .eq("client_id", str(client.get("id") or ""))
        .eq("access_active", True)
        .limit(1)
        .execute()
        .data
        or []
    )
    if not rows or not rows[0].get("profile_id"):
        raise ValueError("client_not_linked")
    return str(rows[0]["profile_id"])


def _get_call(call_id: str) -> Dict[str, Any]:
    rows = (
        _db()
        .table("coaching_scheduled_calls")
        .select(_CALL_COLS)
        .eq("id", call_id)
        .limit(1)
        .execute()
        .data
        or []
    )
    if not rows:
        raise LookupError("scheduled_call_not_found")
    return rows[0]


def _get_call_for_coach(coach_id: str, call_id: str) -> Dict[str, Any]:
    call = _get_call(call_id)
    if str(call.get("coach_id") or "") != str(coach_id):
        raise PermissionError("not_your_call")
    return call


def _get_call_for_profile(profile_id: str, call_id: str) -> Dict[str, Any]:
    call = _get_call(call_id)
    if str(call.get("client_profile_id") or "") != str(profile_id):
        raise PermissionError("not_your_call")
    return call


def _client_label(client: Dict[str, Any]) -> str:
    name = (client.get("preferred_name") or client.get("name") or "").strip()
    return name or "your client"


# ─── conflict detection ─────────────────────────────────────────────────────


def _overlaps(
    start_a: datetime, minutes_a: int, start_b: datetime, minutes_b: int
) -> bool:
    end_a = start_a + timedelta(minutes=minutes_a)
    end_b = start_b + timedelta(minutes=minutes_b)
    return start_a < end_b and start_b < end_a


def find_conflict(
    coach_id: str,
    *,
    start_at: datetime,
    duration_minutes: int,
    exclude_call_id: Optional[str] = None,
) -> Optional[Dict[str, Any]]:
    """An open call on this coach's calendar that overlaps the given window.

    Scoped by a generous date range so we only pull the neighbouring rows: no
    appointment may exceed ``_MAX_DURATION_MINUTES``, so anything starting more
    than that before the window cannot possibly overlap it.
    """
    window_start = start_at - timedelta(minutes=_MAX_DURATION_MINUTES)
    window_end = start_at + timedelta(minutes=duration_minutes)
    rows = (
        _db()
        .table("coaching_scheduled_calls")
        .select(_CALL_COLS)
        .eq("coach_id", coach_id)
        .in_("status", list(OPEN_STATUSES))
        .gte("scheduled_start_at", window_start.isoformat())
        .lte("scheduled_start_at", window_end.isoformat())
        .execute()
        .data
        or []
    )
    for row in rows:
        if exclude_call_id and str(row.get("id")) == str(exclude_call_id):
            continue
        other_start = _parse_dt(row.get("scheduled_start_at"))
        if not other_start:
            continue
        other_minutes = int(row.get("duration_minutes") or _DEFAULT_DURATION_MINUTES)
        if _overlaps(start_at, duration_minutes, other_start, other_minutes):
            return row
    return find_live_session_conflict(
        coach_id, start_at=start_at, duration_minutes=duration_minutes
    )


def find_live_session_conflict(
    coach_id: str,
    *,
    start_at: datetime,
    duration_minutes: int,
) -> Optional[Dict[str, Any]]:
    """A community live session this coach is already committed to.

    A coach cannot host a broadcast and a 1:1 at once, so their live sessions
    block the slot exactly like another appointment would. Lives carry an
    explicit ``scheduled_end_at``; when it is missing we assume the same
    default length an appointment gets.
    """
    window_start = start_at - timedelta(minutes=_MAX_DURATION_MINUTES)
    window_end = start_at + timedelta(minutes=duration_minutes)
    try:
        rows = (
            _db()
            .table("coaching_live_sessions")
            .select("id, title, scheduled_start_at, scheduled_end_at, status")
            .eq("coach_id", coach_id)
            .in_("status", ["scheduled", "live"])
            .gte("scheduled_start_at", window_start.isoformat())
            .lte("scheduled_start_at", window_end.isoformat())
            .execute()
            .data
            or []
        )
    except Exception as exc:  # noqa: BLE001
        # A booking must not fail because the live table is unreachable.
        _LOG.info("live session conflict check skipped: %s", exc)
        return None

    for row in rows:
        other_start = _parse_dt(row.get("scheduled_start_at"))
        if not other_start:
            continue
        other_end = _parse_dt(row.get("scheduled_end_at"))
        other_minutes = (
            max(1, int((other_end - other_start).total_seconds() // 60))
            if other_end and other_end > other_start
            else _DEFAULT_DURATION_MINUTES
        )
        if _overlaps(start_at, duration_minutes, other_start, other_minutes):
            return {
                "id": row.get("id"),
                "kind": "live_session",
                "title": row.get("title"),
                "scheduled_start_at": row.get("scheduled_start_at"),
                "duration_minutes": other_minutes,
            }
    return None


# ─── public shape ───────────────────────────────────────────────────────────


def _startable(call: Dict[str, Any], *, now: datetime) -> bool:
    """True when the coach may turn this appointment into a live call.

    There is deliberately no time window: a confirmed appointment can be
    started whenever the coach chooses, matching the Calls section where a
    coach rings a client on demand. Only the row's state gates it, so pending
    (awaiting the client's confirmation), declined, cancelled, and completed
    calls stay unstartable.
    """
    del now  # State is the only gate; kept for call-site symmetry.
    return (call.get("status") or "") == "confirmed"


def _public(
    call: Dict[str, Any],
    *,
    client: Optional[Dict[str, Any]] = None,
    now: Optional[datetime] = None,
) -> Dict[str, Any]:
    clock = now or _now()
    payload: Dict[str, Any] = {
        "id": call.get("id"),
        "coach_id": call.get("coach_id"),
        "client_id": call.get("client_id"),
        "client_profile_id": call.get("client_profile_id"),
        "title": call.get("title") or _DEFAULT_TITLE,
        "note": call.get("note"),
        "scheduled_start_at": call.get("scheduled_start_at"),
        "duration_minutes": int(call.get("duration_minutes") or _DEFAULT_DURATION_MINUTES),
        "requires_approval": bool(call.get("requires_approval")),
        "status": call.get("status"),
        "media_mode": call.get("media_mode") or "video",
        "responded_at": call.get("responded_at"),
        "decline_reason": call.get("decline_reason"),
        "private_call_id": call.get("private_call_id"),
        "started_at": call.get("started_at"),
        "completed_at": call.get("completed_at"),
        "cancelled_at": call.get("cancelled_at"),
        "cancelled_by": call.get("cancelled_by"),
        "created_by": call.get("created_by") or "coach",
        "created_at": call.get("created_at"),
        "updated_at": call.get("updated_at"),
        "can_start": _startable(call, now=clock),
    }
    if client is not None:
        payload["client_name"] = (
            client.get("preferred_name") or client.get("name") or None
        )
    return payload


def _attach_client_names(rows: List[Dict[str, Any]]) -> Dict[str, Dict[str, Any]]:
    """Roster rows for every client referenced by ``rows``, keyed by client id."""
    client_ids = sorted({str(r.get("client_id")) for r in rows if r.get("client_id")})
    if not client_ids:
        return {}
    found = (
        _db()
        .table("coaching_clients")
        .select("id, name, preferred_name, profile_id")
        .in_("id", client_ids)
        .execute()
        .data
        or []
    )
    return {str(c["id"]): c for c in found if c.get("id")}


# ─── coach actions ──────────────────────────────────────────────────────────


def create_call(
    coach_id: str,
    client_id: str,
    *,
    scheduled_start_at: Any,
    duration_minutes: Any = None,
    title: Any = None,
    note: Any = None,
    requires_approval: bool = False,
    media_mode: Any = "video",
    now: Optional[datetime] = None,
) -> Dict[str, Any]:
    """Coach books a future call with one client.

    ``requires_approval`` decides the starting status: pending (client must
    accept) or confirmed (booked, client is only notified).
    """
    clock = now or _now()
    start_at = _require_dt(scheduled_start_at, field="scheduled_start_at")
    if start_at <= clock:
        raise ValueError("start_in_past")

    minutes = _clean_duration(duration_minutes)
    mode = _clean_media_mode(media_mode)

    client = _load_client_for_coach(coach_id, client_id)
    profile_id = _resolve_client_profile_id(coach_id, client)
    require_entitlement(profile_id, coach_id)

    conflict = find_conflict(coach_id, start_at=start_at, duration_minutes=minutes)
    if conflict:
        raise ValueError("slot_conflict")

    needs_approval = bool(requires_approval)
    payload = {
        "coach_id": coach_id,
        "client_id": client_id,
        "client_profile_id": profile_id,
        "title": _clean_text(title, limit=120) or _DEFAULT_TITLE,
        "note": _clean_text(note, limit=1000),
        "scheduled_start_at": start_at.isoformat(),
        "duration_minutes": minutes,
        "requires_approval": needs_approval,
        "status": "pending" if needs_approval else "confirmed",
        "media_mode": mode,
        "created_by": "coach",
        "created_at": clock.isoformat(),
        "updated_at": clock.isoformat(),
    }
    rows = (
        _db().table("coaching_scheduled_calls").insert(payload).execute().data or []
    )
    if not rows:
        raise RuntimeError("Failed to schedule the call")
    call = rows[0]

    _notify_client_scheduled(call, coach_id=coach_id)
    return _public(call, client=client, now=clock)


def list_for_coach(
    coach_id: str,
    *,
    start: Any = None,
    end: Any = None,
    statuses: Optional[List[str]] = None,
    now: Optional[datetime] = None,
) -> List[Dict[str, Any]]:
    """The coach's schedule, oldest first, with client names attached."""
    clock = now or _now()
    query = (
        _db()
        .table("coaching_scheduled_calls")
        .select(_CALL_COLS)
        .eq("coach_id", coach_id)
    )
    start_at = _parse_dt(start)
    if start_at:
        query = query.gte("scheduled_start_at", start_at.isoformat())
    end_at = _parse_dt(end)
    if end_at:
        query = query.lte("scheduled_start_at", end_at.isoformat())
    if statuses:
        query = query.in_("status", list(statuses))
    rows = query.order("scheduled_start_at", desc=False).execute().data or []
    clients = _attach_client_names(rows)
    return [
        _public(row, client=clients.get(str(row.get("client_id"))), now=clock)
        for row in rows
    ]


def update_call(
    coach_id: str,
    call_id: str,
    *,
    scheduled_start_at: Any = None,
    duration_minutes: Any = None,
    title: Any = None,
    note: Any = None,
    requires_approval: Any = None,
    media_mode: Any = None,
    now: Optional[datetime] = None,
) -> Dict[str, Any]:
    """Reschedule or edit a call that has not happened yet.

    Moving the time on an approval-required call sends it back to ``pending``:
    the client agreed to the old slot, not this one.
    """
    clock = now or _now()
    call = _get_call_for_coach(coach_id, call_id)
    if (call.get("status") or "") not in OPEN_STATUSES:
        raise ValueError("call_not_open")
    if call.get("started_at"):
        raise ValueError("call_already_started")

    patch: Dict[str, Any] = {"updated_at": clock.isoformat()}
    needs_approval = bool(call.get("requires_approval"))
    if requires_approval is not None:
        needs_approval = bool(requires_approval)
        patch["requires_approval"] = needs_approval

    current_start = _parse_dt(call.get("scheduled_start_at")) or clock
    current_minutes = int(call.get("duration_minutes") or _DEFAULT_DURATION_MINUTES)
    next_start = current_start
    next_minutes = current_minutes
    time_changed = False

    if scheduled_start_at is not None:
        next_start = _require_dt(scheduled_start_at, field="scheduled_start_at")
        if next_start <= clock:
            raise ValueError("start_in_past")
        time_changed = next_start != current_start
        patch["scheduled_start_at"] = next_start.isoformat()
    if duration_minutes is not None:
        next_minutes = _clean_duration(duration_minutes)
        time_changed = time_changed or next_minutes != current_minutes
        patch["duration_minutes"] = next_minutes
    if title is not None:
        patch["title"] = _clean_text(title, limit=120) or _DEFAULT_TITLE
    if note is not None:
        patch["note"] = _clean_text(note, limit=1000)
    if media_mode is not None:
        patch["media_mode"] = _clean_media_mode(media_mode)

    if time_changed:
        conflict = find_conflict(
            coach_id,
            start_at=next_start,
            duration_minutes=next_minutes,
            exclude_call_id=call_id,
        )
        if conflict:
            raise ValueError("slot_conflict")

    # A reminder already sent was about the old time, so a moved call earns a
    # fresh one rather than going out unannounced.
    if time_changed:
        patch["reminder_sent_at"] = None

    # A moved approval-required call has to be re-confirmed: the client agreed
    # to the old slot, not this one. Turning approval on does the same; turning
    # it off means the coach booked it outright.
    approval_turned_on = bool(requires_approval) and not call.get("requires_approval")
    if needs_approval and (time_changed or approval_turned_on):
        patch["status"] = "pending"
        patch["responded_at"] = None
        patch["decline_reason"] = None
    elif not needs_approval and requires_approval is not None:
        patch["status"] = "confirmed"

    rows = (
        _db()
        .table("coaching_scheduled_calls")
        .update(patch)
        .eq("id", call_id)
        .execute()
        .data
        or []
    )
    updated = rows[0] if rows else {**call, **patch}
    if time_changed:
        _notify_client_rescheduled(updated, coach_id=coach_id)
    return _public(updated, now=clock)


def cancel_call(
    *,
    actor: str,
    actor_id: str,
    call_id: str,
    reason: Any = None,
    now: Optional[datetime] = None,
) -> Dict[str, Any]:
    """Coach or client calls it off. Terminal, no un-cancel."""
    clock = now or _now()
    if actor == "coach":
        call = _get_call_for_coach(actor_id, call_id)
    elif actor == "client":
        call = _get_call_for_profile(actor_id, call_id)
    else:
        raise ValueError("invalid_actor")

    if (call.get("status") or "") not in OPEN_STATUSES:
        raise ValueError("call_not_open")

    patch = {
        "status": "cancelled",
        "cancelled_at": clock.isoformat(),
        "cancelled_by": actor,
        "decline_reason": _clean_text(reason, limit=500),
        "updated_at": clock.isoformat(),
    }
    rows = (
        _db()
        .table("coaching_scheduled_calls")
        .update(patch)
        .eq("id", call_id)
        .execute()
        .data
        or []
    )
    updated = rows[0] if rows else {**call, **patch}
    _notify_cancelled(updated, actor=actor)
    return _public(updated, now=clock)


def start_call(
    coach_id: str, call_id: str, *, now: Optional[datetime] = None
) -> Dict[str, Any]:
    """Turn the appointment into a live Agora ring.

    Delegates to ``coaching_private_calls.start_call`` so the whole existing
    ring / answer / join path is reused, then records the resulting call id.
    """
    from app.services import coaching_private_calls

    clock = now or _now()
    call = _get_call_for_coach(coach_id, call_id)
    status = (call.get("status") or "").strip()
    if status == "pending":
        raise ValueError("awaiting_client_approval")
    if status != "confirmed":
        raise ValueError("call_not_open")

    live = coaching_private_calls.start_call(
        coach_id,
        str(call.get("client_id")),
        media_mode=str(call.get("media_mode") or "video"),
    )
    patch = {
        "private_call_id": live.get("id"),
        "started_at": clock.isoformat(),
        "updated_at": clock.isoformat(),
    }
    rows = (
        _db()
        .table("coaching_scheduled_calls")
        .update(patch)
        .eq("id", call_id)
        .execute()
        .data
        or []
    )
    updated = rows[0] if rows else {**call, **patch}
    return {**_public(updated, now=clock), "call": live}


def complete_call(
    coach_id: str, call_id: str, *, now: Optional[datetime] = None
) -> Dict[str, Any]:
    """Mark an appointment done so it drops off the upcoming list."""
    clock = now or _now()
    call = _get_call_for_coach(coach_id, call_id)
    if (call.get("status") or "") not in OPEN_STATUSES:
        raise ValueError("call_not_open")
    patch = {
        "status": "completed",
        "completed_at": clock.isoformat(),
        "updated_at": clock.isoformat(),
    }
    rows = (
        _db()
        .table("coaching_scheduled_calls")
        .update(patch)
        .eq("id", call_id)
        .execute()
        .data
        or []
    )
    return _public(rows[0] if rows else {**call, **patch}, now=clock)


# ─── client actions ─────────────────────────────────────────────────────────


def list_for_client(
    profile_id: str,
    *,
    coach_id: Optional[str] = None,
    include_past: bool = False,
    now: Optional[datetime] = None,
) -> List[Dict[str, Any]]:
    """The client's calls, soonest first. Upcoming and open by default."""
    clock = now or _now()
    query = (
        _db()
        .table("coaching_scheduled_calls")
        .select(_CALL_COLS)
        .eq("client_profile_id", profile_id)
    )
    if coach_id:
        query = query.eq("coach_id", coach_id)
    if not include_past:
        # Keep rows whose window has not fully closed yet.
        floor = clock - timedelta(minutes=_MAX_DURATION_MINUTES + _LIST_GRACE_MINUTES)
        query = query.in_("status", list(OPEN_STATUSES)).gte(
            "scheduled_start_at", floor.isoformat()
        )
    rows = query.order("scheduled_start_at", desc=False).execute().data or []
    return [_public(row, now=clock) for row in rows]


def respond(
    profile_id: str,
    call_id: str,
    *,
    accept: bool,
    reason: Any = None,
    now: Optional[datetime] = None,
) -> Dict[str, Any]:
    """Client accepts or declines a call the coach asked them to confirm."""
    clock = now or _now()
    call = _get_call_for_profile(profile_id, call_id)
    if (call.get("status") or "") != "pending":
        raise ValueError("call_not_pending")

    patch = {
        "status": "confirmed" if accept else "declined",
        "responded_at": clock.isoformat(),
        "updated_at": clock.isoformat(),
    }
    if not accept:
        patch["decline_reason"] = _clean_text(reason, limit=500)
    rows = (
        _db()
        .table("coaching_scheduled_calls")
        .update(patch)
        .eq("id", call_id)
        .execute()
        .data
        or []
    )
    updated = rows[0] if rows else {**call, **patch}
    _notify_coach_response(updated, accepted=accept)
    return _public(updated, now=clock)


def get_for_client(
    profile_id: str, call_id: str, *, now: Optional[datetime] = None
) -> Dict[str, Any]:
    return _public(_get_call_for_profile(profile_id, call_id), now=now or _now())


def get_for_coach(
    coach_id: str, call_id: str, *, now: Optional[datetime] = None
) -> Dict[str, Any]:
    call = _get_call_for_coach(coach_id, call_id)
    clients = _attach_client_names([call])
    return _public(
        call, client=clients.get(str(call.get("client_id"))), now=now or _now()
    )


# ─── notifications (best effort, never break the action) ────────────────────


def _notify_client_scheduled(call: Dict[str, Any], *, coach_id: str) -> None:
    try:
        from app.services import coaching_notifications

        coaching_notifications.notify_client_call_scheduled(
            coach_id=coach_id,
            profile_id=str(call.get("client_profile_id") or ""),
            client_id=str(call.get("client_id") or ""),
            scheduled_call_id=str(call.get("id") or ""),
            scheduled_start_at=call.get("scheduled_start_at"),
            needs_approval=bool(call.get("requires_approval")),
        )
    except Exception as exc:  # noqa: BLE001
        _LOG.info("scheduled call notify skipped: %s", exc)


def _notify_client_rescheduled(call: Dict[str, Any], *, coach_id: str) -> None:
    try:
        from app.services import coaching_notifications

        coaching_notifications.notify_client_call_rescheduled(
            coach_id=coach_id,
            profile_id=str(call.get("client_profile_id") or ""),
            client_id=str(call.get("client_id") or ""),
            scheduled_call_id=str(call.get("id") or ""),
            scheduled_start_at=call.get("scheduled_start_at"),
            needs_approval=(call.get("status") == "pending"),
        )
    except Exception as exc:  # noqa: BLE001
        _LOG.info("scheduled call reschedule notify skipped: %s", exc)


def _notify_coach_response(call: Dict[str, Any], *, accepted: bool) -> None:
    try:
        from app.services import coaching_notifications

        coaching_notifications.notify_coach_call_response(
            coach_id=str(call.get("coach_id") or ""),
            client_id=str(call.get("client_id") or ""),
            scheduled_call_id=str(call.get("id") or ""),
            scheduled_start_at=call.get("scheduled_start_at"),
            accepted=accepted,
        )
    except Exception as exc:  # noqa: BLE001
        _LOG.info("scheduled call response notify skipped: %s", exc)


def _notify_cancelled(call: Dict[str, Any], *, actor: str) -> None:
    try:
        from app.services import coaching_notifications

        coaching_notifications.notify_scheduled_call_cancelled(
            coach_id=str(call.get("coach_id") or ""),
            client_id=str(call.get("client_id") or ""),
            profile_id=str(call.get("client_profile_id") or ""),
            scheduled_call_id=str(call.get("id") or ""),
            scheduled_start_at=call.get("scheduled_start_at"),
            cancelled_by=actor,
        )
    except Exception as exc:  # noqa: BLE001
        _LOG.info("scheduled call cancel notify skipped: %s", exc)


#: How far ahead of a call the reminder fires.
REMINDER_LEAD_MINUTES = 15
#: Calls whose start is already further past than this are not worth a nudge —
#: the job was down, and a "starting in 15 minutes" push about a call that
#: began half an hour ago is worse than silence.
_REMINDER_STALE_MINUTES = 20


def send_due_reminders(*, now: Optional[datetime] = None, limit: int = 200) -> int:
    """Push a heads-up for confirmed calls about to start. Returns how many.

    Driven by an interval job, so it must be safe to run at any cadence:
    ``reminder_sent_at`` is stamped before the push fans out, and only rows
    still inside the lead window are considered.
    """
    from app.services import coaching_notifications

    clock = now or _now()
    horizon = clock + timedelta(minutes=REMINDER_LEAD_MINUTES)
    floor = clock - timedelta(minutes=_REMINDER_STALE_MINUTES)

    rows = (
        _db()
        .table("coaching_scheduled_calls")
        .select(_CALL_COLS)
        .eq("status", "confirmed")
        .is_("reminder_sent_at", "null")
        .gte("scheduled_start_at", floor.isoformat())
        .lte("scheduled_start_at", horizon.isoformat())
        .order("scheduled_start_at", desc=False)
        .limit(limit)
        .execute()
        .data
        or []
    )

    sent = 0
    for row in rows:
        call_id = str(row.get("id") or "")
        if not call_id:
            continue
        start = _parse_dt(row.get("scheduled_start_at"))
        if not start:
            continue
        minutes_until = max(0, int((start - clock).total_seconds() // 60))

        # Claim the row first. A double push is worse than a missed one, and a
        # crash after this point simply means one call goes un-nudged.
        try:
            _db().table("coaching_scheduled_calls").update(
                {"reminder_sent_at": clock.isoformat()}
            ).eq("id", call_id).is_("reminder_sent_at", "null").execute()
        except Exception as exc:  # noqa: BLE001
            _LOG.warning("reminder claim failed call=%s: %s", call_id, exc)
            continue

        try:
            coaching_notifications.notify_call_starting_soon(
                coach_id=str(row.get("coach_id") or ""),
                profile_id=str(row.get("client_profile_id") or ""),
                client_id=str(row.get("client_id") or ""),
                scheduled_call_id=call_id,
                scheduled_start_at=row.get("scheduled_start_at"),
                minutes_until=minutes_until,
            )
            sent += 1
        except Exception as exc:  # noqa: BLE001
            _LOG.warning("reminder push failed call=%s: %s", call_id, exc)

    return sent
