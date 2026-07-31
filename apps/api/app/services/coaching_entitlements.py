"""Shared entitlement gating for the client-facing Coach Hub.

``coaching_entitlements.access_active`` is the single source of truth for whether
a FitFo profile has paid coaching access. Every member endpoint (check-ins, live
sessions, chat, hub) gates on it through the helpers here.
"""

from __future__ import annotations

from typing import Any, Dict, List, Optional

from app.services.coaching_db import get_coaching_supabase

_ENT_COLS = (
    "id, coach_id, offer_id, client_id, profile_id, access_active, status, email, "
    "stripe_subscription_id, current_period_end, cancel_at_period_end, "
    "granted_at, claimed_at, created_at"
)
# ``tier`` pins the low_tier/high_tier flow directly on the grant. Selected
# separately so a stale schema (199_coaching_entitlement_tier.sql not applied)
# falls back to the offer-derived tier instead of breaking the whole hub.
_ENT_COLS_WITH_TIER = _ENT_COLS + ", tier"


_COACH_PUBLIC_COLS = "id, name, handle, brand_name, photo_url, bio"
# ``sport`` is the vertical discriminator (235_swim_vertical.sql). Selected
# separately so an unapplied migration degrades to lift rather than breaking
# the whole hub — same pattern as ``tier`` below.
_COACH_PUBLIC_COLS_WITH_SPORT = f"{_COACH_PUBLIC_COLS}, sport"


def _coach_public(coach_id: Optional[str]) -> Optional[Dict[str, Any]]:
    if not coach_id:
        return None
    supa = get_coaching_supabase()
    for cols in (_COACH_PUBLIC_COLS_WITH_SPORT, _COACH_PUBLIC_COLS):
        try:
            res = (
                supa.table("coaching_coaches")
                .select(cols)
                .eq("id", coach_id)
                .limit(1)
                .execute()
            )
        except Exception:
            if cols == _COACH_PUBLIC_COLS:
                raise
            continue
        rows = res.data or []
        return rows[0] if rows else None
    return None


def _offer_public(offer_id: Optional[str]) -> Optional[Dict[str, Any]]:
    if not offer_id:
        return None
    res = (
        get_coaching_supabase()
        .table("coaching_offers")
        .select("id, name, tier")
        .eq("id", offer_id)
        .limit(1)
        .execute()
    )
    rows = res.data or []
    return rows[0] if rows else None


def get_active_entitlements(profile_id: str) -> List[Dict[str, Any]]:
    """Active entitlements for a profile, enriched with coach + offer.

    Rows whose coach can't be resolved are dropped (defensive — a coaching
    surface with no coach is meaningless to the member).
    """
    try:
        res = (
            get_coaching_supabase()
            .table("coaching_entitlements")
            .select(_ENT_COLS_WITH_TIER)
            .eq("profile_id", profile_id)
            .eq("access_active", True)
            .execute()
        )
    except Exception:
        # ``tier`` column not present yet — fall back to offer-derived tier.
        res = (
            get_coaching_supabase()
            .table("coaching_entitlements")
            .select(_ENT_COLS)
            .eq("profile_id", profile_id)
            .eq("access_active", True)
            .execute()
        )
    out: List[Dict[str, Any]] = []
    for ent in res.data or []:
        coach = _coach_public(ent.get("coach_id"))
        if not coach:
            continue
        enriched = dict(ent)
        enriched["coach"] = coach
        enriched["offer"] = _offer_public(ent.get("offer_id"))
        out.append(enriched)
    return out


def require_entitlement(profile_id: str, coach_id: str) -> Dict[str, Any]:
    """Return the caller's active entitlement for ``coach_id`` or raise.

    Raises PermissionError (routers map this to HTTP 403) when the profile has
    no active entitlement for that coach.
    """
    res = (
        get_coaching_supabase()
        .table("coaching_entitlements")
        .select(_ENT_COLS)
        .eq("profile_id", profile_id)
        .eq("coach_id", coach_id)
        .eq("access_active", True)
        .limit(1)
        .execute()
    )
    rows = res.data or []
    if not rows:
        raise PermissionError("no_entitlement")
    return rows[0]


def _duo_partner_coach_ids(coach_id: str) -> List[str]:
    """Equal-duo partner coach ids for ``coach_id`` (excluding itself)."""
    cid = str(coach_id or "").strip()
    if not cid:
        return []
    try:
        from app.services.coaching_public import community_member_coach_ids

        return [
            str(partner_id).strip()
            for partner_id in community_member_coach_ids(cid)
            if str(partner_id or "").strip() and str(partner_id).strip() != cid
        ]
    except Exception:
        return []


