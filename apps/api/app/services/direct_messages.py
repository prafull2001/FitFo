"""Friend-to-friend direct messages.

One thread per pair, gated on a mutual friend link. Distinct from the two chat
systems already in the app: `community_chat_messages` is one global room, and
`coaching_chat_messages` is the paid coach↔client channel. This is the private
member↔member channel that was missing.

Thread identity is the *ordered* pair (user_a_id < user_b_id) with a unique
constraint, so "my thread with X" is a point read and two people opening the
thread simultaneously cannot create duplicates — the loser of the race reads
the winner's row back.

Read state and inbox visibility are per-side (`a_last_read_at` / `b_hidden`), so
clearing your own inbox never touches the other person's history.

See sql/210_viral_social_feed.sql.
"""

from __future__ import annotations

import logging
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Tuple

from app.services import supabase_db

_LOG = logging.getLogger(__name__)

_MAX_BODY_LEN = 2000
_DEFAULT_LIMIT = 60
_MAX_LIMIT = 100
_INBOX_LIMIT = 60

# Spam guard, mirroring community_chat: N messages per window per sender.
_RATE_LIMIT_WINDOW = timedelta(seconds=10)
_RATE_LIMIT_MAX = 8

# Strip the object-replacement char clients sometimes send for stripped
# attachments, so it can't be used to post a "blank" message.
_OBJECT_REPLACEMENT = "￼"

_REPORT_REASONS = frozenset({"spam", "harassment", "hate", "nsfw", "other"})

_PREVIEW_LEN = 140


class DmError(Exception):
    """Base for expected failures the router maps to HTTP codes."""


class DmForbidden(DmError):
    pass


class DmValidation(DmError):
    pass


class DmNotFound(DmError):
    pass


def _supa():
    return supabase_db.get_supabase()


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _clean_body(raw: str) -> str:
    text = str(raw or "").replace(_OBJECT_REPLACEMENT, "").strip()
    if not text:
        raise DmValidation("Message can't be empty.")
    if len(text) > _MAX_BODY_LEN:
        raise DmValidation("Message is too long.")
    return text


def _ordered(user_one: str, user_two: str) -> Tuple[str, str]:
    """Pair key in the column order the table stores (a < b)."""
    return (user_one, user_two) if str(user_one) < str(user_two) else (user_two, user_one)


def _are_friends(user_one: str, user_two: str) -> bool:
    """Mutual link required — a one-directional follow is not a DM channel.

    `user_friends` rows are one-directional (see sql/107), and accepting a
    friend request writes both directions, so requiring both is the same as
    requiring an accepted request.
    """
    return supabase_db.is_user_friend(
        user_one, user_two
    ) and supabase_db.is_user_friend(user_two, user_one)


def _user_summary(user_id: str) -> Dict[str, Any]:
    profile = supabase_db.get_profile_by_id(user_id) or {}
    return {
        "user_id": user_id,
        "username": profile.get("username"),
        "full_name": profile.get("full_name"),
        "avatar_url": profile.get("avatar_url"),
        "location_label": profile.get("location_label"),
    }


# --- threads ---------------------------------------------------------------

def _side(thread: Dict[str, Any], viewer_id: str) -> str:
    """Which column pair belongs to the viewer: "a" or "b"."""
    return "a" if str(thread.get("user_a_id")) == str(viewer_id) else "b"


def _other_user_id(thread: Dict[str, Any], viewer_id: str) -> str:
    return (
        str(thread.get("user_b_id"))
        if _side(thread, viewer_id) == "a"
        else str(thread.get("user_a_id"))
    )


def _get_thread_row(thread_id: str) -> Dict[str, Any]:
    rows = (
        _supa()
        .table("dm_threads")
        .select("*")
        .eq("id", thread_id)
        .limit(1)
        .execute()
        .data
        or []
    )
    if not rows:
        raise DmNotFound(thread_id)
    return rows[0]


