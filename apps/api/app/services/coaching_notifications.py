"""Coaching notifications — durable coach/client alerts.

Backs the dashboard bell (and, when the recipient has the FitFo app installed,
an Expo push). Writes to the existing ``coaching_notifications`` table. All
sends are best-effort: a notification failure must never break the action that
triggered it (a client joining, a workout being logged, etc.).
"""

from __future__ import annotations

import logging
from typing import Any, Dict, List, Optional

from app.services.coaching_db import get_coaching_supabase

_LOG = logging.getLogger(__name__)


def _coach_profile_id(coach_id: str) -> Optional[str]:
    """The coach's FitFo app profile id, if they've linked one (for push)."""
    try:
        rows = (
            get_coaching_supabase()
            .table("coaching_coaches")
            .select("profile_id")
            .eq("id", coach_id)
            .limit(1)
            .execute()
            .data
            or []
        )
        return (rows[0].get("profile_id") if rows else None) or None
    except Exception:
        return None


def _push_to_profile(profile_id: str, *, title: str, body: str, data: Dict[str, Any]) -> None:
    """Best-effort Expo push to a FitFo profile's devices (no-op if none)."""
    try:
        from app.services import expo_push
        from app.services.supabase_db import list_expo_push_tokens_for_user_delivery

        tokens = list_expo_push_tokens_for_user_delivery(profile_id)
        if not tokens:
            return
        expo_push.send_push(
            expo_push_tokens=tokens,
            title=title,
            body=body,
            data=data,
            log_label="coaching",
        )
    except Exception as exc:  # noqa: BLE001 - never fail the caller
        _LOG.info("coaching push skipped (%s): %s", profile_id, exc)


def _coach_name(coach_id: str) -> str:
    """Coach's public display name (brand > name > 'Your coach')."""
    try:
        rows = (
            get_coaching_supabase()
            .table("coaching_coaches")
            .select("name, brand_name")
            .eq("id", coach_id)
            .limit(1)
            .execute()
            .data
            or []
        )
        if rows:
            row = rows[0]
            return str(row.get("brand_name") or row.get("name") or "Your coach").strip()
    except Exception:
        pass
    return "Your coach"


def _active_client_profile_ids(coach_id: str) -> List[str]:
    """FitFo profile ids of a coach's active clients (for push fan-out)."""
    try:
        rows = (
            get_coaching_supabase()
            .table("coaching_clients")
            .select("profile_id")
            .eq("coach_id", coach_id)
            .eq("status", "active")
            .execute()
            .data
            or []
        )
    except Exception:
        return []
    seen: set[str] = set()
    out: List[str] = []
    for row in rows:
        pid = str(row.get("profile_id") or "").strip()
        if pid and pid not in seen:
            seen.add(pid)
            out.append(pid)
    return out


def _push_to_tokens(tokens: List[str], *, title: str, body: str, data: Dict[str, Any]) -> int:
    """Best-effort Expo push to raw tokens, chunked to Expo's per-request cap.

    Returns how many tokens were submitted to Expo (0 if nothing sent).
    """
    clean = [t for t in tokens if t and str(t).strip()]
    if not clean:
        return 0
    try:
        from app.services import expo_push

        for offset in range(0, len(clean), 100):
            expo_push.send_push(
                expo_push_tokens=clean[offset : offset + 100],
                title=title,
                body=body,
                data=data,
                log_label="coaching-live",
            )
        return len(clean)
    except Exception as exc:  # noqa: BLE001 - never fail the caller
        _LOG.info("coaching live push skipped: %s", exc)
        return 0