def require_entitlement_for_coach_group(profile_id: str, coach_id: str) -> Dict[str, Any]:
    """Active entitlement for ``coach_id`` or any equal-duo partner (Jacob & Nuno).

    Hub/chat surfaces often open under one partner's id while the paid entitlement
    was written under the other. Shared rooms already pool duo coaches; DMs need
    the same group lookup or members hit ``no_entitlement`` incorrectly.
    """
    try:
        return require_entitlement(profile_id, coach_id)
    except PermissionError:
        pass
    for partner_id in _duo_partner_coach_ids(coach_id):
        try:
            return require_entitlement(profile_id, partner_id)
        except PermissionError:
            continue
    raise PermissionError("no_entitlement")


def is_community_member_for_coach(profile_id: str, coach_id: str) -> bool:
    """True when the profile belongs to an active community for ``coach_id``.

    For equal duos (Jacob & Nuno), the shared community is owned by one partner.
    Membership must still count when chat opens under the other partner's id.
    """
    pid = str(profile_id or "").strip()
    cid = str(coach_id or "").strip()
    if not pid or not cid:
        return False
    try:
        coach_ids = [cid, *_duo_partner_coach_ids(cid)]
        communities = (
            get_coaching_supabase()
            .table("coaching_communities")
            .select("id")
            .in_("coach_id", coach_ids)
            .execute()
            .data
            or []
        )
        community_ids = [str(row["id"]) for row in communities if row.get("id")]
        if not community_ids:
            return False
        members = (
            get_coaching_supabase()
            .table("coaching_community_members")
            .select("id")
            .eq("profile_id", pid)
            .eq("status", "active")
            .in_("community_id", community_ids)
            .limit(1)
            .execute()
            .data
            or []
        )
        return bool(members)
    except Exception:
        return False


def _community_record(community_id: str) -> Optional[Dict[str, Any]]:
    """Load a coaching community row by id."""
    comm_id = str(community_id or "").strip()
    if not comm_id:
        return None
    try:
        rows = (
            get_coaching_supabase()
            .table("coaching_communities")
            .select("id, name, coach_id")
            .eq("id", comm_id)
            .limit(1)
            .execute()
            .data
            or []
        )
        return rows[0] if rows else None
    except Exception:
        return None


def can_view_community_leaderboard(profile_id: str, community_id: str) -> bool:
    """Gate community streak boards for members and entitled coaching clients."""
    pid = str(profile_id or "").strip()
    comm_id = str(community_id or "").strip()
    if not pid or not comm_id:
        return False
    if is_active_community_member(pid, comm_id):
        return True

    community = _community_record(comm_id)
    if not community:
        return False

    coach_id = str(community.get("coach_id") or "").strip()
    if coach_id and is_community_member_for_coach(pid, coach_id):
        return True

    try:
        entitlements = get_active_entitlements(pid)
    except Exception:
        entitlements = []

    if not entitlements:
        return False

    ent_coach_ids = {
        str(ent.get("coach_id") or "").strip()
        for ent in entitlements
        if str(ent.get("coach_id") or "").strip()
    }
    if coach_id and coach_id in ent_coach_ids:
        return True

    try:
        from app.services.coaching_2on1_launch import LAUNCH_COMMUNITY_NAME
        from app.services.coaching_cohort import _jacob_nuno_coach_ids

        community_name = str(community.get("name") or "").strip()
        jn_ids = _jacob_nuno_coach_ids()
        if community_name == LAUNCH_COMMUNITY_NAME or (
            coach_id and coach_id in jn_ids
        ):
            return bool(ent_coach_ids & set(jn_ids))
    except Exception:
        pass

    return False


def is_active_community_member(profile_id: str, community_id: str) -> bool:
    """True when the profile is an active member of the given community."""
    pid = str(profile_id or "").strip()
    comm_id = str(community_id or "").strip()
    if not pid or not comm_id:
        return False
    supa = get_coaching_supabase()
    try:
        members = (
            supa.table("coaching_community_members")
            .select("id")
            .eq("community_id", comm_id)
            .eq("profile_id", pid)
            .eq("status", "active")
            .limit(1)
            .execute()
            .data
            or []
        )
        if members:
            return True
        # Coach/client rows may omit profile_id — resolve via linked records.
        return pid in set(list_community_member_profile_ids(comm_id))
    except Exception:
        return False


