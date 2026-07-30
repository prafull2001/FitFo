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
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

from app.services import geo, supabase_db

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

# The "validation floor": a known member's post that still has zero reactions
# after a little time gets lifted near the top of the feed. Nobody reacting to
# your first post is a top reason casual posters churn, so we guarantee a
# baseline shot at social validation instead of letting it get buried by newer
# activity. Floor window is [30 minutes, 24 hours) old — long enough that a
# post has plausibly been seen and skipped, short enough that we don't
# resurrect something stale.
_FLOOR_MIN_AGE_SECONDS = 30 * 60
_FLOOR_MAX_AGE_SECONDS = 24 * 3600

# Multi-signal ranking for the first feed page: engagement floats a post as if
# it were this much newer. Reactions are the lightweight signal, comments the
# heavier one; the cap keeps a day-old megathread from permanently pinning
# itself above fresh activity. Applied on the head page only — older pages stay
# strictly chronological so cursor pagination never skips or repeats posts.
_ENGAGEMENT_REACTION_BOOST_SECONDS = 12 * 60
_ENGAGEMENT_COMMENT_BOOST_SECONDS = 30 * 60
_ENGAGEMENT_BOOST_CAP_SECONDS = 3 * 3600

# Achievement magnitude: PR / streak win cards are the highest-signal content
# the feed has (strategy: rare achievements out-earn routine posts), so they
# float as if this much newer.
_MAGNITUDE_PR_BOOST_SECONDS = 90 * 60
_MAGNITUDE_STREAK_BOOST_SECONDS = 45 * 60

# The reaction palette — three kinds, in display order: hype, respect,
# encouragement. Kept deliberately small so the feed reads clean and all three
# fit inline on a card without a picker. Keep in sync with the check constraint
# in sql/210_viral_social_feed.sql and REACTION_EMOJI in
# apps/mobile/src/lib/community.ts.
_REACTION_KINDS = ("fire", "flex", "clap")

_DEFAULT_REACTION = "fire"

# One level of replies. A reply to a reply is re-parented to the top-level
# comment so threads stay readable on a phone.
_MAX_COMMENT_LEN = 2000
_COMMENT_PAGE_LIMIT = 200

# Comment spam guard: at most this many comments in the window, per member.
_COMMENT_RATE_WINDOW = timedelta(seconds=20)
_COMMENT_RATE_MAX = 5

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


class CommentNotFound(CommunityError):
    pass


class ForbiddenComment(CommunityError):
    pass


class CommentValidation(CommunityError):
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

# The blended stream the app opens on: member posts from the Feed channel plus
# auto-celebrated Wins, ranked together. Requested as channel="home".
HOME_FEED_CHANNELS = ("general", "wins")
HOME_FEED_KEY = "home"


def _known_people(profile_id: str) -> set:
    """Everyone the viewer "knows" for validation-floor purposes.

    Friendship is directional in this schema (`user_friends.user_id` added
    `friend_user_id`), so we union both sides: people who added the viewer
    and people the viewer added. A friends-lookup failure must never break
    the feed, so any exception here just yields an empty set.
    """
    try:
        followers = supabase_db.list_friend_follower_ids(profile_id)
        added = supabase_db.list_user_friends(profile_id)
    except Exception:  # noqa: BLE001 — feed must still render
        _LOG.info("community: known-people lookup failed", exc_info=True)
        return set()
    known = {str(pid) for pid in (followers or []) if pid}
    known.update(str(f["user_id"]) for f in (added or []) if f.get("user_id"))
    return known


