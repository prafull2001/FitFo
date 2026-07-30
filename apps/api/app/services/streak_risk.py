"""Evening "your streak is at risk" push — the loss-aversion re-engagement lever.

A user who has an active, meaningful streak and has not trained yet today gets
one push in their local evening warning that the streak lapses at midnight.
Mirrors the shape of ``sms_missed_day_nudge.fire_missed_workout_sms``: iterate
candidates, gate on a per-user local-hour window, build a dedupe ``kind``
string embedding the local calendar date, check ``has_notification_log``,
send, then ``insert_notification_log``.

Streak length is NOT stored on profiles — it is derived on the fly by the
Postgres RPC ``streak_leaderboard(p_user_id, p_limit)`` (reachable via
``supabase_db.fetch_streak_leaderboard``), which is the single authoritative
source for "does this user have a streak worth saving". We do not maintain a
second streak calculator here.

Calling that RPC once per user in the push-token audience would be an N+1
query storm, so instead we call it exactly once with a large ``p_limit`` and
index the result by ``user_id`` (see ``_fetch_streak_map``). The RPC's own
``where r.rank <= p_limit or r.user_id = p_user_id`` clause means any user
outside the requested rank cutoff is simply absent from the result and is
therefore treated as "no streak" (skipped). Given ``STREAK_LEADERBOARD_LIMIT``
is generous, that only excludes users who wouldn't clear MIN_STREAK_DAYS
scrutiny anyway in practice; this tradeoff is intentional and documented here
rather than hidden.

Idempotency: notification_log kind ``streak-at-risk-YYYY-MM-DD`` (local date),
same (user_id, kind, subscription_state_id=None) unique-constraint safety net
used by every other engagement push.
"""

from __future__ import annotations

import logging
from datetime import date, datetime, timezone
from typing import Any, Dict, List, Optional, Tuple

from app.services import (
    expo_push,
    habitual_training_time,
    streak_freeze,
    subscription_state,
    user_activity,
)
from app.services.push_send_window import (
    STREAK_RISK_END_HOUR,
    STREAK_RISK_PERSONAL_MIN_START_HOUR,
    is_local_streak_risk_window,
    local_hour,
)
from app.services.supabase_db import (
    fetch_streak_leaderboard,
    get_profile_timezone,
    list_primary_expo_push_tokens_for_users,
    list_user_ids_with_push_tokens,
)

_LOG = logging.getLogger(__name__)

KIND_PREFIX = "streak-at-risk-"
MIN_STREAK_DAYS = 2          # below this there is nothing to lose
PUSH_KIND = "streak-at-risk"

# Generous cutoff for the one-shot leaderboard pull described above.
STREAK_LEADERBOARD_LIMIT = 2000


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


def streak_risk_kind_for_local_date(local_date: date) -> str:
    return f"{KIND_PREFIX}{local_date.isoformat()}"


def build_message(
    streak_days: int,
    *,
    evening: bool = True,
    freeze_balance: int = 0,
) -> Tuple[str, str]:
    """Loss-aversion copy; the register escalates with what's actually at stake.

    ``evening=False`` is the behaviorally-timed variant: the member's usual
    training time has passed, but "tonight/midnight" urgency would read wrong
    at 9am, so the copy leans on the broken routine instead. A banked streak
    freeze gets one soft mention — knowing the safety net exists is itself a
    retention lever (Duolingo's freeze data), and it advertises the mechanic.
    """
    when = "tonight" if evening else "today"
    if streak_days >= 30:
        title = f"{streak_days} days on the line"
        body = (
            f"You've trained {streak_days} days straight — don't let today be "
            "the day it ends. Log a workout before midnight."
        )
    elif streak_days >= 7:
        weeks = streak_days // 7
        week_word = "week" if weeks == 1 else "weeks"
        title = f"Your {streak_days}-day streak ends at midnight"
        body = f"You're {weeks} {week_word} deep — one more workout {when} keeps it alive."
    elif evening:
        title = f"Your {streak_days}-day streak ends at midnight"
        body = "You haven't trained today yet. A quick session tonight keeps it going."
    else:
        title = f"Don't drop your {streak_days}-day streak"
        body = "Your usual training time came and went. A quick session keeps it going."
    if freeze_balance > 0 and streak_days >= 7:
        body += " (A streak freeze is banked if today truly can't happen.)"
    return title, body