def _require_membership(thread_id: str, viewer_id: str) -> Dict[str, Any]:
    thread = _get_thread_row(thread_id)
    if str(viewer_id) not in (
        str(thread.get("user_a_id")),
        str(thread.get("user_b_id")),
    ):
        raise DmForbidden("This conversation isn't yours.")
    other_id = _other_user_id(thread, viewer_id)
    if not _are_friends(viewer_id, other_id):
        raise DmForbidden("You're no longer connected with this member.")
    return thread


def _find_thread(user_one: str, user_two: str) -> Optional[Dict[str, Any]]:
    a, b = _ordered(user_one, user_two)
    rows = (
        _supa()
        .table("dm_threads")
        .select("*")
        .eq("user_a_id", a)
        .eq("user_b_id", b)
        .limit(1)
        .execute()
        .data
        or []
    )
    return rows[0] if rows else None


def get_or_create_thread(viewer_id: str, other_user_id: str) -> Dict[str, Any]:
    """The thread with ``other_user_id``, creating it on first message intent."""
    other_user_id = str(other_user_id).strip()
    if not other_user_id or other_user_id == str(viewer_id):
        raise DmValidation("Pick someone else to message.")
    if supabase_db.get_profile_by_id(other_user_id) is None:
        raise DmNotFound(other_user_id)
    if not _are_friends(viewer_id, other_user_id):
        raise DmForbidden("You can only message friends. Send a friend request first.")

    existing = _find_thread(viewer_id, other_user_id)
    if existing is not None:
        return existing

    a, b = _ordered(viewer_id, other_user_id)
    try:
        inserted = (
            _supa()
            .table("dm_threads")
            .insert({"user_a_id": a, "user_b_id": b})
            .execute()
            .data
            or []
        )
    except Exception as exc:  # noqa: BLE001
        # Both sides opened the thread at once — the unique pair index rejected
        # the loser, so read the winner's row back.
        detail = str(exc).lower()
        if "duplicate" in detail or "unique" in detail:
            raced = _find_thread(viewer_id, other_user_id)
            if raced is not None:
                return raced
        raise
    if not inserted:
        raise DmError("Failed to open the conversation.")
    return inserted[0]


def _unread_count(thread: Dict[str, Any], viewer_id: str) -> int:
    """Messages from the other side since the viewer last read the thread."""
    side = _side(thread, viewer_id)
    last_read = thread.get("a_last_read_at" if side == "a" else "b_last_read_at")
    query = (
        _supa()
        .table("dm_messages")
        .select("id", count="exact")
        .eq("thread_id", str(thread["id"]))
        .eq("status", "visible")
        .neq("sender_id", str(viewer_id))
    )
    if last_read:
        query = query.gt("created_at", str(last_read))
    try:
        res = query.execute()
    except Exception:  # noqa: BLE001 — a badge is not worth failing the inbox
        _LOG.debug("dm: unread count failed", exc_info=True)
        return 0
    return int(getattr(res, "count", 0) or 0)


def _serialize_thread(thread: Dict[str, Any], *, viewer_id: str) -> Dict[str, Any]:
    other_id = _other_user_id(thread, viewer_id)
    preview = str(thread.get("last_message_body") or "")[:_PREVIEW_LEN]
    return {
        "id": str(thread["id"]),
        "other_user": _user_summary(other_id),
        "last_message_at": thread.get("last_message_at"),
        "last_message_preview": preview or None,
        "last_message_mine": (
            str(thread.get("last_sender_id") or "") == str(viewer_id)
            if thread.get("last_sender_id")
            else False
        ),
        "unread_count": _unread_count(thread, viewer_id),
        "created_at": thread.get("created_at"),
    }