def _format_scheduled_when(iso: Optional[str]) -> str:
    """Human push time in US Eastern (e.g. ``tmr 9PM EST``, ``tonight 9PM EST``)."""
    if not iso:
        return ""
    try:
        from datetime import datetime, timedelta, timezone
        from zoneinfo import ZoneInfo

        et = ZoneInfo("America/New_York")
        raw = str(iso).strip().replace("Z", "+00:00")
        dt = datetime.fromisoformat(raw)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        eastern = dt.astimezone(et)
        hour = eastern.strftime("%I").lstrip("0") or "12"
        minute = eastern.minute
        ampm = eastern.strftime("%p")
        # Drop :00 for clean copy ("9PM EST"); keep minutes otherwise ("9:30PM EST").
        clock = f"{hour}{ampm}" if minute == 0 else f"{hour}:{eastern.strftime('%M')}{ampm}"
        time_bit = f"{clock} EST"

        today = datetime.now(et).date()
        day = eastern.date()
        if day == today:
            return f"tonight {time_bit}" if eastern.hour >= 17 else f"today {time_bit}"
        if day == today + timedelta(days=1):
            return f"tmr {time_bit}"
        return f"{eastern.strftime('%b')} {eastern.day} · {time_bit}"
    except Exception:
        return ""


def _fan_out_live_push(
    *,
    coach_id: str,
    is_public: bool,
    title: str,
    body: str,
    data: Dict[str, Any],
) -> Dict[str, int]:
    """Fan out a live push. Returns ``{recipients, tokens}`` counts."""
    from app.services.supabase_db import list_primary_expo_push_tokens_for_users

    if is_public:
        from app.services.supabase_db import list_user_ids_with_push_tokens

        user_ids = list_user_ids_with_push_tokens()
        token_map = list_primary_expo_push_tokens_for_users(user_ids)
    else:
        profile_ids = _active_client_profile_ids(coach_id)
        token_map = list_primary_expo_push_tokens_for_users(profile_ids)
    tokens = list(token_map.values())
    sent = _push_to_tokens(tokens, title=title, body=body, data=data)
    return {"recipients": len(token_map), "tokens": sent}


def notify_live_started(
    *,
    coach_id: str,
    session_id: str,
    title: Optional[str] = None,
    is_public: bool = False,
) -> None:
    """Push members when a live starts.

    Public lives blast every app user with a registered push token (they're free
    and open to everyone); private lives only ping the coach's active clients.
    Best-effort — a push failure must never break going live.
    """
    if not coach_id or not session_id:
        return

    coach_label = _coach_name(coach_id)
    session_title = (title or "").strip() or "Live coaching"
    data: Dict[str, Any] = {
        "type": "coaching_live",
        "kind": "coaching-live",
        "sessionId": session_id,
        "coachId": coach_id,
        "isPublic": bool(is_public),
    }

    try:
        _fan_out_live_push(
            coach_id=coach_id,
            is_public=bool(is_public),
            title=f"{coach_label} is live",
            body=session_title,
            data=data,
        )
    except Exception as exc:  # noqa: BLE001 - never fail the caller
        _LOG.info("notify_live_started skipped (%s): %s", coach_id, exc)


def notify_live_scheduled(
    *,
    coach_id: str,
    session_id: str,
    title: Optional[str] = None,
    scheduled_start_at: Optional[str] = None,
    is_public: bool = False,
) -> None:
    """Push when a coach announces an upcoming call.

    Same audience rules as go-live: community clients, or the whole app when
    ``is_public``. Best-effort.
    """
    if not coach_id or not session_id:
        return

    coach_label = _coach_name(coach_id)
    session_title = (title or "").strip() or "Community call"
    when = _format_scheduled_when(scheduled_start_at)
    push_body = f"{session_title} · {when}" if when else session_title
    data: Dict[str, Any] = {
        "type": "coaching_live",
        "kind": "coaching-live-scheduled",
        "sessionId": session_id,
        "coachId": coach_id,
        "isPublic": bool(is_public),
    }

    try:
        _fan_out_live_push(
            coach_id=coach_id,
            is_public=bool(is_public),
            title=f"{coach_label} announced a call",
            body=push_body,
            data=data,
        )
    except Exception as exc:  # noqa: BLE001 - never fail the caller
        _LOG.info("notify_live_scheduled skipped (%s): %s", coach_id, exc)


