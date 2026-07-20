"""Free community — the app-wide social layer (see sql/152_free_community.sql).

One official community, five fixed channels, an open feed with reactions, and a
funnel-tracking hook for the free -> paid conversion dashboard. Distinct from the
per-coach, access-gated `coaching_community` service.

Feed ranking gives creator/coach/staff posts a bounded recency boost so they
surface near the top without burying organic member posts, and pinned posts
always lead. Author fields are read off the poster's FitFo profile at write time
and stored denormalized so the feed serializes without a per-row profile join.
"""

from __future__ import annotations

import logging
import re
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from app.services import supabase_db

_LOG = logging.getLogger(__name__)

# auto_win:{profile_uuid}:{completed_workout_uuid} — not streak milestones.
_AUTO_WIN_WORKOUT_SEED = re.compile(
    r"^auto_win:([0-9a-fA-F-]{36}):([0-9a-fA-F-]{36})$"
)

# Channels whose posts are staff-authored only (read-only for members).
_STAFF_ONLY_CHANNELS = {"events", "getting_started"}

# Roles that count as "verified" (badge + feed boost) and may post anywhere.
_STAFF_ROLES = {"creator", "coach", "staff", "moderator"}

# Creator/coach/staff posts float as if this much newer, so they lead the feed
# without permanently outranking fresh member activity. 4 hours.
_STAFF_BOOST_SECONDS = 4 * 3600

_REACTION_KINDS = ("fire", "flex", "clap", "strong")

_FUNNEL_NAMES = {
    "fab_impression",
    "community_opened",
    "joined",
    "engaged",
    "viewed_paid",
    "checkout_started",
    "converted",
}


class CommunityError(Exception):
    """Base for expected community failures the router maps to HTTP codes."""


class ChannelNotFound(CommunityError):
    pass


class PostNotFound(CommunityError):
    pass


class ForbiddenPost(CommunityError):
    pass


def _supa():
    return supabase_db.get_supabase()


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _parse_ts(value: Any) -> float:
    if not value:
        return 0.0
    try:
        text = str(value).replace("Z", "+00:00")
        return datetime.fromisoformat(text).timestamp()
    except (TypeError, ValueError):
        return 0.0


# --- channels --------------------------------------------------------------

def list_channels() -> List[Dict[str, Any]]:
    rows = (
        _supa()
        .table("community_channels")
        .select("key, name, description, icon, sort_order, is_read_only, post_min_role")
        .order("sort_order")
        .execute()
        .data
        or []
    )
    return [
        {
            "key": r.get("key"),
            "name": r.get("name"),
            "description": r.get("description"),
            "icon": r.get("icon"),
            "is_read_only": bool(r.get("is_read_only")),
            "post_min_role": r.get("post_min_role") or "member",
        }
        for r in rows
    ]


def _channel_by_key(key: str) -> Dict[str, Any]:
    rows = (
        _supa()
        .table("community_channels")
        .select("id, key, name, is_read_only, post_min_role")
        .eq("key", key)
        .limit(1)
        .execute()
        .data
        or []
    )
    if not rows:
        raise ChannelNotFound(f"Unknown community channel: {key}")
    return rows[0]


# --- membership ------------------------------------------------------------

def get_member(profile_id: str) -> Optional[Dict[str, Any]]:
    """Return the community_members row if this profile has joined, else None."""
    rows = (
        _supa()
        .table("community_members")
        .select("id, profile_id, role, status, interests, joined_at")
        .eq("profile_id", profile_id)
        .limit(1)
        .execute()
        .data
        or []
    )
    return rows[0] if rows else None


def _bump_last_active(
    profile_id: str, *, interests: Optional[List[str]] = None
) -> None:
    patch: Dict[str, Any] = {"last_active_at": _now().isoformat()}
    if interests is not None:
        patch["interests"] = interests
    try:
        _supa().table("community_members").update(patch).eq(
            "profile_id", profile_id
        ).execute()
    except Exception:  # noqa: BLE001 — activity bump is best-effort
        _LOG.debug("community: last_active bump failed", exc_info=True)


