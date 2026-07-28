"""Live coaching calls and native livestream rooms.

A coach can still schedule a live with an external join_url, but the MVP native
path is provider-backed livestreaming: the coach joins as host, paid members
join as audience, and FitFo gates every token/chat action on coaching
entitlements. Equal-duo communities may have two co-hosts publishing in the
same room.
"""

from __future__ import annotations

import os
import re
import time
import uuid
import zlib
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

from app.services.background_tasks import submit_background
from app.services.coaching_db import get_coaching_supabase
from app.services.http_cache import TtlCache, TtlCacheMap
from app.services.coaching_entitlements import (
    is_community_member_for_coach,
    require_entitlement,
)
from app.services.coaching_public import community_member_coach_ids
from app.services.profanity import censor
from app.services import coaching_live_mute
from app.services.coaching_live_mute import MutedError

_SESSION_COLS = (
    "id, coach_id, offer_id, title, description, scheduled_start_at, "
    "scheduled_end_at, status, join_url, replay_url, provider, "
    "provider_channel_id, started_at, ended_at, recording_url, is_public, "
    "created_at, updated_at"
)
_QUESTION_COLS = "id, session_id, client_id, profile_id, body, answer_body, answered_at, created_at"
_CHAT_COLS = (
    "id, session_id, user_id, coach_id, sender_role, display_name, message, "
    "message_type, deleted_at, reported_at, created_at"
)

_CREATE_FIELDS = (
    "title", "description", "offer_id", "scheduled_start_at",
    "scheduled_end_at", "status", "join_url", "replay_url",
    "provider", "provider_channel_id", "started_at", "ended_at", "recording_url",
    "is_public",
)
_AGORA_PUBLISHER = 1
_AGORA_SUBSCRIBER = 2
_DEFAULT_TOKEN_TTL_SECONDS = 7200


def _duration_env(name: str, default_seconds: int) -> timedelta:
    raw = (os.environ.get(name) or "").strip()
    try:
        seconds = int(raw) if raw else default_seconds
    except ValueError:
        seconds = default_seconds
    return timedelta(seconds=max(seconds, 60))


# How long a room may sit in status="live" past its scheduled end (coaches can
# run over) before we stop treating it as live.
_LIVE_END_GRACE = _duration_env("COACHING_LIVE_END_GRACE_SECONDS", 7200)
# Hard ceiling since a room went live with no scheduled end — protects against
# rooms left "live" forever after a crash / force-quit.
_MAX_LIVE_DURATION = _duration_env("COACHING_LIVE_MAX_DURATION_SECONDS", 21600)
_UUID_RE = re.compile(
    r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$",
    re.IGNORECASE,
)

# Hot-path caches for live join storms (notification blasts). Short TTL only —
# correctness recovers within seconds if a session ends mid-cache.
_SESSION_CACHE: TtlCacheMap[Optional[Dict[str, Any]]] = TtlCacheMap(8.0)
_PUBLIC_LIVES_LIST_CACHE: TtlCache[List[Dict[str, Any]]] = TtlCache(5.0)
_PUBLIC_CHAT_CACHE: TtlCacheMap[List[Dict[str, Any]]] = TtlCacheMap(2.5)


def _invalidate_live_caches(session_id: Optional[str] = None) -> None:
    _PUBLIC_LIVES_LIST_CACHE.clear()
    _PUBLIC_CHAT_CACHE.clear()
    if session_id:
        _SESSION_CACHE.clear()


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _parse_dt(value: Optional[str]) -> Optional[datetime]:
    if not value:
        return None
    try:
        dt = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    except ValueError:
        return None
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def _provider() -> str:
    raw = (os.environ.get("COACHING_LIVE_PROVIDER") or "agora").strip().lower()
    return raw or "agora"


def _token_ttl_seconds() -> int:
    raw = os.environ.get("AGORA_TOKEN_TTL_SECONDS")
    if not raw:
        return _DEFAULT_TOKEN_TTL_SECONDS
    try:
        return max(60, min(int(raw), 24 * 60 * 60))
    except ValueError:
        return _DEFAULT_TOKEN_TTL_SECONDS


def _safe_channel_part(value: str) -> str:
    return "".join(ch if ch.isalnum() else "_" for ch in value)[:24] or "coach"


def _uid_for(kind: str, actor_id: str) -> int:
    uid = zlib.crc32(f"{kind}:{actor_id}".encode("utf-8")) & 0xFFFFFFFF
    return uid or 1


_JACOB_NUNO_HANDLES = frozenset(
    {"jacob", "jacoboestreichercoaching", "nuno", "nunoliftz"}
)


def _coach_row_by_id(coach_id: str) -> Optional[Dict[str, Any]]:
    cid = str(coach_id or "").strip()
    if not cid:
        return None
    try:
        rows = (
            get_coaching_supabase()
            .table("coaching_coaches")
            .select("id, name, brand_name, handle, photo_url")
            .eq("id", cid)
            .limit(1)
            .execute()
            .data
            or []
        )
        return rows[0] if rows else None
    except Exception:
        return None


def _coach_display_name(coach_id: str) -> str:
    coach = _coach_row_by_id(coach_id)
    if coach:
        return coach.get("brand_name") or coach.get("name") or "Coach"
    return "Coach"


def community_path_for_coach(coach_id: str) -> Optional[str]:
    """Paid community storefront path for a coach (not an instant free join).

    Jacob & Nuno share the 2:1 offer page; everyone else uses their handle page
    where checkout lives.
    """
    coach = _coach_row_by_id(coach_id)
    if not coach:
        return None
    handle = str(coach.get("handle") or "").strip().lower().lstrip("@")
    if not handle:
        return None
    if handle in _JACOB_NUNO_HANDLES:
        return "/coaching/jacob-and-nuno"
    return f"/{handle}"


def _enrich_public_live_row(session: Dict[str, Any]) -> Dict[str, Any]:
    """Attach coach identity + paid community path for public-live CTAs."""
    row = dict(session)
    coach_id = str(row.get("coach_id") or "")
    coach = _coach_row_by_id(coach_id) if coach_id else None
    handle = (
        str(coach.get("handle") or "").strip().lower().lstrip("@") if coach else ""
    )
    row["coach_handle"] = handle or None
    row["coach_name"] = (
        (coach.get("brand_name") or coach.get("name") or "Coach") if coach else "Coach"
    )
    row["community_path"] = community_path_for_coach(coach_id) if coach_id else None
    return row


