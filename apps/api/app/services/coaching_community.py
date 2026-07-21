"""Coaching communities — the scalable group layer for a coach.

Every published coach gets one *default* community with three channels:

    Questions      members ask, the community upvotes, top ones drive the call
    Wins           physique updates / PRs / wins (members post + react)
    Announcements  coaches post, clients read only

This module owns creating that structure (idempotently) and managing membership.
Rooms (the private/Whop-backed coaching chat) are handled separately.
"""

from __future__ import annotations

import logging
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from app.services.coaching_db import get_coaching_supabase

_LOG = logging.getLogger(__name__)

# The three default channels, in display order. write_permission='coaches'
# makes Announcements read-only for clients.
DEFAULT_CHANNELS: List[Dict[str, Any]] = [
    {
        "type": "questions",
        "name": "Questions",
        "description": "Ask questions and upvote others — top ones get answered on the live call.",
        "sort_order": 0,
        "read_permission": "members",
        "write_permission": "members",
    },
    {
        "type": "wins",
        "name": "Wins & PRs",
        "description": "Share physique updates, PRs, and wins. Cheer each other on.",
        "sort_order": 1,
        "read_permission": "members",
        "write_permission": "members",
    },
    {
        "type": "announcements",
        "name": "Announcements",
        "description": "Call times, program updates, and coach notes. Read-only.",
        "sort_order": 2,
        "read_permission": "members",
        "write_permission": "coaches",
    },
]


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


_GENERIC_COMMUNITY_NAME = "Coaching Community"
_LAUNCH_COMMUNITY_NAME = "Jacob & Nuno"
_DUO_COACH_HANDLES = frozenset({"jacob", "nuno", "jacoboestreichercoaching", "nunoliftz"})


def _coach_is_jacob_nuno_duo(coach: Dict[str, Any]) -> bool:
    handle = (coach.get("handle") or "").strip().lower()
    return handle in _DUO_COACH_HANDLES


def _is_generic_default_community(row: Dict[str, Any]) -> bool:
    return bool(row.get("is_default")) and (
        (row.get("name") or "").strip() == _GENERIC_COMMUNITY_NAME
    )


def _community_dedupe_rank(row: Dict[str, Any]) -> tuple[int, str]:
    """Lower is better when picking one community from a duplicate set."""
    name = (row.get("name") or "").strip().lower()
    if name == _LAUNCH_COMMUNITY_NAME.lower():
        return (0, name)
    if "&" in name:
        return (1, name)
    if not _is_generic_default_community(row):
        return (2, name)
    return (3, name)


def filter_communities_for_admin_claim_codes(
    communities: List[Dict[str, Any]],
) -> List[Dict[str, Any]]:
    """Collapse duplicate entrance targets for admin claim-code minting."""
    if not communities:
        return []

    by_coach: dict[str, List[Dict[str, Any]]] = {}
    for row in communities:
        coach_id = str(row.get("coach_id") or "")
        by_coach.setdefault(coach_id, []).append(row)

    per_coach_kept: List[Dict[str, Any]] = []
    for rows in by_coach.values():
        if len(rows) == 1:
            per_coach_kept.append(rows[0])
            continue
        preferred = [row for row in rows if not _is_generic_default_community(row)]
        per_coach_kept.extend(preferred or [rows[0]])

    jn_rows = [
        row for row in per_coach_kept if _coach_is_jacob_nuno_duo(row.get("coach") or {})
    ]
    other_rows = [
        row
        for row in per_coach_kept
        if not _coach_is_jacob_nuno_duo(row.get("coach") or {})
    ]

    if len(jn_rows) <= 1:
        kept = per_coach_kept
    else:
        canonical = min(jn_rows, key=_community_dedupe_rank)
        kept = other_rows + [canonical]

    kept.sort(
        key=lambda row: (
            (row.get("name") or "").lower(),
            str(row.get("id") or ""),
        )
    )
    return kept


