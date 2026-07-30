"""Friend-activity pushes: "your friend is live" and "your friend passed you".

Fired from request BackgroundTasks (presence heartbeat / workout save), so
every entry point is best-effort and must never raise. Double-send safety is
claim-based: friend_notification_log rows are inserted first (unique dedupe
key, ignore-duplicates) and pushes only go to recipients whose row was
actually inserted. A cooldown window on top keeps rapid stop/start sessions
from spamming.
"""

from __future__ import annotations

import logging
from datetime import datetime, timedelta, timezone
from typing import Dict, List, Optional

from app.services import expo_push, supabase_db
from app.services.push_send_window import local_hour

_LOG = logging.getLogger(__name__)

FRIEND_LIVE_KIND = "friend-live"
FRIEND_PASSED_KIND = "friend-passed"
FRIEND_CHALLENGE_KIND = "friend-challenge"
FRIEND_WORKOUT_TOGETHER_KIND = "friend-workout-together"
FRIEND_REQUEST_KIND = "friend-request"
FRIEND_DM_KIND = "friend-dm"

# Social pushes are real-time, so the window is wider than the 10:00–20:00
# marketing one — but never wake anyone overnight.
_QUIET_START_HOUR = 22
_QUIET_END_HOUR = 8

_LIVE_COOLDOWN = timedelta(hours=2)
_PASSED_COOLDOWN = timedelta(hours=20)

# Expo caps 100 messages per request.
_PUSH_CHUNK = 100


def _friend_display_name(user_id: str) -> str:
    try:
        profile = supabase_db.get_profile_by_id(user_id)
    except Exception:  # noqa: BLE001
        profile = None
    if profile:
        username = str(profile.get("username") or "").strip().lstrip("@")
        if username:
            return f"@{username}"
        full_name = str(profile.get("full_name") or "").strip()
        if full_name:
            return full_name
    return "Your friend"


def _is_awake_hour(timezone_name: Optional[str], *, moment: datetime) -> bool:
    hour = local_hour(moment=moment, timezone_name=timezone_name)
    return _QUIET_END_HOUR <= hour < _QUIET_START_HOUR


def _filter_awake_recipients(recipient_ids: List[str]) -> List[str]:
    if not recipient_ids:
        return []
    now = datetime.now(timezone.utc)
    timezones = supabase_db.list_profile_timezones_for_users(recipient_ids)
    return [
        recipient_id
        for recipient_id in recipient_ids
        if _is_awake_hour(timezones.get(recipient_id), moment=now)
    ]


def _eligible_recipients(
    friend_user_id: str,
    *,
    kind: str,
    dedupe_key: str,
    candidate_ids: List[str],
    cooldown: timedelta,
) -> List[str]:
    """Cooldown + quiet hours + claim, in that order. Returns claimed ids."""
    if not candidate_ids:
        return []
    since_iso = (datetime.now(timezone.utc) - cooldown).isoformat()
    recently_pinged = supabase_db.list_recent_friend_notification_recipient_ids(
        friend_user_id,
        kind=kind,
        since_iso=since_iso,
    )
    remaining = [rid for rid in candidate_ids if rid not in recently_pinged]
    remaining = _filter_awake_recipients(remaining)
    if not remaining:
        return []
    return supabase_db.claim_friend_notification_recipients(
        friend_user_id,
        kind=kind,
        dedupe_key=dedupe_key,
        recipient_ids=remaining,
    )


def _send_to_recipients(
    recipient_ids: List[str],
    *,
    title: str,
    body: str,
    data: Dict[str, object],
    log_label: str,
) -> None:
    if not recipient_ids:
        return
    token_map = supabase_db.list_primary_expo_push_tokens_for_users(recipient_ids)
    tokens = list(token_map.values())
    if not tokens:
        return
    for offset in range(0, len(tokens), _PUSH_CHUNK):
        expo_push.send_push(
            expo_push_tokens=tokens[offset : offset + _PUSH_CHUNK],
            title=title,
            body=body,
            data=data,
            log_label=log_label,
        )