def _agora_token(channel: str, uid: int, role: str) -> Dict[str, Any]:
    app_id = (os.environ.get("AGORA_APP_ID") or "").strip()
    app_certificate = (os.environ.get("AGORA_APP_CERTIFICATE") or "").strip()
    if not app_id or not app_certificate:
        raise RuntimeError("agora_not_configured")

    try:
        from agora_token_builder import RtcTokenBuilder
    except ImportError as exc:
        raise RuntimeError("agora_token_builder_missing") from exc

    expires_at = int(time.time()) + _token_ttl_seconds()
    provider_role = _AGORA_PUBLISHER if role == "host" else _AGORA_SUBSCRIBER
    token = RtcTokenBuilder.buildTokenWithUid(
        app_id,
        app_certificate,
        channel,
        uid,
        provider_role,
        expires_at,
    )
    return {
        "app_id": app_id,
        "token": token,
        "uid": uid,
        "token_expires_at": datetime.fromtimestamp(expires_at, timezone.utc).isoformat(),
    }


def _assert_provider_ready(provider: str) -> None:
    if provider != "agora":
        raise RuntimeError("live_provider_not_supported")
    app_id = (os.environ.get("AGORA_APP_ID") or "").strip()
    app_certificate = (os.environ.get("AGORA_APP_CERTIFICATE") or "").strip()
    if not app_id or not app_certificate:
        raise RuntimeError("agora_not_configured")
    try:
        from agora_token_builder import RtcTokenBuilder  # noqa: F401
    except ImportError as exc:
        raise RuntimeError("agora_token_builder_missing") from exc


def _join_payload(session: Dict[str, Any], *, role: str, actor_id: str) -> Dict[str, Any]:
    provider = (session.get("provider") or _provider()).lower()
    if provider != "agora":
        raise RuntimeError("live_provider_not_supported")

    channel = session.get("provider_channel_id")
    if not channel:
        raise RuntimeError("live_channel_missing")

    uid = _uid_for(role, actor_id)
    token = _agora_token(str(channel), uid, role)
    return {
        "session_id": session.get("id"),
        "provider": provider,
        "app_id": token["app_id"],
        "channel": channel,
        "token": token["token"],
        "uid": token["uid"],
        "role": role,
        "status": derive_status(session),
        "title": session.get("title"),
        "token_expires_at": token["token_expires_at"],
    }


def _record_attendee(
    session_id: str,
    *,
    role: str,
    actor_id: str,
    guest_id: Optional[str] = None,
) -> None:
    payload: Dict[str, Any] = {
        "session_id": session_id,
        "role": role,
        "joined_at": _now().isoformat(),
    }
    if role == "host":
        payload["coach_id"] = actor_id
    elif guest_id:
        payload["guest_id"] = guest_id
    else:
        payload["user_id"] = actor_id
    try:
        get_coaching_supabase().table("coaching_live_attendees").insert(payload).execute()
    except Exception:
        # Attendance analytics should not block joining a paid livestream.
        pass


def _record_attendee_async(
    session_id: str,
    *,
    role: str,
    actor_id: str,
    guest_id: Optional[str] = None,
) -> None:
    """Fire-and-forget attendance row — keeps join/token latency low under bursts."""
    # Bounded pool (not a raw thread per join) so a thundering-herd join burst on
    # a popular livestream can't exhaust threads/sockets.
    submit_background(
        _record_attendee,
        session_id,
        role=role,
        actor_id=actor_id,
        guest_id=guest_id,
    )


def _is_first_audience_stream(user_id: str) -> bool:
    from app.services.coaching_stream_funnel import is_first_audience_stream

    return is_first_audience_stream(user_id)


def _enqueue_first_stream_offer(user_id: str) -> None:
    import os

    raw = (os.environ.get("COACHING_STREAM_FUNNEL_AUTO") or "").strip().lower()
    if raw not in ("1", "true", "yes"):
        return
    from app.services.coaching_stream_funnel import enqueue_first_stream_offer

    enqueue_first_stream_offer(user_id)


def _enqueue_live_outreach(session_id: str, profile_id: str, *, role: str) -> None:
    """During-live welcome DM when session id is listed in LIVE_OUTREACH_SESSION_IDS."""
    try:
        from app.services import coaching_live_outreach

        coaching_live_outreach.maybe_enqueue_join_outreach(
            session_id, profile_id, role=role
        )
    except Exception:
        pass


def _enqueue_live_outreach_poll(session_id: str) -> None:
    """Start during-live outreach polling when a configured session goes live."""
    try:
        from app.services import coaching_live_outreach

        coaching_live_outreach.maybe_enqueue_session_live_poll(session_id)
    except Exception:
        pass


def _mark_attendee_left(
    session_id: str,
    *,
    user_id: Optional[str] = None,
    guest_id: Optional[str] = None,
    coach_id: Optional[str] = None,
) -> bool:
    """Stamp left_at on the latest open attendance row. Returns True if updated."""
    if not user_id and not guest_id and not coach_id:
        return False
    now_iso = _now().isoformat()
    try:
        q = (
            get_coaching_supabase()
            .table("coaching_live_attendees")
            .select("id")
            .eq("session_id", session_id)
            .is_("left_at", "null")
            .order("joined_at", desc=True)
            .limit(1)
        )
        if user_id:
            q = q.eq("user_id", user_id).eq("role", "audience")
        elif guest_id:
            q = q.eq("guest_id", guest_id).eq("role", "audience")
        else:
            q = q.eq("coach_id", coach_id).eq("role", "host")
        rows = q.execute().data or []
        if not rows:
            return False
        attendee_id = str(rows[0]["id"])
        (
            get_coaching_supabase()
            .table("coaching_live_attendees")
            .update({"left_at": now_iso})
            .eq("id", attendee_id)
            .is_("left_at", "null")
            .execute()
        )
        return True
    except Exception:
        return False


def leave_session_as_member(profile_id: str, session_id: str) -> Dict[str, Any]:
    """Record that an entitled member left the webinar/live."""
    session = _get_session(session_id)
    if not session:
        raise LookupError("session_not_found")
    coach_id = str(session["coach_id"])
    _require_live_entitlement(profile_id, coach_id)
    left = _mark_attendee_left(session_id, user_id=profile_id)
    return {"ok": True, "left": left, "session_id": session_id}