def ensure_member(
    profile_id: str, *, interests: Optional[List[str]] = None
) -> Dict[str, Any]:
    """Explicit join only — do not call from browse/feed/unread paths."""
    existing = get_member(profile_id)
    if existing:
        _bump_last_active(profile_id, interests=interests)
        return existing

    row = {
        "profile_id": profile_id,
        "role": "member",
        "status": "active",
        "interests": interests or [],
    }
    inserted = _supa().table("community_members").insert(row).execute().data or [row]
    track(profile_id, "joined", {})
    return inserted[0]


def get_me(profile_id: str) -> Dict[str, Any]:
    member = get_member(profile_id)
    if member:
        _bump_last_active(profile_id)
    # Show all FitFo members (registered profiles), not only people who have
    # opened the free community feed.
    try:
        total = int(supabase_db.fetch_total_user_count() or 0)
    except Exception:  # noqa: BLE001 — fall back to community join table
        _LOG.debug("community: total user count failed", exc_info=True)
        total = _count("community_members", ("status", "active"))
    return {
        "joined": member is not None,
        "member": (
            {
                "role": member.get("role") or "member",
                "status": member.get("status") or "active",
                "interests": member.get("interests") or [],
                "joined_at": member.get("joined_at"),
            }
            if member
            else None
        ),
        "total_members": total,
    }


def _count(table: str, eq: Optional[tuple] = None) -> int:
    q = _supa().table(table).select("id", count="exact")
    if eq:
        q = q.eq(eq[0], eq[1])
    res = q.execute()
    return int(getattr(res, "count", 0) or 0)


# --- feed ------------------------------------------------------------------

def get_feed(
    profile_id: str, channel_key: str, *, limit: int = 40
) -> List[Dict[str, Any]]:
    channel = _channel_by_key(channel_key)
    # Browse must not create membership — join is explicit via ensure_member.

    rows = (
        _supa()
        .table("community_posts")
        .select("*")
        .eq("channel_id", channel["id"])
        .in_("status", ["open", "answered"])
        .order("created_at", desc=True)
        .limit(max(1, min(limit, 100)))
        .execute()
        .data
        or []
    )

    my_reactions = _reactions_for(profile_id, [r["id"] for r in rows])
    posts = [_serialize_post(r, my_reactions.get(r["id"], {})) for r in rows]
    _attach_missing_lifts(posts)

    def sort_key(p: Dict[str, Any]):
        boost = _STAFF_BOOST_SECONDS if p["author"]["verified"] else 0
        return (p["pinned"], _parse_ts(p["created_at"]) + boost)

    posts.sort(key=sort_key, reverse=True)
    return posts


def _reactions_for(
    profile_id: str, post_ids: List[str]
) -> Dict[str, Dict[str, Any]]:
    """Return {post_id: {counts:{kind:n}, mine:[kind]}} for the given posts."""
    if not post_ids:
        return {}
    rows = (
        _supa()
        .table("community_reactions")
        .select("post_id, profile_id, kind")
        .in_("post_id", post_ids)
        .execute()
        .data
        or []
    )
    out: Dict[str, Dict[str, Any]] = {}
    for r in rows:
        pid = r["post_id"]
        entry = out.setdefault(pid, {"counts": {k: 0 for k in _REACTION_KINDS}, "mine": []})
        kind = r.get("kind")
        if kind in entry["counts"]:
            entry["counts"][kind] += 1
        if str(r.get("profile_id")) == str(profile_id):
            entry["mine"].append(kind)
    return out


def _enrich_workout_summary(
    summary: Any,
    *,
    seed_key: Optional[str] = None,
) -> Optional[Dict[str, Any]]:
    """Ensure Wins cards carry completed_workout_id (including older seed_key posts)."""
    if isinstance(summary, dict):
        out = dict(summary)
    elif summary is None:
        out = {}
    else:
        return None
    if out.get("completed_workout_id"):
        return out or None
    match = _AUTO_WIN_WORKOUT_SEED.match((seed_key or "").strip())
    if match:
        out["completed_workout_id"] = match.group(2)
    return out or None