def list_community_member_profile_ids(community_id: str) -> List[str]:
    """FitFo profile ids for active members of a coaching community."""
    comm_id = str(community_id or "").strip()
    if not comm_id:
        return []
    supa = get_coaching_supabase()
    try:
        rows = (
            supa.table("coaching_community_members")
            .select("profile_id, client_id, coach_id")
            .eq("community_id", comm_id)
            .eq("status", "active")
            .execute()
            .data
            or []
        )
    except Exception:
        return []

    profile_ids: set[str] = set()
    client_ids: List[str] = []
    coach_ids: List[str] = []
    for row in rows:
        if not isinstance(row, dict):
            continue
        direct = str(row.get("profile_id") or "").strip()
        if direct:
            profile_ids.add(direct)
            continue
        client_id = str(row.get("client_id") or "").strip()
        if client_id:
            client_ids.append(client_id)
            continue
        coach_id = str(row.get("coach_id") or "").strip()
        if coach_id:
            coach_ids.append(coach_id)

    if client_ids:
        try:
            clients = (
                supa.table("coaching_clients")
                .select("profile_id")
                .in_("id", client_ids)
                .execute()
                .data
                or []
            )
            for client in clients:
                pid = str(client.get("profile_id") or "").strip()
                if pid:
                    profile_ids.add(pid)
        except Exception:
            pass

    if coach_ids:
        try:
            coaches = (
                supa.table("coaching_coaches")
                .select("profile_id")
                .in_("id", coach_ids)
                .execute()
                .data
                or []
            )
            for coach in coaches:
                pid = str(coach.get("profile_id") or "").strip()
                if pid:
                    profile_ids.add(pid)
        except Exception:
            pass

    return sorted(profile_ids)


def community_coach_ids_for_profile(profile_id: str) -> List[str]:
    """Coach ids for communities this profile actively belongs to."""
    pid = str(profile_id or "").strip()
    if not pid:
        return []
    supa = get_coaching_supabase()
    try:
        members = (
            supa.table("coaching_community_members")
            .select("community_id")
            .eq("profile_id", pid)
            .eq("status", "active")
            .execute()
            .data
            or []
        )
        community_ids = [
            str(row["community_id"]) for row in members if row.get("community_id")
        ]
        if not community_ids:
            return []
        communities = (
            supa.table("coaching_communities")
            .select("coach_id")
            .in_("id", community_ids)
            .execute()
            .data
            or []
        )
        out: List[str] = []
        seen: set[str] = set()
        for row in communities:
            coach_id = str(row.get("coach_id") or "").strip()
            if coach_id and coach_id not in seen:
                seen.add(coach_id)
                out.append(coach_id)
        return out
    except Exception:
        return []


def is_presale_preview_member(profile_id: str, coach_id: str) -> bool:
    """True when the member redeemed early but coaching has not launched yet."""
    pid = str(profile_id or "").strip()
    cid = str(coach_id or "").strip()
    if not pid or not cid:
        return False
    try:
        rows = (
            get_coaching_supabase()
            .table("coaching_entitlements")
            .select("id")
            .eq("profile_id", pid)
            .eq("coach_id", cid)
            .eq("status", "reserved")
            .eq("access_active", True)
            .limit(1)
            .execute()
            .data
            or []
        )
        return bool(rows)
    except Exception:
        return False


def _ensure_chat_client(
    profile_id: str, coach_id: str, ent: Dict[str, Any]
) -> Dict[str, Any]:
    """Attach a coaching_clients row for the requested coach.

    For 2:1 / equal-duo, the paid entitlement may hang on the owner coach while
    chat opens under a partner id. Never reuse a ``client_id`` that belongs to a
    different coach — that breaks private-room membership checks.
    """
    from app.services.coaching_client import ensure_client_for_coach

    existing_client_id = str(ent.get("client_id") or "").strip()
    wanted_coach_id = str(coach_id or "").strip()
    if existing_client_id and wanted_coach_id:
        try:
            rows = (
                get_coaching_supabase()
                .table("coaching_clients")
                .select("id, coach_id")
                .eq("id", existing_client_id)
                .limit(1)
                .execute()
                .data
                or []
            )
            row = rows[0] if rows else None
            if row and str(row.get("coach_id") or "").strip() == wanted_coach_id:
                return ent
        except Exception:
            pass

    client = ensure_client_for_coach(profile_id, coach_id)
    if client:
        return {**ent, "client_id": client.get("id"), "coach_id": coach_id}
    return ent


_DIRECT_CHAT_CLIENT_STATUSES = frozenset({"waitlist", "active", "paused"})