def leave_public_session(profile_id: str, session_id: str) -> Dict[str, Any]:
    """Record that a logged-in member left a public live."""
    session = _get_session(session_id)
    if not session:
        raise LookupError("session_not_found")
    _assert_public(session)
    left = _mark_attendee_left(session_id, user_id=profile_id)
    return {"ok": True, "left": left, "session_id": session_id}


def leave_public_session_as_guest(session_id: str, guest_id: str) -> Dict[str, Any]:
    """Record that a browser guest left a public webinar/live."""
    guest = (guest_id or "").strip()
    if not _UUID_RE.match(guest):
        raise ValueError("invalid_guest_id")
    session = _get_session(session_id)
    if not session:
        raise LookupError("session_not_found")
    _assert_public(session)
    left = _mark_attendee_left(session_id, guest_id=guest)
    return {"ok": True, "left": left, "session_id": session_id}


def audience_count(session_id: str) -> int:
    """Distinct audience identities who have joined (members + guests)."""
    try:
        res = (
            get_coaching_supabase()
            .table("coaching_live_attendees")
            .select("user_id, guest_id")
            .eq("session_id", session_id)
            .eq("role", "audience")
            .execute()
        )
        identities: set[str] = set()
        for row in res.data or []:
            if not isinstance(row, dict):
                continue
            if row.get("user_id"):
                identities.add(f"user:{row['user_id']}")
            elif row.get("guest_id"):
                identities.add(f"guest:{row['guest_id']}")
        return len(identities)
    except Exception:
        return 0


def watching_now_count(session_id: str) -> int:
    """Open audience rows (joined, not yet left)."""
    try:
        res = (
            get_coaching_supabase()
            .table("coaching_live_attendees")
            .select("id")
            .eq("session_id", session_id)
            .eq("role", "audience")
            .is_("left_at", "null")
            .execute()
        )
        return len(res.data or [])
    except Exception:
        return 0


def _duration_seconds(joined_at: Any, left_at: Any) -> Optional[int]:
    if not joined_at:
        return None
    try:
        start = datetime.fromisoformat(str(joined_at).replace("Z", "+00:00"))
        end = (
            datetime.fromisoformat(str(left_at).replace("Z", "+00:00"))
            if left_at
            else _now()
        )
        if start.tzinfo is None:
            start = start.replace(tzinfo=timezone.utc)
        if end.tzinfo is None:
            end = end.replace(tzinfo=timezone.utc)
        return max(0, int((end - start).total_seconds()))
    except Exception:
        return None


def list_live_attendees(coach_id: str, session_id: str) -> Dict[str, Any]:
    """Coach roster: who joined, when, and when they left."""
    session = _get_session(session_id)
    if not session:
        raise LookupError("session_not_found")
    _assert_co_host(coach_id, session)

    res = (
        get_coaching_supabase()
        .table("coaching_live_attendees")
        .select("id, session_id, user_id, guest_id, coach_id, role, joined_at, left_at")
        .eq("session_id", session_id)
        .order("joined_at", desc=False)
        .execute()
    )
    rows = res.data or []
    attendees: List[Dict[str, Any]] = []
    for row in rows:
        if not isinstance(row, dict):
            continue
        role = str(row.get("role") or "audience")
        user_id = str(row["user_id"]) if row.get("user_id") else None
        guest_id = str(row["guest_id"]) if row.get("guest_id") else None
        if role == "host":
            display_name = _coach_display_name(str(row.get("coach_id") or coach_id))
        elif user_id:
            display_name = _client_display_name_for_profile(user_id) or "Member"
        elif guest_id:
            display_name = f"Guest {guest_id[:8]}"
        else:
            display_name = "Guest"
        joined_at = row.get("joined_at")
        left_at = row.get("left_at")
        attendees.append(
            {
                "id": row.get("id"),
                "role": role,
                "user_id": user_id,
                "guest_id": guest_id,
                "display_name": display_name,
                "joined_at": joined_at,
                "left_at": left_at,
                "watching": left_at is None and role == "audience",
                "duration_seconds": _duration_seconds(joined_at, left_at),
            }
        )

    return {
        "session_id": session_id,
        "status": derive_status(session),
        "audience_count": audience_count(session_id),
        "watching_now": watching_now_count(session_id),
        "attendees": attendees,
    }


def session_watch_url(session: Dict[str, Any]) -> Optional[str]:
    """Prefer explicit replay link, then FitFo/Agora recording URL."""
    for key in ("replay_url", "recording_url"):
        value = session.get(key)
        if isinstance(value, str) and value.strip():
            return value.strip()
    return None


def _live_is_stale(session: Dict[str, Any], now: datetime) -> bool:
    """A room stuck in status="live" because the coach never pressed End.

    Streams end cleanly via ``end_live_session`` (status → "ended"), but a
    crash, force-quit, or network drop can leave the DB row as "live" forever,
    which would otherwise make the LIVE badge stick indefinitely. Treat a room
    as no longer live once it runs well past its scheduled end, or past a hard
    ceiling since it started when no end was scheduled.
    """
    end = _parse_dt(session.get("scheduled_end_at"))
    if end and now > end + _LIVE_END_GRACE:
        return True
    started = _parse_dt(session.get("started_at")) or _parse_dt(
        session.get("scheduled_start_at")
    )
    if started and now - started > _MAX_LIVE_DURATION:
        return True
    return False


def derive_status(session: Dict[str, Any], now: Optional[datetime] = None) -> str:
    """Map stored status + schedule to a member-facing state.

    One of: scheduled | live | replay | ended | cancelled.
    """
    now = now or _now()
    raw = (session.get("status") or "scheduled").lower()
    if raw == "cancelled":
        return "cancelled"
    if raw == "live":
        if _live_is_stale(session, now):
            return "replay" if session_watch_url(session) else "ended"
        return "live"

    start = _parse_dt(session.get("scheduled_start_at"))
    end = _parse_dt(session.get("scheduled_end_at"))
    # An announced call with a start time but no end time must NOT read as
    # "live" forever once its start passes. Unlike a room the coach actually
    # went live in (status="live", healed by _live_is_stale), a still-"scheduled"
    # row is never revisited, so it would stick the LIVE badge on indefinitely.
    # Assume a bounded window so it auto-expires to replay/ended.
    effective_end = end or (start + _LIVE_END_GRACE if start else None)

    if raw == "ended" or (effective_end and now > effective_end):
        return "replay" if session_watch_url(session) else "ended"
    if start and effective_end and start <= now <= effective_end:
        return "live"
    return "scheduled"


