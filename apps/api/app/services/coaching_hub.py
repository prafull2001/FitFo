"""Coach Hub aggregator.

One read for the mobile Coach Hub: every active entitlement the member holds,
each with its coach, optional offer, weekly check-in status, live summary, and
(if already created) community + direct chat room ids. Output is camelCase to
match the mobile client contract.

Rooms are reported only when they already exist — actual create happens lazily
when the member first opens chat, to avoid an N-Whop-call fan-out on hub load.
"""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from app.services import (
    coaching_checkins,
    coaching_client_chat,
    coaching_client_testimonials,
    coaching_entitlements,
    coaching_live,
    supabase_db,
)
from app.services.coaching_db import get_coaching_supabase


def _checkin_block(client_id: Optional[str], today) -> Dict[str, Any]:
    if not client_id:
        return {
            "submittedThisWeek": False,
            "dueAt": None,
            "nextOpensAt": None,
            "lastSubmittedAt": None,
            "daysLeft": None,
        }
    status = coaching_checkins.status_for_client(client_id, today=today)
    last = status.get("last_checkin") or {}
    return {
        "submittedThisWeek": status["submitted_this_week"],
        "intervalDays": status.get("interval_days", coaching_checkins.DEFAULT_INTERVAL_DAYS),
        "frequencyLabel": status.get("frequency_label"),
        "dueAt": status["due_at"],
        "nextOpensAt": status["next_opens_at"],
        "lastSubmittedAt": last.get("submitted_at"),
        "daysLeft": status["days_left"],
    }


