"""Launch showcase row for the streak leaderboard.

Pins Jacob at #1 with a fixed 50-day streak; real athletes rank from #2.
"""

from __future__ import annotations

import os
from functools import lru_cache
from typing import Optional

from app.schemas.leaderboard import LeaderboardEntry
from app.services import supabase_db

JACOB_SHOWCASE_EMAIL = "jacob@fitfo.app"
JACOB_SHOWCASE_STREAK_DAYS = 50
JACOB_SHOWCASE_FITFO_SCORE = 5_000
JACOB_SHOWCASE_FALLBACK_NAME = "Jacob Oestreicher"
JACOB_SHOWCASE_FALLBACK_USERNAME = "jacoboestreichercoaching"
JACOB_SHOWCASE_FALLBACK_AVATAR = "https://www.fitfo.app/assets/team/jacob1.jpeg"


def _resolve_avatar_url(url: Optional[str]) -> Optional[str]:
    clean = (url or "").strip()
    if not clean:
        return None
    if clean.startswith(("http://", "https://")):
        return clean
    try:
        from app.services.stripe_billing import public_web_url

        base = public_web_url().rstrip("/")
    except Exception:
        base = "https://www.fitfo.app"
    path = clean if clean.startswith("/") else f"/{clean}"
    return f"{base}{path}"


def jacob_showcase_enabled() -> bool:
    raw = os.getenv("LEADERBOARD_JACOB_SHOWCASE", "1").strip().lower()
    return raw not in {"0", "false", "no", "off"}


@lru_cache(maxsize=1)
def _jacob_profile() -> Optional[dict]:
    try:
        return supabase_db.get_profile_by_email(JACOB_SHOWCASE_EMAIL)
    except Exception:
        return None


def jacob_showcase_user_id() -> str:
    profile = _jacob_profile()
    user_id = str((profile or {}).get("id") or "").strip()
    if user_id:
        return user_id
    env_id = os.getenv("LEADERBOARD_JACOB_SHOWCASE_USER_ID", "").strip()
    if env_id:
        return env_id
    return "00000000-0000-4000-8000-000000000001"


def _build_showcase_entry(
    *,
    viewer_id: str,
    jacob_user_id: str,
    jacob_real: Optional[LeaderboardEntry],
    jacob_profile: Optional[dict],
) -> LeaderboardEntry:
    profile = jacob_profile or {}
    real = jacob_real
    streak = JACOB_SHOWCASE_STREAK_DAYS
    longest = max(streak, int((real.longest_streak_days if real else 0) or 0))
    total = max(streak, int((real.total_workouts if real else 0) or 0))
    fitfo_score = max(
        JACOB_SHOWCASE_FITFO_SCORE,
        int((real.fitfo_score if real else 0) or 0),
    )

    username = (
        profile.get("username")
        or JACOB_SHOWCASE_FALLBACK_USERNAME
    )
    full_name = (
        profile.get("full_name")
        or JACOB_SHOWCASE_FALLBACK_NAME
    )
    avatar_url = _resolve_avatar_url(
        profile.get("avatar_url") or JACOB_SHOWCASE_FALLBACK_AVATAR,
    )
    if real:
        if real.username:
            username = real.username
        if real.full_name:
            full_name = real.full_name
        if real.avatar_url:
            avatar_url = _resolve_avatar_url(real.avatar_url)

    return LeaderboardEntry(
        rank=1,
        user_id=jacob_user_id,
        username=username,
        full_name=full_name,
        avatar_url=avatar_url,
        current_streak_days=streak,
        longest_streak_days=longest,
        total_workouts=total,
        fitfo_score=fitfo_score,
        is_current_user=viewer_id == jacob_user_id,
        last_workout_id=real.last_workout_id if real else None,
        last_workout_title=real.last_workout_title if real else None,
        last_workout_completed_at=real.last_workout_completed_at if real else None,
        last_workout_exercise_count=real.last_workout_exercise_count if real else None,
        is_live=bool(real.is_live) if real else False,
    )


def apply_streak_showcase(
    entries: list[LeaderboardEntry],
    current_user_entry: Optional[LeaderboardEntry],
    *,
    viewer_id: str,
    limit: int,
) -> tuple[list[LeaderboardEntry], Optional[LeaderboardEntry]]:
    """Pin Jacob at rank 1 and renumber real rows from rank 2."""
    if not jacob_showcase_enabled():
        return entries, current_user_entry

    jacob_user_id = jacob_showcase_user_id()
    jacob_profile = _jacob_profile()
    jacob_in_entries = next(
        (entry for entry in entries if entry.user_id == jacob_user_id),
        None,
    )
    jacob_in_pinned = (
        current_user_entry.user_id == jacob_user_id if current_user_entry else False
    )
    jacob_real = jacob_in_entries or (
        current_user_entry if jacob_in_pinned else None
    )

    others = [entry for entry in entries if entry.user_id != jacob_user_id]
    others.sort(key=lambda entry: entry.rank)
    renumbered: list[LeaderboardEntry] = []
    for index, entry in enumerate(others[: max(limit - 1, 0)]):
        renumbered.append(
            entry.model_copy(update={"rank": index + 2}),
        )

    showcase = _build_showcase_entry(
        viewer_id=viewer_id,
        jacob_user_id=jacob_user_id,
        jacob_real=jacob_real,
        jacob_profile=jacob_profile,
    )

    if viewer_id == jacob_user_id:
        return [showcase, *renumbered], None

    adjusted_pinned = current_user_entry
    if current_user_entry and current_user_entry.user_id != jacob_user_id:
        adjusted_pinned = current_user_entry.model_copy(
            update={"rank": current_user_entry.rank + 1},
        )
    elif (
        adjusted_pinned is None
        and viewer_id
        and viewer_id != jacob_user_id
        and not any(entry.user_id == viewer_id for entry in renumbered)
    ):
        # Inserting Jacob can slice the viewer out of the top-N list when they
        # sat exactly at `limit`. Keep them as the pinned row so the rank banner
        # does not flip to "not ranked".
        dropped = next(
            (entry for entry in others if entry.user_id == viewer_id),
            None,
        )
        if dropped is not None:
            adjusted_pinned = dropped.model_copy(
                update={"rank": dropped.rank + 1},
            )

    return [showcase, *renumbered], adjusted_pinned