def _community_coach_ids(coach_id: str) -> List[str]:
    try:
        ids = community_member_coach_ids(coach_id)
        return ids if ids else [coach_id]
    except Exception:
        return [coach_id]


def _can_co_host(coach_id: str, session: Dict[str, Any]) -> bool:
    session_coach = str(session.get("coach_id") or "")
    if not session_coach:
        return False
    return coach_id in _community_coach_ids(session_coach)


def _assert_co_host(coach_id: str, session: Dict[str, Any]) -> None:
    if not _can_co_host(coach_id, session):
        raise LookupError("session_not_found")


def _require_live_entitlement(profile_id: str, session_coach_id: str) -> Dict[str, Any]:
    for cid in _community_coach_ids(session_coach_id):
        try:
            ent = require_entitlement(profile_id, cid)
            if not ent.get("client_id"):
                from app.services.coaching_client import ensure_client_for_coach

                client = ensure_client_for_coach(profile_id, cid)
                if client:
                    ent = {**ent, "client_id": client.get("id")}
            return ent
        except PermissionError:
            continue

    # Community members can access lives for their coach (matches chat gating).
    for cid in _community_coach_ids(session_coach_id):
        if not is_community_member_for_coach(profile_id, cid):
            continue
        from app.services.coaching_client import ensure_client_for_coach

        client = ensure_client_for_coach(profile_id, cid)
        if not client:
            raise PermissionError("not_linked")
        return {
            "coach_id": cid,
            "profile_id": profile_id,
            "client_id": client.get("id"),
            "access_active": True,
        }
    raise PermissionError("no_entitlement")


def _get_current_live_across_community(coach_id: str) -> Optional[Dict[str, Any]]:
    for cid in _community_coach_ids(coach_id):
        session = _get_current_live(cid)
        if session:
            return session
    return None


def _list_sessions_for_community(coach_id: str) -> List[Dict[str, Any]]:
    seen: set[str] = set()
    merged: List[Dict[str, Any]] = []
    for cid in _community_coach_ids(coach_id):
        for row in list_coach_sessions(cid):
            sid = str(row.get("id") or "")
            if not sid or sid in seen:
                continue
            seen.add(sid)
            merged.append(row)
    merged.sort(key=lambda row: str(row.get("scheduled_start_at") or ""), reverse=True)
    return merged


def list_for_member(
    profile_id: str, coach_id: str, *, now: Optional[datetime] = None
) -> List[Dict[str, Any]]:
    """Entitlement-gated list of the coach's lives (cancelled excluded), each with
    a derived member-facing status."""
    # Accept entitlements to any duo/community partner coach, matching the
    # join/chat/question gates — a member entitled through the partner must not
    # see an empty "no_entitlement" list for sessions they are allowed to join.
    _require_live_entitlement(profile_id, coach_id)
    out: List[Dict[str, Any]] = []
    for s in _list_sessions_for_community(coach_id):
        status = derive_status(s, now)
        if status == "cancelled":
            continue
        row = dict(s)
        row["status"] = status
        out.append(row)
    return out


def _fetch_session_row(session_id: str) -> Optional[Dict[str, Any]]:
    res = (
        get_coaching_supabase()
        .table("coaching_live_sessions")
        .select(_SESSION_COLS)
        .eq("id", session_id)
        .limit(1)
        .execute()
    )
    rows = res.data or []
    return rows[0] if rows else None


def _get_session(session_id: str, *, use_cache: bool = True) -> Optional[Dict[str, Any]]:
    if not use_cache:
        return _fetch_session_row(session_id)
    return _SESSION_CACHE.get_or_load(session_id, lambda: _fetch_session_row(session_id))


def _expire_stale_live(session: Dict[str, Any]) -> None:
    """Best-effort: flip a room stuck in status="live" to "ended" in the DB.

    Keeps the table consistent so ``.eq("status", "live")`` queries stop
    surfacing rooms whose coach never pressed End (crash / force-quit).
    """
    sid = session.get("id")
    if not sid:
        return
    now_iso = _now().isoformat()
    try:
        get_coaching_supabase().table("coaching_live_sessions").update(
            {"status": "ended", "ended_at": session.get("ended_at") or now_iso}
        ).eq("id", sid).eq("status", "live").execute()
        _invalidate_live_caches(str(sid))
    except Exception:
        pass


def _get_current_live(coach_id: str) -> Optional[Dict[str, Any]]:
    res = (
        get_coaching_supabase()
        .table("coaching_live_sessions")
        .select(_SESSION_COLS)
        .eq("coach_id", coach_id)
        .eq("status", "live")
        .order("started_at", desc=True)
        .limit(1)
        .execute()
    )
    rows = res.data or []
    session = rows[0] if rows else None
    if session and derive_status(session) != "live":
        # Coach never pressed End — self-heal the row and report no live room.
        _expire_stale_live(session)
        return None
    return session


def ask_question(profile_id: str, session_id: str, body: str) -> Dict[str, Any]:
    """Submit a question for a live. Gated to the session's coach entitlement."""
    session = _get_session(session_id)
    if not session:
        raise LookupError("session_not_found")
    ent = _require_live_entitlement(profile_id, str(session["coach_id"]))

    text = (body or "").strip()
    if not text:
        raise ValueError("empty_question")

    payload = {
        "session_id": session_id,
        "client_id": ent.get("client_id"),
        "profile_id": profile_id,
        "body": text[:2000],
    }
    res = get_coaching_supabase().table("coaching_live_questions").insert(payload).execute()
    rows = res.data or []
    if not rows:
        raise RuntimeError("Failed to submit question")
    return rows[0]


def list_questions(profile_id: str, session_id: str) -> List[Dict[str, Any]]:
    """Questions for a live, gated to the session's coach entitlement."""
    session = _get_session(session_id)
    if not session:
        raise LookupError("session_not_found")
    _require_live_entitlement(profile_id, str(session["coach_id"]))
    res = (
        get_coaching_supabase()
        .table("coaching_live_questions")
        .select(_QUESTION_COLS)
        .eq("session_id", session_id)
        .order("created_at", desc=False)
        .execute()
    )
    return res.data or []