def notify_live_reannounce(
    *,
    coach_id: str,
    session_id: str,
    title: Optional[str] = None,
    scheduled_start_at: Optional[str] = None,
    is_public: bool = False,
) -> Dict[str, Any]:
    """Re-send a short “call tonight” push for an already-scheduled session.

    Returns fan-out counts. Uses a distinct kind + no collapse id so devices
    show a new alert instead of silently replacing the original announce.
    """
    if not coach_id or not session_id:
        return {"recipients": 0, "tokens": 0, "is_public": bool(is_public)}

    from datetime import datetime, timezone

    coach_label = _coach_name(coach_id)
    session_title = (title or "").strip() or f"{coach_label}'s community"
    when = _format_scheduled_when(scheduled_start_at)
    # Title names the community; body carries the relative time.
    push_title = f"Call tonight · {session_title}"
    push_body = when if when else coach_label
    data: Dict[str, Any] = {
        "type": "coaching_live",
        "kind": "coaching-live-reannounce",
        "sessionId": session_id,
        "coachId": coach_id,
        "isPublic": bool(is_public),
        "reannounce": True,
        # Busts Expo/iOS collapse with the original scheduled announce.
        "reannounceAt": datetime.now(timezone.utc).isoformat(),
    }

    try:
        counts = _fan_out_live_push(
            coach_id=coach_id,
            is_public=bool(is_public),
            title=push_title,
            body=push_body,
            data=data,
        )
        _LOG.info(
            "notify_live_reannounce coach=%s session=%s public=%s recipients=%s tokens=%s",
            coach_id,
            session_id,
            bool(is_public),
            counts.get("recipients"),
            counts.get("tokens"),
        )
        return {**counts, "is_public": bool(is_public)}
    except Exception as exc:  # noqa: BLE001 - never fail the caller
        _LOG.warning("notify_live_reannounce skipped (%s): %s", coach_id, exc)
        return {"recipients": 0, "tokens": 0, "is_public": bool(is_public)}


def create_notification(
    *,
    coach_id: Optional[str] = None,
    client_id: Optional[str] = None,
    kind: str,
    title: str,
    body: Optional[str] = None,
    link_path: Optional[str] = None,
) -> Optional[str]:
    """Insert a coaching_notifications row. Returns its id (or None on failure)."""
    try:
        payload: Dict[str, Any] = {"kind": kind, "title": title}
        if coach_id:
            payload["coach_id"] = coach_id
        if client_id:
            payload["client_id"] = client_id
        if body:
            payload["body"] = body
        if link_path:
            payload["link_path"] = link_path
        res = (
            get_coaching_supabase()
            .table("coaching_notifications")
            .insert(payload)
            .execute()
        )
        rows = res.data or []
        return rows[0]["id"] if rows else None
    except Exception as exc:  # noqa: BLE001
        _LOG.warning("coaching notification insert failed (%s): %s", kind, exc)
        return None


def _enqueue_reply_drafts(
    *,
    coach_id: str,
    client_id: Optional[str],
    kind: str,
    event: Optional[Dict[str, Any]] = None,
) -> None:
    """Best-effort: draft personalized DMs the coach can send after this noti."""
    if not coach_id or not client_id:
        return
    try:
        from app.services import coaching_nurture_drafts

        coaching_nurture_drafts.enqueue_event_drafts(
            str(coach_id), str(client_id), kind=kind, event=event or {}
        )
    except Exception:  # noqa: BLE001
        _LOG.debug(
            "reply draft enqueue skipped kind=%s coach=%s client=%s",
            kind,
            coach_id,
            client_id,
            exc_info=True,
        )


def notify_coach_new_client(
    *,
    coach_id: str,
    client_id: Optional[str],
    client_name: Optional[str],
    client_email: Optional[str],
) -> None:
    """A new client just joined — record it for the coach's bell and push them."""
    if not coach_id:
        return
    name = (client_name or "").strip() or (client_email or "").strip() or "A new client"
    title = "New client joined"
    body = f"{name} just joined — personalized welcome drafts are ready for you to send."
    create_notification(
        coach_id=coach_id,
        client_id=client_id,
        kind="new_client",
        title=title,
        body=body,
        link_path="/coaching/dashboard",
    )
    profile_id = _coach_profile_id(coach_id)
    if profile_id:
        _push_to_profile(
            profile_id,
            title=title,
            body=body,
            data={"type": "coaching_new_client", "client_id": client_id},
        )