def notify_friends_workout_started(
    user_id: str,
    *,
    workout_title: str,
    started_at: str,
) -> None:
    """Ping everyone who friended user_id that they just went live."""
    try:
        followers = supabase_db.list_friend_follower_ids(user_id)
        if not followers:
            return
        recipients = _eligible_recipients(
            user_id,
            kind=FRIEND_LIVE_KIND,
            dedupe_key=(started_at or "").strip() or "unknown-session",
            candidate_ids=followers,
            cooldown=_LIVE_COOLDOWN,
        )
        if not recipients:
            return
        name = _friend_display_name(user_id)
        clean_title = (workout_title or "").strip() or "a workout"
        _send_to_recipients(
            recipients,
            title=f"{name} started {clean_title}",
            body="They're on the live board now.",
            data={
                "kind": FRIEND_LIVE_KIND,
                "friendUserId": user_id,
                "dedupeKey": f"{FRIEND_LIVE_KIND}-{user_id}-{started_at}",
            },
            log_label=f"friend-live:user_id={user_id}",
        )
        _LOG.info(
            "friend-live push: actor=%s recipients=%s", user_id, len(recipients)
        )
    except Exception as exc:  # noqa: BLE001 — never break the heartbeat
        _LOG.info("friend-live push skipped (%s): %s", user_id, exc)


def notify_friends_streak_passed(user_id: str) -> None:
    """Ping followers whose leaderboard spot user_id just took."""
    try:
        overtakes = supabase_db.fetch_friend_streak_overtakes(user_id)
        if not overtakes:
            return
        passed_ids: List[str] = []
        actor_streak = 0
        for row in overtakes:
            recipient_id = str(row.get("recipient_user_id") or "").strip()
            if recipient_id:
                passed_ids.append(recipient_id)
            streak = row.get("actor_streak_days")
            if isinstance(streak, int):
                actor_streak = max(actor_streak, streak)
        today_utc = datetime.now(timezone.utc).date().isoformat()
        recipients = _eligible_recipients(
            user_id,
            kind=FRIEND_PASSED_KIND,
            dedupe_key=today_utc,
            candidate_ids=passed_ids,
            cooldown=_PASSED_COOLDOWN,
        )
        if not recipients:
            return
        name = _friend_display_name(user_id)
        if actor_streak > 0:
            body = f"They're on a {actor_streak}-day streak now. Your turn."
        else:
            body = "They moved ahead of you on the streak board."
        _send_to_recipients(
            recipients,
            title=f"{name} passed you",
            body=body,
            data={
                "kind": FRIEND_PASSED_KIND,
                "friendUserId": user_id,
                "dedupeKey": f"{FRIEND_PASSED_KIND}-{user_id}-{today_utc}",
            },
            log_label=f"friend-passed:user_id={user_id}",
        )
        _LOG.info(
            "friend-passed push: actor=%s recipients=%s", user_id, len(recipients)
        )
    except Exception as exc:  # noqa: BLE001 — never break the workout save
        _LOG.info("friend-passed push skipped (%s): %s", user_id, exc)


def _challenge_title(challenge_type: str, *, exercise_name: str | None = None) -> str:
    if challenge_type == "workout_count_week":
        return "Most workouts this week"
    if challenge_type == "exercise_pr_percent":
        label = (exercise_name or "lift").strip()
        return f"+PR on {label}"
    label = (exercise_name or "lift").strip()
    return f"Hit {label} goal"


