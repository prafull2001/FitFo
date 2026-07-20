"""Instant private 1:1 coach ↔ client Agora calls.

Separate from livestreams (`coaching_live`). Coach starts a ring; the entitled
client answers or declines. Both join the same Agora Communication channel as
publishers. Signaling is REST + poll; push notifies the client.
"""

from __future__ import annotations

import os
import time
import uuid
import zlib
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, Optional

from app.services.coaching_db import get_coaching_supabase
from app.services.coaching_entitlements import require_entitlement

_CALL_COLS = (
    "id, coach_id, client_id, client_profile_id, channel_id, status, "
    "initiated_by, media_mode, ringing_started_at, answered_at, ended_at, "
    "ended_by, created_at, updated_at"
)
_AGORA_PUBLISHER = 1
_DEFAULT_TOKEN_TTL_SECONDS = 7200
_RING_TIMEOUT_SECONDS = 45
_OPEN_STATUSES = ("ringing", "active")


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


def _uid_for(actor_id: str) -> int:
    uid = zlib.crc32(f"call:{actor_id}".encode("utf-8")) & 0xFFFFFFFF
    return uid or 1


def _assert_agora_ready() -> None:
    app_id = (os.environ.get("AGORA_APP_ID") or "").strip()
    app_certificate = (os.environ.get("AGORA_APP_CERTIFICATE") or "").strip()
    if not app_id or not app_certificate:
        raise RuntimeError("agora_not_configured")
    try:
        from agora_token_builder import RtcTokenBuilder  # noqa: F401
    except ImportError as exc:
        raise RuntimeError("agora_token_builder_missing") from exc


def _agora_publisher_token(channel: str, uid: int) -> Dict[str, Any]:
    _assert_agora_ready()
    from agora_token_builder import RtcTokenBuilder

    app_id = (os.environ.get("AGORA_APP_ID") or "").strip()
    app_certificate = (os.environ.get("AGORA_APP_CERTIFICATE") or "").strip()
    expires_at = int(time.time()) + _token_ttl_seconds()
    token = RtcTokenBuilder.buildTokenWithUid(
        app_id,
        app_certificate,
        channel,
        uid,
        _AGORA_PUBLISHER,
        expires_at,
    )
    return {
        "app_id": app_id,
        "token": token,
        "uid": uid,
        "token_expires_at": datetime.fromtimestamp(expires_at, timezone.utc).isoformat(),
    }


def _join_payload(call: Dict[str, Any], *, actor_id: str) -> Dict[str, Any]:
    channel = str(call.get("channel_id") or "")
    if not channel:
        raise RuntimeError("call_channel_missing")
    uid = _uid_for(actor_id)
    token = _agora_publisher_token(channel, uid)
    return {
        "call_id": call.get("id"),
        "provider": "agora",
        "app_id": token["app_id"],
        "channel": channel,
        "token": token["token"],
        "uid": token["uid"],
        "role": "publisher",
        "status": call.get("status"),
        "media_mode": call.get("media_mode") or "video",
        "token_expires_at": token["token_expires_at"],
        "coach_id": call.get("coach_id"),
        "client_id": call.get("client_id"),
        "client_profile_id": call.get("client_profile_id"),
    }


def _public_call(call: Dict[str, Any]) -> Dict[str, Any]:
    return {
        "id": call.get("id"),
        "coach_id": call.get("coach_id"),
        "client_id": call.get("client_id"),
        "client_profile_id": call.get("client_profile_id"),
        "status": call.get("status"),
        "media_mode": call.get("media_mode") or "video",
        "ringing_started_at": call.get("ringing_started_at"),
        "answered_at": call.get("answered_at"),
        "ended_at": call.get("ended_at"),
        "ended_by": call.get("ended_by"),
        "created_at": call.get("created_at"),
        "updated_at": call.get("updated_at"),
    }