def summary_for_coach(coach_id: str, *, now: Optional[datetime] = None) -> Dict[str, Any]:
    """The single most relevant live for the Coach Hub card (no gating).

    Priority: live now > soonest upcoming > most recent replay > none.
    """
    now = now or _now()
    sessions = _list_sessions_for_community(coach_id)
    enriched = []
    for s in sessions:
        status = derive_status(s, now)
        if status == "cancelled":
            continue
        enriched.append((status, s))

    def _summary(status: str, s: Dict[str, Any]) -> Dict[str, Any]:
        return {
            "status": status,
            "id": s.get("id"),
            "title": s.get("title"),
            "scheduledStartAt": s.get("scheduled_start_at"),
            "joinUrl": s.get("join_url"),
            "replayUrl": session_watch_url(s),
            "provider": s.get("provider"),
            "isPublic": bool(s.get("is_public")),
        }

    live = [s for st, s in enriched if st == "live"]
    if live:
        return _summary("live", live[0])

    upcoming = sorted(
        [s for st, s in enriched if st == "scheduled" and _parse_dt(s.get("scheduled_start_at"))],
        key=lambda s: _parse_dt(s.get("scheduled_start_at")),
    )
    if upcoming:
        return _summary("scheduled", upcoming[0])

    replays = [s for st, s in enriched if st == "replay"]
    if replays:
        return _summary("replay", replays[0])

    return {"status": "none"}


# ── Coach side ───────────────────────────────────────────────────────────


def _sync_webinar_starts_at(coach_id: str, scheduled_start_at: Any) -> None:
    """Mirror the announced call onto the public webinar landing time."""
    iso = str(scheduled_start_at or "").strip()
    if not coach_id or not iso:
        return
    try:
        get_coaching_supabase().table("coaching_coaches").update(
            {"webinar_starts_at": iso}
        ).eq("id", coach_id).execute()
    except Exception:
        pass


def create_session(coach_id: str, **fields: Any) -> Dict[str, Any]:
    payload: Dict[str, Any] = {"coach_id": coach_id}
    for key in _CREATE_FIELDS:
        if fields.get(key) is not None:
            payload[key] = fields[key]
    if not payload.get("title"):
        raise ValueError("title_required")
    # Announced/upcoming calls are created with a start time and stay scheduled
    # until the coach goes live (or cancels).
    if payload.get("scheduled_start_at") and not payload.get("status"):
        payload["status"] = "scheduled"
    res = get_coaching_supabase().table("coaching_live_sessions").insert(payload).execute()
    rows = res.data or []
    if not rows:
        raise RuntimeError("Failed to create live session")
    row = rows[0]
    _sync_webinar_starts_at(coach_id, row.get("scheduled_start_at") or payload.get("scheduled_start_at"))
    return row


def start_live_session(
    coach_id: str, title: Optional[str] = None, *, is_public: bool = False
) -> Dict[str, Any]:
    """Create or reuse a live provider-backed room and return a host token.

    When ``is_public`` is set, a new room is joinable/chattable by any logged-in
    member without a coaching entitlement (free public coaching call). Reusing an
    existing community live keeps whatever visibility that room already has.
    """
    existing = _get_current_live_across_community(coach_id)
    if existing:
        if is_public and not bool(existing.get("is_public")):
            sid = str(existing["id"])
            res = (
                get_coaching_supabase()
                .table("coaching_live_sessions")
                .update({"is_public": True})
                .eq("id", sid)
                .execute()
            )
            rows = res.data or []
            if rows:
                existing = rows[0]
        _record_attendee(str(existing["id"]), role="host", actor_id=coach_id)
        _enqueue_live_outreach_poll(str(existing["id"]))
        return _join_payload(existing, role="host", actor_id=coach_id)

    provider = _provider()
    _assert_provider_ready(provider)

    session_id = str(uuid.uuid4())
    now_iso = _now().isoformat()
    channel = f"coach_{_safe_channel_part(coach_id)}_live_{session_id.replace('-', '')[:12]}"
    payload = {
        "id": session_id,
        "coach_id": coach_id,
        "title": (title or "Live coaching").strip()[:200] or "Live coaching",
        "status": "live",
        "provider": provider,
        "provider_channel_id": channel,
        "started_at": now_iso,
        "scheduled_start_at": now_iso,
        "is_public": bool(is_public),
    }
    res = get_coaching_supabase().table("coaching_live_sessions").insert(payload).execute()
    rows = res.data or []
    if not rows:
        raise RuntimeError("Failed to start live session")
    session = rows[0]
    _invalidate_live_caches()
    _record_attendee(session_id, role="host", actor_id=coach_id)
    # Best-effort "we're live" push — must never block the coach going live.
    try:
        from app.services import coaching_notifications

        coaching_notifications.notify_live_started(
            coach_id=coach_id,
            session_id=session_id,
            title=payload["title"],
            is_public=bool(is_public),
        )
    except Exception:
        pass
    _enqueue_live_outreach_poll(session_id)
    return _join_payload(session, role="host", actor_id=coach_id)


def join_session_as_coach(coach_id: str, session_id: str) -> Dict[str, Any]:
    session = _get_session(session_id)
    if not session:
        raise LookupError("session_not_found")
    _assert_co_host(coach_id, session)
    if derive_status(session) != "live":
        raise ValueError("session_not_live")
    _record_attendee(session_id, role="host", actor_id=coach_id)
    return _join_payload(session, role="host", actor_id=coach_id)


def join_session_as_member(profile_id: str, session_id: str) -> Dict[str, Any]:
    session = _get_session(session_id)
    if not session:
        raise LookupError("session_not_found")
    if derive_status(session) != "live":
        raise ValueError("session_not_live")
    if not bool(session.get("is_public")):
        _require_live_entitlement(profile_id, str(session["coach_id"]))
    first_stream = _is_first_audience_stream(profile_id)
    _record_attendee_async(session_id, role="audience", actor_id=profile_id)
    _enqueue_live_outreach(session_id, profile_id, role="audience")
    if first_stream:
        _enqueue_first_stream_offer(profile_id)
    return _join_payload(session, role="audience", actor_id=profile_id)


# ── Public (free) livestreams ────────────────────────────────────────────
#
# Public lives are joinable/chattable by any logged-in member with no coaching
# entitlement. Every public helper below asserts the session is actually flagged
# public before issuing a token or accepting chat, so the public route can never
# be used to bypass paid gating on a private coaching live.


