"""Open public challenges — the Strava-style layer on the challenges engine.

Migration 117 shipped `challenges.scope = 'macro_public'` as a schema-ready but
unbuilt value. This module is what makes it real: a browsable shelf of open
challenges anyone can self-join (no invite, no host relationship), each with a
live leaderboard and its own chat room.

Everything reuses the existing engine — progress, completion, and events all
still come from `challenge_engine` off already-logged workout data. The only new
concepts here are:

- **join_policy = 'open'**  — self-join instead of invite/accept.
- **participant_count**     — cached so browsing N challenges is not N queries.
- **rotation**              — official challenges run on rolling windows; when
  one lapses its window is rolled forward rather than left dead in the list.

Per-challenge chat (`challenge_messages`) *is* the challenge community: joining
a challenge drops you into a room with everyone chasing the same number.

See sql/210_viral_social_feed.sql.
"""

from __future__ import annotations

import logging
from datetime import timedelta
from typing import Any, Dict, List, Optional

from app.services import challenge_engine, supabase_db

_LOG = logging.getLogger(__name__)

# Rolling window length for official challenges, and how long after expiry we
# keep showing a finished one before rotating it forward.
_ROTATION_DAYS = 30
_BROWSE_LIMIT = 40

# Cap on a single public challenge so the leaderboard and chat stay usable.
DEFAULT_MAX_PARTICIPANTS = 100_000


class PublicChallengeError(Exception):
    """Base for expected failures the router maps to HTTP codes."""


class ChallengeNotFound(PublicChallengeError):
    pass


class NotJoinable(PublicChallengeError):
    pass


def _supa():
    return supabase_db.get_supabase()


def _now():
    return challenge_engine._utc_now()


def _f(value: Any) -> float:
    try:
        return float(value) if value is not None else 0.0
    except (TypeError, ValueError):
        return 0.0


# --- rotation --------------------------------------------------------------

def next_wave_start(now) -> "Any":
    """The upcoming Monday 00:00 UTC (today, if it is Monday).

    Official challenges rotate onto a fixed weekly calendar rather than
    restarting the moment they lapse: a visible shared start day ("starts
    Monday") turns the shelf into scheduled cohort moments people can see
    coming — the anchor mechanic from the community-feed research — instead
    of a rolling window nobody can anticipate.
    """
    today = now.replace(hour=0, minute=0, second=0, microsecond=0)
    return today + timedelta(days=(7 - today.weekday()) % 7)


def _rotate_if_lapsed(challenge: Dict[str, Any]) -> Dict[str, Any]:
    """Roll an official challenge's window forward once it has ended.

    Official challenges are evergreen: "100 Bench Reps" should always be
    joinable. Rather than seeding a new row every month, an ended official
    challenge gets a fresh window and its participants' baselines reset by the
    engine on the next recompute. The fresh window opens on the next weekly
    wave start (see next_wave_start); until then the challenge sits in
    `pending` as a browsable, joinable upcoming challenge, and the engine
    promotes it to active once the start passes.

    Member-created public challenges are left alone — they end when they end.
    """
    if not challenge.get("is_official"):
        return challenge
    if str(challenge.get("status")) not in ("completed", "archived"):
        return challenge

    now = _now()
    end_dt = challenge_engine._parse_dt(challenge.get("end_at"))
    if end_dt is not None and now < end_dt:
        return challenge

    start = next_wave_start(now)
    patch = {
        "status": "active" if start <= now else "pending",
        "start_at": start.isoformat(),
        "end_at": (start + timedelta(days=_ROTATION_DAYS)).isoformat(),
        "winner_user_id": None,
        "completed_at": None,
        "group_progress": 0,
    }
    try:
        rotated = supabase_db.update_challenge(str(challenge["id"]), patch)
    except Exception as exc:  # noqa: BLE001 — a stale row beats a 500
        _LOG.info("public challenge rotation failed: %s", exc)
        return challenge

    # New window ⇒ everyone's progress restarts from here.
    _reset_participant_baselines(str(challenge["id"]), rotated)
    supabase_db.create_challenge_event(
        str(challenge["id"]),
        event_type="rotated",
        actor_user_id=None,
        payload={"start_at": patch["start_at"], "end_at": patch["end_at"]},
    )
    return rotated


def _reset_participant_baselines(
    challenge_id: str, challenge: Dict[str, Any]
) -> None:
    for p in supabase_db.list_challenge_participants(challenge_id):
        if str(p.get("invite_status")) != "accepted":
            continue
        try:
            supabase_db.update_challenge_participant(
                str(p["id"]),
                {
                    "current_value": 0,
                    "hit_target": False,
                    "baseline_value": challenge_engine.baseline_value(
                        challenge, str(p["user_id"])
                    ),
                },
            )
        except Exception:  # noqa: BLE001 — one bad row must not stop rotation
            _LOG.debug("baseline reset failed", exc_info=True)