def get_feed(
    profile_id: str,
    channel_key: str,
    *,
    limit: int = 40,
    before: Optional[str] = None,
) -> List[Dict[str, Any]]:
    """Posts for one channel, or the blended home stream for `channel="home"`.

    Browse must not create membership — joining is explicit via ensure_member.

    `before` is a created_at cursor (ISO timestamp) for infinite scroll. Pages
    fetched with a cursor are strictly chronological; the multi-signal ranking
    below only re-orders the head page, so paging can never skip or repeat a
    post that ranking moved around.
    """
    capped = max(1, min(limit, 100))
    cursor = str(before or "").strip() or None

    if channel_key == HOME_FEED_KEY:
        channel_ids = [
            _channel_by_key(key)["id"] for key in HOME_FEED_CHANNELS
        ]
        query = _supa().table("community_posts").select("*").in_(
            "channel_id", channel_ids
        )
    else:
        channel = _channel_by_key(channel_key)
        query = _supa().table("community_posts").select("*").eq(
            "channel_id", channel["id"]
        )

    if cursor:
        query = query.lt("created_at", cursor)

    rows = (
        query.in_("status", ["open", "answered"])
        .order("created_at", desc=True)
        .limit(capped)
        .execute()
        .data
        or []
    )

    my_reactions = _reactions_for(profile_id, [r["id"] for r in rows])
    posts: List[Dict[str, Any]] = []
    for row in rows:
        try:
            posts.append(_serialize_post(row, my_reactions.get(row["id"], {})))
        except Exception:  # noqa: BLE001 — one bad row must not 500 the feed
            _LOG.info(
                "community: skipping unreadable feed row %s",
                row.get("id"),
                exc_info=True,
            )
    _attach_missing_lifts(posts)

    if cursor:
        # Older pages: newest-first exactly as stored.
        for post in posts:
            post["needs_validation"] = False
        return posts

    # Fetch the viewer's known-people set once per call, not once per post —
    # and skip it entirely when there's nothing to rank.
    known_people = _known_people(profile_id) if posts else set()
    now_ts = _now().timestamp()

    def _engagement_boost(p: Dict[str, Any]) -> float:
        """Reactions + comments float a post as if it were newer, capped."""
        raw = (
            p["reaction_count"] * _ENGAGEMENT_REACTION_BOOST_SECONDS
            + p["comment_count"] * _ENGAGEMENT_COMMENT_BOOST_SECONDS
        )
        return float(min(raw, _ENGAGEMENT_BOOST_CAP_SECONDS))

    def _magnitude_boost(p: Dict[str, Any]) -> float:
        """Rare achievements (PRs, streak wins) lead over routine posts."""
        kind = p.get("kind")
        if kind == "pr":
            return float(_MAGNITUDE_PR_BOOST_SECONDS)
        if kind == "win":
            return float(_MAGNITUDE_STREAK_BOOST_SECONDS)
        return 0.0

    def sort_key(p: Dict[str, Any]):
        boost = _STAFF_BOOST_SECONDS if p["author"]["verified"] else 0
        created_ts = _parse_ts(p["created_at"])
        effective_ts = (
            created_ts + boost + _engagement_boost(p) + _magnitude_boost(p)
        )
        age_seconds = now_ts - created_ts
        author_id = p["author"]["profile_id"]
        needs_floor = (
            not p["pinned"]
            and p["reaction_count"] == 0
            and author_id is not None
            and str(author_id) != str(profile_id)
            and str(author_id) in known_people
            and _FLOOR_MIN_AGE_SECONDS <= age_seconds <= _FLOOR_MAX_AGE_SECONDS
        )
        p["needs_validation"] = needs_floor
        # Pinned still wins outright; the floor only decides ordering among
        # everything else.
        return (p["pinned"], needs_floor, effective_ts)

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


_MAX_PLACE_LABEL_LEN = 80