def _assert_public(session: Dict[str, Any]) -> None:
    if not bool(session.get("is_public")):
        raise PermissionError("not_public")


def _load_public_live_sessions(*, now: Optional[datetime] = None) -> List[Dict[str, Any]]:
    res = (
        get_coaching_supabase()
        .table("coaching_live_sessions")
        .select(_SESSION_COLS)
        .eq("is_public", True)
        .eq("status", "live")
        .order("started_at", desc=True)
        .execute()
    )
    out: List[Dict[str, Any]] = []
    for s in res.data or []:
        status = derive_status(s, now)
        if status != "live":
            continue
        row = _enrich_public_live_row(s)
        row["status"] = status
        out.append(row)
    return out


def list_public_live_sessions(*, now: Optional[datetime] = None) -> List[Dict[str, Any]]:
    """All public lives currently on air, newest first, with derived status."""
    if now is not None:
        return _load_public_live_sessions(now=now)
    return _PUBLIC_LIVES_LIST_CACHE.get_or_load(lambda: _load_public_live_sessions(now=now))


def join_public_session(profile_id: str, session_id: str) -> Dict[str, Any]:
    session = _get_session(session_id)
    if not session:
        raise LookupError("session_not_found")
    _assert_public(session)
    if derive_status(session) != "live":
        raise ValueError("session_not_live")
    first_stream = _is_first_audience_stream(profile_id)
    _record_attendee_async(session_id, role="audience", actor_id=profile_id)
    _enqueue_live_outreach(session_id, profile_id, role="audience")
    if first_stream:
        _enqueue_first_stream_offer(profile_id)
    return _join_payload(session, role="audience", actor_id=profile_id)


_LIVE_SLUG_HANDLES: Dict[str, List[str]] = {
    "jacob": ["jacob", "jacoboestreichercoaching"],
    "nuno": ["nuno", "nunoliftz"],
    "jacob-and-nuno": ["jacob", "jacoboestreichercoaching", "nuno", "nunoliftz"],
}


def _coach_row_by_handle(handle: str) -> Optional[Dict[str, Any]]:
    clean = (handle or "").strip().lower().lstrip("@")
    if not clean:
        return None
    res = (
        get_coaching_supabase()
        .table("coaching_coaches")
        .select("id, name, brand_name, handle, photo_url")
        .eq("handle", clean)
        .eq("active", True)
        .limit(1)
        .execute()
    )
    rows = res.data or []
    return rows[0] if rows else None


def coach_scope_for_live_slug(slug: str) -> List[str]:
    """Coach ids (including duo/community partners) for a story/live URL slug."""
    key = (slug or "").strip().lower()
    handles = _LIVE_SLUG_HANDLES.get(key, [key] if key else [])
    scope: set[str] = set()
    for handle in handles:
        row = _coach_row_by_handle(handle)
        if row and row.get("id"):
            for cid in _community_coach_ids(str(row["id"])):
                scope.add(cid)
    return list(scope)


def get_public_live_for_slug(slug: str) -> Dict[str, Any]:
    """Current public live for Jacob/Nuno story links — no auth."""
    scope = set(coach_scope_for_live_slug(slug))
    key = (slug or "").strip().lower()
    # Story links for the duo always sell into the shared paid community page.
    community_path = (
        "/coaching/jacob-and-nuno"
        if key in {"jacob", "nuno", "jacob-and-nuno"}
        else None
    )
    if not scope:
        return {
            "status": "none",
            "session": None,
            "coach_name": None,
            "community_path": community_path,
        }
    for session in list_public_live_sessions():
        if str(session.get("coach_id") or "") in scope:
            coach_id = str(session.get("coach_id"))
            return {
                "status": "live",
                "session": session,
                "coach_name": _coach_display_name(coach_id),
                "community_path": community_path
                or session.get("community_path")
                or community_path_for_coach(coach_id),
            }
    return {
        "status": "none",
        "session": None,
        "coach_name": None,
        "community_path": community_path,
    }


def join_public_session_as_guest(session_id: str, guest_id: str) -> Dict[str, Any]:
    """Browser guest join for free public lives (story links, no FitFo account)."""
    guest = (guest_id or "").strip()
    if not _UUID_RE.match(guest):
        raise ValueError("invalid_guest_id")
    session = _get_session(session_id)
    if not session:
        raise LookupError("session_not_found")
    _assert_public(session)
    if derive_status(session) != "live":
        raise ValueError("session_not_live")
    actor_id = f"guest:{guest}"
    _record_attendee(
        session_id,
        role="audience",
        actor_id=actor_id,
        guest_id=guest,
    )
    return _join_payload(session, role="audience", actor_id=actor_id)


def list_public_chat_messages(session_id: str) -> List[Dict[str, Any]]:
    session = _get_session(session_id)
    if not session:
        raise LookupError("session_not_found")
    _assert_public(session)
    return _PUBLIC_CHAT_CACHE.get_or_load(
        session_id,
        lambda: _list_chat_messages_unchecked(session_id),
    )


def send_public_chat_message(
    profile_id: str,
    session_id: str,
    body: str,
    *,
    message_type: Optional[str] = None,
) -> Dict[str, Any]:
    session = _get_session(session_id)
    if not session:
        raise LookupError("session_not_found")
    _assert_public(session)
    if derive_status(session) == "ended":
        raise ValueError("session_ended")
    if coaching_live_mute.is_muted(str(session["coach_id"]), profile_id):
        raise MutedError("muted")
    payload = {
        "session_id": session_id,
        "user_id": profile_id,
        "sender_role": "audience",
        "display_name": _client_display_name_for_profile(profile_id) or "Guest",
        "message": _clean_chat_body(body),
        "message_type": _clean_message_type(message_type),
    }
    res = get_coaching_supabase().table("coaching_live_chat_messages").insert(payload).execute()
    rows = res.data or []
    if not rows:
        raise RuntimeError("Failed to send live chat message")
    _PUBLIC_CHAT_CACHE.clear()
    return rows[0]