def _hub_coach_display(coach: Optional[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    """Public coach block for hub payloads. Jacob & Nuno always show as a duo."""
    if not coach:
        return None
    name = coach.get("name")
    handle = coach.get("handle")
    avatar = coach.get("photo_url") or coach.get("avatarUrl")
    try:
        from app.services.coaching_cohort import _is_jacob_nuno_coach
        from app.services.coaching_2on1_launch import LAUNCH_COMMUNITY_NAME

        if _is_jacob_nuno_coach(coach):
            name = LAUNCH_COMMUNITY_NAME
    except Exception:
        pass
    return {
        "id": coach.get("id"),
        "name": name,
        "handle": handle,
        "avatarUrl": avatar,
        # Vertical discriminator the app feature-detects on. Absent column /
        # unknown value resolves to "lift", which is the default path.
        "sport": _coach_sport(coach),
    }


def _coach_sport(coach: Optional[Dict[str, Any]]) -> str:
    from app.services.swim_program import normalize_sport

    return normalize_sport((coach or {}).get("sport"))


def _hub_person_display(coach: Optional[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    """Individual coach identity for Direct DMs — never collapse to the duo label."""
    if not coach:
        return None
    return {
        "id": coach.get("id"),
        "name": coach.get("name"),
        "handle": coach.get("handle"),
        "avatarUrl": coach.get("photo_url") or coach.get("avatarUrl"),
    }


def _direct_partner_coach_ids(coach_id: Optional[str]) -> List[str]:
    """Coach ids a member can privately message for this entitlement (2:1 / equal duo)."""
    cid = str(coach_id or "").strip()
    if not cid:
        return []
    ordered: List[str] = []
    seen: set[str] = set()

    def _add(raw: Any) -> None:
        value = str(raw or "").strip()
        if not value or value in seen:
            return
        seen.add(value)
        ordered.append(value)

    _add(cid)
    try:
        from app.services.coaching_2on1_launch import launch_coach_ids

        launch_ids = [str(item).strip() for item in launch_coach_ids() if item]
        if cid in set(launch_ids):
            for item in launch_ids:
                _add(item)
            return ordered
    except Exception:
        pass

    try:
        from app.services.coaching_public import community_member_coach_ids

        for item in community_member_coach_ids(cid):
            _add(item)
    except Exception:
        pass
    return ordered


def _client_ids_by_coach_for_profile(
    profile_id: str, coach_ids: List[str]
) -> Dict[str, str]:
    ids = [str(cid).strip() for cid in coach_ids if cid]
    if not profile_id or not ids:
        return {}
    try:
        rows = (
            get_coaching_supabase()
            .table("coaching_clients")
            .select("id, coach_id")
            .eq("profile_id", profile_id)
            .in_("coach_id", ids)
            .execute()
            .data
            or []
        )
    except Exception:
        return {}
    out: Dict[str, str] = {}
    for row in rows:
        coach_id = str(row.get("coach_id") or "").strip()
        client_id = str(row.get("id") or "").strip()
        if coach_id and client_id and coach_id not in out:
            out[coach_id] = client_id
    return out


def _direct_coaches_for_entitlement(
    *,
    profile_id: str,
    coach_id: Optional[str],
    primary_client_id: Optional[str],
) -> List[Dict[str, Any]]:
    """Per-person Direct targets for 2:1 / equal-duo communities.

    Solo coaches return [] so the client keeps using the single ``directRoom``.
    """
    partner_ids = _direct_partner_coach_ids(coach_id)
    if len(partner_ids) <= 1:
        return []

    client_by_coach = _client_ids_by_coach_for_profile(profile_id, partner_ids)
    primary = str(coach_id or "").strip()
    if primary and primary_client_id and primary not in client_by_coach:
        client_by_coach[primary] = str(primary_client_id)

    out: List[Dict[str, Any]] = []
    for partner_id in partner_ids:
        coach = coaching_entitlements._coach_public(partner_id) or {"id": partner_id}
        person = _hub_person_display(coach) or {
            "id": partner_id,
            "name": None,
            "handle": None,
            "avatarUrl": None,
        }
        client_id = client_by_coach.get(partner_id)
        direct = (
            coaching_client_chat.find_direct_room(partner_id, client_id)
            if client_id
            else None
        )
        out.append(
            {
                **person,
                "directRoom": {"id": direct["id"]} if direct else {},
            }
        )
    return out


def _leaderboard_entry_payload(row: Dict[str, Any]) -> Dict[str, Any]:
    return {
        "rank": int(row.get("rank") or 0),
        "user_id": str(row.get("user_id") or ""),
        "username": row.get("username"),
        "full_name": row.get("full_name"),
        "avatar_url": row.get("avatar_url"),
        "current_streak_days": int(row.get("current_streak_days") or 0),
        "longest_streak_days": int(row.get("longest_streak_days") or 0),
        "total_workouts": int(row.get("total_workouts") or 0),
        "fitfo_score": int(row.get("fitfo_score") or 0),
        "is_current_user": bool(row.get("is_current_user")),
        "last_workout_id": row.get("last_workout_id"),
        "last_workout_title": row.get("last_workout_title"),
        "last_workout_completed_at": row.get("last_workout_completed_at"),
        "last_workout_exercise_count": row.get("last_workout_exercise_count"),
    }


def _community_leaderboard_preview(
    profile_id: str,
    community_id: str,
    *,
    limit: int = 5,
) -> Optional[Dict[str, Any]]:
    """Top FitFo Score ranks for a community, bundled into the hub payload."""
    if not coaching_entitlements.can_view_community_leaderboard(profile_id, community_id):
        return None
    try:
        ranked = supabase_db._rank_community_streak_leaderboard(profile_id, community_id)
    except Exception:
        return None
    if not ranked:
        return None

    top_rows = ranked[: max(limit, 1)]
    entries = [_leaderboard_entry_payload(row) for row in top_rows]
    viewer_row = next((row for row in ranked if row.get("is_current_user")), None)
    viewer_rank = int(viewer_row.get("rank") or 0) if viewer_row else 0
    current_user_entry = (
        _leaderboard_entry_payload(viewer_row)
        if viewer_row and viewer_rank > limit
        else None
    )
    return {
        "entries": entries,
        "current_user_entry": current_user_entry,
        "total_participants": len(ranked),
        "total_users": len(ranked),
    }


def _member_communities(profile_id: str) -> List[Dict[str, Any]]:
    """Active in-app communities this profile belongs to (launch + coach groups)."""
    supa = get_coaching_supabase()
    try:
        members = (
            supa.table("coaching_community_members")
            .select("community_id")
            .eq("profile_id", profile_id)
            .eq("status", "active")
            .execute()
            .data
            or []
        )
    except Exception:
        return []
    community_ids = [
        str(row["community_id"])
        for row in members
        if isinstance(row, dict) and row.get("community_id")
    ]
    if not community_ids:
        return []
    try:
        rows = (
            supa.table("coaching_communities")
            .select("id, name, coach_id")
            .in_("id", community_ids)
            .execute()
            .data
            or []
        )
    except Exception:
        return []
    out: List[Dict[str, Any]] = []
    for row in rows:
        coach_id = row.get("coach_id")
        coach = coaching_entitlements._coach_public(str(coach_id)) if coach_id else None
        community_name = row.get("name")
        display_coach = _hub_coach_display(coach)
        if display_coach and community_name:
            # Prefer the community label (e.g. "Jacob & Nuno") over solo coach name.
            display_coach = {**display_coach, "name": community_name}
        community_id = str(row["id"])
        out.append(
            {
                "id": community_id,
                "name": community_name,
                "coachId": str(coach_id) if coach_id else None,
                "coach": display_coach,
                "leaderboardPreview": _community_leaderboard_preview(
                    profile_id,
                    community_id,
                ),
            }
        )
    return out


def _clients_by_id(client_ids: List[str]) -> Dict[str, Dict[str, Any]]:
    ids = [cid for cid in client_ids if cid]
    if not ids:
        return {}
    res = (
        get_coaching_supabase()
        .table("coaching_clients")
        .select("id, created_at")
        .in_("id", ids)
        .execute()
    )
    return {row["id"]: row for row in (res.data or []) if row.get("id")}


def _is_launch_coach_id(coach_id: Optional[str]) -> bool:
    if not coach_id:
        return False
    try:
        from app.services.coaching_2on1_launch import launch_coach_ids

        return str(coach_id) in set(launch_coach_ids())
    except Exception:
        return False


def _coach_launch_at(coach_id: Optional[str]) -> Optional[str]:
    if not coach_id:
        return None
    try:
        from app.services.coaching_presale_access import coach_row_launch_at

        return coach_row_launch_at(str(coach_id))
    except Exception:
        return None


def _presale_preview(ent: Dict[str, Any], *, launch_at: Optional[str]) -> bool:
    if str(ent.get("status") or "") != "reserved":
        return False
    if not bool(ent.get("access_active")):
        return False
    if not launch_at:
        return False
    try:
        from app.services.coaching_presale_access import _parse_launch_at

        launch = _parse_launch_at(launch_at)
        if not launch:
            return False
        return launch > datetime.now(timezone.utc)
    except Exception:
        return False


def _subscription_block(profile_id: str, ent: Dict[str, Any]) -> Dict[str, Any]:
    """Billing state for hub manage-membership UI."""
    is_launch = _is_launch_coach_id(ent.get("coach_id"))
    has_stripe = bool((ent.get("stripe_subscription_id") or "").strip())
    # A paid coaching entitlement is always a recurring membership. The Stripe
    # id only tells us whether FitFo can manage its billing in-app; older or
    # externally provisioned memberships must not be presented as one-time buys.
    is_subscription = True
    billing_active = has_stripe and bool(ent.get("access_active"))
    billing_required = is_launch and not has_stripe

    checkout_url = None
    if is_launch and (billing_required or not billing_active):
        try:
            from app.services.coaching_2on1_launch import launch_checkout_url_for_profile

            checkout_url = launch_checkout_url_for_profile(profile_id)
        except Exception:
            checkout_url = None

    block: Dict[str, Any] = {
        "isSubscription": is_subscription,
        "billingActive": billing_active,
        "billingRequired": billing_required,
        "canManageBilling": billing_active,
        "launchCheckoutUrl": checkout_url,
        "priceCents": 10_000 if is_launch else None,
        "interval": "month",
        "status": ent.get("status"),
        "cancelAtPeriodEnd": bool(ent.get("cancel_at_period_end")),
        "currentPeriodEnd": ent.get("current_period_end"),
        "presalePreview": _presale_preview(
            ent,
            launch_at=_coach_launch_at(str(ent.get("coach_id") or "")),
        ),
        "launchAt": _coach_launch_at(str(ent.get("coach_id") or "")),
    }
    return block


def _community_subscription_block() -> Dict[str, Any]:
    """Billing placeholder for community-only hub rows (no paid entitlement)."""
    return {
        "isSubscription": False,
        "billingActive": False,
        "billingRequired": False,
        "canManageBilling": False,
        "launchCheckoutUrl": None,
        "priceCents": None,
        "interval": None,
        "status": None,
        "cancelAtPeriodEnd": False,
        "currentPeriodEnd": None,
    }


def _entitlement_from_community(
    community: Dict[str, Any],
    *,
    today,
    now: datetime,
) -> Optional[Dict[str, Any]]:
    """Synthetic hub row when the member is in a community but has no active entitlement."""
    coach = community.get("coach") or {}
    coach_id = coach.get("id") or community.get("coachId")
    if not coach_id:
        return None
    coach_id = str(coach_id)
    community_id = str(community.get("id") or "")
    if not community_id:
        return None

    community_room = coaching_client_chat.find_community_room(coach_id)
    presale_room = coaching_client_chat.find_presale_room(coach_id)
    synthetic_ent = {"coach_id": coach_id, "client_id": None}

    return {
        "id": f"community:{community_id}",
        "coach": {
            "id": coach_id,
            "name": coach.get("name"),
            "handle": coach.get("handle"),
            "avatarUrl": coach.get("avatarUrl"),
        },
        "offer": None,
        "subscription": _community_subscription_block(),
        "checkIn": _checkin_block(None, today),
        "communityRoom": {"id": community_room["id"]} if community_room else {},
        "presaleRoom": {"id": presale_room["id"]} if presale_room else {},
        "directRoom": {},
        "directCoaches": [],
        "live": coaching_live.summary_for_coach(coach_id, now=now),
        "testimonial": coaching_client_testimonials.hub_block(synthetic_ent, now=now),
    }


def _outreach_waitlist_clients(profile_id: str) -> List[Dict[str, Any]]:
    """Waitlist leads created by post-call / live outreach DMs."""
    try:
        rows = (
            get_coaching_supabase()
            .table("coaching_clients")
            .select("id, coach_id, profile_id, status, source")
            .eq("profile_id", profile_id)
            .eq("status", "waitlist")
            .in_("source", ["webinar_followup", "live_outreach"])
            .execute()
            .data
            or []
        )
    except Exception:
        return []
    return [r for r in rows if r.get("coach_id") and r.get("id")]


def _entitlement_from_outreach_lead(
    lead: Dict[str, Any],
    *,
    today,
    now: datetime,
) -> Optional[Dict[str, Any]]:
    """Synthetic hub row so outreach recipients can open Coach → DM."""
    coach_id = str(lead.get("coach_id") or "")
    client_id = str(lead.get("id") or "")
    if not coach_id or not client_id:
        return None
    coach = coaching_entitlements._coach_public(coach_id) or {}
    direct = coaching_client_chat.find_direct_room(coach_id, client_id)
    community_room = coaching_client_chat.find_community_room(coach_id)
    synthetic_ent = {"coach_id": coach_id, "client_id": client_id}
    return {
        "id": f"outreach:{client_id}",
        "coach": _hub_coach_display(coach) or {
            "id": coach_id,
            "name": coach.get("name"),
            "handle": coach.get("handle"),
            "avatarUrl": coach.get("photo_url"),
        },
        "offer": None,
        "subscription": _community_subscription_block(),
        "checkIn": _checkin_block(None, today),
        "communityRoom": {"id": community_room["id"]} if community_room else {},
        "presaleRoom": {},
        "directRoom": {"id": direct["id"]} if direct else {},
        "directCoaches": [],
        "live": coaching_live.summary_for_coach(coach_id, now=now),
        "testimonial": coaching_client_testimonials.hub_block(synthetic_ent, now=now),
    }


def get_hub(profile_id: str, *, now: Optional[datetime] = None) -> Dict[str, Any]:
    now = now or datetime.now(timezone.utc)
    today = now.date()

    try:
        from app.services.coaching_2on1_launch import sync_launch_billing_for_profile

        sync_launch_billing_for_profile(profile_id)
    except Exception:
        pass

    entitlements = coaching_entitlements.get_active_entitlements(profile_id)
    clients = _clients_by_id([ent.get("client_id") for ent in entitlements if ent.get("client_id")])
    out: List[Dict[str, Any]] = []

    for ent in entitlements:
        coach = ent.get("coach") or {}
        coach_id = coach.get("id")
        client_id = ent.get("client_id")
        offer = ent.get("offer")

        community = coaching_client_chat.find_community_room(coach_id) if coach_id else None
        presale_room = coaching_client_chat.find_presale_room(coach_id) if coach_id else None
        direct = (
            coaching_client_chat.find_direct_room(coach_id, client_id)
            if coach_id and client_id
            else None
        )
        direct_coaches = _direct_coaches_for_entitlement(
            profile_id=profile_id,
            coach_id=coach_id,
            primary_client_id=client_id,
        )

        out.append(
            {
                "id": ent["id"],
                "coach": _hub_coach_display(coach) or {
                    "id": coach_id,
                    "name": coach.get("name"),
                    "handle": coach.get("handle"),
                    "avatarUrl": coach.get("photo_url"),
                    "sport": _coach_sport(coach),
                },
                # Prefer the tier pinned on the grant itself; fall back to the
                # resolved offer's tier so legacy grants keep their behavior.
                "tier": ent.get("tier") or (offer.get("tier") if offer else None),
                "offer": (
                    {
                        "id": offer["id"],
                        "title": offer.get("name"),
                        "tier": ent.get("tier") or offer.get("tier") or "high_tier",
                    }
                    if offer
                    else None
                ),
                "subscription": _subscription_block(profile_id, ent),
                "checkIn": _checkin_block(client_id, today),
                "communityRoom": {"id": community["id"]} if community else {},
                "presaleRoom": {"id": presale_room["id"]} if presale_room else {},
                "directRoom": {"id": direct["id"]} if direct else {},
                "directCoaches": direct_coaches,
                "live": coaching_live.summary_for_coach(coach_id, now=now) if coach_id else {"status": "none"},
                "testimonial": coaching_client_testimonials.hub_block(
                    ent,
                    client=clients.get(client_id) if client_id else None,
                    now=now,
                ),
            }
        )

    communities = _member_communities(profile_id)
    covered_coach_ids = {
        str(entry["coach"]["id"])
        for entry in out
        if isinstance(entry.get("coach"), dict) and entry["coach"].get("id")
    }
    for community in communities:
        coach_id = community.get("coachId") or (community.get("coach") or {}).get("id")
        if not coach_id or str(coach_id) in covered_coach_ids:
            continue
        synthetic = _entitlement_from_community(community, today=today, now=now)
        if synthetic:
            synthetic["directCoaches"] = _direct_coaches_for_entitlement(
                profile_id=profile_id,
                coach_id=str(coach_id),
                primary_client_id=None,
            )
            out.append(synthetic)
            covered_coach_ids.add(str(coach_id))

    # Post-call outreach waitlist leads — surface Coach hub + Direct DM tab.
    for lead in _outreach_waitlist_clients(profile_id):
        coach_id = str(lead.get("coach_id") or "")
        client_id = str(lead.get("id") or "")
        if not coach_id or not client_id or coach_id in covered_coach_ids:
            continue
        synthetic = _entitlement_from_outreach_lead(
            lead, today=today, now=now
        )
        if synthetic:
            out.append(synthetic)
            covered_coach_ids.add(coach_id)

    return {"activeEntitlements": out, "communities": communities}