def get_default_community(coach_id: str) -> Optional[Dict[str, Any]]:
    """Return the coach's default community, or None if not created yet."""
    supa = get_coaching_supabase()
    res = (
        supa.table("coaching_communities")
        .select("*")
        .eq("coach_id", coach_id)
        .eq("is_default", True)
        .limit(1)
        .execute()
    )
    rows = res.data or []
    return rows[0] if rows else None


def get_community_by_id(community_id: str) -> Optional[Dict[str, Any]]:
    """Return a community row by id, or None."""
    cid = str(community_id or "").strip()
    if not cid:
        return None
    supa = get_coaching_supabase()
    res = (
        supa.table("coaching_communities")
        .select("*")
        .eq("id", cid)
        .limit(1)
        .execute()
    )
    rows = res.data or []
    return rows[0] if rows else None


def get_active_community_by_id(community_id: str) -> Optional[Dict[str, Any]]:
    """Return an active community row by id, or None."""
    row = get_community_by_id(community_id)
    if not row or str(row.get("status") or "") != "active":
        return None
    return row


def get_community_by_offer(coach_id: str, offer_id: str) -> Optional[Dict[str, Any]]:
    """Return the active community linked to a coach offer, if any."""
    cid = str(coach_id or "").strip()
    oid = str(offer_id or "").strip()
    if not cid or not oid:
        return None
    supa = get_coaching_supabase()
    res = (
        supa.table("coaching_communities")
        .select("*")
        .eq("coach_id", cid)
        .eq("offer_id", oid)
        .eq("status", "active")
        .limit(1)
        .execute()
    )
    rows = res.data or []
    return rows[0] if rows else None


def list_active_communities_for_admin() -> List[Dict[str, Any]]:
    """Active communities with coach metadata for admin claim-code minting."""
    supa = get_coaching_supabase()
    rows = (
        supa.table("coaching_communities")
        .select("id, name, description, coach_id, offer_id, is_default, status, created_at")
        .eq("status", "active")
        .order("name", desc=False)
        .execute()
        .data
        or []
    )
    if not rows:
        return []

    coach_ids = sorted({str(row["coach_id"]) for row in rows if row.get("coach_id")})
    coaches: dict[str, dict[str, Any]] = {}
    if coach_ids:
        coach_rows = (
            supa.table("coaching_coaches")
            .select("id, name, brand_name, handle")
            .in_("id", coach_ids)
            .execute()
            .data
            or []
        )
        coaches = {str(c["id"]): c for c in coach_rows}

    out: List[Dict[str, Any]] = []
    for row in rows:
        coach = coaches.get(str(row.get("coach_id"))) or {}
        out.append(
            {
                "id": row.get("id"),
                "name": row.get("name"),
                "description": row.get("description"),
                "coach_id": row.get("coach_id"),
                "offer_id": row.get("offer_id"),
                "is_default": row.get("is_default"),
                "status": row.get("status"),
                "created_at": row.get("created_at"),
                "coach": {
                    "id": coach.get("id"),
                    "name": coach.get("brand_name") or coach.get("name"),
                    "handle": coach.get("handle"),
                },
            }
        )
    return filter_communities_for_admin_claim_codes(out)


def resolve_entitlement_community(
    *,
    coach_id: Optional[str],
    community_id: Optional[str] = None,
    offer_id: Optional[str] = None,
) -> Optional[Dict[str, Any]]:
    """Pick the community a claim-code redeem should join."""
    if community_id:
        row = get_active_community_by_id(str(community_id))
        if row:
            return row

    cid = str(coach_id or "").strip()
    oid = str(offer_id or "").strip() if offer_id else ""
    if cid and oid:
        row = get_community_by_offer(cid, oid)
        if row:
            return row

    if cid:
        return get_default_community(cid) or ensure_default_community(cid)
    return None