# --- counts ----------------------------------------------------------------

def sync_participant_count(challenge_id: str) -> int:
    """Recount accepted participants and cache it on the challenge row."""
    try:
        res = (
            _supa()
            .table("challenge_participants")
            .select("id", count="exact")
            .eq("challenge_id", challenge_id)
            .eq("invite_status", "accepted")
            .execute()
        )
        total = int(getattr(res, "count", 0) or 0)
    except Exception:  # noqa: BLE001
        _LOG.debug("participant recount failed", exc_info=True)
        return 0
    try:
        _supa().table("challenges").update({"participant_count": total}).eq(
            "id", challenge_id
        ).execute()
    except Exception:  # noqa: BLE001 — display counter only
        _LOG.debug("participant_count sync failed", exc_info=True)
    return total


# --- browse ----------------------------------------------------------------

def _serialize_summary(
    row: Dict[str, Any], *, joined: bool, my_value: float = 0.0
) -> Dict[str, Any]:
    """The browse-card shape: enough to decide whether to join, nothing more."""
    return {
        "id": str(row["id"]),
        "title": row.get("title") or "",
        "description": row.get("description"),
        "cover_emoji": row.get("cover_emoji") or "🏆",
        "logic_mode": row.get("logic_mode") or "competitive_race",
        "metric_type": row.get("metric_type"),
        "target_exercises": challenge_engine.target_exercises(row),
        "target_value": (
            _f(row.get("target_value")) if row.get("target_value") is not None else None
        ),
        "start_at": row.get("start_at"),
        "end_at": row.get("end_at"),
        "status": row.get("status") or "active",
        "is_official": bool(row.get("is_official")),
        "is_featured": bool(row.get("is_featured")),
        "participant_count": int(row.get("participant_count") or 0),
        "group_progress": _f(row.get("group_progress")),
        "joined": joined,
        "my_value": my_value,
    }


def list_public_challenges(
    profile_id: str, *, limit: int = _BROWSE_LIMIT
) -> Dict[str, Any]:
    """The browse shelf: open challenges, joined ones marked and hoisted."""
    rows = (
        _supa()
        .table("challenges")
        .select("*")
        .eq("scope", "macro_public")
        .eq("join_policy", "open")
        .order("is_featured", desc=True)
        .order("sort_weight", desc=True)
        .order("created_at", desc=True)
        .limit(max(1, min(limit, 100)))
        .execute()
        .data
        or []
    )
    rows = [_rotate_if_lapsed(row) for row in rows]

    my_parts = _my_participations(profile_id, [str(r["id"]) for r in rows])
    out: List[Dict[str, Any]] = []
    for row in rows:
        part = my_parts.get(str(row["id"]))
        joined = bool(part and str(part.get("invite_status")) == "accepted")
        out.append(
            _serialize_summary(
                row,
                joined=joined,
                my_value=_f(part.get("current_value")) if part else 0.0,
            )
        )

    # Joined challenges lead — what you're already in is what you care about.
    out.sort(key=lambda c: (not c["joined"], not c["is_featured"]))
    return {"challenges": out}


def _my_participations(
    profile_id: str, challenge_ids: List[str]
) -> Dict[str, Dict[str, Any]]:
    if not challenge_ids:
        return {}
    rows = (
        _supa()
        .table("challenge_participants")
        .select("challenge_id, invite_status, current_value, role")
        .eq("user_id", profile_id)
        .in_("challenge_id", challenge_ids)
        .execute()
        .data
        or []
    )
    return {str(r["challenge_id"]): r for r in rows}


# --- detail + leaderboard --------------------------------------------------

def _user_summary(user_id: str) -> Dict[str, Any]:
    profile = supabase_db.get_profile_by_id(user_id) or {}
    return {
        "user_id": user_id,
        "username": profile.get("username"),
        "full_name": profile.get("full_name"),
        "avatar_url": profile.get("avatar_url"),
        "location_label": profile.get("location_label"),
    }