def end_live_session(coach_id: str, session_id: str) -> Dict[str, Any]:
    session = _get_session(session_id)
    if not session:
        raise LookupError("session_not_found")
    _assert_co_host(coach_id, session)
    now_iso = _now().isoformat()
    res = (
        get_coaching_supabase()
        .table("coaching_live_sessions")
        .update({"status": "ended", "ended_at": now_iso, "scheduled_end_at": now_iso})
        .eq("id", session_id)
        .execute()
    )
    rows = res.data or []
    if not rows:
        raise LookupError("session_not_found")
    try:
        (
            get_coaching_supabase()
            .table("coaching_live_attendees")
            .update({"left_at": now_iso})
            .eq("session_id", session_id)
            .is_("left_at", "null")
            .execute()
        )
    except Exception:
        pass
    _invalidate_live_caches(session_id)
    # Attendance is now finalized (status ended + open rows stamped) — kick off
    # the automated attendee follow-up campaign. Feature-flag + idempotency are
    # enforced inside the job, so a duplicate end event cannot double-send.
    _enqueue_webinar_followup(session_id)
    return rows[0]


def _enqueue_webinar_followup(session_id: str) -> None:
    """Fire-and-forget the webinar follow-up campaign after a session ends."""

    def _run() -> None:
        try:
            from app.services import webinar_followup

            webinar_followup.process_session_completion(session_id)
        except Exception:
            import logging

            logging.getLogger(__name__).exception(
                "webinar followup enqueue failed session=%s", session_id
            )

    submit_background(_run)


def current_live_for_coach(coach_id: str) -> Dict[str, Any]:
    session = _get_current_live_across_community(coach_id)
    if not session:
        return {"status": "none"}
    out = dict(session)
    sid = str(session["id"])
    out["audience_count"] = audience_count(sid)
    out["watching_now"] = watching_now_count(sid)
    return out


def live_session_stats(coach_id: str, session_id: str) -> Dict[str, Any]:
    session = _get_session(session_id)
    if not session:
        raise LookupError("session_not_found")
    _assert_co_host(coach_id, session)
    return {
        "session_id": session_id,
        "status": derive_status(session),
        "audience_count": audience_count(session_id),
        "watching_now": watching_now_count(session_id),
    }


def current_live_for_member(profile_id: str, coach_id: str) -> Dict[str, Any]:
    _require_live_entitlement(profile_id, coach_id)
    session = _get_current_live_across_community(coach_id)
    return session or {"status": "none"}


def list_coach_sessions(coach_id: str) -> List[Dict[str, Any]]:
    res = (
        get_coaching_supabase()
        .table("coaching_live_sessions")
        .select(_SESSION_COLS)
        .eq("coach_id", coach_id)
        .order("scheduled_start_at", desc=True)
        .execute()
    )
    return res.data or []


def reannounce_session(coach_id: str, session_id: str) -> Dict[str, Any]:
    """Re-send the “call tonight” push for a scheduled session."""
    session = _get_session(session_id)
    if not session:
        raise LookupError("session_not_found")
    _assert_co_host(coach_id, session)
    if (session.get("status") or "").strip().lower() != "scheduled":
        raise ValueError("session_not_scheduled")
    from app.services import coaching_notifications

    is_public = bool(session.get("is_public"))
    result = coaching_notifications.notify_live_reannounce(
        coach_id=coach_id,
        session_id=str(session.get("id") or session_id),
        title=session.get("title"),
        scheduled_start_at=session.get("scheduled_start_at"),
        is_public=is_public,
    )
    recipients = int(result.get("recipients") or 0)
    tokens = int(result.get("tokens") or 0)
    if tokens <= 0:
        raise ValueError(
            "No push tokens found — nobody received the reannounce. "
            + (
                "This call is community-only; announce to the whole app if you want every FitFo user."
                if not is_public
                else "Check that users have notification permission."
            )
        )
    return {
        "ok": True,
        "session_id": str(session.get("id") or session_id),
        "is_public": is_public,
        "recipients": recipients,
        "tokens": tokens,
    }


def update_session(coach_id: str, session_id: str, **fields: Any) -> Dict[str, Any]:
    session = _get_session(session_id)
    if not session:
        raise LookupError("session_not_found")
    _assert_co_host(coach_id, session)
    patch: Dict[str, Any] = {}
    for key in _CREATE_FIELDS:
        if fields.get(key) is not None:
            patch[key] = fields[key]
    if not patch:
        raise ValueError("no_fields")
    if (patch.get("status") or "").lower() == "live":
        existing = session if session.get("started_at") else _get_session(session_id) or session
        if not patch.get("started_at") and not existing.get("started_at"):
            patch["started_at"] = _now().isoformat()
    patch["updated_at"] = _now().isoformat()
    res = (
        get_coaching_supabase()
        .table("coaching_live_sessions")
        .update(patch)
        .eq("id", session_id)
        .execute()
    )
    rows = res.data or []
    if not rows:
        raise LookupError("session_not_found")
    row = rows[0]
    if (patch.get("status") or "").lower() == "live":
        _enqueue_live_outreach_poll(session_id)
    if patch.get("scheduled_start_at") or (
        (patch.get("status") or "").lower() == "scheduled"
    ):
        _sync_webinar_starts_at(
            coach_id, row.get("scheduled_start_at") or patch.get("scheduled_start_at")
        )
    return row


def _clean_chat_body(body: str) -> str:
    text = (body or "").strip()
    if not text:
        raise ValueError("empty_message")
    return censor(text[:1000])


def _clean_message_type(value: Optional[str]) -> str:
    kind = (value or "message").strip().lower()
    return kind if kind in {"message", "reaction"} else "message"


def _looks_like_uuid(value: Optional[str]) -> bool:
    return bool(_UUID_RE.match(str(value or "").strip()))


def _profile_display_name(profile_id: str) -> Optional[str]:
    try:
        from app.services.coaching_chat_store import profile_public_display_name
        from app.services.supabase_db import get_profile_by_id

        profile = get_profile_by_id(profile_id)
        if not profile:
            return None
        return profile_public_display_name(profile)
    except Exception:
        pass
    return None


def _client_display_name_for_profile(profile_id: str) -> Optional[str]:
    try:
        rows = (
            get_coaching_supabase()
            .table("coaching_clients")
            .select("id, name, preferred_name, profile_id")
            .eq("profile_id", profile_id)
            .limit(1)
            .execute()
            .data
            or []
        )
        if rows:
            from app.services.coaching_client_chat import _client_chat_display_name

            return _client_chat_display_name(rows[0])
    except Exception:
        pass
    return _profile_display_name(profile_id)