def _linked_client_for_direct_chat(
    profile_id: str, coach_id: str
) -> Optional[Dict[str, Any]]:
    """Roster row that already has (or can receive) a coach DM — includes waitlist leads."""
    if not profile_id or not coach_id:
        return None
    try:
        rows = (
            get_coaching_supabase()
            .table("coaching_clients")
            .select("id, coach_id, profile_id, status, source")
            .eq("profile_id", profile_id)
            .eq("coach_id", coach_id)
            .in_("status", sorted(_DIRECT_CHAT_CLIENT_STATUSES))
            .limit(1)
            .execute()
            .data
            or []
        )
    except Exception:
        return None
    return rows[0] if rows else None


def _resolve_entitlement_tier(ent: Dict[str, Any]) -> Optional[str]:
    """Grant tier wins over offer tier (mirrors the hub / mobile resolvers)."""
    tier = ent.get("tier")
    if tier:
        return str(tier)
    offer = ent.get("offer") or {}
    offer_tier = offer.get("tier")
    return str(offer_tier) if offer_tier else None


def _has_low_tier_grant_for_coach(profile_id: str, coach_id: str) -> bool:
    """True when the caller's active paid grant for this coach group is low_tier.

    Community-only members and outreach/waitlist leads (no paid entitlement) are
    intentionally not matched here — they keep Direct chat per the fixes noted in
    ``require_chat_access``. This only locks 1:1 DMs for low_tier package holders
    (e.g. Jacob & Nuno self-serve community members).
    """
    cid = str(coach_id or "").strip()
    if not cid:
        return False
    group = {cid, *(_duo_partner_coach_ids(cid))}
    try:
        entitlements = get_active_entitlements(profile_id)
    except Exception:
        return False
    for ent in entitlements:
        if str(ent.get("coach_id") or "").strip() in group:
            if _resolve_entitlement_tier(ent) == "low_tier":
                return True
    return False


def require_chat_access(profile_id: str, coach_id: str, *, kind: str) -> Dict[str, Any]:
    """Gate native chat: paid entitlement, community membership, or waitlist DM lead.

    Direct DMs used to require an exact ``coach_id`` entitlement and skipped the
    community-membership fallback. That broke Jacob & Nuno: members often have
    access under one partner while the hub opens chat under the other, and
    community-only members saw ``no_entitlement`` on private coach messaging.

    Post-call outreach creates ``waitlist`` leads — those must open Direct chat
    even without a paid entitlement or community membership.
    """
    normalized = (kind or "general").strip().lower()
    if normalized == "community":
        normalized = "general"

    presale_preview = is_presale_preview_member(profile_id, coach_id)
    if not presale_preview:
        for partner_id in _duo_partner_coach_ids(coach_id):
            if is_presale_preview_member(profile_id, partner_id):
                presale_preview = True
                break
    if presale_preview and normalized not in {"presale"}:
        raise PermissionError("presale_chat_only")

    # Low-tier package holders get community channels but never a 1:1 DM.
    if normalized == "direct" and _has_low_tier_grant_for_coach(profile_id, coach_id):
        raise PermissionError("low_tier_no_direct")

    if normalized == "presale":
        try:
            return _ensure_chat_client(
                profile_id, coach_id, require_entitlement_for_coach_group(profile_id, coach_id)
            )
        except PermissionError:
            if not is_community_member_for_coach(profile_id, coach_id):
                raise PermissionError("no_entitlement") from None
            from app.services.coaching_client import ensure_client_for_coach

            client = ensure_client_for_coach(profile_id, coach_id)
            if not client:
                raise PermissionError("not_linked")
            return {
                "coach_id": coach_id,
                "profile_id": profile_id,
                "client_id": client.get("id"),
                "access_active": True,
            }

    try:
        return _ensure_chat_client(
            profile_id, coach_id, require_entitlement_for_coach_group(profile_id, coach_id)
        )
    except PermissionError:
        pass

    if is_community_member_for_coach(profile_id, coach_id):
        from app.services.coaching_client import ensure_client_for_coach

        client = ensure_client_for_coach(profile_id, coach_id)
        if not client:
            raise PermissionError("not_linked")
        return {
            "coach_id": coach_id,
            "profile_id": profile_id,
            "client_id": client.get("id"),
            "access_active": True,
        }

    # Outreach / webinar follow-up leads: Direct only.
    if normalized == "direct":
        lead = _linked_client_for_direct_chat(profile_id, coach_id)
        if lead:
            return {
                "coach_id": coach_id,
                "profile_id": profile_id,
                "client_id": lead.get("id"),
                "access_active": True,
            }

    raise PermissionError("no_entitlement")