def notify_friend_challenge_received(
    challenger_user_id: str,
    challenged_user_id: str,
    challenge_id: str,
    challenge_type: str,
) -> None:
    try:
        recipients = _filter_awake_recipients([challenged_user_id])
        if not recipients:
            return
        name = _friend_display_name(challenger_user_id)
        challenge_label = _challenge_title(challenge_type)
        _send_to_recipients(
            recipients,
            title=name,
            body=f"Challenged you to {challenge_label.lower()}.",
            data={
                "kind": FRIEND_CHALLENGE_KIND,
                "friendUserId": challenger_user_id,
                "challengeId": challenge_id,
                "dedupeKey": f"{FRIEND_CHALLENGE_KIND}-{challenge_id}",
            },
            log_label=f"friend-challenge:challenge_id={challenge_id}",
        )
    except Exception as exc:  # noqa: BLE001
        _LOG.info(
            "friend-challenge push skipped (%s -> %s): %s",
            challenger_user_id,
            challenged_user_id,
            exc,
        )


def notify_friends_workout_together_invite(
    inviter_user_id: str,
    friend_user_ids: List[str],
    workout_title: str | None,
    group_id: str | None = None,
) -> None:
    try:
        recipients = _filter_awake_recipients(friend_user_ids)
        if not recipients:
            return
        name = _friend_display_name(inviter_user_id)
        clean_title = (workout_title or "").strip() or "a workout"
        dedupe_key = datetime.now(timezone.utc).replace(second=0, microsecond=0).isoformat()
        _send_to_recipients(
            recipients,
            title=name,
            body=f"Wants to hit {clean_title} with you.",
            data={
                "kind": FRIEND_WORKOUT_TOGETHER_KIND,
                "friendUserId": inviter_user_id,
                "workoutTitle": clean_title,
                **({"groupId": group_id} if group_id else {}),
                "dedupeKey": f"{FRIEND_WORKOUT_TOGETHER_KIND}-{inviter_user_id}-{dedupe_key}",
            },
            log_label=f"friend-workout-together:inviter={inviter_user_id}",
        )
    except Exception as exc:  # noqa: BLE001
        _LOG.info(
            "friend-workout-together push skipped (%s): %s",
            inviter_user_id,
            exc,
        )


def notify_friend_request_received(
    recipient_user_id: str,
    *,
    from_user_id: str,
) -> None:
    try:
        recipients = _filter_awake_recipients([recipient_user_id])
        if not recipients:
            return
        name = _friend_display_name(from_user_id)
        _send_to_recipients(
            recipients,
            title=name,
            body="Sent you a friend request.",
            data={
                "kind": FRIEND_REQUEST_KIND,
                "friendUserId": from_user_id,
                "dedupeKey": f"{FRIEND_REQUEST_KIND}-{from_user_id}-{recipient_user_id}",
            },
            log_label=f"friend-request:{from_user_id}->{recipient_user_id}",
        )
    except Exception as exc:  # noqa: BLE001
        _LOG.info(
            "friend-request push skipped (%s -> %s): %s",
            from_user_id,
            recipient_user_id,
            exc,
        )


def notify_direct_message(
    recipient_user_id: str,
    *,
    from_user_id: str,
    thread_id: str,
    preview: str,
) -> None:
    """Push for a new DM.

    Not claim-deduped like the live/passed pushes: every message is a distinct
    event the recipient wants, and a real conversation must not be collapsed.
    Quiet hours still apply — the message is waiting in the app either way.
    """
    try:
        recipients = _filter_awake_recipients([recipient_user_id])
        if not recipients:
            return
        body = (preview or "").strip().replace("\n", " ")
        if len(body) > 120:
            body = body[:117].rstrip() + "…"
        _send_to_recipients(
            recipients,
            title=_friend_display_name(from_user_id),
            body=body or "Sent you a message.",
            data={
                "kind": FRIEND_DM_KIND,
                "friendUserId": from_user_id,
                "threadId": thread_id,
            },
            log_label=f"friend-dm:{from_user_id}->{recipient_user_id}",
        )
    except Exception as exc:  # noqa: BLE001
        _LOG.info(
            "friend-dm push skipped (%s -> %s): %s",
            from_user_id,
            recipient_user_id,
            exc,
        )