def _ensure_default_channels(community_id: str) -> List[Dict[str, Any]]:
    """Create any missing default channels for a community. Idempotent."""
    supa = get_coaching_supabase()
    existing = (
        supa.table("coaching_channels")
        .select("type")
        .eq("community_id", community_id)
        .execute()
        .data
        or []
    )
    have = {row.get("type") for row in existing}
    to_create = [
        {**chan, "community_id": community_id}
        for chan in DEFAULT_CHANNELS
        if chan["type"] not in have
    ]
    if to_create:
        try:
            supa.table("coaching_channels").insert(to_create).execute()
        except Exception as exc:  # noqa: BLE001 — unique index races are fine
            _LOG.warning("default channel insert race for community=%s: %s", community_id, exc)

    return (
        supa.table("coaching_channels")
        .select("*")
        .eq("community_id", community_id)
        .order("sort_order", desc=False)
        .execute()
        .data
        or []
    )


def add_member(
    community_id: str,
    *,
    coach_id: Optional[str] = None,
    client_id: Optional[str] = None,
    profile_id: Optional[str] = None,
    role: str = "client",
    status: str = "active",
) -> Optional[Dict[str, Any]]:
    """Add (or reactivate) a community member. Idempotent on (community, member)."""
    if not coach_id and not client_id:
        return None
    supa = get_coaching_supabase()

    query = supa.table("coaching_community_members").select("id, status").eq(
        "community_id", community_id
    )
    query = query.eq("coach_id", coach_id) if coach_id else query.eq("client_id", client_id)
    existing = query.limit(1).execute().data or []

    if existing:
        # Re-activate / refresh role on an existing membership row.
        patch = {"status": status, "role": role}
        if profile_id:
            patch["profile_id"] = profile_id
        res = (
            supa.table("coaching_community_members")
            .update(patch)
            .eq("id", existing[0]["id"])
            .execute()
        )
        rows = res.data or []
        return rows[0] if rows else None

    payload: Dict[str, Any] = {
        "community_id": community_id,
        "coach_id": coach_id,
        "client_id": client_id,
        "profile_id": profile_id,
        "role": role,
        "status": status,
    }
    try:
        res = supa.table("coaching_community_members").insert(payload).execute()
        rows = res.data or []
        return rows[0] if rows else payload
    except Exception as exc:  # noqa: BLE001 — unique index race: member already added
        _LOG.warning("community member insert race community=%s: %s", community_id, exc)
        return None


def release_community_members_for_profile(profile_id: str) -> None:
    """Remove a deleted member from every in-app community."""
    pid = str(profile_id or "").strip()
    if not pid:
        return
    try:
        get_coaching_supabase().table("coaching_community_members").update(
            {"status": "removed"}
        ).eq("profile_id", pid).execute()
    except Exception as exc:  # noqa: BLE001
        _LOG.warning("community member release failed profile=%s: %s", pid, exc)


def release_community_membership_for_client(
    profile_id: str,
    *,
    coach_id: str,
    client_id: Optional[str] = None,
) -> None:
    """Drop a former client from this coach's communities (and duo rooms).

    Paid access is gated by entitlements, but the member hub also surfaces
    active ``coaching_community_members`` rows. When coaching ends we must
    clear those or the app keeps showing the coach.
    """
    pid = str(profile_id or "").strip()
    cid = str(coach_id or "").strip()
    if not pid or not cid:
        return
    try:
        supa = get_coaching_supabase()
        # Memberships stamped with this coach (solo + many duo inserts).
        (
            supa.table("coaching_community_members")
            .update({"status": "removed"})
            .eq("profile_id", pid)
            .eq("coach_id", cid)
            .neq("status", "removed")
            .execute()
        )
        # Communities owned by this coach (covers rows that only set community_id).
        community_ids = [
            str(row["id"])
            for row in (
                supa.table("coaching_communities")
                .select("id")
                .eq("coach_id", cid)
                .execute()
                .data
                or []
            )
            if row.get("id")
        ]
        if community_ids:
            (
                supa.table("coaching_community_members")
                .update({"status": "removed"})
                .eq("profile_id", pid)
                .in_("community_id", community_ids)
                .neq("status", "removed")
                .execute()
            )
        if client_id:
            (
                supa.table("coaching_community_members")
                .update({"status": "removed"})
                .eq("client_id", str(client_id))
                .neq("status", "removed")
                .execute()
            )
    except Exception as exc:  # noqa: BLE001
        _LOG.warning(
            "community membership release failed profile=%s coach=%s: %s",
            pid,
            cid,
            exc,
        )