def list_threads(viewer_id: str, *, limit: int = _INBOX_LIMIT) -> Dict[str, Any]:
    """The inbox: every non-hidden thread, most recent activity first.

    Two queries (one per pair column) rather than an `or` filter, because the
    two `dm_threads_user_*_idx` indexes each cover one side exactly.
    """
    capped = max(1, min(limit, _MAX_LIMIT))
    rows: List[Dict[str, Any]] = []
    for column, hidden_column in (("user_a_id", "a_hidden"), ("user_b_id", "b_hidden")):
        rows.extend(
            _supa()
            .table("dm_threads")
            .select("*")
            .eq(column, viewer_id)
            .eq(hidden_column, False)
            .order("last_message_at", desc=True)
            .limit(capped)
            .execute()
            .data
            or []
        )

    # An empty thread (opened but never sent) has no last_message_at; keep it
    # last rather than dropping it, so a composed-but-unsent chat isn't lost.
    # An unfriend closes the channel immediately. Do not leave the old thread
    # visible in either inbox even though its history remains retained for
    # moderation/reporting purposes.
    rows = [
        thread
        for thread in rows
        if _are_friends(viewer_id, _other_user_id(thread, viewer_id))
    ]
    rows.sort(key=lambda t: str(t.get("last_message_at") or ""), reverse=True)
    threads = [_serialize_thread(t, viewer_id=viewer_id) for t in rows[:capped]]
    return {
        "threads": threads,
        "unread_total": sum(t["unread_count"] for t in threads),
    }


def unread_total(viewer_id: str) -> int:
    """Badge count for the DM tab. Best-effort: never raises."""
    try:
        return int(list_threads(viewer_id).get("unread_total") or 0)
    except Exception:  # noqa: BLE001
        _LOG.debug("dm: unread total failed", exc_info=True)
        return 0


def hide_thread(viewer_id: str, thread_id: str) -> Dict[str, Any]:
    """Clear a thread from *your* inbox. The other side keeps their copy."""
    thread = _require_membership(thread_id, viewer_id)
    column = "a_hidden" if _side(thread, viewer_id) == "a" else "b_hidden"
    _supa().table("dm_threads").update({column: True}).eq("id", thread_id).execute()
    return {"ok": True, "thread_id": thread_id}


# --- messages --------------------------------------------------------------

def _serialize_message(row: Dict[str, Any], *, viewer_id: str) -> Dict[str, Any]:
    sender_id = str(row.get("sender_id"))
    return {
        "id": str(row["id"]),
        "thread_id": str(row.get("thread_id")),
        "sender_id": sender_id,
        "body": row.get("body") or "",
        "mine": sender_id == str(viewer_id),
        "created_at": row.get("created_at"),
    }


def list_messages(
    viewer_id: str,
    thread_id: str,
    *,
    before: Optional[str] = None,
    limit: int = _DEFAULT_LIMIT,
    mark_read: bool = True,
) -> Dict[str, Any]:
    """A page of messages, oldest-first for rendering. `before` pages backwards."""
    thread = _require_membership(thread_id, viewer_id)
    capped = max(1, min(limit, _MAX_LIMIT))

    query = (
        _supa()
        .table("dm_messages")
        .select("*")
        .eq("thread_id", thread_id)
        .eq("status", "visible")
        .order("created_at", desc=True)
        .limit(capped)
    )
    if before:
        query = query.lt("created_at", before)
    rows = query.execute().data or []

    if mark_read:
        mark_thread_read(viewer_id, thread_id)

    return {
        "thread": _serialize_thread(
            # Re-read so unread_count reflects the mark-read above.
            _get_thread_row(thread_id) if mark_read else thread,
            viewer_id=viewer_id,
        ),
        "messages": [
            _serialize_message(r, viewer_id=viewer_id) for r in reversed(rows)
        ],
        "has_more": len(rows) >= capped,
    }


def _rate_limited(sender_id: str) -> bool:
    since = (_now() - _RATE_LIMIT_WINDOW).isoformat()
    try:
        res = (
            _supa()
            .table("dm_messages")
            .select("id", count="exact")
            .eq("sender_id", sender_id)
            .gte("created_at", since)
            .execute()
        )
    except Exception:  # noqa: BLE001 — don't block a message on the guard
        _LOG.debug("dm: rate check failed", exc_info=True)
        return False
    return int(getattr(res, "count", 0) or 0) >= _RATE_LIMIT_MAX