def _attach_missing_lifts(posts: List[Dict[str, Any]]) -> None:
    """Backfill lift history on older Wins cards that only stored workout metadata."""
    need_ids: List[str] = []
    for post in posts:
        summary = post.get("workout_summary")
        if not isinstance(summary, dict):
            continue
        if summary.get("lifts"):
            continue
        workout_id = str(summary.get("completed_workout_id") or "").strip()
        if workout_id:
            need_ids.append(workout_id)
    if not need_ids:
        return

    unique_ids = list(dict.fromkeys(need_ids))
    by_id: Dict[str, Any] = {}
    for i in range(0, len(unique_ids), 40):
        chunk = unique_ids[i : i + 40]
        try:
            rows = (
                _supa()
                .table("completed_workouts")
                .select("id, exercises")
                .in_("id", chunk)
                .execute()
                .data
                or []
            )
        except Exception as exc:  # noqa: BLE001 — feed should still load
            _LOG.info("community lifts backfill failed: %s", exc)
            return
        for row in rows:
            by_id[str(row.get("id") or "")] = row.get("exercises") or []

    # Local import avoids a circular import at module load.
    from app.services.community_wins import lifts_from_exercises

    for post in posts:
        summary = post.get("workout_summary")
        if not isinstance(summary, dict) or summary.get("lifts"):
            continue
        workout_id = str(summary.get("completed_workout_id") or "").strip()
        if workout_id not in by_id:
            continue
        lifts = lifts_from_exercises(by_id[workout_id])
        if lifts:
            summary["lifts"] = lifts


def _serialize_post(row: Dict[str, Any], reactions: Dict[str, Any]) -> Dict[str, Any]:
    role = row.get("author_role") or "member"
    counts = reactions.get("counts") or {k: 0 for k in _REACTION_KINDS}
    return {
        "id": row["id"],
        "kind": row.get("kind") or "text",
        "body": row.get("body"),
        "media_urls": row.get("media_urls") or [],
        "workout_summary": _enrich_workout_summary(
            row.get("workout_summary"),
            seed_key=row.get("seed_key"),
        ),
        "pinned": bool(row.get("pinned")),
        "status": row.get("status") or "open",
        "author": {
            "profile_id": row.get("author_profile_id"),
            "name": row.get("author_name") or "FitFo Member",
            "handle": row.get("author_handle"),
            "avatar_url": row.get("author_avatar_url"),
            "role": role,
            "verified": role in _STAFF_ROLES,
        },
        "reaction_counts": counts,
        "reaction_count": sum(counts.values()),
        "my_reactions": reactions.get("mine") or [],
        "comment_count": int(row.get("comment_count") or 0),
        "created_at": row.get("created_at"),
    }


# --- posting ---------------------------------------------------------------

def create_post(
    profile_id: str,
    *,
    channel_key: str,
    kind: str,
    body: str,
    media_urls: Optional[List[str]] = None,
    workout_summary: Optional[Dict[str, Any]] = None,
    seed_key: Optional[str] = None,
) -> Dict[str, Any]:
    channel = _channel_by_key(channel_key)
    member = get_member(profile_id)
    role = (member or {}).get("role") or "member"

    # Auto Wins may post without joining the free community. Everything else
    # that writes must not silently mint a membership row.
    auto_win = (
        channel.get("key") == "wins"
        and kind in ("pr", "win")
        and isinstance(workout_summary, dict)
        and bool(workout_summary)
    )

    if channel.get("post_min_role") == "staff" and role not in _STAFF_ROLES:
        raise ForbiddenPost("Only FitFo staff and creators can post in this channel.")
    if member and member.get("status") in ("suspended", "banned"):
        raise ForbiddenPost("Your community access is currently restricted.")

    # Members cannot freeform-post anywhere. The only member write path is
    # auto Wins celebration from a finished workout (workout_summary + pr/win).
    if role not in _STAFF_ROLES:
        if not auto_win:
            raise ForbiddenPost(
                "Community posting isn't open yet. Wins post automatically from your workouts."
            )

    stable_seed = (seed_key or "").strip() or None
    if stable_seed:
        existing = (
            _supa()
            .table("community_posts")
            .select("*")
            .eq("seed_key", stable_seed)
            .limit(1)
            .execute()
            .data
            or []
        )
        if existing:
            return _serialize_post(existing[0], {})

    profile = supabase_db.get_profile_by_id(profile_id) or {}
    author_name = (
        profile.get("full_name") or profile.get("username") or "FitFo Member"
    )
    verified = role in _STAFF_ROLES

    row: Dict[str, Any] = {
        "channel_id": channel["id"],
        "kind": kind if kind in _POST_KINDS else "text",
        "body": (body or "").strip(),
        "media_urls": media_urls or [],
        "workout_summary": workout_summary,
        "author_profile_id": profile_id,
        "author_name": author_name,
        "author_handle": profile.get("username"),
        "author_avatar_url": profile.get("avatar_url"),
        "author_role": role,
        "is_staff": verified,
    }
    if stable_seed:
        row["seed_key"] = stable_seed
    try:
        inserted = _supa().table("community_posts").insert(row).execute().data or [row]
    except Exception as exc:
        # Concurrent auto-win inserts race on seed_key — treat as success.
        detail = str(exc).lower()
        if stable_seed and ("duplicate" in detail or "unique" in detail):
            raced = (
                _supa()
                .table("community_posts")
                .select("*")
                .eq("seed_key", stable_seed)
                .limit(1)
                .execute()
                .data
                or []
            )
            if raced:
                return _serialize_post(raced[0], {})
        raise
    track(profile_id, "engaged", {"action": "post", "channel": channel_key})
    return _serialize_post(inserted[0], {})