def notify_coach_workout_completed(
    *,
    coach_id: str,
    client_id: str,
    client_name: str,
    workout_name: str,
    log_count: int,
    push: bool = True,
) -> None:
    """Tell the coach their client finished a program workout.

    ``push`` can be False when the caller is fanning out to multiple coach rows
    that share one FitFo profile (e.g. Jacob/Nuno handle aliases) so the phone
    only buzzes once.
    """
    if not coach_id:
        return
    title = f"{client_name} finished a workout"
    detail = workout_name
    if log_count:
        detail = f"{workout_name} · {log_count} sets logged"
    body = f"{detail}. Reply draft ready — send a personal nudge."
    create_notification(
        coach_id=coach_id,
        client_id=client_id,
        kind="workout_completed",
        title=title,
        body=body,
        link_path="/coaching/dashboard",
    )
    if push:
        profile_id = _coach_profile_id(coach_id)
        if profile_id:
            _push_to_profile(
                profile_id,
                title=title,
                body=body,
                data={"type": "coaching_workout_completed", "client_id": client_id},
            )
    _enqueue_reply_drafts(
        coach_id=coach_id,
        client_id=client_id,
        kind="workout",
        event={"workout_name": workout_name, "log_count": log_count},
    )


def notify_coach_weekly_checkin(
    *,
    coach_id: str,
    client_id: str,
    client_name: str,
    weight: Optional[float] = None,
    push: bool = True,
) -> None:
    """Client submitted a weekly check-in — alert the coach.

    ``push`` can be False when fanning out to multiple coach rows that share
    one FitFo profile so the same alert is not delivered 3–4 times.
    """
    if not coach_id:
        return
    name = (client_name or "").strip() or "A client"
    title = f"{name} checked in"
    parts: List[str] = []
    if weight is not None:
        parts.append(f"{weight:g} lb")
    parts.append("Reply draft ready — send a personal message.")
    body = " · ".join(parts)
    create_notification(
        coach_id=coach_id,
        client_id=client_id,
        kind="weekly_checkin",
        title=title,
        body=body,
        link_path="/coaching/dashboard",
    )
    if push:
        profile_id = _coach_profile_id(coach_id)
        if profile_id:
            _push_to_profile(
                profile_id,
                title=title,
                body=body,
                data={"type": "coaching_weekly_checkin", "client_id": client_id},
            )
    _enqueue_reply_drafts(
        coach_id=coach_id,
        client_id=client_id,
        kind="checkin",
        event={"weight": weight, "client_name": name},
    )


def should_push_to_coach_profile(
    coach_id: str, *, already_pushed: set[str]
) -> bool:
    """True once per FitFo profile across a multi-coach fan-out."""
    profile_id = _coach_profile_id(coach_id)
    if not profile_id:
        return False
    if profile_id in already_pushed:
        return False
    already_pushed.add(profile_id)
    return True


def notify_coach_plan_needs_review(
    *,
    coach_id: str,
    client_id: str,
    client_name: str,
) -> None:
    """A generated plan is waiting for the coach to review/edit/approve."""
    if not coach_id:
        return
    name = (client_name or "").strip() or "A client"
    title = "New plan ready to review"
    body = (
        f"{name}'s plan was generated. Review in Programs — a send-ready DM draft is waiting too."
    )
    create_notification(
        coach_id=coach_id,
        client_id=client_id,
        kind="plan_needs_review",
        title=title,
        body=body,
        link_path=f"/coaching/dashboard?view=programs&review_client_id={client_id}",
    )
    profile_id = _coach_profile_id(coach_id)
    if profile_id:
        _push_to_profile(
            profile_id,
            title=title,
            body=body,
            data={"type": "coaching_plan_needs_review", "client_id": client_id},
        )
    _enqueue_reply_drafts(
        coach_id=coach_id,
        client_id=client_id,
        kind="plan_review",
        event={"client_name": name},
    )


