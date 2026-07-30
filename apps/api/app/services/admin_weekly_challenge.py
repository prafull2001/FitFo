"""Admin ops for Challenge of the week — drop, end, and track the featured public challenge."""

from __future__ import annotations

import logging
from datetime import timedelta
from typing import Any, Dict, List, Optional

from app.services import challenge_engine, supabase_db

_LOG = logging.getLogger(__name__)

# Canonical featured seed (legacy key kept so existing rows migrate in place).
WEEKLY_SEED_KEY = "public_million_pound_month"
WEEKLY_DAYS = 7

DEFAULT_DROP = {
    "title": "4 Workouts This Week",
    "description": (
        "Show up four times before the week ends. "
        "Log any completed workout. That is the whole challenge."
    ),
    "cover_emoji": "🔥",
    "logic_mode": "competitive_race",
    "metric_type": "workout_count",
    "target_exercises": [],
    "target_value": 4,
}


def _supa():
    return supabase_db.get_supabase()


def _now():
    return challenge_engine._utc_now()


def _f(value: Any) -> float:
    try:
        return float(value) if value is not None else 0.0
    except (TypeError, ValueError):
        return 0.0


def _host_id() -> Optional[str]:
    try:
        rows = (
            _supa()
            .table("profiles")
            .select("id")
            .order("created_at", desc=False)
            .limit(1)
            .execute()
            .data
            or []
        )
        if rows:
            return str(rows[0]["id"])
    except Exception:  # noqa: BLE001
        _LOG.debug("weekly challenge host lookup failed", exc_info=True)
    return None


def get_featured_row() -> Optional[Dict[str, Any]]:
    try:
        rows = (
            _supa()
            .table("challenges")
            .select("*")
            .eq("seed_key", WEEKLY_SEED_KEY)
            .limit(1)
            .execute()
            .data
            or []
        )
        return rows[0] if rows else None
    except Exception:  # noqa: BLE001
        _LOG.exception("weekly challenge fetch failed")
        return None


def ensure_weekly_window(row: Dict[str, Any]) -> Dict[str, Any]:
    """Heal month-long / million-pound leftovers into a live weekly challenge."""
    start_dt = challenge_engine._parse_dt(row.get("start_at"))
    end_dt = challenge_engine._parse_dt(row.get("end_at"))
    title = str(row.get("title") or "")
    stale_title = "million pound" in title.lower() or "month" in title.lower()
    long_window = False
    if start_dt is not None and end_dt is not None:
        long_window = (end_dt - start_dt).total_seconds() > (WEEKLY_DAYS + 1) * 86_400
    stale_metric = str(row.get("metric_type") or "") == "total_volume" and _f(
        row.get("target_value")
    ) >= 500_000
    if not (stale_title or long_window or stale_metric):
        return row
    now = _now()
    start = now.replace(hour=0, minute=0, second=0, microsecond=0)
    patch = {
        **DEFAULT_DROP,
        "start_at": start.isoformat(),
        "end_at": (start + timedelta(days=WEEKLY_DAYS)).isoformat(),
        "status": "active",
        "is_featured": True,
        "is_official": True,
        "sort_weight": 100,
        "completed_at": None,
        "winner_user_id": None,
        "group_progress": 0,
    }
    try:
        return supabase_db.update_challenge(str(row["id"]), patch)
    except Exception:  # noqa: BLE001
        _LOG.info("weekly window heal failed", exc_info=True)
        return row


def _participant_rows(challenge_id: str) -> List[Dict[str, Any]]:
    parts = [
        p
        for p in supabase_db.list_challenge_participants(challenge_id)
        if str(p.get("invite_status")) == "accepted"
    ]
    parts.sort(key=lambda p: -_f(p.get("current_value")))
    out: List[Dict[str, Any]] = []
    for index, p in enumerate(parts):
        uid = str(p.get("user_id") or "")
        profile = supabase_db.get_profile_by_id(uid) or {}
        out.append(
            {
                "rank": index + 1,
                "user_id": uid,
                "username": profile.get("username"),
                "full_name": profile.get("full_name"),
                "avatar_url": profile.get("avatar_url"),
                "current_value": _f(p.get("current_value")),
                "hit_target": bool(p.get("hit_target")),
                "joined_at": p.get("joined_at"),
            }
        )
    return out


def get_weekly_challenge_admin() -> Dict[str, Any]:
    row = get_featured_row()
    if row:
        row = ensure_weekly_window(row)
        try:
            row = challenge_engine.recompute_challenge(row) or row
        except Exception:  # noqa: BLE001
            _LOG.debug("weekly recompute failed", exc_info=True)
        participants = _participant_rows(str(row["id"]))
        hit = sum(1 for p in participants if p["hit_target"])
        return {
            "challenge": _serialize_admin(row),
            "stats": {
                "participant_count": len(participants),
                "hit_target_count": hit,
                "group_progress": _f(row.get("group_progress")),
            },
            "leaderboard": participants[:100],
            "defaults": DEFAULT_DROP,
        }
    return {
        "challenge": None,
        "stats": {
            "participant_count": 0,
            "hit_target_count": 0,
            "group_progress": 0,
        },
        "leaderboard": [],
        "defaults": DEFAULT_DROP,
    }


