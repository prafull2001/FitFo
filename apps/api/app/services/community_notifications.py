"""Push notifications for community feed social events.

Today reacting or commenting on a community post sends nothing — this module
is the sender. It is called (via BackgroundTasks or inline, at the caller's
discretion) from routers/services that mutate reactions/comments, so every
entry point here must be best-effort and never raise back into the request
path, exactly like friend_notifications.py.

Deliberately does NOT import friend_notifications — the two modules solve the
same shape of problem (claim-free, best-effort, quiet-hours-gated pushes) but
community events are much higher volume (a viral post can get hundreds of
reactions in minutes) and don't share friend_notifications' claim-log-backed
dedupe. Keeping this module standalone avoids coupling that volume difference
into the friend-notification code path.
"""

from __future__ import annotations

import logging
from datetime import datetime, timedelta, timezone
from typing import Dict, Optional, Tuple

from app.services import expo_push, supabase_db
from app.services.push_send_window import local_hour

_LOG = logging.getLogger(__name__)

POST_REACTION_KIND = "community-reaction"
POST_COMMENT_KIND = "community-comment"
COMMENT_REPLY_KIND = "community-reply"
COMMENT_REACTION_KIND = "community-comment-reaction"

# Community pushes are real-time social activity, so — like friend
# pushes — the window is wider than the 10:00-20:00 marketing one, but
# overnight is still off-limits.
_QUIET_START_HOUR = 22
_QUIET_END_HOUR = 8

# Keep in sync with _REACTION_KINDS in community.py and REACTION_EMOJI in
# apps/mobile/src/lib/community.ts. Deliberately a plain dict (not the same
# object) so an unknown/legacy kind is a lookup miss, not a KeyError.
_REACTION_EMOJI: Dict[str, str] = {
    "fire": "🔥",
    "flex": "💪",
    "clap": "👏",
    "celebrate": "🎉",
    "strong": "💯",
    "like": "👍",
    "support": "🫶",
    "mind_blown": "🤯",
    "funny": "😂",
}

_PREVIEW_MAX_LEN = 120

# Post reactions are the highest-volume event on the feed (a single popular
# post can be reacted to by the same actor's friends repeatedly as the post
# resurfaces in different feed sections). This is a per-process, best-effort
# noise reducer only — the API runs one scheduler replica but multiple web
# replicas, so it does NOT guarantee a recipient never gets two pushes for
# the same actor+post; it just cuts obvious in-process repeat sends. Entries
# older than the window are evicted on every check so the dict can't grow
# without bound.
_REACTION_COOLDOWN = timedelta(hours=6)
_recent_post_reaction_pushes: Dict[Tuple[str, str, str], datetime] = {}


def _actor_name(actor_id: str) -> str:
    try:
        profile = supabase_db.get_profile_by_id(actor_id)
    except Exception:  # noqa: BLE001
        profile = None
    if profile:
        full_name = str(profile.get("full_name") or "").strip()
        if full_name:
            return full_name
        username = str(profile.get("username") or "").strip().lstrip("@")
        if username:
            return username
    return "Someone"


def _preview(text: Optional[str]) -> str:
    """Collapse whitespace and cap to 120 chars (including the ellipsis)."""
    collapsed = " ".join((text or "").split())
    if len(collapsed) <= _PREVIEW_MAX_LEN:
        return collapsed
    return collapsed[: _PREVIEW_MAX_LEN - 1].rstrip() + "…"


def _reaction_body(kind: str, *, target: str) -> str:
    """Body copy for a reaction push. An unknown kind still gets sendable body."""
    emoji = _REACTION_EMOJI.get(kind)
    if emoji:
        return f"Reacted {emoji} to your {target}."
    return f"Reacted to your {target}."


def _is_awake_hour(timezone_name: Optional[str], *, moment: datetime) -> bool:
    hour = local_hour(moment=moment, timezone_name=timezone_name)
    return _QUIET_END_HOUR <= hour < _QUIET_START_HOUR


def _recipient_is_awake(recipient_id: str) -> bool:
    try:
        timezones = supabase_db.list_profile_timezones_for_users([recipient_id])
    except Exception:  # noqa: BLE001 — timezone lookup must not suppress social pushes
        # Match push_send_window's established behavior for an absent/invalid
        # timezone: fall back to UTC. A transient profile read should not turn
        # an otherwise deliverable notification into a silent no-op.
        _LOG.debug("community: recipient timezone lookup failed", exc_info=True)
        timezones = {}
    now = datetime.now(timezone.utc)
    return _is_awake_hour(timezones.get(recipient_id), moment=now)


def _send_to_recipient(
    recipient_id: str,
    *,
    title: str,
    body: str,
    data: Dict[str, object],
    log_label: str,
) -> None:
    token_map = supabase_db.list_primary_expo_push_tokens_for_users([recipient_id])
    token = token_map.get(recipient_id)
    if not token:
        return
    expo_push.send_push(
        expo_push_tokens=[token],
        title=title,
        body=body,
        data=data,
        log_label=log_label,
    )