def send_message(
    viewer_id: str,
    *,
    body: str,
    thread_id: Optional[str] = None,
    to_user_id: Optional[str] = None,
) -> Dict[str, Any]:
    """Send to an existing thread, or open one with ``to_user_id`` and send.

    Friendship is re-checked on every send, not just at thread creation — an
    unfriend has to actually close the channel.
    """
    text = _clean_body(body)

    if thread_id:
        thread = _require_membership(thread_id, viewer_id)
        other_id = _other_user_id(thread, viewer_id)
        if not _are_friends(viewer_id, other_id):
            raise DmForbidden("You're no longer connected with this member.")
    elif to_user_id:
        thread = get_or_create_thread(viewer_id, to_user_id)
        other_id = _other_user_id(thread, viewer_id)
    else:
        raise DmValidation("Pick a conversation to send to.")

    if _rate_limited(viewer_id):
        raise DmValidation("You're sending too fast. Give it a second.")

    now = _now()
    inserted = (
        _supa()
        .table("dm_messages")
        .insert(
            {"thread_id": str(thread["id"]), "sender_id": viewer_id, "body": text}
        )
        .execute()
        .data
        or []
    )
    if not inserted:
        raise DmError("Failed to send the message.")

    side = _side(thread, viewer_id)
    patch: Dict[str, Any] = {
        "last_message_at": now.isoformat(),
        "last_message_body": text[:_PREVIEW_LEN],
        "last_sender_id": viewer_id,
        # Sending marks your own side read, and un-hides the thread for the
        # recipient so a new message always resurfaces in their inbox.
        ("a_last_read_at" if side == "a" else "b_last_read_at"): now.isoformat(),
        ("b_hidden" if side == "a" else "a_hidden"): False,
    }
    try:
        _supa().table("dm_threads").update(patch).eq("id", str(thread["id"])).execute()
    except Exception:  # noqa: BLE001 — the message is already saved
        _LOG.debug("dm: thread summary update failed", exc_info=True)

    return {
        "message": _serialize_message(inserted[0], viewer_id=viewer_id),
        "thread_id": str(thread["id"]),
        "recipient_id": other_id,
    }


def mark_thread_read(viewer_id: str, thread_id: str) -> Dict[str, Any]:
    thread = _require_membership(thread_id, viewer_id)
    column = "a_last_read_at" if _side(thread, viewer_id) == "a" else "b_last_read_at"
    try:
        _supa().table("dm_threads").update({column: _now().isoformat()}).eq(
            "id", thread_id
        ).execute()
    except Exception:  # noqa: BLE001 — read cursor is not worth a 500
        _LOG.debug("dm: mark read failed", exc_info=True)
    return {"ok": True, "thread_id": thread_id}


def delete_message(viewer_id: str, message_id: str) -> Dict[str, Any]:
    """Soft-hide your own message. Only the sender may do this."""
    rows = (
        _supa()
        .table("dm_messages")
        .select("*")
        .eq("id", message_id)
        .limit(1)
        .execute()
        .data
        or []
    )
    if not rows:
        raise DmNotFound(message_id)
    message = rows[0]
    if str(message.get("sender_id")) != str(viewer_id):
        raise DmForbidden("You can only delete your own messages.")
    _supa().table("dm_messages").update({"status": "hidden"}).eq(
        "id", message_id
    ).execute()
    return {"ok": True, "message_id": message_id}


def report_message(
    viewer_id: str,
    message_id: str,
    *,
    reason: str = "other",
    note: Optional[str] = None,
) -> Dict[str, Any]:
    if reason not in _REPORT_REASONS:
        raise DmValidation("Unknown report reason.")
    rows = (
        _supa()
        .table("dm_messages")
        .select("id, thread_id, sender_id")
        .eq("id", message_id)
        .limit(1)
        .execute()
        .data
        or []
    )
    if not rows:
        raise DmNotFound(message_id)
    _require_membership(str(rows[0]["thread_id"]), viewer_id)

    try:
        _supa().table("dm_reports").insert(
            {
                "message_id": message_id,
                "reporter_id": viewer_id,
                "reason": reason,
                "note": (note or None),
            }
        ).execute()
    except Exception as exc:  # noqa: BLE001
        # Reporting the same message twice is a no-op, not an error.
        detail = str(exc).lower()
        if "duplicate" not in detail and "unique" not in detail:
            raise
    return {"ok": True, "message_id": message_id}