def _client_display_name_from_entitlement(entitlement: Dict[str, Any]) -> Optional[str]:
    client_id = str(entitlement.get("client_id") or "").strip()
    if client_id:
        try:
            rows = (
                get_coaching_supabase()
                .table("coaching_clients")
                .select("id, name, preferred_name, profile_id")
                .eq("id", client_id)
                .limit(1)
                .execute()
                .data
                or []
            )
            if rows:
                from app.services.coaching_client_chat import _client_chat_display_name

                return _client_chat_display_name(rows[0])
        except Exception:
            pass
    profile_id = str(entitlement.get("profile_id") or "").strip()
    if profile_id:
        return _client_display_name_for_profile(profile_id)
    return None


def _member_display_name(entitlement: Dict[str, Any]) -> str:
    resolved = _client_display_name_from_entitlement(entitlement)
    if resolved:
        return resolved
    email = str(entitlement.get("email") or "").strip()
    if email and "@" in email:
        local = email.split("@", 1)[0].strip()
        if local and not _looks_like_uuid(local):
            return local
    return "Member"


def _resolve_chat_display_name(message: Dict[str, Any]) -> str:
    stored = str(message.get("display_name") or "").strip()
    if stored and not _looks_like_uuid(stored):
        return stored

    role = str(message.get("sender_role") or "").strip().lower()
    if role == "coach":
        coach_id = str(message.get("coach_id") or "").strip()
        return _coach_display_name(coach_id) if coach_id else "Coach"

    user_id = str(message.get("user_id") or "").strip()
    if user_id:
        resolved = _client_display_name_for_profile(user_id)
        if resolved:
            return resolved
    return "Member"


def _enrich_chat_messages(messages: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    out: List[Dict[str, Any]] = []
    for message in messages:
        resolved = _resolve_chat_display_name(message)
        if resolved != message.get("display_name"):
            out.append({**message, "display_name": resolved})
        else:
            out.append(message)
    return out


def list_chat_messages(profile_id: str, session_id: str) -> List[Dict[str, Any]]:
    session = _get_session(session_id)
    if not session:
        raise LookupError("session_not_found")
    _require_live_entitlement(profile_id, str(session["coach_id"]))
    return _list_chat_messages_unchecked(session_id)


def list_chat_messages_as_coach(coach_id: str, session_id: str) -> List[Dict[str, Any]]:
    session = _get_session(session_id)
    if not session:
        raise LookupError("session_not_found")
    _assert_co_host(coach_id, session)
    return _list_chat_messages_unchecked(session_id)


def _list_chat_messages_unchecked(session_id: str) -> List[Dict[str, Any]]:
    res = (
        get_coaching_supabase()
        .table("coaching_live_chat_messages")
        .select(_CHAT_COLS)
        .eq("session_id", session_id)
        .order("created_at", desc=False)
        .execute()
    )
    return _enrich_chat_messages(
        [row for row in (res.data or []) if not row.get("deleted_at")]
    )


def send_chat_message(
    profile_id: str,
    session_id: str,
    body: str,
    *,
    message_type: Optional[str] = None,
) -> Dict[str, Any]:
    session = _get_session(session_id)
    if not session:
        raise LookupError("session_not_found")
    if derive_status(session) == "ended":
        raise ValueError("session_ended")
    ent = _require_live_entitlement(profile_id, str(session["coach_id"]))
    if coaching_live_mute.is_muted(str(session["coach_id"]), profile_id):
        raise MutedError("muted")
    payload = {
        "session_id": session_id,
        "user_id": profile_id,
        "sender_role": "audience",
        "display_name": _member_display_name(ent),
        "message": _clean_chat_body(body),
        "message_type": _clean_message_type(message_type),
    }
    res = get_coaching_supabase().table("coaching_live_chat_messages").insert(payload).execute()
    rows = res.data or []
    if not rows:
        raise RuntimeError("Failed to send live chat message")
    return rows[0]


def send_chat_message_as_coach(
    coach_id: str,
    session_id: str,
    body: str,
    *,
    message_type: Optional[str] = None,
) -> Dict[str, Any]:
    session = _get_session(session_id)
    if not session:
        raise LookupError("session_not_found")
    _assert_co_host(coach_id, session)
    payload = {
        "session_id": session_id,
        "coach_id": coach_id,
        "sender_role": "coach",
        "display_name": _coach_display_name(coach_id),
        "message": _clean_chat_body(body),
        "message_type": _clean_message_type(message_type),
    }
    res = get_coaching_supabase().table("coaching_live_chat_messages").insert(payload).execute()
    rows = res.data or []
    if not rows:
        raise RuntimeError("Failed to send live chat message")
    return rows[0]


def delete_chat_message_as_coach(coach_id: str, session_id: str, message_id: str) -> Dict[str, Any]:
    session = _get_session(session_id)
    if not session:
        raise LookupError("session_not_found")
    _assert_co_host(coach_id, session)
    res = (
        get_coaching_supabase()
        .table("coaching_live_chat_messages")
        .update({"deleted_at": _now().isoformat(), "deleted_by": coach_id})
        .eq("id", message_id)
        .eq("session_id", session_id)
        .execute()
    )
    rows = res.data or []
    if not rows:
        raise LookupError("message_not_found")
    return rows[0]


def mute_participant_as_coach(
    coach_id: str,
    session_id: str,
    user_id: str,
    *,
    duration: str,
) -> Dict[str, Any]:
    """Mute a participant's live chat for a preset duration. Either co-host may act."""
    session = _get_session(session_id)
    if not session:
        raise LookupError("session_not_found")
    _assert_co_host(coach_id, session)
    if not str(user_id or "").strip():
        raise ValueError("invalid_user")
    return coaching_live_mute.set_mute(
        str(session["coach_id"]), str(user_id), duration=duration, muted_by=coach_id
    )


def unmute_participant_as_coach(coach_id: str, session_id: str, user_id: str) -> Dict[str, Any]:
    session = _get_session(session_id)
    if not session:
        raise LookupError("session_not_found")
    _assert_co_host(coach_id, session)
    coaching_live_mute.clear_mute(str(session["coach_id"]), str(user_id))
    return {"coach_id": str(session["coach_id"]), "user_id": str(user_id), "muted_until": None}


def list_muted_participants_as_coach(coach_id: str, session_id: str) -> List[Dict[str, Any]]:
    session = _get_session(session_id)
    if not session:
        raise LookupError("session_not_found")
    _assert_co_host(coach_id, session)
    return coaching_live_mute.list_mutes(str(session["coach_id"]))