def _fetch_streak_map(seed_user_id: str) -> Dict[str, int]:
    """One leaderboard pull, indexed by user_id. See module docstring for caveats."""
    try:
        rows = fetch_streak_leaderboard(seed_user_id, limit=STREAK_LEADERBOARD_LIMIT)
    except Exception as exc:
        _LOG.info("streak_risk: leaderboard fetch failed: %s", exc)
        return {}
    out: Dict[str, int] = {}
    for row in rows:
        user_id = str(row.get("user_id") or "").strip()
        if not user_id:
            continue
        out[user_id] = int(row.get("current_streak_days") or 0)
    return out


def _already_sent(*, user_id: str, kind: str) -> bool:
    try:
        return subscription_state.has_notification_log(
            user_id=user_id,
            kind=kind,
            subscription_state_id=None,
        )
    except Exception:
        return False


def _maybe_notify(
    user_id: str,
    *,
    moment: datetime,
    token: Optional[str],
    streak_days: int,
) -> bool:
    """Evaluate + notify one user. Returns True iff a push was actually sent."""
    if not token:
        return False
    if streak_days < MIN_STREAK_DAYS:
        return False

    timezone_name = get_profile_timezone(user_id)

    # Cheap pre-gate on the widest possible personal window before any
    # per-user queries: nothing ever fires before the earliest personal
    # start or after the shared end.
    hour_now = local_hour(moment=moment, timezone_name=timezone_name)
    if not (STREAK_RISK_PERSONAL_MIN_START_HOUR <= hour_now < STREAK_RISK_END_HOUR):
        return False

    # Behavioral timing: open the window shortly after this member's usual
    # training hour (falls back to the fixed evening window when unknown).
    habitual_hour = habitual_training_time.fetch_habitual_local_hour(
        user_id, timezone_name=timezone_name, now=moment
    )
    if not is_local_streak_risk_window(
        moment=moment, timezone_name=timezone_name, habitual_hour=habitual_hour
    ):
        return False

    local_day = user_activity.local_calendar_date(moment=moment, timezone_name=timezone_name)

    # Streak is already safe today — nothing to save.
    if user_activity.has_completed_workout_on_local_date(
        user_id,
        local_date=local_day,
        timezone_name=timezone_name,
    ):
        return False

    kind = streak_risk_kind_for_local_date(local_day)
    if _already_sent(user_id=user_id, kind=kind):
        return False

    try:
        freeze_balance = streak_freeze.get_balance(user_id)
    except Exception:  # noqa: BLE001
        freeze_balance = 0
    title, body = build_message(
        streak_days,
        evening=hour_now >= 17,
        freeze_balance=freeze_balance,
    )
    data: Dict[str, Any] = {"kind": PUSH_KIND, "streakDays": streak_days}
    response = expo_push.send_push(
        expo_push_tokens=[token],
        title=title,
        body=body,
        data=data,
        log_label=f"streak-risk:user_id={user_id}",
    )
    if response is None:
        # No-op / failed send (no tokens, Expo error, disabled). Don't log —
        # let the next tick retry rather than permanently suppressing it.
        return False

    subscription_state.insert_notification_log(
        user_id=user_id,
        kind=kind,
        subscription_state_id=None,
        sent_payload={"title": title, "body": body, "data": data},
        expo_response=response,
    )
    return True


def fire_streak_risk_pushes(*, now: Optional[datetime] = None) -> int:
    """Evening 'your streak is at risk' push for users who haven't trained today.

    Never raises — a bad row or a downstream exception is logged and skipped
    so one bad user can't kill the sweep, and this is safe to call from an
    APScheduler tick with no surrounding try/except.
    """
    try:
        moment = now or _utc_now()
        if moment.tzinfo is None:
            moment = moment.replace(tzinfo=timezone.utc)

        try:
            user_ids: List[str] = list_user_ids_with_push_tokens()
        except Exception as exc:
            _LOG.info("streak_risk: audience lookup failed: %s", exc)
            return 0
        if not user_ids:
            return 0

        try:
            tokens_by_user = list_primary_expo_push_tokens_for_users(user_ids)
        except Exception as exc:
            _LOG.info("streak_risk: token lookup failed: %s", exc)
            return 0

        streak_by_user = _fetch_streak_map(user_ids[0])

        sent = 0
        for user_id in user_ids:
            try:
                if _maybe_notify(
                    user_id,
                    moment=moment,
                    token=tokens_by_user.get(user_id),
                    streak_days=streak_by_user.get(user_id, 0),
                ):
                    sent += 1
            except Exception as exc:
                _LOG.info("streak_risk: per-user tick failed user=%s: %s", user_id, exc)
                continue

        if sent:
            _LOG.info("streak_risk_pushes tick: sent=%s", sent)
        return sent
    except Exception as exc:
        _LOG.info("streak_risk_pushes tick failed: %s", exc)
        return 0