def _serialize_admin(row: Dict[str, Any]) -> Dict[str, Any]:
    from app.services import public_challenges

    return {
        "id": str(row["id"]),
        "title": row.get("title") or "",
        "description": row.get("description") or "",
        "cover_emoji": row.get("cover_emoji") or "🔥",
        "logic_mode": row.get("logic_mode") or "competitive_race",
        "metric_type": row.get("metric_type") or "workout_count",
        "target_exercises": challenge_engine.target_exercises(row),
        "target_value": (
            _f(row.get("target_value")) if row.get("target_value") is not None else None
        ),
        "start_at": row.get("start_at"),
        "end_at": row.get("end_at"),
        "status": row.get("status") or "active",
        "is_featured": bool(row.get("is_featured")),
        "is_official": bool(row.get("is_official")),
        "participant_count": int(row.get("participant_count") or 0),
        "group_progress": _f(row.get("group_progress")),
        "seed_key": WEEKLY_SEED_KEY,
        "creator": public_challenges._creator_from_seed(WEEKLY_SEED_KEY),
    }


def drop_weekly_challenge(payload: Dict[str, Any]) -> Dict[str, Any]:
    """Publish / replace Challenge of the week (7-day window from today UTC)."""
    title = str(payload.get("title") or DEFAULT_DROP["title"]).strip()[:120]
    description = str(
        payload.get("description") or DEFAULT_DROP["description"]
    ).strip()[:2000]
    cover_emoji = str(payload.get("cover_emoji") or DEFAULT_DROP["cover_emoji"]).strip()[
        :8
    ] or "🔥"
    logic_mode = str(payload.get("logic_mode") or DEFAULT_DROP["logic_mode"]).strip()
    if logic_mode not in ("competitive_race", "collaborative_coop"):
        logic_mode = "competitive_race"
    metric_type = str(payload.get("metric_type") or DEFAULT_DROP["metric_type"]).strip()
    target_value = payload.get("target_value", DEFAULT_DROP["target_value"])
    try:
        target_value = float(target_value)
    except (TypeError, ValueError):
        target_value = float(DEFAULT_DROP["target_value"])  # type: ignore[arg-type]
    exercises = payload.get("target_exercises")
    if not isinstance(exercises, list):
        exercises = list(DEFAULT_DROP["target_exercises"])  # type: ignore[arg-type]
    exercises = [str(x).strip() for x in exercises if str(x).strip()][:20]

    now = _now()
    start = now.replace(hour=0, minute=0, second=0, microsecond=0)
    end = start + timedelta(days=WEEKLY_DAYS)

    patch = {
        "title": title or DEFAULT_DROP["title"],
        "description": description or DEFAULT_DROP["description"],
        "cover_emoji": cover_emoji,
        "logic_mode": logic_mode,
        "metric_type": metric_type,
        "target_exercises": exercises,
        "target_value": target_value,
        "scope": "macro_public",
        "join_policy": "open",
        "is_official": True,
        "is_featured": True,
        "sort_weight": 100,
        "status": "active",
        "start_at": start.isoformat(),
        "end_at": end.isoformat(),
        "winner_user_id": None,
        "completed_at": None,
        "group_progress": 0,
        "seed_key": WEEKLY_SEED_KEY,
        "verification_rules": {"is_required": False, "mod_type": "peer"},
    }

    from app.services import public_challenges

    existing = get_featured_row()
    if existing:
        updated = supabase_db.update_challenge(str(existing["id"]), patch)
        public_challenges._reset_participant_baselines(str(existing["id"]), updated)
        public_challenges.sync_participant_count(str(existing["id"]))
        supabase_db.create_challenge_event(
            str(existing["id"]),
            event_type="admin_dropped",
            actor_user_id=None,
            payload={"title": patch["title"], "end_at": patch["end_at"]},
        )
    else:
        host = _host_id()
        if not host:
            raise RuntimeError("No profile available to host the weekly challenge.")
        created = supabase_db.create_challenge({**patch, "host_id": host})
        supabase_db.create_challenge_event(
            str(created["id"]),
            event_type="admin_dropped",
            actor_user_id=None,
            payload={"title": patch["title"], "end_at": patch["end_at"]},
        )

    return get_weekly_challenge_admin()


def end_weekly_challenge() -> Dict[str, Any]:
    """Mark Challenge of the week complete so it falls off the mobile shelf."""
    row = get_featured_row()
    if not row:
        return get_weekly_challenge_admin()
    now = _now()
    supabase_db.update_challenge(
        str(row["id"]),
        {
            "status": "completed",
            "completed_at": now.isoformat(),
            "end_at": now.isoformat(),
            "is_featured": False,
        },
    )
    supabase_db.create_challenge_event(
        str(row["id"]),
        event_type="admin_ended",
        actor_user_id=None,
        payload={},
    )
    return get_weekly_challenge_admin()