def notify_private_call_ringing(
    *,
    coach_id: str,
    profile_id: str,
    call_id: str,
    media_mode: str = "video",
) -> None:
    """High-priority push so the client can answer an incoming private call."""
    if not coach_id or not profile_id or not call_id:
        return
    coach_label = _coach_name(coach_id)
    mode = (media_mode or "video").strip().lower()
    title = f"{coach_label} is calling"
    body = "Video call" if mode == "video" else "Audio call"
    _push_to_profile(
        profile_id,
        title=title,
        body=body,
        data={
            "type": "private_call",
            "kind": "private-call",
            "callId": call_id,
            "coachId": coach_id,
            "mediaMode": mode,
        },
    )


def _client_name(client_id: str) -> str:
    """Client's display name for coach-facing copy (preferred > name)."""
    try:
        rows = (
            get_coaching_supabase()
            .table("coaching_clients")
            .select("name, preferred_name")
            .eq("id", client_id)
            .limit(1)
            .execute()
            .data
            or []
        )
        if rows:
            row = rows[0]
            name = str(row.get("preferred_name") or row.get("name") or "").strip()
            if name:
                return name
    except Exception:
        pass
    return "A client"


def notify_client_call_scheduled(
    *,
    coach_id: str,
    profile_id: str,
    client_id: str,
    scheduled_call_id: str,
    scheduled_start_at: Optional[str],
    needs_approval: bool,
) -> None:
    """Coach booked a 1:1 call. Ask the client to confirm, or just tell them."""
    if not profile_id or not scheduled_call_id:
        return
    coach_label = _coach_name(coach_id)
    when = _format_scheduled_when(scheduled_start_at)
    if needs_approval:
        title = f"{coach_label} wants to schedule a call"
        body = f"Tap to confirm {when}." if when else "Tap to confirm the time."
    else:
        title = f"{coach_label} scheduled a call"
        body = f"You're booked for {when}." if when else "Check your schedule for the time."
    create_notification(
        client_id=client_id,
        kind="scheduled_call_requested" if needs_approval else "scheduled_call_booked",
        title=title,
        body=body,
        link_path="/coaching",
    )
    _push_to_profile(
        profile_id,
        title=title,
        body=body,
        data={
            "type": "coaching_scheduled_call",
            "kind": "scheduled-call",
            "scheduledCallId": scheduled_call_id,
            "coachId": coach_id,
            "needsApproval": needs_approval,
        },
    )


def notify_client_call_rescheduled(
    *,
    coach_id: str,
    profile_id: str,
    client_id: str,
    scheduled_call_id: str,
    scheduled_start_at: Optional[str],
    needs_approval: bool,
) -> None:
    """Coach moved a booked call to a new time."""
    if not profile_id or not scheduled_call_id:
        return
    coach_label = _coach_name(coach_id)
    when = _format_scheduled_when(scheduled_start_at)
    title = f"{coach_label} moved your call"
    if needs_approval:
        body = f"New time is {when}. Tap to confirm." if when else "Tap to confirm the new time."
    else:
        body = f"New time is {when}." if when else "Check your schedule for the new time."
    create_notification(
        client_id=client_id,
        kind="scheduled_call_moved",
        title=title,
        body=body,
        link_path="/coaching",
    )
    _push_to_profile(
        profile_id,
        title=title,
        body=body,
        data={
            "type": "coaching_scheduled_call",
            "kind": "scheduled-call",
            "scheduledCallId": scheduled_call_id,
            "coachId": coach_id,
            "needsApproval": needs_approval,
        },
    )