def deactivate_coach_member(community_id: str, coach_id: str) -> None:
    """Remove a coach from a shared community (e.g. pending/declined invite)."""
    if not coach_id:
        return
    try:
        supa = get_coaching_supabase()
        (
            supa.table("coaching_community_members")
            .update({"status": "removed"})
            .eq("community_id", community_id)
            .eq("coach_id", coach_id)
            .execute()
        )
    except Exception as exc:  # noqa: BLE001
        _LOG.warning(
            "deactivate coach member race community=%s coach=%s: %s",
            community_id,
            coach_id,
            exc,
        )


def ensure_default_community(
    coach_id: str,
    *,
    coach_name: Optional[str] = None,
    access_source: str = "manual",
) -> Optional[Dict[str, Any]]:
    """
    Create the coach's default community + three channels + owner membership if
    it doesn't exist yet. Safe to call repeatedly (e.g. on every publish).

    Returns the community row (with a ``channels`` key), or None if the DB isn't
    configured. Never raises — community setup must not block onboarding/publish.
    """
    try:
        supa = get_coaching_supabase()

        community = get_default_community(coach_id)
        if not community:
            name = (
                f"{coach_name.strip()}'s Community"
                if coach_name and coach_name.strip()
                else "Coaching Community"
            )
            payload = {
                "coach_id": coach_id,
                "name": name[:120],
                "is_default": True,
                "status": "active",
                "access_source": access_source,
                "updated_at": _now(),
            }
            try:
                res = supa.table("coaching_communities").insert(payload).execute()
                community = (res.data or [None])[0]
            except Exception as exc:  # noqa: BLE001 — race: created concurrently
                _LOG.warning("default community insert race coach=%s: %s", coach_id, exc)
                community = get_default_community(coach_id)

        if not community:
            return None

        community_id = str(community["id"])
        channels = _ensure_default_channels(community_id)
        add_member(community_id, coach_id=coach_id, role="owner", status="active")

        community = dict(community)
        community["channels"] = channels
        return community
    except Exception as exc:  # noqa: BLE001 — never block the caller
        _LOG.exception("ensure_default_community failed coach=%s: %s", coach_id, exc)
        return None


def ensure_shared_duo_community(
    owner_id: str,
    partner_ids: List[str],
    *,
    name: Optional[str] = None,
    owner_name: Optional[str] = None,
) -> Optional[Dict[str, Any]]:
    """For an *equal* storefront duo, ensure a SINGLE community shared by everyone.

    The owner's default community is reused as the shared one; every partner coach
    is added as a co-coach member, so both sides land in the same community with
    the same members. Idempotent and never raises — duo setup must not block
    saving the storefront config.

    Returns the shared community row (with ``channels``), or None when the DB
    isn't configured.
    """
    try:
        community = ensure_default_community(
            owner_id, coach_name=owner_name, access_source="duo"
        )
        if not community:
            return None

        community_id = str(community["id"])
        supa = get_coaching_supabase()

        # Keep the shared community's name in sync with the combined duo name.
        clean_name = (name or "").strip()
        if clean_name and (community.get("name") or "") != clean_name[:120]:
            try:
                supa.table("coaching_communities").update(
                    {"name": clean_name[:120], "updated_at": _now()}
                ).eq("id", community_id).execute()
                community["name"] = clean_name[:120]
            except Exception as exc:  # noqa: BLE001 — rename race is non-fatal
                _LOG.warning(
                    "duo community rename race community=%s: %s", community_id, exc
                )

        for pid in partner_ids:
            if pid and pid != owner_id:
                add_member(community_id, coach_id=pid, role="coach", status="active")

        return community
    except Exception as exc:  # noqa: BLE001 — never block the caller
        _LOG.exception(
            "ensure_shared_duo_community failed owner=%s: %s", owner_id, exc
        )
        return None