def _reaction_recently_pushed(key: Tuple[str, str, str], *, now: datetime) -> bool:
    cutoff = now - _REACTION_COOLDOWN
    stale_keys = [k for k, sent_at in _recent_post_reaction_pushes.items() if sent_at < cutoff]
    for stale_key in stale_keys:
        del _recent_post_reaction_pushes[stale_key]
    last_sent = _recent_post_reaction_pushes.get(key)
    return last_sent is not None and last_sent >= cutoff


def _record_reaction_push(key: Tuple[str, str, str], *, now: datetime) -> None:
    _recent_post_reaction_pushes[key] = now


def notify_post_reaction(
    post_author_id: str,
    *,
    actor_id: str,
    post_id: str,
    kind: str,
) -> None:
    """Ping a post's author that someone reacted to it."""
    try:
        recipient = str(post_author_id or "").strip()
        actor = str(actor_id or "").strip()
        if not recipient or not actor:
            return
        if recipient == actor:
            # Reacting to your own post must be silent.
            return
        now = datetime.now(timezone.utc)
        cooldown_key = (recipient, actor, str(post_id))
        if _reaction_recently_pushed(cooldown_key, now=now):
            return
        if not _recipient_is_awake(recipient):
            return
        # Claim the cooldown only once we're actually about to attempt a
        # send, so a quiet-hours skip doesn't burn the window.
        _record_reaction_push(cooldown_key, now=now)
        name = _actor_name(actor)
        _send_to_recipient(
            recipient,
            title=f"{name} reacted to your post",
            body=_reaction_body(kind, target="post"),
            data={
                "kind": POST_REACTION_KIND,
                "friendUserId": actor,
                "postId": post_id,
                "dedupeKey": f"{POST_REACTION_KIND}:{post_id}:{actor}",
            },
            log_label=f"community-reaction:post={post_id}",
        )
    except Exception as exc:  # noqa: BLE001 — never break the request path
        _LOG.info(
            "community post-reaction push skipped (%s -> %s): %s",
            actor_id,
            post_author_id,
            exc,
        )


def notify_post_comment(
    post_author_id: str,
    *,
    actor_id: str,
    post_id: str,
    comment_id: str,
    preview: str,
) -> None:
    """Ping a post's author that someone commented on it."""
    try:
        recipient = str(post_author_id or "").strip()
        actor = str(actor_id or "").strip()
        if not recipient or not actor:
            return
        if recipient == actor:
            return
        if not _recipient_is_awake(recipient):
            return
        name = _actor_name(actor)
        body = _preview(preview) or "Left a comment on your post."
        _send_to_recipient(
            recipient,
            title=f"{name} commented on your post",
            body=body,
            data={
                "kind": POST_COMMENT_KIND,
                "friendUserId": actor,
                "postId": post_id,
                "commentId": comment_id,
                "dedupeKey": f"{POST_COMMENT_KIND}:{comment_id}",
            },
            log_label=f"community-comment:comment={comment_id}",
        )
    except Exception as exc:  # noqa: BLE001 — never break the request path
        _LOG.info(
            "community post-comment push skipped (%s -> %s): %s",
            actor_id,
            post_author_id,
            exc,
        )


def notify_comment_reply(
    parent_author_id: str,
    *,
    actor_id: str,
    post_id: str,
    comment_id: str,
    preview: str,
) -> None:
    """Ping the author of a comment that someone replied to it."""
    try:
        recipient = str(parent_author_id or "").strip()
        actor = str(actor_id or "").strip()
        if not recipient or not actor:
            return
        if recipient == actor:
            return
        if not _recipient_is_awake(recipient):
            return
        name = _actor_name(actor)
        body = _preview(preview) or "Replied to your comment."
        _send_to_recipient(
            recipient,
            title=f"{name} replied to your comment",
            body=body,
            data={
                "kind": COMMENT_REPLY_KIND,
                "friendUserId": actor,
                "postId": post_id,
                "commentId": comment_id,
                "dedupeKey": f"{COMMENT_REPLY_KIND}:{comment_id}",
            },
            log_label=f"community-reply:comment={comment_id}",
        )
    except Exception as exc:  # noqa: BLE001 — never break the request path
        _LOG.info(
            "community comment-reply push skipped (%s -> %s): %s",
            actor_id,
            parent_author_id,
            exc,
        )


def notify_comment_reaction(
    comment_author_id: str,
    *,
    actor_id: str,
    post_id: str,
    comment_id: str,
    kind: str,
) -> None:
    """Ping a comment's author that someone reacted to it."""
    try:
        recipient = str(comment_author_id or "").strip()
        actor = str(actor_id or "").strip()
        if not recipient or not actor:
            return
        if recipient == actor:
            return
        if not _recipient_is_awake(recipient):
            return
        name = _actor_name(actor)
        _send_to_recipient(
            recipient,
            title=f"{name} reacted to your comment",
            body=_reaction_body(kind, target="comment"),
            data={
                "kind": COMMENT_REACTION_KIND,
                "friendUserId": actor,
                "postId": post_id,
                "commentId": comment_id,
                "dedupeKey": f"{COMMENT_REACTION_KIND}:{comment_id}:{actor}",
            },
            log_label=f"community-comment-reaction:comment={comment_id}",
        )
    except Exception as exc:  # noqa: BLE001 — never break the request path
        _LOG.info(
            "community comment-reaction push skipped (%s -> %s): %s",
            actor_id,
            comment_author_id,
            exc,
        )