def notify_coach_call_response(
    *,
    coach_id: str,
    client_id: str,
    scheduled_call_id: str,
    scheduled_start_at: Optional[str],
    accepted: bool,
) -> None:
    """Client accepted or declined a call the coach asked them to confirm."""
    if not coach_id or not scheduled_call_id:
        return
    name = _client_name(client_id)
    when = _format_scheduled_when(scheduled_start_at)
    if accepted:
        title = f"{name} confirmed your call"
        body = f"Locked in for {when}." if when else "The call is locked in."
    else:
        title = f"{name} declined your call"
        body = f"They can't do {when}. Pick another time." if when else "Pick another time."
    create_notification(
        coach_id=coach_id,
        client_id=client_id,
        kind="scheduled_call_accepted" if accepted else "scheduled_call_declined",
        title=title,
        body=body,
        link_path="/coaching/dashboard?view=schedule",
    )
    profile_id = _coach_profile_id(coach_id)
    if profile_id:
        _push_to_profile(
            profile_id,
            title=title,
            body=body,
            data={
                "type": "coaching_scheduled_call_response",
                "scheduledCallId": scheduled_call_id,
                "client_id": client_id,
                "accepted": accepted,
            },
        )


def notify_scheduled_call_cancelled(
    *,
    coach_id: str,
    client_id: str,
    profile_id: str,
    scheduled_call_id: str,
    scheduled_start_at: Optional[str],
    cancelled_by: str,
) -> None:
    """Tell the other side a booked call is off."""
    if not scheduled_call_id:
        return
    when = _format_scheduled_when(scheduled_start_at)
    if cancelled_by == "coach":
        # Coach called it off, so the client is the one who needs to know.
        if not profile_id:
            return
        coach_label = _coach_name(coach_id)
        title = f"{coach_label} cancelled your call"
        body = f"The {when} call is off." if when else "The call is off."
        create_notification(
            client_id=client_id,
            kind="scheduled_call_cancelled",
            title=title,
            body=body,
            link_path="/coaching",
        )
        _push_to_profile(
            profile_id,
            title=title,
            body=body,
            data={
                "type": "coaching_scheduled_call",
                "kind": "scheduled-call",
                "scheduledCallId": scheduled_call_id,
                "coachId": coach_id,
                "cancelled": True,
            },
        )
        return

    name = _client_name(client_id)
    title = f"{name} cancelled your call"
    body = f"The {when} call is off." if when else "The call is off."
    create_notification(
        coach_id=coach_id,
        client_id=client_id,
        kind="scheduled_call_cancelled",
        title=title,
        body=body,
        link_path="/coaching/dashboard?view=schedule",
    )
    coach_profile_id = _coach_profile_id(coach_id)
    if coach_profile_id:
        _push_to_profile(
            coach_profile_id,
            title=title,
            body=body,
            data={
                "type": "coaching_scheduled_call_response",
                "scheduledCallId": scheduled_call_id,
                "client_id": client_id,
                "cancelled": True,
            },
        )


def notify_client_nutrition_ready(*, profile_id: str, client_id: str) -> None:
    """Let a client know their coach published a nutrition / meal plan."""
    title = "Your coach sent your nutrition plan"
    body = "Macros and meals are ready when you are."
    create_notification(
        client_id=client_id,
        kind="nutrition_ready",
        title=title,
        body=body,
        link_path="/coaching",
    )
    _push_to_profile(
        profile_id,
        title=title,
        body=body,
        data={"type": "coaching_nutrition_ready", "client_id": client_id},
    )


def notify_client_plan_ready(*, profile_id: str, client_id: str) -> None:
    """Let a client know their scheduled program and nutrition plan are ready."""
    title = "Your program is ready"
    body = "Workouts are on your calendar and nutrition is set up."
    create_notification(
        client_id=client_id,
        kind="plan_ready",
        title=title,
        body=body,
        link_path="/coaching",
    )
    _push_to_profile(
        profile_id,
        title=title,
        body=body,
        data={"type": "coaching_plan_ready", "client_id": client_id},
    )


def notify_coach_launch_calendar(
    *,
    coach_id: str,
    title: str,
    body: str,
    kind: str = "launch_calendar_reminder",
) -> None:
    """Daily nudge for incomplete launch-calendar posts (bell + Expo push)."""
    if not coach_id:
        return
    create_notification(
        coach_id=coach_id,
        kind=kind,
        title=title,
        body=body,
        link_path="/coaching/dashboard?view=overview",
    )
    profile_id = _coach_profile_id(coach_id)
    if profile_id:
        _push_to_profile(
            profile_id,
            title=title,
            body=body,
            data={"type": "coaching_launch_calendar", "kind": "launch_calendar"},
        )