def get_public_challenge(
    profile_id: str, challenge_id: str, *, leaderboard_limit: int = 50
) -> Dict[str, Any]:
    """Detail view with a ranked leaderboard. Readable without joining."""
    challenge = supabase_db.get_challenge(challenge_id)
    if challenge is None or str(challenge.get("scope")) != "macro_public":
        raise ChallengeNotFound(challenge_id)
    challenge = _rotate_if_lapsed(challenge)
    challenge = challenge_engine.recompute_challenge(challenge) or challenge

    participants = [
        p
        for p in supabase_db.list_challenge_participants(challenge_id)
        if str(p.get("invite_status")) == "accepted"
    ]
    participants.sort(key=lambda p: -_f(p.get("current_value")))

    my_part = next(
        (p for p in participants if str(p.get("user_id")) == str(profile_id)), None
    )
    my_rank = (
        participants.index(my_part) + 1 if my_part is not None else None
    )

    # Leaderboard rows are capped, but the viewer always appears — being ranked
    # #812 and not seeing yourself is the fastest way to lose someone.
    top = participants[: max(1, min(leaderboard_limit, 200))]
    if my_part is not None and my_part not in top:
        top = top + [my_part]

    leaderboard = [
        {
            "rank": participants.index(p) + 1,
            "value": _f(p.get("current_value")),
            "hit_target": bool(p.get("hit_target")),
            "is_me": str(p.get("user_id")) == str(profile_id),
            "user": _user_summary(str(p.get("user_id"))),
        }
        for p in top
    ]

    summary = _serialize_summary(
        challenge,
        joined=my_part is not None,
        my_value=_f(my_part.get("current_value")) if my_part else 0.0,
    )
    return {
        **summary,
        "my_rank": my_rank,
        "leaderboard": leaderboard,
        "messages": [
            _serialize_message(m)
            for m in reversed(supabase_db.list_challenge_messages(challenge_id))
        ],
    }


def _serialize_message(row: Dict[str, Any]) -> Dict[str, Any]:
    return {
        "id": str(row["id"]),
        "user_id": str(row.get("user_id")),
        "body": row.get("body") or "",
        "created_at": row.get("created_at"),
        "user": _user_summary(str(row.get("user_id"))),
    }


# --- join / leave ----------------------------------------------------------

def join_public_challenge(profile_id: str, challenge_id: str) -> Dict[str, Any]:
    """Self-join an open challenge. Idempotent for an already-joined member."""
    challenge = supabase_db.get_challenge(challenge_id)
    if challenge is None or str(challenge.get("scope")) != "macro_public":
        raise ChallengeNotFound(challenge_id)
    if str(challenge.get("join_policy")) != "open":
        raise NotJoinable("This challenge is invite-only.")
    challenge = _rotate_if_lapsed(challenge)
    if str(challenge.get("status")) not in ("pending", "active"):
        raise NotJoinable("This challenge has already finished.")

    cap = challenge.get("max_participants") or DEFAULT_MAX_PARTICIPANTS
    if int(challenge.get("participant_count") or 0) >= int(cap):
        raise NotJoinable("This challenge is full.")

    existing = supabase_db.get_challenge_participant(challenge_id, profile_id)
    now_iso = _now().isoformat()
    if existing is not None:
        if str(existing.get("invite_status")) == "accepted":
            return get_public_challenge(profile_id, challenge_id)
        # Re-joining after leaving: reset the baseline to now, not to whatever
        # it was on the first join.
        supabase_db.update_challenge_participant(
            str(existing["id"]),
            {
                "invite_status": "accepted",
                "joined_at": now_iso,
                "baseline_value": challenge_engine.baseline_value(
                    challenge, profile_id
                ),
                "current_value": 0,
                "hit_target": False,
            },
        )
    else:
        supabase_db.add_challenge_participant(
            {
                "challenge_id": challenge_id,
                "user_id": profile_id,
                "role": "member",
                "invite_status": "accepted",
                "baseline_value": challenge_engine.baseline_value(
                    challenge, profile_id
                ),
                "joined_at": now_iso,
            }
        )

    sync_participant_count(challenge_id)
    supabase_db.create_challenge_event(
        challenge_id,
        event_type="joined",
        actor_user_id=profile_id,
        payload={"scope": "macro_public"},
    )
    return get_public_challenge(profile_id, challenge_id)


def leave_public_challenge(profile_id: str, challenge_id: str) -> Dict[str, Any]:
    challenge = supabase_db.get_challenge(challenge_id)
    if challenge is None or str(challenge.get("scope")) != "macro_public":
        raise ChallengeNotFound(challenge_id)

    existing = supabase_db.get_challenge_participant(challenge_id, profile_id)
    if existing is not None and str(existing.get("invite_status")) == "accepted":
        supabase_db.update_challenge_participant(
            str(existing["id"]), {"invite_status": "removed"}
        )
        sync_participant_count(challenge_id)
        supabase_db.create_challenge_event(
            challenge_id,
            event_type="left",
            actor_user_id=profile_id,
            payload={"scope": "macro_public"},
        )
    return get_public_challenge(profile_id, challenge_id)


def is_participant(challenge_id: str, profile_id: str) -> bool:
    participant = supabase_db.get_challenge_participant(challenge_id, profile_id)
    return bool(participant and str(participant.get("invite_status")) == "accepted")