def _get_call_row(call_id: str) -> Optional[Dict[str, Any]]:
    rows = (
        get_coaching_supabase()
        .table("coaching_private_calls")
        .select(_CALL_COLS)
        .eq("id", call_id)
        .limit(1)
        .execute()
        .data
        or []
    )
    return rows[0] if rows else None


def _update_call(call_id: str, patch: Dict[str, Any]) -> Dict[str, Any]:
    payload = dict(patch)
    payload["updated_at"] = _now().isoformat()
    rows = (
        get_coaching_supabase()
        .table("coaching_private_calls")
        .update(payload)
        .eq("id", call_id)
        .execute()
        .data
        or []
    )
    if not rows:
        raise LookupError("call_not_found")
    return rows[0]


def _maybe_miss(call: Dict[str, Any], *, now: Optional[datetime] = None) -> Dict[str, Any]:
    """Flip ringing → missed when past the ring timeout (lazy)."""
    if call.get("status") != "ringing":
        return call
    started = _parse_dt(call.get("ringing_started_at") or call.get("created_at"))
    if not started:
        return call
    clock = now or _now()
    if clock - started < timedelta(seconds=_RING_TIMEOUT_SECONDS):
        return call
    return _update_call(
        str(call["id"]),
        {
            "status": "missed",
            "ended_at": clock.isoformat(),
            "ended_by": "system",
        },
    )


def _end_coach_live_if_needed(coach_id: str) -> None:
    """1:1 calls win over livestreams — end any active live, then ring the client.

    Previously raised ``coach_already_live`` and left the coach stuck. Ending the
    live session first matches the product rule: Call from a client profile
    should tear down broadcast and start the private ring.
    """
    try:
        from app.services import coaching_live

        current = coaching_live.current_live_for_coach(coach_id)
    except Exception:
        # Live lookup failure must not block private calls.
        return

    status = str(current.get("status") or "none").lower()
    if status != "live":
        return
    session_id = str(current.get("id") or "").strip()
    if not session_id:
        raise ValueError("coach_already_live")
    try:
        coaching_live.end_live_session(coach_id, session_id)
    except Exception as exc:
        raise ValueError("coach_already_live") from exc