def list_coach_notifications(coach_id: str, *, limit: int = 20) -> Dict[str, Any]:
    """Recent notifications for a coach + unread count (for the dashboard bell)."""
    try:
        rows = (
            get_coaching_supabase()
            .table("coaching_notifications")
            .select("id, kind, title, body, link_path, client_id, read_at, created_at")
            .eq("coach_id", coach_id)
            .order("created_at", desc=True)
            .limit(max(1, min(limit, 50)))
            .execute()
            .data
            or []
        )
    except Exception as exc:  # noqa: BLE001
        _LOG.info("list coach notifications failed (%s): %s", coach_id, exc)
        rows = []
    items: List[Dict[str, Any]] = list(rows)
    unread = sum(1 for r in items if not r.get("read_at"))
    return {"items": items, "unread": unread}


def mark_coach_notifications_read(
    coach_id: str, *, ids: Optional[List[str]] = None
) -> None:
    """Mark a coach's notifications read (all, or a specific set)."""
    try:
        q = (
            get_coaching_supabase()
            .table("coaching_notifications")
            .update({"read_at": "now()"})
            .eq("coach_id", coach_id)
            .is_("read_at", "null")
        )
        if ids:
            q = q.in_("id", ids)
        q.execute()
    except Exception as exc:  # noqa: BLE001
        _LOG.info("mark notifications read failed (%s): %s", coach_id, exc)


def mark_plan_needs_review_read(*, coach_id: str, client_id: str) -> None:
    """Clear the coach bell/badge entry once a pending plan is lived or approved."""
    if not coach_id or not client_id:
        return
    try:
        get_coaching_supabase().table("coaching_notifications").update(
            {"read_at": "now()"}
        ).eq("coach_id", coach_id).eq("client_id", client_id).eq(
            "kind", "plan_needs_review"
        ).is_("read_at", "null").execute()
    except Exception as exc:  # noqa: BLE001
        _LOG.info(
            "mark plan_needs_review read failed coach=%s client=%s: %s",
            coach_id,
            client_id,
            exc,
        )


def notify_call_starting_soon(
    *,
    coach_id: str,
    profile_id: str,
    client_id: str,
    scheduled_call_id: str,
    scheduled_start_at: Optional[str],
    minutes_until: int,
) -> None:
    """Nudge both sides shortly before a confirmed 1:1 begins.

    Sent once per appointment; ``reminder_sent_at`` on the row is the guard.
    Both parties get it because either one forgetting wastes the slot.
    """
    if not scheduled_call_id:
        return
    coach_label = _coach_name(coach_id)
    lead = (
        "in a few minutes"
        if minutes_until <= 1
        else f"in {minutes_until} minutes"
    )

    if profile_id:
        title = f"Call with {coach_label} {lead}"
        body = "Tap when you're ready to join."
        create_notification(
            client_id=client_id,
            kind="scheduled_call_reminder",
            title=title,
            body=body,
            link_path="/coaching",
        )
        _push_to_profile(
            profile_id,
            title=title,
            body=body,
            data={
                "type": "coaching_scheduled_call_reminder",
                "kind": "scheduled-call",
                "scheduledCallId": scheduled_call_id,
                "coachId": coach_id,
            },
        )

    coach_profile_id = _coach_profile_id(coach_id)
    name = _client_name(client_id)
    coach_title = f"Call with {name} {lead}"
    coach_body = "Open the dashboard to start it."
    create_notification(
        coach_id=coach_id,
        client_id=client_id,
        kind="scheduled_call_reminder",
        title=coach_title,
        body=coach_body,
        link_path="/coaching/dashboard?view=schedule",
    )
    if coach_profile_id:
        _push_to_profile(
            coach_profile_id,
            title=coach_title,
            body=coach_body,
            data={
                "type": "coaching_scheduled_call_reminder",
                "scheduledCallId": scheduled_call_id,
                "client_id": client_id,
            },
        )