def _place_columns(place: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    """Normalize an inbound post pin into its three columns.

    Coordinates are coarsened before they ever hit the database — a feed pin is
    "I trained in this town", not a device fix. A label with no coordinates is
    allowed (someone typing "Gold's Venice" without granting location).
    """
    columns: Dict[str, Any] = {
        "place_label": None,
        "place_lat": None,
        "place_lng": None,
    }
    if not isinstance(place, dict):
        return columns
    label = str(place.get("label") or "").strip()
    if label:
        columns["place_label"] = label[:_MAX_PLACE_LABEL_LEN]
    point = geo.coarsen(place.get("lat"), place.get("lng"))
    if point:
        columns["place_lat"], columns["place_lng"] = point
    return columns


def _serialize_place(row: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    """The post's location pin, or None when the author didn't add one."""
    label = str(row.get("place_label") or "").strip()
    lat = geo.to_float(row.get("place_lat"))
    lng = geo.to_float(row.get("place_lng"))
    if not label and lat is None and lng is None:
        return None
    return {
        "label": label or None,
        "lat": lat,
        "lng": lng,
    }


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
        "place": _serialize_place(row),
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
    place: Optional[Dict[str, Any]] = None,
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

    # Members may freeform-post in any member-writable channel (the Feed since
    # migration 210). Read-only channels stay closed except for the auto Wins
    # celebration path, which fires from a finished workout.
    if role not in _STAFF_ROLES and not auto_win:
        if channel.get("is_read_only"):
            raise ForbiddenPost(
                f"{channel.get('name') or 'This channel'} is read-only. "
                "Post in the Feed instead."
            )
        # A freeform member post is a real join — they're participating now.
        if member is None:
            member = ensure_member(profile_id)
            role = member.get("role") or "member"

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
    row.update(_place_columns(place))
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
        kind = _DEFAULT_REACTION
    # Reuse the shared lookup (raises PostNotFound the same way a bare id-only
    # select did) so we also get author_profile_id for the notify decision
    # below without a second query.
    post = _get_post_or_raise(post_id)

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

    post_author_id = post.get("author_profile_id")
    # Notify only on a fresh add, never on un-react, and never when the poster
    # reacted to their own post. The router (not this service) owns the actual
    # background dispatch — see routers/community.py.
    notify = bool(
        reacted and post_author_id and str(post_author_id) != str(profile_id)
    )

    return {
        "post_id": post_id,
        "reacted": reacted,
        "reaction_counts": counts,
        "reaction_count": total,
        "my_reactions": reactions.get("mine") or [],
        "post_author_id": post_author_id,
        "notify": notify,
    }


# --- comments --------------------------------------------------------------
#
# Comments are the engagement loop the feed was missing: a reaction is a tap, a
# comment is a conversation. One reply level keeps threads phone-readable, and
# `community_posts.comment_count` is kept in sync so feed cards can show the
# count without a second query.


def _assert_can_comment(profile_id: str) -> Dict[str, Any]:
    """Membership + moderation gate for writing a comment.

    Commenting is a real act of participation, so it auto-joins the community
    the same way a freeform post does.
    """
    member = get_member(profile_id)
    if member and member.get("status") in ("suspended", "banned"):
        raise ForbiddenComment("Your community access is currently restricted.")
    if member is None:
        member = ensure_member(profile_id)
    return member


def _comment_rate_limited(profile_id: str) -> bool:
    since = (_now() - _COMMENT_RATE_WINDOW).isoformat()
    try:
        res = (
            _supa()
            .table("community_post_comments")
            .select("id", count="exact")
            .eq("author_profile_id", profile_id)
            .gte("created_at", since)
            .execute()
        )
    except Exception:  # noqa: BLE001 — never block a comment on the guard failing
        _LOG.debug("community: comment rate check failed", exc_info=True)
        return False
    return int(getattr(res, "count", 0) or 0) >= _COMMENT_RATE_MAX


def _get_post_or_raise(post_id: str) -> Dict[str, Any]:
    rows = (
        _supa()
        .table("community_posts")
        .select("id, comment_count, status, author_profile_id")
        .eq("id", post_id)
        .limit(1)
        .execute()
        .data
        or []
    )
    if not rows:
        raise PostNotFound(post_id)
    return rows[0]


def _get_comment_or_raise(comment_id: str) -> Dict[str, Any]:
    rows = (
        _supa()
        .table("community_post_comments")
        .select("*")
        .eq("id", comment_id)
        .limit(1)
        .execute()
        .data
        or []
    )
    if not rows:
        raise CommentNotFound(comment_id)
    return rows[0]


def _comment_reactions_for(
    profile_id: str, comment_ids: List[str]
) -> Dict[str, Dict[str, Any]]:
    """{comment_id: {counts:{kind:n}, mine:[kind]}} — mirrors _reactions_for."""
    if not comment_ids:
        return {}
    rows = (
        _supa()
        .table("community_comment_reactions")
        .select("comment_id, profile_id, kind")
        .in_("comment_id", comment_ids)
        .execute()
        .data
        or []
    )
    out: Dict[str, Dict[str, Any]] = {}
    for r in rows:
        cid = r["comment_id"]
        entry = out.setdefault(
            cid, {"counts": {k: 0 for k in _REACTION_KINDS}, "mine": []}
        )
        kind = r.get("kind")
        if kind in entry["counts"]:
            entry["counts"][kind] += 1
        if str(r.get("profile_id")) == str(profile_id):
            entry["mine"].append(kind)
    return out


def _serialize_comment(
    row: Dict[str, Any],
    reactions: Dict[str, Any],
    *,
    viewer_id: str,
    replies: Optional[List[Dict[str, Any]]] = None,
) -> Dict[str, Any]:
    role = row.get("author_role") or "member"
    counts = reactions.get("counts") or {k: 0 for k in _REACTION_KINDS}
    author_id = row.get("author_profile_id")
    return {
        "id": row["id"],
        "post_id": row.get("post_id"),
        "parent_comment_id": row.get("parent_comment_id"),
        "body": row.get("body") or "",
        "author": {
            "profile_id": author_id,
            "name": row.get("author_name") or "FitFo Member",
            "handle": row.get("author_handle"),
            "avatar_url": row.get("author_avatar_url"),
            "role": role,
            "verified": role in _STAFF_ROLES,
        },
        "reaction_counts": counts,
        "reaction_count": sum(counts.values()),
        "my_reactions": reactions.get("mine") or [],
        "reply_count": int(row.get("reply_count") or 0),
        "replies": replies or [],
        "mine": str(author_id) == str(viewer_id),
        "created_at": row.get("created_at"),
    }


def list_comments(
    profile_id: str, post_id: str, *, limit: int = 50
) -> Dict[str, Any]:
    """Top-level comments (newest-first) with their replies (oldest-first).

    `limit` bounds top-level comments; replies come back in full because a
    truncated reply thread reads as broken.
    """
    _get_post_or_raise(post_id)
    tops = (
        _supa()
        .table("community_post_comments")
        .select("*")
        .eq("post_id", post_id)
        .eq("status", "visible")
        .is_("parent_comment_id", "null")
        .order("created_at", desc=True)
        .limit(max(1, min(limit, _COMMENT_PAGE_LIMIT)))
        .execute()
        .data
        or []
    )
    # Replies are fetched separately, keyed to the page of parents above —
    # a single flat limit over tops+replies would drop a fresh reply whose
    # old parent ages out of the window.
    replies_rows: List[Dict[str, Any]] = []
    if tops:
        replies_rows = (
            _supa()
            .table("community_post_comments")
            .select("*")
            .eq("post_id", post_id)
            .eq("status", "visible")
            .in_("parent_comment_id", [str(t["id"]) for t in tops])
            .execute()
            .data
            or []
        )

    rows = tops + replies_rows
    my_reactions = _comment_reactions_for(profile_id, [r["id"] for r in rows])
    by_parent: Dict[str, List[Dict[str, Any]]] = {}
    for r in replies_rows:
        parent = r.get("parent_comment_id")
        if parent:
            by_parent.setdefault(str(parent), []).append(r)

    comments = []
    for top in tops:
        child_rows = sorted(
            by_parent.get(str(top["id"]), []),
            key=lambda c: str(c.get("created_at") or ""),
        )
        comments.append(
            _serialize_comment(
                top,
                my_reactions.get(top["id"], {}),
                viewer_id=profile_id,
                replies=[
                    _serialize_comment(
                        c, my_reactions.get(c["id"], {}), viewer_id=profile_id
                    )
                    for c in child_rows
                ],
            )
        )
    return {"comments": comments, "total": len(rows)}


def _sync_comment_count(post_id: str) -> int:
    """Recount visible comments (top-level + replies) and store the total."""
    try:
        res = (
            _supa()
            .table("community_post_comments")
            .select("id", count="exact")
            .eq("post_id", post_id)
            .eq("status", "visible")
            .execute()
        )
        total = int(getattr(res, "count", 0) or 0)
    except Exception:  # noqa: BLE001
        _LOG.debug("community: comment recount failed", exc_info=True)
        return 0
    try:
        _supa().table("community_posts").update({"comment_count": total}).eq(
            "id", post_id
        ).execute()
    except Exception:  # noqa: BLE001 — display counter only
        _LOG.debug("community: comment_count sync failed", exc_info=True)
    return total


def create_comment(
    profile_id: str,
    post_id: str,
    *,
    body: str,
    parent_comment_id: Optional[str] = None,
) -> Dict[str, Any]:
    text = (body or "").strip()
    if not text:
        raise CommentValidation("Comment can't be empty.")
    if len(text) > _MAX_COMMENT_LEN:
        raise CommentValidation("Comment is too long.")

    post = _get_post_or_raise(post_id)
    if str(post.get("status")) in ("hidden", "removed"):
        raise ForbiddenComment("This post is no longer available.")

    member = _assert_can_comment(profile_id)
    if _comment_rate_limited(profile_id):
        raise CommentValidation("You're commenting too fast. Give it a second.")

    # Replies are one level deep: replying to a reply attaches to its parent.
    parent_id: Optional[str] = None
    parent_author_id: Optional[str] = None
    if parent_comment_id:
        parent = _get_comment_or_raise(str(parent_comment_id).strip())
        if str(parent.get("post_id")) != str(post_id):
            raise CommentValidation("That comment isn't on this post.")
        # Capture the IMMEDIATE parent's author before re-parenting below — that
        # is who the user actually hit "reply" on, and who should be notified.
        # A reply-to-a-reply gets re-attached to the top-level comment for
        # display, but the notification still targets the person replied to.
        parent_author_id = parent.get("author_profile_id")
        parent_id = str(parent.get("parent_comment_id") or parent["id"])

    profile = supabase_db.get_profile_by_id(profile_id) or {}
    role = member.get("role") or "member"
    row = {
        "post_id": post_id,
        "parent_comment_id": parent_id,
        "author_profile_id": profile_id,
        "author_name": (
            profile.get("full_name") or profile.get("username") or "FitFo Member"
        ),
        "author_handle": profile.get("username"),
        "author_avatar_url": profile.get("avatar_url"),
        "author_role": role,
        "body": text,
    }
    inserted = (
        _supa().table("community_post_comments").insert(row).execute().data or [row]
    )
    created = inserted[0]

    if parent_id:
        _bump_reply_count(parent_id)
    comment_count = _sync_comment_count(post_id)
    track(profile_id, "engaged", {"action": "comment", "post_id": post_id})
    # The router decides what to actually push: when parent_author_id and
    # post_author_id are the same person (you replied on your own post), only
    # one notification should go out — the reply one, not a duplicate
    # "commented on your post" push.
    return {
        "comment": _serialize_comment(created, {}, viewer_id=profile_id),
        "comment_count": comment_count,
        "post_author_id": post.get("author_profile_id"),
        "parent_author_id": parent_author_id,
        "comment_id": created["id"],
    }


def _bump_reply_count(parent_id: str) -> None:
    try:
        res = (
            _supa()
            .table("community_post_comments")
            .select("id", count="exact")
            .eq("parent_comment_id", parent_id)
            .eq("status", "visible")
            .execute()
        )
        _supa().table("community_post_comments").update(
            {"reply_count": int(getattr(res, "count", 0) or 0)}
        ).eq("id", parent_id).execute()
    except Exception:  # noqa: BLE001 — display counter only
        _LOG.debug("community: reply_count sync failed", exc_info=True)


def delete_comment(
    profile_id: str, comment_id: str, *, reason: Optional[str] = None
) -> Dict[str, Any]:
    """Soft-hide a comment. The author or a moderator/staff member may do this."""
    comment = _get_comment_or_raise(comment_id)
    member = get_member(profile_id)
    role = (member or {}).get("role") or "member"
    is_author = str(comment.get("author_profile_id")) == str(profile_id)
    if not is_author and role not in ("moderator", "staff"):
        raise ForbiddenComment("You can only delete your own comments.")

    patch: Dict[str, Any] = {
        "status": "hidden" if is_author else "removed",
        "updated_at": _now().isoformat(),
    }
    if reason and not is_author:
        patch["removed_reason"] = str(reason)[:280]
    _supa().table("community_post_comments").update(patch).eq(
        "id", comment_id
    ).execute()

    parent_id = comment.get("parent_comment_id")
    if parent_id:
        _bump_reply_count(str(parent_id))
    post_id = str(comment.get("post_id"))
    return {
        "ok": True,
        "comment_id": comment_id,
        "comment_count": _sync_comment_count(post_id),
    }


def toggle_comment_reaction(
    profile_id: str, comment_id: str, kind: str
) -> Dict[str, Any]:
    if kind not in _REACTION_KINDS:
        kind = _DEFAULT_REACTION
    comment = _get_comment_or_raise(comment_id)
    if str(comment.get("status")) != "visible":
        raise CommentNotFound(comment_id)

    existing = (
        _supa()
        .table("community_comment_reactions")
        .select("id")
        .eq("comment_id", comment_id)
        .eq("profile_id", profile_id)
        .eq("kind", kind)
        .limit(1)
        .execute()
        .data
        or []
    )
    if existing:
        _supa().table("community_comment_reactions").delete().eq(
            "id", existing[0]["id"]
        ).execute()
        reacted = False
    else:
        _supa().table("community_comment_reactions").insert(
            {"comment_id": comment_id, "profile_id": profile_id, "kind": kind}
        ).execute()
        reacted = True
        track(profile_id, "engaged", {"action": "react_comment", "comment_id": comment_id})

    reactions = _comment_reactions_for(profile_id, [comment_id]).get(comment_id, {})
    counts = reactions.get("counts") or {k: 0 for k in _REACTION_KINDS}
    total = sum(counts.values())
    try:
        _supa().table("community_post_comments").update(
            {"reaction_count": total}
        ).eq("id", comment_id).execute()
    except Exception:  # noqa: BLE001
        _LOG.debug("community: comment reaction_count sync failed", exc_info=True)

    comment_author_id = comment.get("author_profile_id")
    # Same notify rule as toggle_reaction: fresh add only, never self-react.
    notify = bool(
        reacted and comment_author_id and str(comment_author_id) != str(profile_id)
    )

    return {
        "comment_id": comment_id,
        "reacted": reacted,
        "reaction_counts": counts,
        "reaction_count": total,
        "my_reactions": reactions.get("mine") or [],
        "comment_author_id": comment_author_id,
        "post_id": comment.get("post_id"),
        "notify": notify,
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