def _load_client_for_coach(coach_id: str, client_id: str) -> Dict[str, Any]:
    rows = (
        get_coaching_supabase()
        .table("coaching_clients")
        .select("id, coach_id, profile_id, name, preferred_name")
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


def _open_call_for_pair(
    coach_id: str, client_id: str, *, now: Optional[datetime] = None
) -> Optional[Dict[str, Any]]:
    for status in _OPEN_STATUSES:
        rows = (
            get_coaching_supabase()
            .table("coaching_private_calls")
            .select(_CALL_COLS)
            .eq("coach_id", coach_id)
            .eq("client_id", client_id)
            .eq("status", status)
            .limit(1)
            .execute()
            .data
            or []
        )
        if rows:
            return _maybe_miss(rows[0], now=now)
    return None


def _open_call_for_coach(
    coach_id: str, *, now: Optional[datetime] = None
) -> Optional[Dict[str, Any]]:
    for status in _OPEN_STATUSES:
        rows = (
            get_coaching_supabase()
            .table("coaching_private_calls")
            .select(_CALL_COLS)
            .eq("coach_id", coach_id)
            .eq("status", status)
            .order("created_at", desc=True)
            .limit(1)
            .execute()
            .data
            or []
        )
        if rows:
            call = _maybe_miss(rows[0], now=now)
            if call.get("status") in _OPEN_STATUSES:
                return call
    return None


def _open_call_for_profile(
    profile_id: str, *, now: Optional[datetime] = None
) -> Optional[Dict[str, Any]]:
    for status in _OPEN_STATUSES:
        rows = (
            get_coaching_supabase()
            .table("coaching_private_calls")
            .select(_CALL_COLS)
            .eq("client_profile_id", profile_id)
            .eq("status", status)
            .order("created_at", desc=True)
            .limit(1)
            .execute()
            .data
            or []
        )
        if rows:
            call = _maybe_miss(rows[0], now=now)
            if call.get("status") in _OPEN_STATUSES:
                return call
    return None


def start_call(
    coach_id: str,
    client_id: str,
    *,
    media_mode: str = "video",
    now: Optional[datetime] = None,
) -> Dict[str, Any]:
    """Coach starts ringing a client. Returns public call + publisher join for coach.

    Coach does not join Agora until the call is answered (join payload is still
    returned for reconnect after answer via ``join_call``). For outbound UI we
    return metadata without requiring immediate Agora connect — clients should
    call ``join_call`` once status is ``active``.
    """
    mode = (media_mode or "video").strip().lower()
    if mode not in {"video", "audio"}:
        raise ValueError("invalid_media_mode")

    client = _load_client_for_coach(coach_id, client_id)
    profile_id = str(client.get("profile_id") or "").strip()
    if not profile_id:
        # Fall back to entitlement profile if client row isn't linked yet.
        rows = (
            get_coaching_supabase()
            .table("coaching_entitlements")
            .select("profile_id, client_id, coach_id, access_active")
            .eq("coach_id", coach_id)
            .eq("client_id", client_id)
            .eq("access_active", True)
            .limit(1)
            .execute()
            .data
            or []
        )
        if not rows or not rows[0].get("profile_id"):
            raise ValueError("client_not_linked")
        profile_id = str(rows[0]["profile_id"])
    require_entitlement(profile_id, coach_id)

    clock = now or _now()
    existing = _open_call_for_pair(coach_id, client_id, now=clock)
    if existing and existing.get("status") in _OPEN_STATUSES:
        raise ValueError("call_busy")

    # Also block if coach already in another open call.
    coach_open = _open_call_for_coach(coach_id, now=clock)
    if coach_open and coach_open.get("status") in _OPEN_STATUSES:
        raise ValueError("call_busy")

    _end_coach_live_if_needed(coach_id)
    _assert_agora_ready()

    call_id = str(uuid.uuid4())
    channel = f"pc_{_safe_channel_part(coach_id)}_{call_id.replace('-', '')[:12]}"
    payload = {
        "id": call_id,
        "coach_id": coach_id,
        "client_id": client_id,
        "client_profile_id": profile_id,
        "channel_id": channel,
        "status": "ringing",
        "initiated_by": "coach",
        "media_mode": mode,
        "ringing_started_at": clock.isoformat(),
        "created_at": clock.isoformat(),
        "updated_at": clock.isoformat(),
    }
    rows = (
        get_coaching_supabase().table("coaching_private_calls").insert(payload).execute().data
        or []
    )
    if not rows:
        raise RuntimeError("Failed to start private call")
    call = rows[0]

    try:
        from app.services import coaching_notifications

        coaching_notifications.notify_private_call_ringing(
            coach_id=coach_id,
            profile_id=profile_id,
            call_id=call_id,
            media_mode=mode,
        )
    except Exception:
        pass

    # Outbound ringing: no Agora join until answered.
    return {
        **_public_call(call),
        "join": None,
    }


def get_call(
    call_id: str,
    *,
    actor: str,
    actor_id: str,
    now: Optional[datetime] = None,
) -> Dict[str, Any]:
    call = _get_call_row(call_id)
    if not call:
        raise LookupError("call_not_found")
    call = _maybe_miss(call, now=now)
    _assert_participant(call, actor=actor, actor_id=actor_id)
    return _public_call(call)


def get_active_for_coach(coach_id: str, *, now: Optional[datetime] = None) -> Dict[str, Any]:
    call = _open_call_for_coach(coach_id, now=now)
    if not call:
        return {"status": "none"}
    call = _maybe_miss(call, now=now)
    if call.get("status") not in _OPEN_STATUSES:
        return {"status": "none"}
    return _public_call(call)


def get_active_for_profile(profile_id: str, *, now: Optional[datetime] = None) -> Dict[str, Any]:
    call = _open_call_for_profile(profile_id, now=now)
    if not call:
        return {"status": "none"}
    call = _maybe_miss(call, now=now)
    if call.get("status") not in _OPEN_STATUSES:
        return {"status": "none"}
    return _public_call(call)


def _assert_participant(call: Dict[str, Any], *, actor: str, actor_id: str) -> None:
    if actor == "coach":
        if str(call.get("coach_id") or "") != str(actor_id):
            raise PermissionError("not_your_call")
        return
    if actor == "client":
        if str(call.get("client_profile_id") or "") != str(actor_id):
            raise PermissionError("not_your_call")
        return
    raise PermissionError("not_your_call")


def answer_call(profile_id: str, call_id: str, *, now: Optional[datetime] = None) -> Dict[str, Any]:
    call = _get_call_row(call_id)
    if not call:
        raise LookupError("call_not_found")
    call = _maybe_miss(call, now=now)
    _assert_participant(call, actor="client", actor_id=profile_id)
    if call.get("status") != "ringing":
        raise ValueError("call_not_ringing")
    clock = now or _now()
    call = _update_call(
        call_id,
        {"status": "active", "answered_at": clock.isoformat()},
    )
    return {
        **_public_call(call),
        "join": _join_payload(call, actor_id=profile_id),
    }


def decline_call(profile_id: str, call_id: str, *, now: Optional[datetime] = None) -> Dict[str, Any]:
    call = _get_call_row(call_id)
    if not call:
        raise LookupError("call_not_found")
    call = _maybe_miss(call, now=now)
    _assert_participant(call, actor="client", actor_id=profile_id)
    if call.get("status") != "ringing":
        raise ValueError("call_not_ringing")
    clock = now or _now()
    call = _update_call(
        call_id,
        {
            "status": "declined",
            "ended_at": clock.isoformat(),
            "ended_by": "client",
        },
    )
    return _public_call(call)


def cancel_call(coach_id: str, call_id: str, *, now: Optional[datetime] = None) -> Dict[str, Any]:
    call = _get_call_row(call_id)
    if not call:
        raise LookupError("call_not_found")
    call = _maybe_miss(call, now=now)
    _assert_participant(call, actor="coach", actor_id=coach_id)
    if call.get("status") != "ringing":
        raise ValueError("call_not_ringing")
    clock = now or _now()
    call = _update_call(
        call_id,
        {
            "status": "canceled",
            "ended_at": clock.isoformat(),
            "ended_by": "coach",
        },
    )
    return _public_call(call)


def end_call(
    *,
    actor: str,
    actor_id: str,
    call_id: str,
    now: Optional[datetime] = None,
) -> Dict[str, Any]:
    call = _get_call_row(call_id)
    if not call:
        raise LookupError("call_not_found")
    call = _maybe_miss(call, now=now)
    _assert_participant(call, actor=actor, actor_id=actor_id)
    if call.get("status") != "active":
        # Idempotent hangup if already terminal.
        if call.get("status") in {"ended", "declined", "missed", "canceled"}:
            return _public_call(call)
        raise ValueError("call_not_active")
    clock = now or _now()
    ended_by = "coach" if actor == "coach" else "client"
    call = _update_call(
        call_id,
        {
            "status": "ended",
            "ended_at": clock.isoformat(),
            "ended_by": ended_by,
        },
    )
    return _public_call(call)


def join_call(
    *,
    actor: str,
    actor_id: str,
    call_id: str,
    now: Optional[datetime] = None,
) -> Dict[str, Any]:
    """Mint a publisher token for an active call (coach after answer, or reconnect)."""
    call = _get_call_row(call_id)
    if not call:
        raise LookupError("call_not_found")
    call = _maybe_miss(call, now=now)
    _assert_participant(call, actor=actor, actor_id=actor_id)
    if call.get("status") != "active":
        raise ValueError("call_not_active")
    return {
        **_public_call(call),
        "join": _join_payload(call, actor_id=actor_id),
    }