_POST_KINDS = {
    "text",
    "win",
    "question",
    "progress",
    "workout",
    "pr",
    "announcement",
    "event",
}


# --- reactions -------------------------------------------------------------

def toggle_reaction(profile_id: str, post_id: str, kind: str) -> Dict[str, Any]:
    if kind not in _REACTION_KINDS:
        kind = "fire"
    post = (
        _supa()
        .table("community_posts")
        .select("id")
        .eq("id", post_id)
        .limit(1)
        .execute()
        .data
        or []
    )
    if not post:
        raise PostNotFound(post_id)

    existing = (
        _supa()
        .table("community_reactions")
        .select("id")
        .eq("post_id", post_id)
        .eq("profile_id", profile_id)
        .eq("kind", kind)
        .limit(1)
        .execute()
        .data
        or []
    )
    if existing:
        _supa().table("community_reactions").delete().eq("id", existing[0]["id"]).execute()
        reacted = False
    else:
        _supa().table("community_reactions").insert(
            {"post_id": post_id, "profile_id": profile_id, "kind": kind}
        ).execute()
        reacted = True
        track(profile_id, "engaged", {"action": "react", "post_id": post_id})

    reactions = _reactions_for(profile_id, [post_id]).get(post_id, {})
    counts = reactions.get("counts") or {k: 0 for k in _REACTION_KINDS}
    total = sum(counts.values())
    # Keep the denormalized counter roughly in sync for cheap displays elsewhere.
    try:
        _supa().table("community_posts").update({"reaction_count": total}).eq(
            "id", post_id
        ).execute()
    except Exception:  # noqa: BLE001
        _LOG.debug("community: reaction_count sync failed", exc_info=True)

    return {
        "post_id": post_id,
        "reacted": reacted,
        "reaction_counts": counts,
        "reaction_count": total,
        "my_reactions": reactions.get("mine") or [],
    }


# --- events ----------------------------------------------------------------

def list_events(*, limit: int = 20) -> List[Dict[str, Any]]:
    rows = (
        _supa()
        .table("community_events")
        .select("*")
        .in_("status", ["scheduled", "live"])
        .order("starts_at")
        .limit(limit)
        .execute()
        .data
        or []
    )
    return [
        {
            "id": r["id"],
            "title": r.get("title"),
            "host_names": r.get("host_names"),
            "description": r.get("description"),
            "starts_at": r.get("starts_at"),
            "access": r.get("access") or "free",
            "status": r.get("status") or "scheduled",
            "join_url": r.get("join_url"),
            "replay_url": r.get("replay_url"),
        }
        for r in rows
    ]


# --- funnel tracking -------------------------------------------------------

def track(profile_id: Optional[str], name: str, meta: Optional[Dict[str, Any]]) -> None:
    """Fire-and-forget funnel event. Never raises into the request path."""
    if name not in _FUNNEL_NAMES:
        return
    try:
        _supa().table("community_funnel_events").insert(
            {"profile_id": profile_id, "name": name, "meta": meta or {}}
        ).execute()
    except Exception:  # noqa: BLE001 — analytics must never break the app
        _LOG.debug("community: funnel track failed (%s)", name, exc_info=True)
