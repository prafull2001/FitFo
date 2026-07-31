"""Public coaching reads — ports of the `me-coach-public` and `legal-docs`
Supabase Edge Functions, preserving their exact JSON response contracts.

Sources:
  apps/coaching/app/supabase/functions/me-coach-public/index.ts
  apps/coaching/app/supabase/functions/legal-docs/index.ts
"""

from __future__ import annotations

import hmac
import json
import logging
import os
import re
import secrets
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Mapping, Optional

from app.services import stripe_billing
from app.services.coaching_db import get_coaching_supabase

_LOG = logging.getLogger(__name__)

# Mirrors apps/coaching/app/supabase/functions/_shared/feature_flags.ts
MULTI_TIER_ENABLED = True

_HANDLE_RE = re.compile(r"^[a-z0-9_-]{1,40}$")

_PRESALE_AUDIENCE_QUIZ: Dict[str, frozenset[str]] = {
    "goal": frozenset({"build_muscle", "lose_fat", "get_stronger", "general_fitness"}),
    "frequency": frozenset({"0_2", "3_4", "5_plus"}),
    "experience": frozenset({"beginner", "intermediate", "advanced"}),
    "age": frozenset({"under_18", "18_21", "22_25", "26_29", "30_34"}),
    # Legacy quiz key — still accepted on older lead rows.
    "blocker": frozenset({"need_plan", "consistency", "nutrition", "not_sure"}),
}


# Free-text answers from the JN Coaching apply modal (name/phone/email are
# stored on the lead row; these ride along in audience_quiz JSON).
_JN_APPLY_FREEFORM = ("why", "struggle", "commitment", "tier")


def _normalize_presale_audience_quiz(raw: Any) -> Optional[Dict[str, str]]:
    """Keep only known quiz keys/values from the presale tap-through."""
    if not raw or not isinstance(raw, dict):
        return None
    out: Dict[str, str] = {}
    for key, allowed in _PRESALE_AUDIENCE_QUIZ.items():
        val = raw.get(key)
        if isinstance(val, str) and val in allowed:
            out[key] = val
    for key in _JN_APPLY_FREEFORM:
        val = raw.get(key)
        if isinstance(val, str) and val.strip():
            out[key] = val.strip()[:2000]
    return out or None

# Full vs. core column sets, matching the edge function's resilient select: a
# fresh tenant may not have the per-tier Payment Link columns yet.
_COACH_FULL_COLS = (
    "id, brand_name, name, handle, stripe_group_checkout_url, manychat_link, "
    "stripe_group_url, stripe_app_url, stripe_app_calls_url, stripe_solo_url, "
    "stripe_solo_calls_url"
)
_COACH_CORE_COLS = (
    "id, brand_name, name, handle, stripe_group_checkout_url, manychat_link, "
    "stripe_group_url"
)


def empty_coach_response() -> Dict[str, Any]:
    return {
        "coach_id": None,
        "brand_name": "Coach Lab",
        "stripe_group_checkout_url": None,
        "manychat_link": None,
        "ig_handle": None,
        "stripe_group_url": None,
        "stripe_app_url": None,
        "stripe_app_calls_url": None,
        "stripe_solo_url": None,
        "stripe_solo_calls_url": None,
        "multi_tier_enabled": MULTI_TIER_ENABLED,
    }


def _select_coach_resilient(apply):
    """Run a coaching_coaches query with the full column set; on any error,
    retry with the guaranteed core columns. ``apply`` takes the partial query
    (after ``.select(cols)``) and finishes it (filters + maybeSingle/limit)."""
    supa = get_coaching_supabase()
    try:
        return apply(supa.table("coaching_coaches").select(_COACH_FULL_COLS))
    except Exception:
        return apply(supa.table("coaching_coaches").select(_COACH_CORE_COLS))


def _first_row(result) -> Optional[Dict[str, Any]]:
    data = getattr(result, "data", None)
    if not data:
        return None
    if isinstance(data, list):
        return data[0] if data else None
    return data


def get_public_coach(handle: Optional[str] = None) -> Dict[str, Any]:
    """Public shop-front for the live coach. Resolves an explicit handle first
    (header/query in the SPA), else the first active non-demo coach."""
    try:
        coach: Optional[Dict[str, Any]] = None

        explicit = (handle or "").strip().lower()
        if explicit and _HANDLE_RE.match(explicit):
            try:
                res = _select_coach_resilient(
                    lambda q: q.eq("handle", explicit).eq("active", True).limit(1).execute()
                )
                coach = _first_row(res)
            except Exception:
                coach = None

        if coach is None:
            res = _select_coach_resilient(
                lambda q: q.eq("active", True)
                .neq("handle", "demo")
                .order("created_at", desc=False)
                .limit(1)
                .execute()
            )
            coach = _first_row(res)

        if coach is None:
            return empty_coach_response()

        base: Dict[str, Any] = {
            "coach_id": coach.get("id"),
            "brand_name": coach.get("brand_name") or coach.get("name") or "Coach Lab",
            "stripe_group_checkout_url": coach.get("stripe_group_checkout_url"),
            "manychat_link": coach.get("manychat_link"),
            "ig_handle": None,  # legacy field, not stored on coaches
            "stripe_group_url": coach.get("stripe_group_url")
            or coach.get("stripe_group_checkout_url"),
            "stripe_app_url": coach.get("stripe_app_url"),
            "stripe_app_calls_url": coach.get("stripe_app_calls_url"),
            "stripe_solo_url": coach.get("stripe_solo_url"),
            "stripe_solo_calls_url": coach.get("stripe_solo_calls_url"),
            "multi_tier_enabled": MULTI_TIER_ENABLED,
        }

        if MULTI_TIER_ENABLED and coach.get("id"):
            # Best-effort: tier_* tables land with the billing slice. Until then
            # (as in the edge fn's fresh-tenant fallback) return empty arrays.
            configs, assignments, features = _safe_tier_query(coach["id"])
            base["tier_configs"] = configs
            base["tier_feature_assignments"] = assignments
            base["tier_features"] = features

        return base
    except Exception:
        return empty_coach_response()


def _safe_tier_query(coach_id: str):
    supa = get_coaching_supabase()
    try:
        configs = (
            supa.table("coaching_tier_configs")
            .select("*")
            .eq("coach_id", coach_id)
            .eq("is_visible", True)
            .order("display_order", desc=False)
            .execute()
            .data
            or []
        )
        assignments = (
            supa.table("coaching_tier_feature_assignments")
            .select("tier_slug, feature_key, included")
            .eq("coach_id", coach_id)
            .eq("included", True)
            .execute()
            .data
            or []
        )
        features = (
            supa.table("coaching_tier_features")
            .select("feature_key, customer_label, category, sort_order")
            .execute()
            .data
            or []
        )
        return configs, assignments, features
    except Exception:
        return [], [], []


_TEAM_AVATAR_BY_HANDLE = {
    "jacob": "/assets/team/jacob1.jpeg",
    "jacoboestreichercoaching": "/assets/team/jacob1.jpeg",
    "nuno": "/assets/team/nuno1.jpeg",
    "nunoliftz": "/assets/team/nuno1.jpeg",
}

_TEAM_AVATAR_BY_FIRST_NAME = {
    "jacob": "/assets/team/jacob1.jpeg",
    "nuno": "/assets/team/nuno1.jpeg",
}


def _static_duo_avatar(entry: Mapping[str, Any]) -> Optional[str]:
    handle = (entry.get("handle") or "").replace("@", "").strip().lower()
    if handle and handle in _TEAM_AVATAR_BY_HANDLE:
        return _TEAM_AVATAR_BY_HANDLE[handle]
    name = (entry.get("name") or "").strip()
    first = name.split()[0].lower() if name else ""
    return _TEAM_AVATAR_BY_FIRST_NAME.get(first)


def _public_asset_url(path: str) -> str:
    """Turn a site-relative asset path into an absolute URL for mobile clients."""
    cleaned = (path or "").strip()
    if not cleaned:
        return ""
    if cleaned.startswith("http://") or cleaned.startswith("https://"):
        return cleaned
    base = (
        os.getenv("COACHING_PUBLIC_WEB_URL")
        or os.getenv("PUBLIC_WEB_URL")
        or "https://www.fitfo.app"
    ).rstrip("/")
    if not cleaned.startswith("/"):
        cleaned = f"/{cleaned}"
    return f"{base}{cleaned}"


def _resolve_duo_coach_photo_url(
    entry: Mapping[str, Any],
    *,
    coaches_by_id: Mapping[str, Mapping[str, Any]],
    onboarding_by_coach: Mapping[str, Mapping[str, Any]],
) -> str:
    """Best-effort photo for one coach in a duo snapshot."""
    url = (entry.get("photoUrl") or "").strip()
    cid = entry.get("coachId")
    coach_row: Optional[Mapping[str, Any]] = None
    if cid:
        coach_row = coaches_by_id.get(str(cid))
    if not url and coach_row:
        ob = onboarding_by_coach.get(str(cid), {})
        prof = _build_public_profile(dict(coach_row), ob)
        url = (
            (prof.get("profile_photo_url") or coach_row.get("photo_url") or "")
            .strip()
        )
    if not url and coach_row:
        handle = coach_row.get("handle")
        if handle:
            resolved = _static_duo_avatar({"handle": handle})
            if resolved:
                url = resolved
    if not url:
        resolved = _static_duo_avatar(entry)
        if resolved:
            url = resolved
    return _public_asset_url(url) if url else ""


def _hydrate_duo_photos(supa, coaches: list) -> None:
    """Backfill each linked coach's current photo onto a duo snapshot, in place.

    Duo snapshots freeze a coach's photoUrl at build time, so a face can go
    missing when the photo was uploaded later or only lives on the dashboard
    avatar (coaching_coaches.photo_url) which the picker roster didn't expose.
    For every duo coach with a coachId, re-resolve their effective photo
    (onboarding jsonb profile_photo_url wins, else coaches.photo_url) and fill
    it in when the snapshot's photoUrl is empty. Falls back to known team
    headshots (Jacob & Nuno) when nothing is stored yet.
    """
    ids = [
        c["coachId"]
        for c in coaches
        if isinstance(c, dict) and c.get("coachId")
    ]

    # Dashboard avatar uploads live on coaching_coaches.photo_url.
    photo_by_id: Dict[str, Any] = {}
    handle_by_id: Dict[str, Any] = {}
    if ids:
        try:
            res = (
                supa.table("coaching_coaches")
                .select("id, photo_url, handle")
                .in_("id", ids)
                .execute()
            )
            for row in getattr(res, "data", None) or []:
                photo_by_id[row["id"]] = row.get("photo_url")
                handle_by_id[row["id"]] = row.get("handle")
        except Exception:
            pass

    # Onboarding jsonb profile_photo_url is the richer source and wins when set.
    profile_photo_by_id: Dict[str, Any] = {}
    if ids:
        try:
            res = (
                supa.table("coaching_coach_onboarding")
                .select("coach_id, coach_public_profile")
                .in_("coach_id", ids)
                .execute()
            )
            for row in getattr(res, "data", None) or []:
                prof = row.get("coach_public_profile")
                if isinstance(prof, dict) and prof.get("profile_photo_url"):
                    profile_photo_by_id[row["coach_id"]] = prof.get("profile_photo_url")
        except Exception:
            pass

    for c in coaches:
        if not isinstance(c, dict):
            continue
        if c.get("photoUrl"):
            continue
        cid = c.get("coachId")
        resolved = None
        if cid:
            resolved = profile_photo_by_id.get(cid) or photo_by_id.get(cid)
            if not resolved:
                db_handle = handle_by_id.get(cid)
                if db_handle:
                    resolved = _static_duo_avatar({"handle": db_handle})
        if not resolved:
            resolved = _static_duo_avatar(c)
        if resolved:
            c["photoUrl"] = resolved


def _load_coach_onboarding_row(supa, coach_id: str) -> Dict[str, Any]:
    try:
        ob = _first_row(
            supa.table("coaching_coach_onboarding")
            .select(
                "coach_public_profile, offers, coach_offer, one_line_promise, "
                "ideal_client, primary_result, training_specialties, best_for, "
                "testimonials"
            )
            .eq("coach_id", coach_id)
            .limit(1)
            .execute()
        )
        return ob if isinstance(ob, dict) else {}
    except Exception:
        return {}


# Pricing is community-owned for equal 2:1 storefronts. These are the only
# onboarding fields that move between coaches; profile/landing copy remains
# personal to the coach who edited it.
_SHARED_PRICING_ONBOARDING_FIELDS = (
    "offer_goal",
    "offer_level",
    "offer_length_weeks",
    "offer_days_per_week",
    "offer_is_paid",
    "offer_price_cents",
    "offer_type",
    "offer_types",
    "coach_offer",
    "offers",
    "publish_status",
)


def shared_pricing_onboarding_fields(
    row: Optional[Mapping[str, Any]],
) -> Dict[str, Any]:
    """Return just the fields that define a shared storefront price catalog."""
    if not isinstance(row, Mapping):
        return {}
    return {
        key: row.get(key)
        for key in _SHARED_PRICING_ONBOARDING_FIELDS
        if key in row
    }


def merge_shared_pricing_onboarding(
    base: Optional[Mapping[str, Any]],
    pricing: Optional[Mapping[str, Any]],
) -> Dict[str, Any]:
    """Overlay community pricing without leaking another coach's profile fields."""
    out = dict(base or {})
    out.update(shared_pricing_onboarding_fields(pricing))
    return out


def _has_priced_onboarding_offer(row: Mapping[str, Any]) -> bool:
    drafts: list[Mapping[str, Any]] = []
    if isinstance(row.get("offers"), list):
        drafts.extend(d for d in row["offers"] if isinstance(d, Mapping))
    if not drafts and isinstance(row.get("coach_offer"), Mapping):
        drafts.append(row["coach_offer"])
    for draft in drafts:
        raw = draft.get("price_cents") or draft.get("offer_price_cents") or 0
        try:
            if int(raw) > 0:
                return True
        except (TypeError, ValueError):
            continue
    try:
        return int(row.get("offer_price_cents") or 0) > 0
    except (TypeError, ValueError):
        return False


def _reorder_duo_for_coach(
    duo: Optional[Dict[str, Any]], coach_id: str
) -> Optional[Dict[str, Any]]:
    """Put the URL coach first so hero names/photos read 'Them & Partner'."""
    if not isinstance(duo, dict):
        return duo
    coaches = duo.get("coaches") or []
    if not isinstance(coaches, list) or len(coaches) < 2:
        return duo
    lead_idx = None
    for i, entry in enumerate(coaches):
        if isinstance(entry, dict) and str(entry.get("coachId") or "") == str(coach_id):
            lead_idx = i
            break
    if lead_idx is None or lead_idx == 0:
        return duo
    lead = coaches[lead_idx]
    rest = [c for j, c in enumerate(coaches) if j != lead_idx]
    return {**duo, "coaches": [lead, *rest]}


def _merge_route_profile(
    base: Optional[Mapping[str, Any]],
    visiting: Optional[Mapping[str, Any]],
) -> Dict[str, Any]:
    """Overlay the URL coach's personal hero fields onto a shared community page."""
    merged = dict(base or {})
    if not visiting:
        return merged
    for key in (
        "display_name",
        "bio",
        "one_line_promise",
        "profile_photo_url",
        "proof_line",
        "social_links",
    ):
        if visiting.get(key):
            merged[key] = visiting[key]
    return merged


def _next_announced_call_starts_at(coach_id: str) -> Optional[str]:
    """Soonest upcoming scheduled/live call for this coach (ISO), if any."""
    cid = str(coach_id or "").strip()
    if not cid:
        return None
    try:
        from app.services import coaching_live

        now = coaching_live._now()
        best_iso: Optional[str] = None
        best_dt: Optional[datetime] = None
        for session in coaching_live.list_coach_sessions(cid):
            status = coaching_live.derive_status(session, now)
            if status not in {"scheduled", "live"}:
                continue
            start = coaching_live._parse_dt(session.get("scheduled_start_at"))
            if start is None and status == "live":
                start = coaching_live._parse_dt(session.get("started_at"))
            if start is None:
                continue
            if status == "scheduled" and start < now:
                continue
            if best_dt is None or start < best_dt:
                best_dt = start
                raw = session.get("scheduled_start_at") or session.get("started_at")
                best_iso = str(raw).strip() if raw else start.isoformat()
        return best_iso
    except Exception:
        return None


def _webinar_public_payload(coach: Mapping[str, Any]) -> Dict[str, Any]:
    """Public webinar landing fields for fitfo.app/<handle>/webinar."""
    starts_at = coach.get("webinar_starts_at")
    # Prefer the coach-configured webinar time; otherwise use the next announced
    # community / public call from Calls → Announce.
    if not starts_at:
        starts_at = _next_announced_call_starts_at(str(coach.get("id") or ""))
    return {
        # Always live: every coach with a handle gets fitfo.app/<handle>/webinar.
        "enabled": True,
        "title": coach.get("webinar_title"),
        "description": coach.get("webinar_description"),
        "starts_at": starts_at,
        "location": coach.get("webinar_location"),
        "cta_label": coach.get("webinar_cta_label"),
    }


def _finalize_storefront_for_route(
    payload: Dict[str, Any],
    *,
    coach_id: str,
    handle: str,
    route_profile: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    out = dict(payload)
    out["coach_id"] = coach_id
    out["handle"] = handle
    duo = out.get("coaching_duo")
    if isinstance(duo, dict):
        out["coaching_duo"] = _reorder_duo_for_coach(duo, coach_id)
    if route_profile is not None:
        out["public_profile"] = _merge_route_profile(
            out.get("public_profile"), route_profile
        )
        photo = route_profile.get("profile_photo_url")
        if photo:
            out["share_photo_url"] = photo
    return out


def _read_storefront_duo(supa, coach_id: str) -> Optional[Dict[str, Any]]:
    """The coach's own community/2-on-1 snapshot, or None. Isolated in its own
    try so a missing column / older DB never breaks the sales page."""
    try:
        row = _first_row(
            supa.table("coaching_coaches")
            .select("storefront_duo")
            .eq("id", coach_id)
            .limit(1)
            .execute()
        )
    except Exception:
        return None
    raw = (row or {}).get("storefront_duo")
    return raw if isinstance(raw, dict) else None


def _coach_status(
    entry: Optional[Mapping[str, Any]], owner_id: Optional[str] = None
) -> str:
    """Invite status for a duo coach entry.

    • The community owner (``coachId`` == ``owner_id``) is always accepted.
    • Explicit ``pending`` / ``accepted`` / ``declined`` wins for everyone else.
    • Manually-typed partners (no ``coachId``) count as accepted.
    • Linked partners with no status are ``pending`` until they accept.
    """
    if not isinstance(entry, dict):
        return "accepted"
    cid = entry.get("coachId")
    if owner_id and cid and str(cid) == str(owner_id):
        return "accepted"
    s = (entry.get("status") or "").strip().lower()
    if s:
        return s
    if not cid:
        return "accepted"
    return "pending"


def _visible_duo(
    raw: Optional[Mapping[str, Any]], owner_id: Optional[str] = None
) -> Optional[Dict[str, Any]]:
    """A copy of the duo snapshot with only coaches who should appear publicly:
    the owner plus partners who have *accepted* their invite. Pending/declined
    invitees are hidden so the page stays solo until someone accepts."""
    if not isinstance(raw, dict):
        return None
    visible = [
        c
        for c in (raw.get("coaches") or [])
        if isinstance(c, dict)
        and (
            (owner_id and c.get("coachId") == owner_id)
            or _coach_status(c, owner_id) == "accepted"
        )
    ]
    return {**raw, "coaches": visible}


def _is_enabled_duo(raw: Optional[Mapping[str, Any]]) -> bool:
    """A duo config is live when it's not explicitly disabled and has enough
    coaches for its layout ("lead" needs 1 partner, "equal" needs 2 people)."""
    if not isinstance(raw, dict) or raw.get("enabled") is False:
        return False
    coaches = raw.get("coaches")
    min_needed = 1 if raw.get("layout") == "lead" else 2
    return isinstance(coaches, list) and len(coaches) >= min_needed


def _community_name_from_duo(
    duo: Optional[Mapping[str, Any]], owner_id: Optional[str] = None
) -> Optional[str]:
    """Human-readable community label from a storefront duo snapshot."""
    visible = _visible_duo(duo, owner_id) if owner_id else duo
    if not isinstance(visible, dict):
        return None
    if visible.get("name"):
        return str(visible["name"]).strip()
    coaches = visible.get("coaches") or []
    firsts = [
        (c.get("name") or "").strip().split()[0]
        for c in coaches
        if isinstance(c, dict) and (c.get("name") or "").strip()
    ]
    if not firsts:
        return None
    if len(firsts) <= 2:
        return " & ".join(firsts)
    return f"{', '.join(firsts[:-1])} & {firsts[-1]}"


def community_display_name(
    *,
    profile: Mapping[str, Any],
    coach: Mapping[str, Any],
    own_duo: Optional[Mapping[str, Any]] = None,
    partner_membership: Optional[Mapping[str, Any]] = None,
) -> str:
    """Public community label for discover cards and storefront headers."""
    from_duo = _community_name_from_duo(own_duo)
    if from_duo:
        return from_duo
    partner_name = (partner_membership or {}).get("community_name")
    if partner_name and str(partner_name).strip():
        return str(partner_name).strip()
    brand = profile.get("brand_name") or coach.get("brand_name")
    if brand and str(brand).strip():
        return str(brand).strip()
    return (
        profile.get("display_name")
        or coach.get("name")
        or coach.get("handle")
        or "Community"
    )


def _find_community_owner_handle(
    supa, coach_id: str, exclude_handle: str
) -> Optional[str]:
    """Handle of a coach whose enabled *equal* co-host community includes this
    coach as a partner, so the partner's route can mirror the owner's page.

    Only "equal" layouts mirror: the combined name ("Suraj & Justin") and shared
    photos read the same from either coach's URL. "lead" layouts are owner-centric
    (one big photo), so they're intentionally skipped.
    """
    try:
        rows = (
            supa.table("coaching_coaches")
            .select("id, handle, storefront_duo")
            .eq("active", True)
            .contains("storefront_duo", {"coaches": [{"coachId": coach_id}]})
            .limit(5)
            .execute()
            .data
            or []
        )
    except Exception:
        return None
    for row in rows:
        duo = row.get("storefront_duo")
        row_owner_id = row.get("id")
        # Only mirror once the page is publicly live with this coach accepted.
        if not _is_enabled_duo(_visible_duo(duo, row_owner_id)):
            continue
        if (duo.get("layout") or "equal") != "equal":
            continue
        coaches = duo.get("coaches") or []
        if not any(
            isinstance(c, dict)
            and c.get("coachId") == coach_id
            and _coach_status(c, row_owner_id) == "accepted"
            for c in coaches
        ):
            continue
        owner_handle = (row.get("handle") or "").strip().lower()
        if owner_handle and owner_handle != exclude_handle:
            return owner_handle
    return None


def catalog_coach_id_for(coach_id: str) -> str:
    """Coach id that owns the published offer catalog for this storefront.

    Equal-community partner routes mirror the owner's ``coaching_offers``. Checkout
    must resolve ``offer_id`` / prices against that same owner — otherwise partners
    hit ``offer_not_found`` while the page shows the owner's tiers.
    """
    cid = str(coach_id or "").strip()
    if not cid:
        return cid
    try:
        supa = get_coaching_supabase()
        own = _read_storefront_duo(supa, cid)
        if _is_enabled_duo(own) and (own.get("layout") or "equal") == "equal":
            return cid
    except Exception:
        pass
    try:
        membership = community_membership_for(cid)
        owner = (membership or {}).get("owner_id")
        if owner:
            return str(owner)
    except Exception:
        pass
    return cid


def community_membership_for(coach_id: str) -> Optional[Dict[str, Any]]:
    """When this coach is a partner in another coach's enabled *equal* community
    (and doesn't run one of their own), describe that membership so the partner's
    dashboard can reflect it read-only — the owner manages the page. Returns None
    for solo coaches and for the community's owner."""
    supa = get_coaching_supabase()
    if _is_enabled_duo(_read_storefront_duo(supa, coach_id)):
        return None
    try:
        rows = (
            supa.table("coaching_coaches")
            .select("id, name, brand_name, handle, storefront_duo")
            .eq("active", True)
            .contains("storefront_duo", {"coaches": [{"coachId": coach_id}]})
            .limit(5)
            .execute()
            .data
            or []
        )
    except Exception:
        return None
    for row in rows:
        duo = row.get("storefront_duo")
        owner_id = row.get("id")
        # Community is live for partners only once an accepted co-host exists.
        if not _is_enabled_duo(_visible_duo(duo, owner_id)) or (
            (duo.get("layout") or "equal") != "equal"
        ):
            continue
        coaches = duo.get("coaches") or []
        # Only an *accepted* partner is a co-coach; pending/declined invites are
        # surfaced separately via pending_invites_for().
        if not any(
            isinstance(c, dict)
            and c.get("coachId") == coach_id
            and _coach_status(c, owner_id) == "accepted"
            for c in coaches
        ):
            continue
        community_name = _community_name_from_duo(duo, owner_id)
        if not community_name:
            firsts = [
                (c.get("name") or "").strip().split()[0]
                for c in coaches
                if isinstance(c, dict) and (c.get("name") or "").strip()
            ]
            if duo.get("name"):
                community_name = duo["name"]
            elif len(firsts) <= 2:
                community_name = " & ".join(firsts)
            else:
                community_name = f"{', '.join(firsts[:-1])} & {firsts[-1]}"
        return {
            "owner_id": owner_id,
            "owner_handle": row.get("handle"),
            "owner_name": row.get("brand_name") or row.get("name"),
            "community_name": community_name,
            "duo": duo,
        }
    return None


def pending_invites_for(coach_id: str) -> List[Dict[str, Any]]:
    """Community invites awaiting this coach's response — i.e. another coach
    added them to a community page and their entry is still ``pending``."""
    supa = get_coaching_supabase()
    try:
        rows = (
            supa.table("coaching_coaches")
            .select("id, name, brand_name, handle, storefront_duo")
            .eq("active", True)
            .contains("storefront_duo", {"coaches": [{"coachId": coach_id}]})
            .limit(10)
            .execute()
            .data
            or []
        )
    except Exception:
        return []
    out: List[Dict[str, Any]] = []
    for row in rows:
        owner_id = row.get("id")
        # You can't invite yourself from your own community page.
        if owner_id and str(owner_id) == str(coach_id):
            continue
        duo = row.get("storefront_duo")
        if not isinstance(duo, dict) or duo.get("enabled") is False:
            continue
        entry = next(
            (
                c
                for c in (duo.get("coaches") or [])
                if isinstance(c, dict) and c.get("coachId") == coach_id
            ),
            None,
        )
        if entry is None or _coach_status(entry, owner_id) != "pending":
            continue
        out.append(
            {
                "owner_id": owner_id,
                "owner_handle": row.get("handle"),
                "owner_name": row.get("brand_name") or row.get("name"),
                "community_name": _community_name_from_duo(duo, owner_id)
                or row.get("brand_name")
                or row.get("name"),
                "layout": duo.get("layout") or "equal",
            }
        )
    return out


def _duo_member_ids(
    duo: Optional[Mapping[str, Any]], owner_id: Optional[str] = None
) -> set:
    """Coach ids referenced in a duo snapshot's coaches[] — accepted members only."""
    out: set = set()
    if not isinstance(duo, dict):
        return out
    for c in duo.get("coaches") or []:
        if (
            isinstance(c, dict)
            and c.get("coachId")
            and _coach_status(c, owner_id) == "accepted"
        ):
            out.add(c["coachId"])
    return out


def community_member_coach_ids(coach_id: str, *, supa=None) -> list:
    """All coach ids whose presale leads should pool together for this coach.

    Leads from a mirrored community page all land under the owner's id, but every
    member (owner + partners) should see the same combined total. Returns the
    union of coach ids in the enabled *equal* community this coach belongs to —
    whether they own it or are a partner — always including the coach themselves.
    Solo coaches just get [coach_id] back.
    """
    supa = supa or get_coaching_supabase()
    ids: set = {coach_id}

    # Owns an equal community → pool every member.
    own = _read_storefront_duo(supa, coach_id)
    if _is_enabled_duo(own) and (own.get("layout") or "equal") == "equal":
        ids |= _duo_member_ids(own, coach_id)

    # Partner in someone else's equal community → pool the owner + co-members.
    try:
        rows = (
            supa.table("coaching_coaches")
            .select("id, storefront_duo")
            .eq("active", True)
            .contains("storefront_duo", {"coaches": [{"coachId": coach_id}]})
            .limit(10)
            .execute()
            .data
            or []
        )
    except Exception:
        rows = []
    for row in rows:
        duo = row.get("storefront_duo")
        if not _is_enabled_duo(duo) or (duo.get("layout") or "equal") != "equal":
            continue
        members = _duo_member_ids(duo, row.get("id"))
        if coach_id in members:
            ids |= members
            if row.get("id"):
                ids.add(row["id"])

    return list(ids)


def latest_community_pricing_onboarding(
    coach_id: str,
    *,
    supa=None,
    fallback: Optional[Mapping[str, Any]] = None,
    synchronize: bool = False,
) -> Dict[str, Any]:
    """Newest priced onboarding draft across an equal-community's coaches.

    Older Jacob/Nuno saves wrote bundles to the signed-in partner while both
    public URLs read the community owner's catalog. Choosing the newest priced
    draft repairs that split automatically; current writes also mirror these
    fields to every member so the rows stay in lockstep afterwards.
    """
    db = supa or get_coaching_supabase()
    try:
        member_ids = community_member_coach_ids(coach_id, supa=db)
    except Exception:
        member_ids = [coach_id]
    member_ids = list(dict.fromkeys(str(cid) for cid in member_ids if cid))
    if not member_ids:
        member_ids = [str(coach_id)]

    rows: list[Dict[str, Any]] = []
    try:
        rows = (
            db.table("coaching_coach_onboarding")
            .select(
                "coach_id, offer_goal, offer_level, offer_length_weeks, "
                "offer_days_per_week, offer_is_paid, offer_price_cents, "
                "offer_type, offer_types, coach_offer, offers, publish_status, "
                "updated_at"
            )
            .in_("coach_id", member_ids)
            .execute()
            .data
            or []
        )
    except Exception:
        rows = []

    candidates = [row for row in rows if _has_priced_onboarding_offer(row)]
    if candidates:
        # ISO timestamps sort chronologically. coach_id is only a deterministic
        # tie-breaker for legacy rows with the same/missing updated_at.
        selected = max(
            candidates,
            key=lambda row: (
                str(row.get("updated_at") or ""),
                str(row.get("coach_id") or ""),
            ),
        )
        if synchronize and len(member_ids) > 1:
            shared = shared_pricing_onboarding_fields(selected)
            by_coach = {str(row.get("coach_id") or ""): row for row in rows}
            source_updated_at = selected.get("updated_at") or datetime.now(
                timezone.utc
            ).isoformat()
            for member_id in member_ids:
                current = by_coach.get(member_id)
                if shared_pricing_onboarding_fields(current) == shared:
                    continue
                try:
                    db.table("coaching_coach_onboarding").upsert(
                        {
                            "coach_id": member_id,
                            "updated_at": source_updated_at,
                            **shared,
                        },
                        on_conflict="coach_id",
                    ).execute()
                except Exception:
                    _LOG.exception(
                        "legacy shared pricing sync failed coach=%s member=%s",
                        coach_id,
                        member_id,
                    )
        return selected
    return dict(fallback or {})


_JACOB_NUNO_DISCOVER_HANDLES = frozenset(
    {"jacob", "nuno", "jacoboestreichercoaching", "nunoliftz"}
)


def _is_jacob_nuno_discover_coach(
    coach_id: str, *, handle: Optional[str] = None
) -> bool:
    """Jacob & Nuno share one 2:1 lead list — Discover should show that total."""
    cleaned = (handle or "").strip().lower()
    if cleaned in _JACOB_NUNO_DISCOVER_HANDLES:
        return True
    try:
        rows = (
            get_coaching_supabase()
            .table("coaching_coaches")
            .select("handle")
            .eq("id", coach_id)
            .limit(1)
            .execute()
            .data
            or []
        )
    except Exception:
        return False
    if not rows:
        return False
    return (rows[0].get("handle") or "").strip().lower() in _JACOB_NUNO_DISCOVER_HANDLES


def public_member_count(coach_id: str, *, handle: Optional[str] = None) -> int:
    """Social-proof count on Discover / coach cards.

    Most communities: active clients + community presale leads.
    Jacob & Nuno: 2:1 leads with a card on file (same total as the landing counter).
    """
    if _is_jacob_nuno_discover_coach(coach_id, handle=handle):
        try:
            return _count_2on1_presale_card_spots(get_coaching_supabase())
        except Exception:
            return 0

    supa = get_coaching_supabase()
    ids = community_member_coach_ids(coach_id)
    client_count = 0
    try:
        rows = (
            supa.table("coaching_clients")
            .select("id")
            .in_("coach_id", ids)
            .eq("status", "active")
            .execute()
            .data
            or []
        )
        client_count = len(rows)
    except Exception:
        client_count = 0
    try:
        lead_count = len(fetch_community_presale_leads(coach_id))
    except Exception:
        lead_count = 0
    return client_count + lead_count


def public_member_avatar_urls(
    coach_id: str,
    *,
    handle: Optional[str] = None,
    limit: int = 4,
) -> List[str]:
    """Recent member profile photos for Discover facepiles (avatars only)."""
    del handle  # reserved for future handle-specific pools (e.g. Jacob & Nuno)
    capped = max(1, min(int(limit), 8))
    supa = get_coaching_supabase()
    coach_ids = community_member_coach_ids(coach_id)
    profile_ids: List[str] = []

    try:
        client_rows = (
            supa.table("coaching_clients")
            .select("profile_id")
            .in_("coach_id", coach_ids)
            .eq("status", "active")
            .execute()
            .data
            or []
        )
        for row in client_rows:
            pid = str(row.get("profile_id") or "").strip()
            if pid:
                profile_ids.append(pid)
    except Exception:
        pass

    try:
        from app.services.coaching_community import get_default_community

        community_ids: set[str] = set()
        for cid in coach_ids:
            community = get_default_community(cid)
            comm_id = str((community or {}).get("id") or "").strip()
            if comm_id:
                community_ids.add(comm_id)
        if community_ids:
            member_rows = (
                supa.table("coaching_community_members")
                .select("profile_id")
                .in_("community_id", list(community_ids))
                .eq("status", "active")
                .execute()
                .data
                or []
            )
            for row in member_rows:
                pid = str(row.get("profile_id") or "").strip()
                if pid:
                    profile_ids.append(pid)
    except Exception:
        pass

    unique_profile_ids = list(dict.fromkeys(profile_ids))[:80]
    if not unique_profile_ids:
        return []

    urls: List[str] = []
    try:
        profile_rows = (
            supa.table("profiles")
            .select("avatar_url")
            .in_("id", unique_profile_ids)
            .execute()
            .data
            or []
        )
        for row in profile_rows:
            url = str(row.get("avatar_url") or "").strip()
            if url.startswith(("http://", "https://")):
                urls.append(url)
    except Exception:
        return []

    seen: set[str] = set()
    out: List[str] = []
    for url in urls:
        key = url.lower().split("?", 1)[0]
        if key in seen:
            continue
        seen.add(key)
        out.append(url)
        if len(out) >= capped:
            break
    return out


# Solo / coach storefront presale scarcity — start at 50, then 100, then +100.
# Displayed "in" rounds to those buckets so the meter only ticks in big steps.
PRESALE_SPOT_FLOOR = 50
PRESALE_SPOT_MID = 100
PRESALE_SPOT_STEP = 100


# Live-stream RSVP landing (fitfo.app/<handle>/webinar). Not a card-reserve
# or coaching waitlist signup — keep separate from "card down" / spot counters.
LIVE_RSVP_SOURCES = frozenset({"webinar", "live", "live_stream", "live-rsvp"})


def is_live_rsvp_source(source: Optional[str]) -> bool:
    return str(source or "").strip().lower() in LIVE_RSVP_SOURCES


def public_presale_in_count(coach_id: str) -> int:
    """People reserved / on the waitlist for storefront scarcity (deduped by phone).

    Live-stream RSVPs are excluded — they are not coaching card-down spots.
    """
    try:
        leads = fetch_community_presale_leads(coach_id)
    except Exception:
        return 0
    return sum(1 for lead in leads if not is_live_rsvp_source(lead.get("source")))


def marketing_presale_in_display(count: int) -> int:
    """Round the public 'in' number to the closest 50 / 100 bucket.

    Under 75 → 50; otherwise nearest 100. Zero stays zero so empty pages
    don't claim "50 in".
    """
    if count <= 0:
        return 0
    if count < 75:
        return PRESALE_SPOT_FLOOR
    return max(PRESALE_SPOT_MID, int(round(count / float(PRESALE_SPOT_STEP)) * PRESALE_SPOT_STEP))


def effective_presale_spot_cap(count: int) -> int:
    """Soft fill target — always one wave ahead of the marketing 'in' bucket.

    Empty → 50. Claiming ~50 in → filling 100. Claiming ~100+ → next +100.
    """
    shown = marketing_presale_in_display(count)
    if shown <= 0:
        return PRESALE_SPOT_FLOOR
    if shown <= PRESALE_SPOT_FLOOR:
        return PRESALE_SPOT_MID
    return shown + PRESALE_SPOT_STEP


def public_presale_scarcity(coach_id: str) -> Dict[str, int]:
    """Storefront scarcity payload: real count, marketing 'in', soft spot cap."""
    count = public_presale_in_count(coach_id)
    return {
        "presale_in_count": count,
        "presale_display_in": marketing_presale_in_display(count),
        "presale_spot_cap": effective_presale_spot_cap(count),
    }


def get_presale_stats(handle: str) -> Optional[Dict[str, Any]]:
    """Lightweight public counter for a coach presale page (e.g. 56 / 100)."""
    explicit = (handle or "").strip().lower()
    if not explicit or not _HANDLE_RE.match(explicit):
        return None

    supa = get_coaching_supabase()
    try:
        coach = _first_row(
            supa.table("coaching_coaches")
            .select("id, presale_enabled")
            .eq("handle", explicit)
            .eq("active", True)
            .limit(1)
            .execute()
        )
    except Exception:
        coach = _first_row(
            supa.table("coaching_coaches")
            .select("id")
            .eq("handle", explicit)
            .eq("active", True)
            .limit(1)
            .execute()
        )
    if coach is None or not coach.get("presale_enabled"):
        return None

    scarcity = public_presale_scarcity(coach["id"])
    count = scarcity["presale_in_count"]
    cap = scarcity["presale_spot_cap"]
    return {
        "count": count,
        "cap": cap,
        "full": count >= cap,
    }


def preview_landing_discount(handle: str, code: str) -> Optional[Dict[str, Any]]:
    """Resolve a ?discount= code for landing-page price UI (no Stripe writes)."""
    from app.services import coaching_promo

    explicit = (handle or "").strip().lower()
    if not explicit or not _HANDLE_RE.match(explicit):
        return None

    supa = get_coaching_supabase()
    coach = _first_row(
        supa.table("coaching_coaches")
        .select("id")
        .eq("handle", explicit)
        .eq("active", True)
        .limit(1)
        .execute()
    )
    if coach is None:
        return None

    preview = coaching_promo.preview_discount_for_landing(str(coach["id"]), code)
    if not preview:
        return None
    return {
        "handle": explicit,
        **preview,
    }


_PRESALE_LEAD_SELECT_BASE = (
    "id, name, phone, email, source, notified_at, email_notified_at, created_at"
)
_PRESALE_LEAD_SELECT_WITH_QUIZ = f"{_PRESALE_LEAD_SELECT_BASE}, audience_quiz"
_PRESALE_LEAD_SELECT_WITH_CARD = (
    f"{_PRESALE_LEAD_SELECT_WITH_QUIZ}, card_saved_at, stripe_customer_id"
)
_PRESALE_LEAD_SELECT_CARD_NO_QUIZ = (
    f"{_PRESALE_LEAD_SELECT_BASE}, card_saved_at, stripe_customer_id"
)


def fetch_community_presale_leads(coach_id: str) -> list:
    """Presale leads pooled across the coach's equal-community, newest first and
    deduped by phone (the same person may have signed up under more than one
    member id before the community was wired up)."""
    supa = get_coaching_supabase()
    ids = community_member_coach_ids(coach_id)
    if not ids:
        return []
    rows: list = []
    for cols in (
        _PRESALE_LEAD_SELECT_WITH_CARD,
        _PRESALE_LEAD_SELECT_CARD_NO_QUIZ,
        _PRESALE_LEAD_SELECT_WITH_QUIZ,
        _PRESALE_LEAD_SELECT_BASE,
    ):
        try:
            rows = (
                supa.table("coaching_presale_leads")
                .select(cols)
                .in_("coach_id", ids)
                .order("created_at", desc=True)
                .execute()
                .data
                or []
            )
            break
        except Exception as exc:
            if cols == _PRESALE_LEAD_SELECT_BASE:
                _LOG.info(
                    "fetch_community_presale_leads failed coach=%s: %s",
                    coach_id,
                    exc,
                )
                return []
    seen: set = set()
    deduped: list = []
    for r in rows:
        key = (r.get("phone") or "").strip() or r.get("id")
        if key in seen:
            continue
        seen.add(key)
        deduped.append(r)
    return deduped


def set_growth_lead_texted(
    coach_id: str,
    lead_id: str,
    *,
    kind: str,
    texted: bool,
) -> Optional[Dict[str, Any]]:
    """Persist the manual "Texted" checkbox for a coach-owned Growth lead.

    Storefront presale and webinar rows already use ``notified_at`` for SMS
    outreach. Legacy pipeline rows use their equivalent ``last_contacted_at``
    field and are normalized back to ``notified_at`` by the cohort response.
    """
    supa = get_coaching_supabase()
    marked_at = datetime.now(timezone.utc).isoformat() if texted else None

    if kind == "pipeline":
        rows = (
            supa.table("coaching_leads")
            .select("id, assigned_coach_id")
            .eq("id", lead_id)
            .limit(1)
            .execute()
            .data
            or []
        )
        if not rows or rows[0].get("assigned_coach_id") != coach_id:
            return None
        (
            supa.table("coaching_leads")
            .update({"last_contacted_at": marked_at})
            .eq("id", lead_id)
            .eq("assigned_coach_id", coach_id)
            .execute()
        )
        return {"id": lead_id, "kind": kind, "notified_at": marked_at}

    if kind not in ("presale", "live_rsvp"):
        return None

    allowed = community_member_coach_ids(coach_id, supa=supa)
    rows = (
        supa.table("coaching_presale_leads")
        .select("id, phone, coach_id")
        .eq("id", lead_id)
        .limit(1)
        .execute()
        .data
        or []
    )
    if not rows or rows[0].get("coach_id") not in allowed:
        return None

    phone = str(rows[0].get("phone") or "").strip()
    query = (
        supa.table("coaching_presale_leads")
        .update({"notified_at": marked_at})
        .in_("coach_id", allowed)
    )
    if phone:
        query = query.eq("phone", phone)
    else:
        query = query.eq("id", lead_id)
    query.execute()
    return {"id": lead_id, "kind": kind, "notified_at": marked_at}


def delete_community_presale_lead(coach_id: str, lead_id: str) -> bool:
    """Remove a presale lead from the coach's community pool.

    Deletes every row with the same phone across community members so a hidden
    duplicate does not resurface after the visible row is removed.
    """
    supa = get_coaching_supabase()
    allowed = community_member_coach_ids(coach_id)

    rows = (
        supa.table("coaching_presale_leads")
        .select("id, phone, coach_id")
        .eq("id", lead_id)
        .limit(1)
        .execute()
        .data
        or []
    )
    if not rows:
        return False

    lead = rows[0]
    if lead.get("coach_id") not in allowed:
        return False

    phone = (lead.get("phone") or "").strip()
    if phone:
        (
            supa.table("coaching_presale_leads")
            .delete()
            .in_("coach_id", allowed)
            .eq("phone", phone)
            .execute()
        )
    else:
        supa.table("coaching_presale_leads").delete().eq("id", lead_id).execute()
    return True


def _coach_share_photo(supa, coach_id: str, fallback: Optional[str]) -> Optional[str]:
    """A coach's own effective share photo: the onboarding jsonb profile photo
    wins, else the dashboard avatar (coaching_coaches.photo_url)."""
    try:
        ob = _first_row(
            supa.table("coaching_coach_onboarding")
            .select("coach_public_profile")
            .eq("coach_id", coach_id)
            .limit(1)
            .execute()
        )
        prof = (ob or {}).get("coach_public_profile")
        if isinstance(prof, dict) and prof.get("profile_photo_url"):
            return prof["profile_photo_url"]
    except Exception:
        pass
    return fallback


def get_coach_storefront(handle: str) -> Optional[Dict[str, Any]]:
    """Public sales-page payload for fitfo.app/<handle> (the link-in-bio page).

    Joins the coach row + their public onboarding profile (brand, promise,
    testimonials, photo) + the BILLABLE published offers (coaching_offers).
    Returns None when no active coach matches the handle, so the route 404s.
    """
    explicit = (handle or "").strip().lower()
    if not explicit or not _HANDLE_RE.match(explicit):
        return None

    supa = get_coaching_supabase()

    def _fetch_coach(columns: str) -> Optional[Dict[str, Any]]:
        return _first_row(
            supa.table("coaching_coaches")
            .select(columns)
            .eq("handle", explicit)
            .eq("active", True)
            .limit(1)
            .execute()
        )

    # Presale columns (presale_enabled/launch_at) ship in a later migration. If
    # the DB hasn't applied it yet, the SELECT would 500 the whole sales page, so
    # fall back to the core columns and treat presale as off rather than 404.
    _core_cols = (
        "id, name, handle, brand_name, bio, pitch, proof_line, photo_url, "
        "instagram_url, tiktok_url, youtube_url, website_url, "
        "timezone, active, stripe_account_status, stripe_charges_enabled"
    )
    try:
        coach = _fetch_coach(
            _core_cols
            + ", presale_enabled, launch_at, webinar_enabled, webinar_title, "
            + "webinar_description, webinar_starts_at, webinar_location, webinar_cta_label"
        )
    except Exception:
        try:
            coach = _fetch_coach(_core_cols + ", presale_enabled, launch_at")
        except Exception:
            coach = _fetch_coach(_core_cols)
    if coach is None:
        return None

    coach_id = coach["id"]

    # Community mirroring: partners in an equal co-host community share pricing
    # and checkout config with the owner, but the URL coach stays first in the
    # hero (name order, photos, motto, socials, checkout attribution).
    own_duo = _visible_duo(_read_storefront_duo(supa, coach_id), coach_id)
    if not _is_enabled_duo(own_duo):
        owner_handle = _find_community_owner_handle(supa, coach_id, explicit)
        if owner_handle:
            mirrored = get_coach_storefront(owner_handle)
            if mirrored:
                visiting_onboarding = _load_coach_onboarding_row(supa, coach_id)
                visiting_profile = _build_public_profile(coach, visiting_onboarding)
                # Webinar RSVP is per-handle — never inherit the community owner's event.
                mirrored = dict(mirrored)
                mirrored["webinar"] = _webinar_public_payload(coach)
                return _finalize_storefront_for_route(
                    mirrored,
                    coach_id=coach_id,
                    handle=explicit,
                    route_profile=visiting_profile,
                )

    onboarding = _load_coach_onboarding_row(supa, coach_id)

    # Equal 2:1 coaches sell one shared catalog. A partner may have saved the
    # newest bundles before shared writes were introduced, so reconcile from
    # the newest priced member draft before comparing/publishing the catalog.
    if _is_enabled_duo(own_duo) and (own_duo.get("layout") or "equal") == "equal":
        pricing_onboarding = latest_community_pricing_onboarding(
            coach_id,
            supa=supa,
            fallback=onboarding,
            synchronize=True,
        )
        onboarding = merge_shared_pricing_onboarding(onboarding, pricing_onboarding)

    public_profile = _build_public_profile(coach, onboarding)

    offers = _load_offers(supa, coach_id)
    # Lazily (re)publish from onboarding drafts when the catalog is empty,
    # draft count exceeds live count, OR draft prices/cadences drifted from
    # the catalog (keeps 2:1 community + solo pages idempotent with Pricing).
    draft_priced_rows: list[Dict[str, Any]] = []
    if isinstance(onboarding.get("offers"), list):
        for d in onboarding["offers"]:
            if not isinstance(d, dict):
                continue
            cents = d.get("price_cents") or d.get("offer_price_cents") or 0
            try:
                if int(cents) > 0:
                    draft_priced_rows.append(d)
            except (TypeError, ValueError):
                pass
    if not draft_priced_rows and isinstance(onboarding.get("coach_offer"), dict):
        d = onboarding["coach_offer"]
        cents = d.get("price_cents") or d.get("offer_price_cents") or 0
        try:
            if int(cents) > 0:
                draft_priced_rows.append(d)
        except (TypeError, ValueError):
            pass
    draft_priced = len(draft_priced_rows)

    def _offer_sync_fingerprint(rows: list[Dict[str, Any]], *, from_draft: bool) -> list[tuple]:
        """Compare plans by amount/type/cadence (not slug) so republish runs when
        multi-tier drafts exist but the catalog still has a single legacy row."""
        keys: list[tuple] = []
        for r in rows:
            if from_draft:
                try:
                    amount = int(r.get("price_cents") or r.get("offer_price_cents") or 0)
                except (TypeError, ValueError):
                    amount = 0
                try:
                    count = int(r.get("billing_interval_count") or 1)
                except (TypeError, ValueError):
                    count = 1
                pricing = str(r.get("pricing_model") or "").lower()
                name = str(r.get("name") or r.get("offer_name") or "").strip().lower()
                if pricing in ("one_time", "once", "bundle", "package"):
                    offer_type = "one_time"
                elif pricing in ("yearly", "year"):
                    offer_type = "subscription"
                    count = 1
                else:
                    offer_type = "subscription"
                    if pricing in ("every_n_months", "every", "quarterly") and count < 2:
                        count = 3 if pricing == "quarterly" else count
            else:
                try:
                    amount = int(r.get("amount_cents") or 0)
                except (TypeError, ValueError):
                    amount = 0
                try:
                    count = int(r.get("billing_interval_count") or 1)
                except (TypeError, ValueError):
                    count = 1
                offer_type = str(r.get("offer_type") or "subscription").lower()
                name = str(r.get("name") or "").strip().lower()
            if amount <= 0:
                continue
            keys.append((amount, offer_type, max(1, min(count, 36)), name))
        return sorted(keys)

    draft_fp = _offer_sync_fingerprint(draft_priced_rows, from_draft=True)
    live_fp = _offer_sync_fingerprint(list(offers), from_draft=False)
    needs_offer_sync = (not offers and draft_priced > 0) or (
        draft_priced > len(offers)
    ) or (draft_priced > 0 and draft_fp != live_fp)
    if needs_offer_sync:
        try:
            from app.services import coaching_publish

            if coaching_publish.publish_coach_offers(
                coach_id=coach_id, onboarding=onboarding
            ):
                offers = _load_offers(supa, coach_id)
        except Exception:
            _LOG.exception("lazy offer publish failed coach=%s", coach_id)

    # Charges run on the FitFo platform account, so Buy is enabled whenever
    # platform billing is configured — coaches don't need to connect Stripe.
    checkout_enabled = stripe_billing.is_configured()

    # Flat "Buy coaching" price for the one-button path (independent of offers).
    coaching_price_cents, coaching_currency = _resolve_coaching_price(offers, onboarding)

    # Self-serve 2-on-1 / community config (JSON snapshot the coach built in their
    # dashboard) — already loaded above for the mirror check.
    coaching_duo: Optional[Dict[str, Any]] = None
    if _is_enabled_duo(own_duo):
        # Snapshots can carry a stale/empty photoUrl (e.g. the coach uploaded
        # their pic after the duo was built, or only set the dashboard avatar
        # which the roster didn't expose). Re-resolve each linked coach's current
        # photo so faces always show.
        try:
            _hydrate_duo_photos(supa, own_duo.get("coaches") or [])
        except Exception:
            pass
        coaching_duo = own_duo

    try:
        scarcity = (
            public_presale_scarcity(coach_id)
            if coach.get("presale_enabled")
            else {
                "presale_in_count": 0,
                "presale_display_in": 0,
                "presale_spot_cap": PRESALE_SPOT_FLOOR,
            }
        )
    except Exception:
        scarcity = {
            "presale_in_count": 0,
            "presale_display_in": 0,
            "presale_spot_cap": PRESALE_SPOT_FLOOR,
        }

    return _finalize_storefront_for_route(
        {
            "coach_id": coach_id,
            "handle": coach.get("handle"),
            "brand_name": coach.get("brand_name") or coach.get("name") or "Coaching",
            "name": coach.get("name"),
            "public_profile": public_profile,
            "offers": offers,
            "checkout_enabled": checkout_enabled,
            "coaching_price_cents": coaching_price_cents,
            "coaching_currency": coaching_currency,
            "presale_enabled": bool(coach.get("presale_enabled")),
            "launch_at": coach.get("launch_at"),
            "presale_deposit_cents": stripe_billing.presale_deposit_cents_for_handle(
                coach.get("handle")
            ),
            "webinar": _webinar_public_payload(coach),
            "coaching_duo": coaching_duo,
            "share_photo_url": public_profile.get("profile_photo_url"),
            **scarcity,
        },
        coach_id=coach_id,
        handle=explicit,
        route_profile=public_profile,
    )


_PRIMARY_RESULT_LABELS = {
    "bodybuilding_prep": "Bodybuilding Prep",
    "athletic_coach": "Athletic Coach",
    "hybrid_training": "Hybrid Training",
    "powerlifting": "Powerlifting",
    "strength_coaching": "Strength Coaching",
    "fat_loss": "Fat Loss Coaching",
    "general_fitness": "General Fitness",
    # Legacy slugs
    "build_muscle": "Build muscle",
    "lose_fat": "Lose fat",
    "get_stronger": "Get stronger",
    "stay_consistent": "Stay consistent",
    "athletic_performance": "Athletic performance",
}


def _duo_peer_ids(duo: Optional[Mapping[str, Any]]) -> frozenset[str]:
    if not isinstance(duo, dict):
        return frozenset()
    return frozenset(
        str(c.get("coachId"))
        for c in (duo.get("coaches") or [])
        if isinstance(c, dict) and c.get("coachId")
    )


def _duo_avatar_urls(
    own_duo: Optional[Mapping[str, Any]],
    *,
    coaches_by_id: Mapping[str, Mapping[str, Any]],
    onboarding_by_coach: Mapping[str, Mapping[str, Any]],
) -> Optional[list[str]]:
    if not _is_enabled_duo(own_duo):
        return None
    urls: list[str] = []
    for c in (own_duo.get("coaches") or []):
        if not isinstance(c, dict):
            continue
        url = _resolve_duo_coach_photo_url(
            c,
            coaches_by_id=coaches_by_id,
            onboarding_by_coach=onboarding_by_coach,
        )
        if url:
            urls.append(url)
    return urls if len(urls) >= 2 else None


def list_partner_pick_coaches() -> list[Dict[str, Any]]:
    """Active coaches for duo / community partner picking.

    Includes test coaches (``listed_in_discover=false``) so Hub builders can
    invite them. Does not collapse duos. Soft-excludes the demo sandbox handles.
    """
    try:
        supa = get_coaching_supabase()
    except Exception:
        return []

    try:
        rows = (
            supa.table("coaching_coaches")
            .select(
                "id, name, handle, brand_name, photo_url, pitch, listed_in_discover"
            )
            .eq("active", True)
            .order("name")
            .execute()
            .data
            or []
        )
    except Exception:
        try:
            rows = (
                get_coaching_supabase()
                .table("coaching_coaches")
                .select("id, name, handle, brand_name, photo_url, pitch")
                .eq("active", True)
                .order("name")
                .execute()
                .data
                or []
            )
        except Exception:
            return []

    out: list[Dict[str, Any]] = []
    for row in rows:
        handle = (row.get("handle") or "").strip().lower() or None
        if handle in {"demo", "coach"}:
            continue
        out.append(
            {
                "id": str(row["id"]),
                "handle": handle,
                "name": row.get("name") or handle or "Coach",
                "brand_name": row.get("brand_name"),
                "avatar_url": row.get("photo_url"),
                "tagline": row.get("pitch"),
                "listed_in_discover": row.get("listed_in_discover", True),
            }
        )
    return out


def list_public_coaches() -> list[Dict[str, Any]]:
    """All active, publicly-listable coaches from the Coaching admin.

    This is the source of truth for the mobile "Discover coaches" feed — the
    same coaches an operator sees at /admin/coaching. Only coaches with a handle
    (a real public page) are returned, newest first.
    """
    supa = get_coaching_supabase()
    try:
        coaches = (
            supa.table("coaching_coaches")
            .select(
                "id, name, handle, brand_name, bio, pitch, proof_line, photo_url, "
                "instagram_url, tiktok_url, youtube_url, website_url, "
                "years_training, years_coaching, clients_helped, "
                "onboarded_at, created_at, storefront_duo, listed_in_discover"
            )
            .eq("active", True)
            .eq("listed_in_discover", True)
            .not_.is_("handle", "null")
            .neq("handle", "demo")
            .neq("handle", "coach")
            .order("created_at", desc=False)
            .execute()
            .data
            or []
        )
    except Exception:
        # Pre-migration tenants may not have listed_in_discover yet.
        try:
            coaches = (
                supa.table("coaching_coaches")
                .select(
                    "id, name, handle, brand_name, bio, pitch, proof_line, photo_url, "
                    "instagram_url, tiktok_url, youtube_url, website_url, "
                    "years_training, years_coaching, clients_helped, "
                    "onboarded_at, created_at, storefront_duo"
                )
                .eq("active", True)
                .not_.is_("handle", "null")
                .neq("handle", "demo")
                .neq("handle", "coach")
                .order("created_at", desc=False)
                .execute()
                .data
                or []
            )
        except Exception:
            return []
    # Platform FitFo Pro nutrition owner is never a Discover coach.
    coaches = [
        c
        for c in coaches
        if str(c.get("handle") or "").strip().lower() not in {"fitfo-pro", "demo", "coach"}
    ]
    if not coaches:
        return []

    # Pull onboarding profiles for these coaches in one query so we can surface
    # their photo, specialty, and promise without N round-trips.
    onboarding_by_coach: Dict[str, Dict[str, Any]] = {}
    try:
        coach_ids = [c["id"] for c in coaches if c.get("id")]
        rows = (
            supa.table("coaching_coach_onboarding")
            .select(
                "coach_id, coach_public_profile, coach_offer, offer_price_cents, "
                "one_line_promise, ideal_client, primary_result, training_specialties, "
                "best_for, testimonials, coach_private_profile"
            )
            .in_("coach_id", coach_ids)
            .execute()
            .data
            or []
        )
        for row in rows:
            if isinstance(row, dict) and row.get("coach_id"):
                onboarding_by_coach[row["coach_id"]] = row
    except Exception:
        onboarding_by_coach = {}

    out: list[Dict[str, Any]] = []
    seen_duo_keys: set[frozenset[str]] = set()
    coaches_by_id = {str(c["id"]): c for c in coaches if c.get("id")}
    for coach in coaches:
        onboarding = onboarding_by_coach.get(coach["id"], {})
        profile = _build_public_profile(coach, onboarding)
        specialties = profile.get("training_specialties") or []
        primary_result = profile.get("primary_result")
        specialty = (
            specialties[0]
            if specialties
            else _PRIMARY_RESULT_LABELS.get(primary_result or "", "")
        ) or "Coaching"

        priv = onboarding.get("coach_private_profile")
        priv = dict(priv) if isinstance(priv, dict) else {}
        not_best_for = priv.get("not_best_for") if isinstance(priv.get("not_best_for"), list) else []

        coach_offer = onboarding.get("coach_offer")
        coach_offer = dict(coach_offer) if isinstance(coach_offer, dict) else {}
        price_cents = coach_offer.get("price_cents") or onboarding.get("offer_price_cents")
        pricing_model = coach_offer.get("pricing_model")
        raw_includes = coach_offer.get("includes")
        offer_includes = (
            [str(x).strip() for x in raw_includes if str(x).strip()]
            if isinstance(raw_includes, list)
            else []
        )
        # Only count accepted members so a community with all-pending invites
        # still lists as the owner solo (mirrors the storefront behaviour).
        own_duo = _visible_duo(coach.get("storefront_duo"), coach.get("id"))
        if _is_enabled_duo(own_duo):
            try:
                _hydrate_duo_photos(supa, own_duo.get("coaches") or [])
            except Exception:
                pass
            peer_ids = _duo_peer_ids(own_duo)
            if len(peer_ids) >= 2:
                if peer_ids in seen_duo_keys:
                    continue
                seen_duo_keys.add(peer_ids)
            partner_membership = None
        else:
            partner_membership = community_membership_for(coach["id"])
            if partner_membership:
                continue
        community_name = community_display_name(
            profile=profile,
            coach=coach,
            own_duo=own_duo,
            partner_membership=partner_membership,
        )

        out.append(
            {
                "id": coach["id"],
                "handle": coach.get("handle"),
                "name": profile.get("display_name") or coach.get("name") or coach.get("handle"),
                "brand_name": profile.get("brand_name") or coach.get("brand_name"),
                "community_name": community_name,
                "avatar_url": profile.get("profile_photo_url"),
                "specialty": specialty,
                "tagline": profile.get("one_line_promise") or coach.get("pitch"),
                "bio": profile.get("bio") or coach.get("bio"),
                "social_links": profile.get("social_links") or {},
                "onboarded": bool(coach.get("onboarded_at")),
                # Full merged profile — same JSON the web live preview and app detail page use.
                "public_profile": profile,
                "not_best_for": not_best_for,
                "coaching_price_cents": int(price_cents) if price_cents else None,
                "pricing_model": pricing_model,
                "offer_includes": offer_includes,
                "member_count": public_member_count(
                    coach["id"],
                    handle=coach.get("handle"),
                ),
                "member_avatar_urls": public_member_avatar_urls(
                    coach["id"],
                    handle=coach.get("handle"),
                ),
                "duo_avatar_urls": _duo_avatar_urls(
                    own_duo,
                    coaches_by_id=coaches_by_id,
                    onboarding_by_coach=onboarding_by_coach,
                ),
            }
        )
    return out


def capture_presale_lead(
    *,
    handle: Optional[str] = None,
    coach_id: Optional[str] = None,
    name: Optional[str] = None,
    phone: str,
    email: Optional[str] = None,
    source: Optional[str] = None,
    audience_quiz: Optional[Mapping[str, str]] = None,
) -> Dict[str, Any]:
    """Record a pre-launch interest signup (phone-first, no payment).

    Idempotent: same coach + phone updates the existing row (including when the
    stored number was a different formatting of the same E.164). Resubmits do
    not create duplicate leads. Returns {ok, coach_id, is_new}.
    """
    supa = get_coaching_supabase()

    resolved_coach_id = (coach_id or "").strip() or None
    if not resolved_coach_id:
        h = (handle or "").strip().lower()
        if not h or not _HANDLE_RE.match(h):
            raise ValueError("coach_required")
        row = _first_row(
            supa.table("coaching_coaches")
            .select("id")
            .eq("handle", h)
            .eq("active", True)
            .limit(1)
            .execute()
        )
        if not row:
            raise ValueError("coach_not_found")
        resolved_coach_id = row["id"]

    cleaned_phone = _normalize_presale_phone(phone)
    clean_name = (name or "").strip() or None
    clean_email = (email or "").strip().lower() or None
    clean_source = (source or "").strip() or None
    quiz = _normalize_presale_audience_quiz(audience_quiz)

    # Match prior rows even if they were stored with a non-E.164 variant.
    existing: Optional[Dict[str, Any]] = None
    try:
        from app.services.coaching_presale_access import query_presale_leads_by_phone

        rows = query_presale_leads_by_phone(
            cleaned_phone,
            "id, phone, name, email, source, apply_stage",
            coach_id=str(resolved_coach_id),
            limit=1,
        )
        if rows:
            existing = dict(rows[0])
    except Exception:
        _LOG.debug(
            "presale lead phone lookup failed coach=%s; falling back to exact match",
            resolved_coach_id,
            exc_info=True,
        )
        try:
            existing = _first_row(
                supa.table("coaching_presale_leads")
                .select("id, phone, name, email, source, apply_stage")
                .eq("coach_id", resolved_coach_id)
                .eq("phone", cleaned_phone)
                .limit(1)
                .execute()
            )
        except Exception:
            existing = _first_row(
                supa.table("coaching_presale_leads")
                .select("id, phone, name, email, source")
                .eq("coach_id", resolved_coach_id)
                .eq("phone", cleaned_phone)
                .limit(1)
                .execute()
            )

    if existing and existing.get("id"):
        patch: Dict[str, Any] = {}
        # Canonicalize phone storage so the unique key stays stable.
        if str(existing.get("phone") or "") != cleaned_phone:
            patch["phone"] = cleaned_phone
        if clean_name and clean_name != (existing.get("name") or None):
            patch["name"] = clean_name
        if clean_email and clean_email != (existing.get("email") or None):
            patch["email"] = clean_email
        if clean_source and clean_source != (existing.get("source") or None):
            patch["source"] = clean_source
        if quiz:
            patch["audience_quiz"] = quiz
        merged_stage = _merge_apply_stage(existing.get("apply_stage"), "contact")
        if merged_stage:
            patch["apply_stage"] = merged_stage
        if patch:
            try:
                supa.table("coaching_presale_leads").update(patch).eq(
                    "id", existing["id"]
                ).execute()
            except Exception:
                # Phone canonicalize can collide with another row; keep identity update.
                # apply_stage may be missing until migration 212 runs.
                patch.pop("phone", None)
                patch.pop("apply_stage", None)
                if patch:
                    supa.table("coaching_presale_leads").update(patch).eq(
                        "id", existing["id"]
                    ).execute()
        return {
            "ok": True,
            "coach_id": resolved_coach_id,
            "is_new": False,
            "lead_id": str(existing["id"]),
        }

    payload: Dict[str, Any] = {
        "coach_id": resolved_coach_id,
        "name": clean_name,
        "phone": cleaned_phone,
        "email": clean_email,
        "source": clean_source,
        "apply_stage": "contact",
    }
    if quiz:
        payload["audience_quiz"] = quiz
    try:
        inserted = (
            supa.table("coaching_presale_leads")
            .upsert(payload, on_conflict="coach_id,phone")
            .execute()
            .data
            or []
        )
    except Exception as first_exc:
        # apply_stage may be missing until migration 212; retry without it.
        payload.pop("apply_stage", None)
        try:
            inserted = (
                supa.table("coaching_presale_leads")
                .upsert(payload, on_conflict="coach_id,phone")
                .execute()
                .data
                or []
            )
        except Exception:
            # Race: another request inserted the same phone — treat as existing.
            raced = _first_row(
                supa.table("coaching_presale_leads")
                .select("id")
                .eq("coach_id", resolved_coach_id)
                .eq("phone", cleaned_phone)
                .limit(1)
                .execute()
            )
            if raced and raced.get("id"):
                return {
                    "ok": True,
                    "coach_id": resolved_coach_id,
                    "is_new": False,
                    "lead_id": str(raced["id"]),
                }
            raise first_exc
    lead_id = str(inserted[0]["id"]) if inserted and inserted[0].get("id") else None
    return {
        "ok": True,
        "coach_id": resolved_coach_id,
        "is_new": True,
        "lead_id": lead_id,
    }


TWOON1_PRESALE_INITIAL_SPOTS = 200
TWOON1_PRESALE_SPOT_INCREMENT = 20
# Back-compat alias — the live cap expands in steps of 20 once signups fill each tier.
TWOON1_PRESALE_MAX_SPOTS = TWOON1_PRESALE_INITIAL_SPOTS
# 2:1 presale launch — trial subscription bills automatically on this date.
TWOON1_PRESALE_LAUNCH_AT = "2026-07-01T00:00:00+00:00"
_JACOB_NUNO_PRESALE_SOURCE = "jacob-and-nuno"

# Forward-only apply funnel stages for soft JN applicants + creator waitlists.
_APPLY_STAGE_RANK: Dict[str, int] = {
    "basics": 10,
    "quiz": 15,
    "struggle": 20,
    "why": 25,
    "contact": 30,
    "commitment": 35,
    "plan": 40,
    "checkout": 50,
    "paid": 60,
}


def _merge_apply_stage(current: Optional[str], incoming: Optional[str]) -> Optional[str]:
    """Keep the furthest stage reached; never regress on resubmit."""
    cur = (current or "").strip().lower() or None
    nxt = (incoming or "").strip().lower() or None
    if not nxt:
        return cur
    if nxt not in _APPLY_STAGE_RANK:
        return cur or nxt
    if not cur or cur not in _APPLY_STAGE_RANK:
        return nxt
    return nxt if _APPLY_STAGE_RANK[nxt] >= _APPLY_STAGE_RANK[cur] else cur


def _2on1_presale_requires_card(source: Optional[str] = None) -> bool:
    """2:1 table is payment-gated — no phone-only waitlist inserts."""
    _ = source
    return True


def _count_2on1_presale_card_spots(supa: Any) -> int:
    """Leads with a saved card — public "people in" + Growth eligibility."""
    res = (
        supa.table("coaching_2on1_presale_leads")
        .select("id", count="exact")
        .not_.is_("card_saved_at", "null")
        .limit(0)
        .execute()
    )
    return res.count if res.count is not None else 0


def _count_2on1_presale_spots(supa: Any) -> int:
    """Spots claimed — card on file only (abandoned checkouts do not count)."""
    return _count_2on1_presale_card_spots(supa)


def effective_2on1_presale_max(count: int) -> int:
    """Jacob & Nuno 2:1 presale cap — starts at 200, +20 each time signups fill the tier."""
    max_spots = TWOON1_PRESALE_INITIAL_SPOTS
    while count >= max_spots:
        max_spots += TWOON1_PRESALE_SPOT_INCREMENT
    return max_spots


def _2on1_presale_trial_end() -> int:
    """Unix timestamp for the 2:1 presale launch / trial end.

    Stripe requires a subscription ``trial_end`` to be at least ~48 hours in the
    future. When launch is farther out, bill exactly on ``TWOON1_PRESALE_LAUNCH_AT``.
    Inside Stripe's minimum window we clamp up so checkout still works.
    """
    from app.services import stripe_billing

    launch = datetime.fromisoformat(TWOON1_PRESALE_LAUNCH_AT.replace("Z", "+00:00"))
    if launch.tzinfo is None:
        launch = launch.replace(tzinfo=timezone.utc)
    now = datetime.now(timezone.utc)
    floor_ts = int(now.timestamp()) + stripe_billing._STRIPE_MIN_TRIAL_SECONDS
    return max(int(launch.timestamp()), floor_ts)


def _normalize_presale_phone(phone: str) -> str:
    """E.164 for presale leads; fixes duplicate NANP prefix (+11… → +1…)."""
    from app.services import supabase_db

    raw = (phone or "").strip()
    if len(raw) < 7:
        raise ValueError("invalid_phone")

    digits = re.sub(r"\D", "", raw)
    if len(digits) == 12 and digits.startswith("11"):
        raw = f"+1{digits[2:]}"

    try:
        return supabase_db.normalize_phone_number(raw)
    except ValueError:
        if raw.startswith("+") and 8 <= len(digits) <= 15:
            return raw
        if 8 <= len(digits) <= 15:
            return f"+{digits}"
        raise ValueError("invalid_phone") from None


def get_2on1_presale_stats() -> Dict[str, Any]:
    """How many 2:1 presale spots are claimed vs the current tier cap (auto-expands +20)."""
    supa = get_coaching_supabase()
    count = _count_2on1_presale_spots(supa)
    max_spots = effective_2on1_presale_max(count)
    return {
        "count": count,
        "max": max_spots,
        "full": count >= max_spots,
    }


def capture_2on1_presale_lead(
    *,
    name: Optional[str] = None,
    phone: str,
    email: Optional[str] = None,
    source: Optional[str] = None,
    audience_quiz: Optional[Mapping[str, str]] = None,
) -> Dict[str, Any]:
    """Record a pre-launch interest signup for the platform 2:1 coaching offer.

    Standalone (no coach), phone-first. Upserts on phone so a resubmit from the
    same number updates rather than duplicates.

    Jacob & Nuno requires card on file — use checkout + webhook instead of this.
    """
    if _2on1_presale_requires_card(source):
        raise ValueError("card_required")

    stats = get_2on1_presale_stats()
    if stats["full"]:
        raise ValueError("presale_full")

    supa = get_coaching_supabase()

    cleaned_phone = _normalize_presale_phone(phone)
    # confirmation text (and we don't re-text people who just resubmit the form).
    existing = (
        supa.table("coaching_2on1_presale_leads")
        .select("id")
        .eq("phone", cleaned_phone)
        .limit(1)
        .execute()
        .data
        or []
    )
    is_new = not existing

    payload = {
        "name": (name or "").strip() or None,
        "phone": cleaned_phone,
        "email": (email or "").strip().lower() or None,
        "source": (source or "").strip() or "jacob-and-nuno",
    }
    quiz = _normalize_presale_audience_quiz(audience_quiz)
    if quiz:
        payload["audience_quiz"] = quiz
    supa.table("coaching_2on1_presale_leads").upsert(
        payload, on_conflict="phone"
    ).execute()
    return {"ok": True, "is_new": is_new}


def upsert_2on1_apply_progress(
    *,
    name: Optional[str] = None,
    phone: str,
    email: Optional[str] = None,
    source: Optional[str] = None,
    stage: str,
    audience_quiz: Optional[Mapping[str, str]] = None,
    tier: Optional[str] = None,
) -> Dict[str, Any]:
    """Soft-capture JN apply progress before payment.

    Unlike ``capture_2on1_presale_lead``, this is allowed for Jacob & Nuno so we
    can see drop-off + quiz answers even when checkout is abandoned. Rows without
    ``card_saved_at`` do not count toward public spots / Growth "card" cohorts.
    """
    cleaned_phone = _normalize_presale_phone(phone)
    stage_key = (stage or "").strip().lower()
    if stage_key not in _APPLY_STAGE_RANK:
        raise ValueError("invalid_stage")

    supa = get_coaching_supabase()
    existing: Dict[str, Any] = {}
    try:
        existing = _first_row(
            supa.table("coaching_2on1_presale_leads")
            .select("id, name, email, source, apply_stage, audience_quiz, card_saved_at")
            .eq("phone", cleaned_phone)
            .limit(1)
            .execute()
        ) or {}
    except Exception:
        existing = _first_row(
            supa.table("coaching_2on1_presale_leads")
            .select("id, name, email, source, audience_quiz, card_saved_at")
            .eq("phone", cleaned_phone)
            .limit(1)
            .execute()
        ) or {}

    merged_stage = _merge_apply_stage(existing.get("apply_stage"), stage_key)
    # Never regress a paid lead back to an earlier apply stage.
    if existing.get("card_saved_at") or existing.get("apply_stage") == "paid":
        merged_stage = "paid"

    quiz = _normalize_presale_audience_quiz(audience_quiz)
    if quiz and isinstance(existing.get("audience_quiz"), dict):
        merged_quiz = {**existing["audience_quiz"], **quiz}
    else:
        merged_quiz = quiz or (
            existing.get("audience_quiz")
            if isinstance(existing.get("audience_quiz"), dict)
            else None
        )

    payload: Dict[str, Any] = {
        "phone": cleaned_phone,
        "name": (name or "").strip() or existing.get("name") or None,
        "email": (email or "").strip().lower() or existing.get("email") or None,
        "source": (source or "").strip()
        or existing.get("source")
        or _JACOB_NUNO_PRESALE_SOURCE,
        "apply_stage": merged_stage,
    }
    if merged_quiz:
        payload["audience_quiz"] = merged_quiz
    if tier and merged_quiz is not None:
        # Stash chosen tier alongside freeform answers for admin drop-off views.
        payload["audience_quiz"] = {**merged_quiz, "tier": str(tier).strip().lower()}
    elif tier:
        payload["audience_quiz"] = {"tier": str(tier).strip().lower()}

    try:
        supa.table("coaching_2on1_presale_leads").upsert(
            payload, on_conflict="phone"
        ).execute()
    except Exception:
        # Migration 212 not applied yet — still try without apply_stage.
        payload.pop("apply_stage", None)
        try:
            supa.table("coaching_2on1_presale_leads").upsert(
                payload, on_conflict="phone"
            ).execute()
        except Exception:
            _LOG.warning(
                "2on1 apply progress upsert failed phone=%s stage=%s",
                cleaned_phone,
                stage_key,
                exc_info=True,
            )
            raise
    return {
        "ok": True,
        "is_new": not bool(existing.get("id")),
        "apply_stage": merged_stage,
    }


def list_funnel_dropoffs(
    *,
    source: str,
    days: int = 30,
    limit: int = 75,
) -> Dict[str, Any]:
    """Applicants who started the funnel but have not paid / saved a card."""
    days_int = max(1, min(int(days), 365))
    limit_int = max(1, min(int(limit), 200))
    safe_source = "".join(
        ch for ch in str(source) if ch.isalnum() or ch in "-_"
    )[:64] or _JACOB_NUNO_PRESALE_SOURCE
    since = (
        datetime.now(timezone.utc) - timedelta(days=days_int)
    ).isoformat()

    supa = get_coaching_supabase()
    rows: List[Dict[str, Any]] = []

    if safe_source == _JACOB_NUNO_PRESALE_SOURCE or safe_source.startswith("jacob"):
        try:
            res = (
                supa.table("coaching_2on1_presale_leads")
                .select(
                    "id, name, email, phone, source, apply_stage, audience_quiz, "
                    "card_saved_at, created_at"
                )
                .eq("source", safe_source)
                .gte("created_at", since)
                .order("created_at", desc=True)
                .limit(limit_int * 2)
                .execute()
            )
            raw = list(res.data or [])
        except Exception:
            # Fallback without apply_stage column.
            res = (
                supa.table("coaching_2on1_presale_leads")
                .select(
                    "id, name, email, phone, source, audience_quiz, "
                    "card_saved_at, created_at"
                )
                .eq("source", safe_source)
                .gte("created_at", since)
                .order("created_at", desc=True)
                .limit(limit_int * 2)
                .execute()
            )
            raw = list(res.data or [])
        for row in raw:
            if row.get("card_saved_at"):
                continue
            rows.append(
                {
                    "id": row.get("id"),
                    "name": row.get("name"),
                    "email": row.get("email"),
                    "phone": row.get("phone"),
                    "source": row.get("source") or safe_source,
                    "apply_stage": row.get("apply_stage") or "basics",
                    "audience_quiz": row.get("audience_quiz"),
                    "created_at": row.get("created_at"),
                    "kind": "2on1",
                }
            )
            if len(rows) >= limit_int:
                break
    else:
        coach = _first_row(
            supa.table("coaching_coaches")
            .select("id, handle, name, brand_name")
            .eq("handle", safe_source)
            .limit(1)
            .execute()
        )
        if not coach:
            return {
                "source": safe_source,
                "days": days_int,
                "rows": [],
                "totals": {"dropped": 0},
            }
        try:
            res = (
                supa.table("coaching_presale_leads")
                .select(
                    "id, name, email, phone, source, apply_stage, audience_quiz, "
                    "card_saved_at, created_at"
                )
                .eq("coach_id", coach["id"])
                .gte("created_at", since)
                .order("created_at", desc=True)
                .limit(limit_int * 2)
                .execute()
            )
            raw = list(res.data or [])
        except Exception:
            res = (
                supa.table("coaching_presale_leads")
                .select(
                    "id, name, email, phone, source, audience_quiz, "
                    "card_saved_at, created_at"
                )
                .eq("coach_id", coach["id"])
                .gte("created_at", since)
                .order("created_at", desc=True)
                .limit(limit_int * 2)
                .execute()
            )
            raw = list(res.data or [])
        for row in raw:
            if row.get("card_saved_at"):
                continue
            rows.append(
                {
                    "id": row.get("id"),
                    "name": row.get("name"),
                    "email": row.get("email"),
                    "phone": row.get("phone"),
                    "source": row.get("source") or safe_source,
                    "apply_stage": row.get("apply_stage") or "contact",
                    "audience_quiz": row.get("audience_quiz"),
                    "created_at": row.get("created_at"),
                    "kind": "creator",
                    "coach_handle": coach.get("handle"),
                    "coach_name": coach.get("brand_name") or coach.get("name"),
                }
            )
            if len(rows) >= limit_int:
                break

    stage_counts: Dict[str, int] = {}
    for row in rows:
        key = str(row.get("apply_stage") or "unknown")
        stage_counts[key] = stage_counts.get(key, 0) + 1

    return {
        "source": safe_source,
        "days": days_int,
        "rows": rows,
        "totals": {"dropped": len(rows)},
        "by_stage": stage_counts,
    }


# Public 2:1 presale pricing tiers. amount/interval must match what the
# landing page displays: the Checkout Session below charges exactly this and
# creates the subscription at this price.
TWOON1_TIERS: Dict[str, Dict[str, Any]] = {
    "starter": {
        "amount_cents": 2999,
        "billing_interval": "month",
        "billing_interval_count": 1,
        "name": "The Community — Jacob & Nuno",
    },
    "coaching": {
        "amount_cents": 12499,
        "billing_interval": "month",
        "billing_interval_count": 1,
        "name": "Jacob & Nuno Coaching",
    },
    "bundle": {
        "amount_cents": 24999,
        "billing_interval": "month",
        "billing_interval_count": 3,
        "name": "Jacob & Nuno Coaching (3 months)",
    },
}
DEFAULT_TWOON1_TIER = "coaching"

# Every 2:1 checkout starts with a 3-day free trial: the card is collected up
# front (payment_method_collection="always"), $0 is charged on day 0, access is
# granted immediately (Stripe marks the session no_payment_required → settled →
# fulfill_2on1_launch_paid mints the code), and the full tier price bills
# automatically when the trial ends unless the buyer cancels.
TWOON1_FREE_TRIAL_DAYS = 3

# Codes that halve the 2:1 subscription — today's charge AND every renewal,
# because the discounted amount is what the Checkout Session uses to create the
# subscription price. Case-insensitive. Extra codes can be added via the
# TWOON1_HALF_OFF_CODES env var (comma-separated).
_DEFAULT_HALF_OFF_CODES = {"HALFOFF"}

# The 31-day lead-nurture drip (app/services/coaching_drip_offers.py) advertises
# "N% off your first month" on the JN funnel. Those codes must NOT touch
# amount_cents (that would discount every renewal, not just the first) — they
# resolve to a duration="once" Stripe coupon instead. Percentages here must
# match coaching_drip_offers._offer's ladder rungs (SAVE10=10%, SAVE25/TRY25
# =25%) or a code the drip hands out would silently discount the wrong amount.
_JN_DRIP_FIRST_MONTH_TIERS: Dict[str, int] = {
    "SAVE10": 10,
    "SAVE25": 25,
    "TRY25": 25,
}

# The marketing engine (app/services/marketing_promo.py) lets an admin pick any
# first-month percentage per campaign step, so the fixed ladder above is not
# enough on its own. Those codes use the tier name "PCT<n>" and are resolved by
# the generic sweep below. The JN funnel has no coaching_coaches row to hang a
# coaching_promo_codes record off, so — exactly as with the drip's ladder codes
# — nothing is stored and the code is recomputed and compared at checkout. The
# ceiling matches coaching_promo's own 1-90 validation.
_JN_GENERIC_TIER_MAX_PCT = 90


def _resolve_jn_generic_tier(normalized: str) -> Optional[Dict[str, Any]]:
    """Match a marketing-engine ``PCT<n>`` first-month code, or return None.

    Sweeping 90 HMACs is microseconds and keeps the property that checkout
    never trusts a client-supplied percentage: the percentage is whatever the
    matching tier says, not whatever the link claims.
    """
    from app.services import coaching_drip_offers

    for pct in range(1, _JN_GENERIC_TIER_MAX_PCT + 1):
        candidate = coaching_drip_offers.code_for(scope="jn2on1", tier=f"PCT{pct}")
        if hmac.compare_digest(candidate, normalized):
            return {"pct": pct, "duration_months": 1, "code": normalized}
    return None


def _half_off_codes() -> set[str]:
    extra = (os.environ.get("TWOON1_HALF_OFF_CODES") or "").strip()
    codes = set(_DEFAULT_HALF_OFF_CODES)
    if extra:
        codes.update(part.strip().upper() for part in extra.split(",") if part.strip())
    return codes


def _env_first_month_codes() -> Dict[str, int]:
    """Manual first-month codes for one-off campaigns outside the drip.

    ``TWOON1_FIRST_MONTH_CODES="CODE:PCT,CODE:PCT"`` — e.g.
    ``"BLACKFRIDAY:30,PODCAST:20"``. Malformed entries are skipped rather than
    raising, so a typo in the env var degrades to "code not recognized" instead
    of taking checkout down.
    """
    raw = (os.environ.get("TWOON1_FIRST_MONTH_CODES") or "").strip()
    codes: Dict[str, int] = {}
    if not raw:
        return codes
    for part in raw.split(","):
        part = part.strip()
        if not part or ":" not in part:
            continue
        code, _, pct_raw = part.partition(":")
        code = code.strip().upper()
        try:
            pct = int(pct_raw.strip())
        except ValueError:
            continue
        if code and 1 <= pct <= 90:
            codes[code] = pct
    return codes


def resolve_2on1_discount(code: Optional[str]) -> Optional[Dict[str, Any]]:
    """Classify a 2:1 presale code, or ``None`` when it is not recognized.

    Returns ``{"pct": int, "duration_months": int | None, "code": str}``:
      - ``duration_months=None`` — a permanent half-off code (``HALFOFF`` and
        friends). The caller halves ``amount_cents`` so the discount is baked
        into the recurring subscription price forever, exactly as before.
      - ``duration_months=1`` — a first-month code (from the drip, or a manual
        ``TWOON1_FIRST_MONTH_CODES`` override). The caller must leave
        ``amount_cents`` at the full tier price and instead apply a
        ``duration="once"`` Stripe coupon, so only the first invoice is
        discounted and every renewal bills at full price.
    """
    normalized = (code or "").strip().upper()
    if not normalized:
        return None

    if normalized in _half_off_codes():
        return {"pct": 50, "duration_months": None, "code": normalized}

    # Drip codes are never stored — they're recomputed and compared so checkout
    # never has to trust a client-supplied percentage, and so a leaked coupon
    # code table is not a thing that exists to leak. Constant-time compare
    # since these are effectively bearer secrets (see coaching_drip_offers'
    # module docstring on why they're HMAC-derived rather than readable
    # stems). Imported lazily to avoid a circular import with
    # coaching_drip_offers (which itself reaches back into coaching_promo /
    # stripe_billing at call time, not import time — same pattern here).
    from app.services import coaching_drip_offers

    for tier, pct in _JN_DRIP_FIRST_MONTH_TIERS.items():
        candidate = coaching_drip_offers.code_for(scope="jn2on1", tier=tier)
        if hmac.compare_digest(candidate, normalized):
            return {"pct": pct, "duration_months": 1, "code": normalized}

    generic = _resolve_jn_generic_tier(normalized)
    if generic is not None:
        return generic

    env_codes = _env_first_month_codes()
    if normalized in env_codes:
        return {"pct": env_codes[normalized], "duration_months": 1, "code": normalized}

    return None


def resolve_2on1_discount_pct(code: Optional[str]) -> int:
    """Percent off for a 2:1 presale code (50 for a recognized half-off code).

    Unchanged behavior for every existing caller: this only ever reports the
    *permanent* discount (today's charge AND every renewal). First-month codes
    resolve through :func:`resolve_2on1_discount` instead, since they need a
    once-only Stripe coupon rather than a change to ``amount_cents``.
    """
    resolved = resolve_2on1_discount(code)
    if resolved and resolved["duration_months"] is None:
        return resolved["pct"]
    return 0


def resolve_2on1_tier(tier: Optional[str]) -> tuple[str, Dict[str, Any]]:
    """Map a requested tier id to its offer config, defaulting to $100/mo 2:1."""
    key = (tier or "").strip().lower()
    if key not in TWOON1_TIERS:
        key = DEFAULT_TWOON1_TIER
    return key, TWOON1_TIERS[key]


def start_2on1_presale_checkout(
    *,
    email: str,
    phone: str,
    name: Optional[str] = None,
    source: Optional[str] = None,
    tier: Optional[str] = None,
    discount_code: Optional[str] = None,
    audience_quiz: Optional[Mapping[str, str]] = None,
) -> Dict[str, str]:
    """Stripe checkout for a 2:1 coaching tier with a free trial (TWOON1_FREE_TRIAL_DAYS).

    The chosen ``tier`` (starter $29.99/mo, coaching $124.99/mo, bundle
    $249.99/3mo) sets the amount and cadence on the Checkout Session, which
    creates the matching subscription with a ``TWOON1_FREE_TRIAL_DAYS`` trial:
    $0 is charged today, the card is saved, and the full tier price bills when
    the trial ends. Access is granted as soon as the session completes (Stripe
    reports ``no_payment_required`` during the trial). Contact + quiz ride in
    Checkout metadata only. We do **not** insert a lead until the trialing
    subscription is created (webhook ``fulfill_2on1_launch_paid``), so abandoned
    checkouts never appear on Growth as "No card".
    """
    from app.services import payment_provider, stripe_billing

    tier_key, tier_cfg = resolve_2on1_tier(tier)

    resolved_discount = resolve_2on1_discount(discount_code)
    amount_cents = int(tier_cfg["amount_cents"])
    discount_pct = 0
    discount_duration_months: Optional[int] = None
    discount_coupon_id: Optional[str] = None

    if resolved_discount:
        discount_pct = resolved_discount["pct"]
        discount_duration_months = resolved_discount["duration_months"]

        if discount_duration_months is None:
            # Permanent half-off code (HALFOFF and friends): halve the amount
            # the Checkout Session charges. That discounted amount becomes the
            # recurring subscription price — so every renewal is half off too,
            # not just the first charge. Unchanged from the original behavior.
            amount_cents = max(0, round(amount_cents * (100 - discount_pct) / 100))
        elif payment_provider.is_commas():
            # Commas' hosted checkout (below) has no coupon primitive in this
            # integration — see the NOTE in the Commas branch. A first-month
            # code would otherwise silently discount nothing on that provider,
            # so fall back to the same amount-reduction the half-off codes use.
            # This makes a Commas checkout look like a permanent discount
            # rather than "first month only", which is the best this provider
            # can currently do; revisit once Commas gets a coupon equivalent.
            amount_cents = max(0, round(amount_cents * (100 - discount_pct) / 100))
        else:
            # First-month code (drip-generated or a manual
            # TWOON1_FIRST_MONTH_CODES override): amount_cents stays at the
            # full tier price — the recurring subscription price must not
            # move — and a duration="once" Stripe coupon discounts only the
            # first invoice. Combined with the TWOON1_FREE_TRIAL_DAYS trial
            # below, Stripe applies the coupon to the invoice that fires when
            # the trial ends, so month two renews at full price.
            discount_coupon_id = stripe_billing.ensure_coach_discount_coupon(
                percent_off=discount_pct,
                duration_months=discount_duration_months,
            )

    cleaned_email = (email or "").strip().lower()
    if not cleaned_email or "@" not in cleaned_email:
        raise ValueError("invalid_email")

    cleaned_phone = _normalize_presale_phone(phone)
    slug = (source or "").strip() or "jacob-and-nuno"

    # Soft-stamp apply progress so abandoned Stripe sessions still show up as
    # checkout drop-offs with full quiz answers on the admin Funnel page.
    try:
        upsert_2on1_apply_progress(
            name=name,
            phone=cleaned_phone,
            email=cleaned_email,
            source=slug,
            stage="checkout",
            audience_quiz=audience_quiz,
            tier=tier_key,
        )
    except Exception:
        _LOG.debug(
            "2on1 checkout soft-stamp skipped phone=%s", cleaned_phone, exc_info=True
        )

    metadata: Dict[str, str] = {
        "2on1_launch": "true",
        "phone": cleaned_phone,
        "source": slug,
        "name": (name or "").strip(),
        "tier": tier_key,
        # Email is set client-side via Checkout.updateEmail — do NOT pass
        # customer_email on the Session or Stripe rejects a second update.
        "buyer_email": cleaned_email,
    }
    if discount_pct > 0:
        metadata["discount_code"] = (
            resolved_discount["code"] if resolved_discount else (discount_code or "").strip().upper()
        )
        metadata["discount_pct"] = str(discount_pct)
        if discount_duration_months is not None:
            metadata["discount_duration_months"] = str(discount_duration_months)
    quiz = _normalize_presale_audience_quiz(audience_quiz)
    if quiz:
        # Stripe metadata values must be strings (≤500 chars).
        metadata["audience_quiz"] = json.dumps(quiz, separators=(",", ":"))[:500]
    base = stripe_billing.public_web_url()

    offer = {
        "offer_type": "subscription",
        "billing_interval": tier_cfg["billing_interval"],
        "billing_interval_count": tier_cfg["billing_interval_count"],
        "amount_cents": amount_cents,
        "currency": "usd",
        "name": tier_cfg["name"],
    }

    # ── Commas (Fanbasis) provider ─────────────────────────────────────────
    # Commas hosts its own checkout page, so we hand back a redirect link
    # instead of a Stripe client_secret. A correlation ref (stamped in
    # metadata and echoed by the webhook) lets the success page reconcile the
    # minted access code without a Stripe session id.
    if payment_provider.is_commas():
        from app.services import commas_billing

        # NOTE: the free trial (TWOON1_FREE_TRIAL_DAYS) is implemented on
        # the Stripe path only — Commas' hosted checkout has no trial field in
        # this integration, so Commas buyers would be charged immediately. Stripe
        # is the active provider; revisit this branch before switching to Commas.
        if not commas_billing.is_configured():
            raise ValueError("billing_unavailable")
        ref = f"cmref_{secrets.token_hex(12)}"
        metadata["checkout_ref"] = ref
        # Only /coaching/jacob-and-nuno exists as a web route — an arbitrary
        # source slug would land a PAYING buyer on a 404 with their access code
        # stranded, so the return URL is pinned. `source` still flows through
        # metadata for attribution.
        success_url = (
            f"{base}/coaching/jacob-and-nuno?paid=1&provider=commas&session_id={ref}"
        )
        session = commas_billing.create_checkout_session(
            offer=offer,
            metadata=metadata,
            success_url=success_url,
        )
        # Best-effort pre-stamp so admin can reconcile the checkout with Commas
        # even if the webhook never lands. The webhook fulfillment upserts the
        # same row (keyed on phone) with the paid state later.
        try:
            get_coaching_supabase().table("coaching_2on1_presale_leads").upsert(
                {
                    "phone": cleaned_phone,
                    "name": (name or "").strip() or None,
                    "email": cleaned_email or None,
                    "source": slug,
                    "payment_provider": "commas",
                    "commas_checkout_session_id": str(
                        session.get("checkout_session_id") or ""
                    )
                    or None,
                },
                on_conflict="phone",
            ).execute()
        except Exception:  # noqa: BLE001 - never fail checkout on a stamp
            _LOG.warning(
                "commas: lead pre-stamp failed phone=%s", cleaned_phone, exc_info=True
            )
        return {
            "provider": "commas",
            "session_id": ref,
            "checkout_url": session["payment_link"],
        }

    # ── Stripe provider (default) ──────────────────────────────────────────
    if not stripe_billing.is_configured():
        raise ValueError("billing_unavailable")

    pk = stripe_billing.publishable_key()
    if not pk:
        raise ValueError("billing_unavailable")

    mismatch = stripe_billing.key_mode_mismatch()
    if mismatch:
        raise ValueError(mismatch)

    return_url = (
        f"{base}/coaching/{slug}?paid=1&session_id={{CHECKOUT_SESSION_ID}}"
    )
    cancel_url = f"{base}/coaching/{slug}?checkout=cancelled"

    session = stripe_billing.create_checkout_session(
        offer=offer,
        customer_email=None,
        success_url=return_url,
        cancel_url=cancel_url,
        return_url=return_url,
        metadata=metadata,
        embedded=True,
        # Free trial: $0 today, card saved, full price bills after the trial ends.
        trial_period_days=TWOON1_FREE_TRIAL_DAYS,
        # First-month coupon (once discount_duration_months==1 above). Stripe
        # applies a coupon on a trialing subscription to the first REAL invoice
        # — i.e. the one that fires when the trial ends — which is exactly the
        # "N days free, then X% off month one" promise the drip makes. None
        # for a permanent half-off code (already baked into amount_cents) or
        # when there is no code at all.
        discount_coupon_id=discount_coupon_id,
    )
    return {
        "provider": "stripe",
        "session_id": session["id"],
        "client_secret": session["client_secret"],
        "publishable_key": pk,
    }


def start_2on1_launch_checkout(
    *, token: str, name: Optional[str] = None
) -> Dict[str, Any]:
    """Launch-day checkout: start the $100/mo subscription, charged immediately.

    Identified by the lead's launch token (from fitfo.app/launch?u=TOKEN). Reuses
    the customer's saved card when one is on file (presale card-on-file), so a
    returning lead confirms in one tap; otherwise they enter a card and are
    charged now. Payment is finalized in the Stripe webhook (``2on1_launch``),
    which stamps the lead paid and mints the community access code.

    ``name`` is the name confirmed/entered on the launch page; it's persisted on
    the lead (backfilling a blank) so we know who paid and can personalize the
    receipt email + access-code records.
    """
    from app.services import coaching_2on1_launch as launch
    from app.services import stripe_billing

    lead = launch.get_lead_by_token(token)
    if not lead:
        raise ValueError("invalid_token")

    # Confirm/backfill the buyer's name before charging so the lead row, receipt
    # email, and admin funnel all reflect who actually paid.
    clean_name = (name or "").strip()
    if clean_name and clean_name != (lead.get("name") or "").strip():
        try:
            get_coaching_supabase().table("coaching_2on1_presale_leads").update(
                {"name": clean_name}
            ).eq("id", lead["id"]).execute()
            lead = {**lead, "name": clean_name}
        except Exception:
            _LOG.warning(
                "2on1-launch: name backfill failed lead=%s", lead.get("id"),
                exc_info=True,
            )

    if lead.get("launch_paid_at"):
        return {
            "already_paid": True,
            "access_code": lead.get("community_access_code"),
        }

    presale_sub_id = (lead.get("launch_subscription_id") or "").strip()
    if presale_sub_id:
        sub = stripe_billing.retrieve_subscription(presale_sub_id)
        status = (sub or {}).get("status")
        if status in ("trialing", "active"):
            return {
                "already_paid": False,
                "billing_scheduled": True,
                "launch_at": TWOON1_PRESALE_LAUNCH_AT,
                "has_card": True,
            }

    if not stripe_billing.is_configured():
        raise ValueError("billing_unavailable")
    pk = stripe_billing.publishable_key()
    if not pk:
        raise ValueError("billing_unavailable")
    mismatch = stripe_billing.key_mode_mismatch()
    if mismatch:
        raise ValueError(mismatch)

    phone = (lead.get("phone") or "").strip()
    email = (lead.get("email") or "").strip().lower() or None
    customer_id = _lead_stripe_customer_id(lead)

    metadata = {
        "2on1_launch": "true",
        "phone": phone,
        "launch_token": token,
        "name": (lead.get("name") or "").strip(),
        "buyer_email": email or "",
        "source": (lead.get("source") or "").strip() or "jacob-and-nuno",
    }
    base = stripe_billing.public_web_url()
    return_url = f"{base}/launch?u={token}&paid=1&session_id={{CHECKOUT_SESSION_ID}}"
    cancel_url = f"{base}/launch?u={token}&checkout=cancelled"

    session = stripe_billing.create_checkout_session(
        offer={
            "offer_type": "subscription",
            "billing_interval": launch.LAUNCH_INTERVAL,
            "amount_cents": launch.LAUNCH_PRICE_CENTS,
            "currency": "usd",
            "name": launch.LAUNCH_OFFER_NAME,
        },
        customer_email=None if customer_id else email,
        customer=customer_id,
        success_url=return_url,
        cancel_url=cancel_url,
        return_url=return_url,
        metadata=metadata,
        embedded=True,
    )
    return {
        "already_paid": False,
        "has_card": bool(customer_id),
        "session_id": session["id"],
        "client_secret": session["client_secret"],
        "publishable_key": pk,
    }


def fulfill_2on1_launch_paid(session: Mapping[str, Any]) -> None:
    """Webhook path: launch subscription paid — stamp lead + mint access code."""
    from app.services import coaching_2on1_launch as launch

    metadata = session.get("metadata") or {}
    if str(metadata.get("2on1_launch")) != "true":
        return
    phone = (metadata.get("phone") or "").strip()
    if len(phone) < 7:
        _LOG.warning("2on1-launch: missing phone in session %s", session.get("id"))
        return
    subscription_id = stripe_billing.normalize_stripe_subscription_id(
        session.get("subscription")
    )
    # Prefer the email Stripe collected at checkout (text-in leads often have no
    # email on file yet) so we can email them the access code.
    raw_email = (
        (session.get("customer_details") or {}).get("email")
        or session.get("customer_email")
        or metadata.get("buyer_email")
    )
    email = str(raw_email).strip().lower() if raw_email else None
    name = (metadata.get("name") or "").strip() or None
    source = (metadata.get("source") or "").strip() or "jacob-and-nuno"
    customer_id = stripe_billing.normalize_stripe_customer_id(session.get("customer"))
    session_id = session.get("id")
    now = datetime.now(timezone.utc).isoformat()

    # First time this buyer appears in the table — only after a successful charge.
    # Charge-now checkout always collects a card — stamp card_saved_at so Growth
    # shows Charged / Card down correctly.
    supa = get_coaching_supabase()
    try:
        payload: Dict[str, Any] = {
            "phone": phone,
            "name": name,
            "email": email,
            "source": source,
            "card_saved_at": now,
            "apply_stage": "paid",
        }
        # Commas renewals carry no session id — never NULL-overwrite the ref the
        # success page polls by.
        if session_id:
            payload["stripe_checkout_session_id"] = session_id
        if customer_id:
            payload["stripe_customer_id"] = customer_id
        if subscription_id:
            payload["launch_subscription_id"] = subscription_id
        quiz_raw = metadata.get("audience_quiz")
        if quiz_raw:
            try:
                quiz = _normalize_presale_audience_quiz(
                    json.loads(quiz_raw) if isinstance(quiz_raw, str) else quiz_raw
                )
                if quiz:
                    payload["audience_quiz"] = quiz
            except Exception:
                pass
        try:
            supa.table("coaching_2on1_presale_leads").upsert(
                payload, on_conflict="phone"
            ).execute()
        except Exception:
            payload.pop("apply_stage", None)
            supa.table("coaching_2on1_presale_leads").upsert(
                payload, on_conflict="phone"
            ).execute()
    except Exception:
        _LOG.warning("2on1-launch: lead upsert failed phone=%s", phone, exc_info=True)

    launch.record_launch_paid(
        phone=phone, subscription_id=subscription_id, email=email
    )

    # Authoritative funnel terminals (deduped vs client via $insert_id).
    if session_id:
        from app.services import coaching_funnel_analytics

        distinct = email or phone
        tier = (metadata.get("tier") or "").strip() or None
        coaching_funnel_analytics.capture_checkout_completed(
            distinct_id=distinct,
            creator_slug=source,
            checkout_session_id=str(session_id),
            subscription_id=subscription_id,
            tier=tier,
            email=email,
        )
        coaching_funnel_analytics.capture_trial_started(
            distinct_id=distinct,
            creator_slug=source,
            checkout_session_id=str(session_id),
            subscription_id=subscription_id,
            tier=tier,
            email=email,
        )


def _maybe_send_2on1_presale_confirmation_email(
    *,
    phone: str,
    email: Optional[str],
    name: Optional[str] = None,
    skip_if_sent: bool = True,
) -> bool:
    """Best-effort confirmation email after card save. Never raises."""
    from app.services import coaching_emails

    cleaned = str(email or "").strip().lower()
    supa = get_coaching_supabase()
    lead_id: Optional[str] = None
    already_emailed = False
    try:
        rows = (
            supa.table("coaching_2on1_presale_leads")
            .select("id, email_confirmation_sent_at, email")
            .eq("phone", phone)
            .limit(1)
            .execute()
            .data
            or []
        )
        if rows:
            lead_id = rows[0].get("id")
            already_emailed = bool(rows[0].get("email_confirmation_sent_at"))
            if (not cleaned or "@" not in cleaned) and rows[0].get("email"):
                cleaned = str(rows[0]["email"]).strip().lower()
    except Exception:
        _LOG.warning("2on1 email: lead lookup failed (migration pending?)", exc_info=True)

    if not cleaned or "@" not in cleaned:
        _LOG.warning("2on1 email skipped: no buyer email for phone=%s", phone)
        return False

    if skip_if_sent and already_emailed:
        _LOG.info("2on1 email skipped: already sent for phone=%s", phone)
        return False

    sent = coaching_emails.send_2on1_presale_confirmation(
        buyer_email=cleaned,
        name=name,
    )
    if not sent:
        return False

    now = datetime.now(timezone.utc).isoformat()
    try:
        patch: Dict[str, Any] = {"email_confirmation_sent_at": now, "email": cleaned}
        if lead_id:
            supa.table("coaching_2on1_presale_leads").update(patch).eq("id", lead_id).execute()
        else:
            supa.table("coaching_2on1_presale_leads").update(patch).eq("phone", phone).execute()
    except Exception:
        _LOG.warning("2on1 email: could not stamp email_confirmation_sent_at", exc_info=True)
    return True


def fulfill_solo_presale_card_saved(
    session: Mapping[str, Any], *, paid: bool = False
) -> None:
    """Upsert the Growth lead after solo Checkout completes.

    Covers both legacy card-reserve (``reserve=true``) and today's charge-now
    storefront path (``paid=True``). Phone/name come from Checkout metadata.
    Upserts on ``(coach_id, phone)`` so webinar RSVPs who later buy flip to
    Paid on the Growth table instead of staying invisible / "No card".

    If ``card_saved_at`` / ``stripe_customer_id`` columns are missing (migration
    142 not applied), still upsert email/name so roster enrichment can mark
    Card down / Paid from the entitlement.
    """
    import json

    metadata = session.get("metadata") or {}
    is_reserve = str(metadata.get("reserve")) == "true"
    if not is_reserve and not paid:
        return
    if str(metadata.get("2on1_presale")) == "true":
        return

    coach_id = (metadata.get("coach_id") or "").strip()
    phone = (metadata.get("phone") or "").strip()
    if not coach_id or len(phone) < 7:
        _LOG.warning(
            "solo presale card stamp missing coach/phone session=%s",
            session.get("id"),
        )
        return

    email = (
        (session.get("customer_details") or {}).get("email")
        or session.get("customer_email")
        or metadata.get("buyer_email")
    )
    cleaned_email = str(email).strip().lower() if email else None
    name = (metadata.get("name") or "").strip() or None
    # Charge-now should leave the webinar RSVP source so Growth can show Paid
    # instead of stuck "Webinar signup" — prefer an explicit storefront source.
    default_source = "storefront" if paid else "storefront_reserve"
    source = (metadata.get("source") or "").strip() or default_source
    if paid and source in ("webinar", "live", "live_rsvp", "webinar_rsvp"):
        source = "storefront"
    customer_id = stripe_billing.normalize_stripe_customer_id(session.get("customer"))
    now = datetime.now(timezone.utc).isoformat()
    payload: Dict[str, Any] = {
        "coach_id": coach_id,
        "phone": phone,
        "name": name,
        "email": cleaned_email,
        "source": source,
        "card_saved_at": now,
    }
    if customer_id:
        payload["stripe_customer_id"] = customer_id
    quiz_raw = metadata.get("audience_quiz")
    if quiz_raw:
        try:
            quiz = _normalize_presale_audience_quiz(
                json.loads(quiz_raw) if isinstance(quiz_raw, str) else quiz_raw
            )
            if quiz:
                payload["audience_quiz"] = quiz
        except Exception:
            pass

    supa = get_coaching_supabase()
    try:
        supa.table("coaching_presale_leads").upsert(
            payload, on_conflict="coach_id,phone"
        ).execute()
    except Exception as exc:  # noqa: BLE001
        _LOG.warning(
            "solo presale card stamp full upsert failed coach=%s phone=%s: %s",
            coach_id,
            phone,
            exc,
        )
        # Migration 142 may not be applied — drop card columns and still save the
        # lead identity so email-based Card-down enrichment can work.
        fallback = {
            k: v
            for k, v in payload.items()
            if k not in {"card_saved_at", "stripe_customer_id"}
        }
        try:
            supa.table("coaching_presale_leads").upsert(
                fallback, on_conflict="coach_id,phone"
            ).execute()
            _LOG.error(
                "solo presale card stamp wrote lead without card_saved_at — "
                "run sql/142_coaching_presale_card_saved.sql coach=%s",
                coach_id,
            )
            return
        except Exception as exc2:  # noqa: BLE001
            _LOG.info(
                "solo presale card stamp skipped coach=%s phone=%s: %s",
                coach_id,
                phone,
                exc2,
            )
            return

    try:
        from app.services.coaching_presale_access import issue_access_code_for_phone

        issue_access_code_for_phone(phone, coach_id=coach_id)
    except Exception:
        _LOG.warning(
            "solo presale card stamp: access code mint failed coach=%s phone=%s",
            coach_id,
            phone,
            exc_info=True,
        )


def fulfill_2on1_presale_card_saved(session: Mapping[str, Any]) -> None:
    """Webhook / success-page path: card saved — stamp lead, keep sub, send email."""
    metadata = session.get("metadata") or {}
    if str(metadata.get("2on1_presale")) != "true":
        return

    phone = (metadata.get("phone") or "").strip()
    if len(phone) < 7:
        _LOG.warning("2on1-setup: missing phone in session metadata: %s", session.get("id"))
        return

    email = (
        metadata.get("buyer_email")
        or (session.get("customer_details") or {}).get("email")
        or session.get("customer_email")
    )
    cleaned_email = str(email).strip().lower() if email else None
    name = (metadata.get("name") or "").strip() or None
    source = (metadata.get("source") or "").strip() or "jacob-and-nuno"
    session_id = session.get("id")
    customer_id = stripe_billing.normalize_stripe_customer_id(session.get("customer"))
    subscription_id = stripe_billing.normalize_stripe_subscription_id(
        session.get("subscription")
    )
    now = datetime.now(timezone.utc).isoformat()

    supa = get_coaching_supabase()
    payload: Dict[str, Any] = {
        "phone": phone,
        "name": name,
        "email": cleaned_email,
        "source": source,
        "stripe_customer_id": customer_id,
        "stripe_checkout_session_id": session_id,
        "card_saved_at": now,
    }
    if subscription_id:
        payload["launch_subscription_id"] = subscription_id
    try:
        supa.table("coaching_2on1_presale_leads").upsert(
            payload, on_conflict="phone"
        ).execute()
    except Exception:
        _LOG.exception("2on1 lead upsert failed for phone=%s", phone)

    _maybe_send_2on1_presale_confirmation_email(
        phone=phone,
        email=cleaned_email,
        name=name,
    )

    if session_id:
        from app.services import coaching_funnel_analytics

        distinct = cleaned_email or phone
        coaching_funnel_analytics.capture_checkout_completed(
            distinct_id=distinct,
            creator_slug=source,
            checkout_session_id=str(session_id),
            subscription_id=subscription_id,
            email=cleaned_email,
        )
        coaching_funnel_analytics.capture_trial_started(
            distinct_id=distinct,
            creator_slug=source,
            checkout_session_id=str(session_id),
            subscription_id=subscription_id,
            email=cleaned_email,
        )


def fulfill_2on1_presale_launch_charge(invoice: Mapping[str, Any]) -> bool:
    """Stamp a 2:1 presale lead paid when their trialing sub's first invoice clears."""
    from app.services import coaching_2on1_launch as launch
    from app.services import stripe_billing

    amount_paid = int(invoice.get("amount_paid") or 0)
    sub_id = invoice.get("subscription")
    if amount_paid <= 0 or not sub_id:
        return False

    sub_id = str(sub_id)
    supa = get_coaching_supabase()
    rows = (
        supa.table("coaching_2on1_presale_leads")
        .select("id, phone, email, launch_paid_at, launch_subscription_id")
        .eq("launch_subscription_id", sub_id)
        .limit(1)
        .execute()
        .data
        or []
    )
    phone: Optional[str] = None
    email: Optional[str] = None
    if rows:
        if rows[0].get("launch_paid_at"):
            return True
        phone = (rows[0].get("phone") or "").strip()
        email = (rows[0].get("email") or "").strip().lower() or None
    else:
        sub = stripe_billing.retrieve_subscription(sub_id)
        meta = (sub or {}).get("metadata") or {}
        if str(meta.get("2on1_presale")) != "true":
            return False
        phone = (meta.get("phone") or "").strip()
        raw_email = meta.get("buyer_email")
        email = str(raw_email).strip().lower() if raw_email else None

    if len(phone or "") < 7:
        _LOG.warning("2on1-presale charge: missing phone for sub=%s", sub_id)
        return False

    raw_invoice_email = invoice.get("customer_email")
    if raw_invoice_email:
        email = str(raw_invoice_email).strip().lower()

    launch.record_launch_paid(phone=phone, subscription_id=sub_id, email=email)

    from app.services import coaching_funnel_analytics

    lead_source = "jacob-and-nuno"
    checkout_session_id: Optional[str] = None
    if rows:
        try:
            lead_row = (
                get_coaching_supabase()
                .table("coaching_2on1_presale_leads")
                .select("source, stripe_checkout_session_id")
                .eq("launch_subscription_id", sub_id)
                .limit(1)
                .execute()
                .data
                or []
            )
            if lead_row:
                lead_source = (
                    str(lead_row[0].get("source") or "").strip() or lead_source
                )
                raw_cs = lead_row[0].get("stripe_checkout_session_id")
                checkout_session_id = str(raw_cs).strip() if raw_cs else None
        except Exception:  # noqa: BLE001
            pass
    coaching_funnel_analytics.capture_subscription_activated(
        distinct_id=(email or phone or sub_id),
        creator_slug=lead_source,
        subscription_id=sub_id,
        checkout_session_id=checkout_session_id,
        email=email,
    )
    return True


def _2on1_presale_subscription_metadata(lead: Mapping[str, Any]) -> Dict[str, str]:
    phone = (lead.get("phone") or "").strip()
    email = (lead.get("email") or "").strip().lower()
    return {
        "2on1_presale": "true",
        "phone": phone,
        "source": (lead.get("source") or "").strip() or "jacob-and-nuno",
        "name": (lead.get("name") or "").strip(),
        "buyer_email": email if email and "@" in email else "",
        "launch_at": TWOON1_PRESALE_LAUNCH_AT,
    }


def _lead_stripe_customer_id(row: Mapping[str, Any]) -> Optional[str]:
    return stripe_billing.normalize_stripe_customer_id(row.get("stripe_customer_id"))


def _maybe_repair_lead_stripe_customer_id(
    supa: Any, lead_id: str, row: Mapping[str, Any]
) -> Optional[str]:
    """Return normalized cus_ id; fix legacy rows that stored expanded customer JSON."""
    normalized = _lead_stripe_customer_id(row)
    if not normalized:
        return None
    raw = row.get("stripe_customer_id")
    if raw == normalized:
        return normalized
    try:
        supa.table("coaching_2on1_presale_leads").update(
            {"stripe_customer_id": normalized}
        ).eq("id", lead_id).execute()
    except Exception:
        _LOG.warning(
            "2on1 presale: could not repair stripe_customer_id lead=%s",
            lead_id,
            exc_info=True,
        )
    return normalized


def _2on1_presale_lead_columns(*, include_subscription: bool = True) -> List[str]:
    if include_subscription:
        return [
            (
                "id, phone, email, name, source, stripe_customer_id, "
                "launch_subscription_id, launch_paid_at, card_saved_at, "
                "stripe_checkout_session_id"
            ),
            (
                "id, phone, email, name, source, stripe_customer_id, "
                "launch_subscription_id, launch_paid_at, card_saved_at"
            ),
            "id, phone, email, name, source, stripe_customer_id, launch_paid_at, card_saved_at",
            "id, phone, email, name, source, stripe_customer_id, card_saved_at",
        ]
    return [
        "id, phone, email, name, source, stripe_customer_id, launch_paid_at, card_saved_at",
        "id, phone, email, name, source, stripe_customer_id, card_saved_at",
    ]


def _fetch_2on1_presale_card_down_rows(
    *,
    limit: int,
    unpaid_only: bool = True,
) -> List[Mapping[str, Any]]:
    """Card-down presale leads, optionally excluding those already marked paid."""
    supa = get_coaching_supabase()
    cap = min(max(limit * 3, limit), 1500)

    def _eligible(row: Mapping[str, Any]) -> bool:
        if not row.get("card_saved_at"):
            return False
        if unpaid_only and row.get("launch_paid_at"):
            return False
        return True

    for columns in _2on1_presale_lead_columns():
        try:
            raw = (
                supa.table("coaching_2on1_presale_leads")
                .select(columns)
                .limit(cap)
                .execute()
                .data
                or []
            )
        except Exception:
            _LOG.warning(
                "2on1 presale card-down query failed for columns=%s",
                columns,
                exc_info=True,
            )
            continue
        rows = [r for r in raw if _eligible(r)][:limit]
        if rows or raw:
            return rows

    try:
        raw = (
            supa.table("coaching_2on1_presale_leads")
            .select("id, phone, email, name, source, stripe_customer_id, card_saved_at")
            .order("card_saved_at", desc=True)
            .limit(cap)
            .execute()
            .data
            or []
        )
    except Exception as exc:
        raise ValueError(f"presale_billing_query_failed: {exc}") from exc

    return [r for r in raw if _eligible(r)][:limit]


def _fetch_2on1_presale_billing_candidates(*, limit: int) -> List[Mapping[str, Any]]:
    """Card-down presale leads with Stripe customer id, not yet paid.

    Uses the same column fallbacks as ``coaching_2on1_blast.list_leads`` so a
    partially migrated DB does not 500 the admin billing backfill.
    """
    rows = _fetch_2on1_presale_card_down_rows(limit=limit, unpaid_only=True)
    return [
        row
        for row in rows
        if _lead_stripe_customer_id(row)
    ][:limit]


def _stripe_sub_already_launch_paid(sub: Optional[Mapping[str, Any]]) -> bool:
    """True when Stripe shows the launch charge already landed."""
    return (sub or {}).get("status") == "active"


def reconcile_2on1_presale_launch_paid(
    *, limit: int = 500, dry_run: bool = False
) -> Dict[str, Any]:
    """Sync ``launch_paid_at`` from Stripe for card-down leads already billed.

    Catches webhook misses: a card-down lead can have an active Stripe sub but
    still show unpaid in the admin dashboard.
    """
    from app.services import coaching_2on1_launch as launch

    rows = _fetch_2on1_presale_card_down_rows(limit=limit, unpaid_only=True)
    already_paid = 0
    synced = 0
    errors: List[str] = []

    for row in rows:
        sub_id = stripe_billing.normalize_stripe_subscription_id(
            row.get("launch_subscription_id")
        )
        if not sub_id:
            continue
        sub = stripe_billing.retrieve_subscription(sub_id)
        if not _stripe_sub_already_launch_paid(sub):
            continue
        already_paid += 1
        if dry_run:
            continue
        phone = (row.get("phone") or "").strip()
        email = (row.get("email") or "").strip().lower() or None
        try:
            launch.record_launch_paid(
                phone=phone,
                subscription_id=sub_id,
                email=email,
            )
            synced += 1
        except Exception as exc:  # noqa: BLE001
            errors.append(f"{row.get('id')}: sync paid: {exc}")

    return {
        "dry_run": dry_run,
        "card_down": len(rows),
        "already_paid": already_paid,
        "synced": synced,
        "errors": errors[:20],
    }


def _subscription_scheduled_to_cancel(sub: Mapping[str, Any]) -> bool:
    if sub.get("cancel_at_period_end"):
        return True
    cancel_at = sub.get("cancel_at")
    return cancel_at not in (None, "", 0)


def _charge_failure_message(exc: Exception) -> tuple[str, bool]:
    """Return (error line, is_card_decline) for admin charge summaries."""
    try:
        import stripe

        if isinstance(exc, stripe.CardError):
            msg = str(getattr(exc, "user_message", None) or exc).strip()
            return (msg or "card declined", True)
    except Exception:
        pass
    return (str(exc).strip() or "charge failed", False)


def _record_launch_charge_failure(
    *,
    lead_id: str,
    errors: List[str],
    exc: Exception,
    declined: int,
    failed: int,
) -> tuple[int, int]:
    message, is_decline = _charge_failure_message(exc)
    errors.append(f"{lead_id}: {message}")
    if is_decline:
        _LOG.info("2on1 presale launch charge declined lead=%s: %s", lead_id, message)
        return declined + 1, failed
    _LOG.warning(
        "2on1 presale launch charge failed lead=%s: %s",
        lead_id,
        message,
        exc_info=True,
    )
    return declined, failed + 1


def charge_2on1_presale_launch_subscriptions(
    *,
    limit: int = 200,
    dry_run: bool = False,
    lead_id: Optional[str] = None,
) -> Dict[str, Any]:
    """Bill card-down presale leads now — end trials or recreate canceled subs.

    Targets leads like a trialing sub that shows "Cancels <date>" in Stripe:
    clears the pending cancel, ends the trial, and invoices $100 immediately.
    ``fulfill_2on1_presale_launch_charge`` marks the lead paid on
    ``invoice.payment_succeeded``.

    When ``lead_id`` is set, only that lead is charged (Growth per-row Charge).
    """
    from app.services import stripe_billing

    if not stripe_billing.is_configured():
        raise ValueError("billing_unavailable")

    from app.services import coaching_2on1_launch as launch

    only_lead = (lead_id or "").strip() or None
    card_down_rows = _fetch_2on1_presale_card_down_rows(limit=limit, unpaid_only=True)
    if only_lead:
        card_down_rows = [r for r in card_down_rows if str(r.get("id")) == only_lead]
    card_down = len(card_down_rows)

    # Single-lead charges skip the full-roster Stripe reconcile (slow + unnecessary).
    if only_lead:
        reconcile = {"already_paid": 0, "errors": []}
    else:
        reconcile = reconcile_2on1_presale_launch_paid(limit=limit, dry_run=dry_run)
    already_paid = int(reconcile.get("already_paid") or 0)

    rows = _fetch_2on1_presale_billing_candidates(limit=limit)
    if only_lead:
        rows = [r for r in rows if str(r.get("id")) == only_lead]
    charged = 0
    reactivated = 0
    recreated = 0
    skipped = 0
    no_payment_method = 0
    card_declined = 0
    failed = 0
    errors: List[str] = list(reconcile.get("errors") or [])
    card_links: List[Dict[str, Any]] = []
    supa = get_coaching_supabase()

    def _mint_repair(lead_row: Mapping[str, Any], reason: str) -> None:
        link = _2on1_card_repair_link_for_lead(lead_row, dry_run=dry_run)
        if not link:
            return
        card_links.append(link)
        # Avoid duplicating the Stripe decline line already recorded above.
        if link.get("url") and reason.startswith("no payment"):
            errors.append(f"{lead_row.get('id')}: {reason} — send card re-save link")
        elif link.get("url") and "after ending trial" in reason:
            errors.append(f"{lead_row.get('id')}: {reason} — send card re-save link")

    for row in rows:
        lead_id = str(row["id"])
        customer_id = _maybe_repair_lead_stripe_customer_id(supa, lead_id, row)
        if not customer_id:
            skipped += 1
            continue

        sub_id = stripe_billing.normalize_stripe_subscription_id(
            row.get("launch_subscription_id")
        )
        checkout_session_id = (row.get("stripe_checkout_session_id") or "").strip() or None
        metadata = _2on1_presale_subscription_metadata(row)
        sub: Optional[Mapping[str, Any]] = None

        if sub_id:
            sub = stripe_billing.retrieve_subscription(
                sub_id,
                expand=["default_payment_method", "latest_invoice.payment_intent"],
            )
            status = (sub or {}).get("status")

            if _stripe_sub_already_launch_paid(sub):
                if not dry_run:
                    phone = (row.get("phone") or "").strip()
                    email = (row.get("email") or "").strip().lower() or None
                    try:
                        launch.record_launch_paid(
                            phone=phone,
                            subscription_id=sub_id,
                            email=email,
                        )
                    except Exception as exc:  # noqa: BLE001
                        errors.append(f"{lead_id}: sync paid: {exc}")
                continue

            if status == "trialing":
                if dry_run:
                    charged += 1
                    if sub and _subscription_scheduled_to_cancel(sub):
                        reactivated += 1
                    continue
                try:
                    if sub and _subscription_scheduled_to_cancel(sub):
                        stripe_billing.reactivate_subscription(sub_id)
                        reactivated += 1
                    updated = stripe_billing.end_subscription_trial_now(sub_id)
                    if stripe_billing.subscription_launch_charge_succeeded(updated):
                        charged += 1
                    else:
                        # Modify returned without raising but payment did not land.
                        card_declined += 1
                        _mint_repair(
                            row,
                            "card declined after ending trial",
                        )
                except Exception as exc:  # noqa: BLE001
                    card_declined, failed = _record_launch_charge_failure(
                        lead_id=lead_id,
                        errors=errors,
                        exc=exc,
                        declined=card_declined,
                        failed=failed,
                    )
                    _mint_repair(row, "card declined")
                continue

        pm_id = stripe_billing.resolve_customer_payment_method(
            customer_id,
            subscription=sub,
            checkout_session_id=checkout_session_id,
        )
        if not pm_id:
            no_payment_method += 1
            errors.append(f"{lead_id}: no payment method on file in Stripe")
            _mint_repair(row, "no payment method")
            continue

        if (
            sub_id
            and sub
            and (sub.get("status") not in (None, "trialing", "active"))
            and not dry_run
        ):
            stripe_billing.cancel_immediate_subscription(sub_id)

        if dry_run:
            recreated += 1
            charged += 1
            continue

        try:
            new_sub_id = stripe_billing.create_2on1_presale_subscription(
                customer_id=customer_id,
                phone=metadata["phone"],
                trial_end=None,
                metadata=metadata,
                payment_method_id=pm_id,
                subscription=sub,
                checkout_session_id=checkout_session_id,
            )
            new_sub = stripe_billing.retrieve_subscription(
                new_sub_id,
                expand=["latest_invoice.payment_intent"],
            )
            if not stripe_billing.subscription_launch_charge_succeeded(new_sub):
                card_declined += 1
                _mint_repair(row, "card declined on recreate")
                continue
            supa.table("coaching_2on1_presale_leads").update(
                {"launch_subscription_id": new_sub_id}
            ).eq("id", lead_id).execute()
            recreated += 1
            charged += 1
        except Exception as exc:  # noqa: BLE001
            card_declined, failed = _record_launch_charge_failure(
                lead_id=lead_id,
                errors=errors,
                exc=exc,
                declined=card_declined,
                failed=failed,
            )
            _mint_repair(row, "card declined")

    if not dry_run:
        _LOG.info(
            "2on1 presale launch charge done: attempted=%s invoiced=%s declined=%s "
            "no_pm=%s card_links=%s errors=%s already_paid=%s",
            len(rows),
            charged,
            card_declined,
            no_payment_method,
            len(card_links),
            failed,
            already_paid,
        )

    note = (
        "Preview only — dry_run skips Stripe writes."
        if dry_run
        else "Stripe is invoicing now — leads flip to paid via webhook."
    )
    if card_links:
        with_url = sum(1 for link in card_links if link.get("url"))
        note = (
            f"{with_url or len(card_links)} buyer(s) need to re-save their card. "
            "Copy links below and text them — they save a card ($0) and get charged."
        )

    return {
        "dry_run": dry_run,
        "card_down": card_down,
        "already_paid": already_paid,
        "scanned": len(rows),
        "charged": charged,
        "reactivated": reactivated,
        "recreated": recreated,
        "skipped": skipped,
        "no_payment_method": no_payment_method,
        "card_declined": card_declined,
        "failed": failed,
        "errors": errors[:20],
        "card_links": card_links[:100],
        "note": note,
    }


def _solo_buyer_identity_keys(row: Mapping[str, Any]) -> set[str]:
    """Stable keys for matching the same buyer across duplicate entitlements."""
    keys: set[str] = set()
    email = str(row.get("email") or "").strip().lower()
    if email and "@" in email:
        keys.add(f"e:{email}")
    customer_id = stripe_billing.normalize_stripe_customer_id(
        row.get("stripe_customer_id")
    )
    if customer_id:
        keys.add(f"c:{customer_id}")
    phone = str(row.get("buyer_phone") or row.get("phone") or "").strip()
    if len(phone) >= 7:
        keys.add(f"p:{phone}")
        digits = "".join(c for c in phone if c.isdigit())
        if digits:
            keys.add(f"p:{digits}")
            if len(digits) == 11 and digits.startswith("1"):
                keys.add(f"p:{digits[1:]}")
    return keys


def _fetch_solo_presale_entitlement_rows(
    coach_ids: List[str], *, cap: int
) -> List[Dict[str, Any]]:
    """Raw reserved/active entitlements for a coach community (cap applied)."""
    supa = get_coaching_supabase()
    cols = (
        "id, coach_id, email, status, granted_at, created_at, "
        "stripe_customer_id, stripe_subscription_id, buyer_phone, "
        "stripe_checkout_session_id"
    )
    try:
        return (
            supa.table("coaching_entitlements")
            .select(cols)
            .in_("coach_id", coach_ids)
            .in_("status", ["reserved", "active"])
            .limit(cap)
            .execute()
            .data
            or []
        )
    except Exception:
        # Newer columns may be missing pre-migration.
        return (
            supa.table("coaching_entitlements")
            .select(
                "id, coach_id, email, status, granted_at, created_at, "
                "stripe_customer_id, stripe_subscription_id"
            )
            .in_("coach_id", coach_ids)
            .in_("status", ["reserved", "active"])
            .limit(cap)
            .execute()
            .data
            or []
        )


def _solo_paid_buyer_keys(raw: List[Dict[str, Any]]) -> set[str]:
    keys: set[str] = set()
    for row in raw:
        if not row.get("granted_at"):
            continue
        keys |= _solo_buyer_identity_keys(row)
    return keys


def _clear_stale_solo_presale_hold(
    row: Mapping[str, Any], *, dry_run: bool = False
) -> bool:
    """Cancel a leftover hold sub and mark the entitlement cancelled.

    Used when the same buyer already has a granted (paid) entitlement — old
    reserve rows from past launches must not stay in the Charge unpaid pool.
    """
    ent_id = str(row.get("id") or "").strip()
    if not ent_id:
        return False
    if dry_run:
        return True
    sub_id = stripe_billing.normalize_stripe_subscription_id(
        row.get("stripe_subscription_id")
    )
    if sub_id:
        try:
            stripe_billing.cancel_immediate_subscription(sub_id)
        except Exception:  # noqa: BLE001
            _LOG.warning(
                "solo stale hold: cancel sub failed ent=%s sub=%s",
                ent_id,
                sub_id,
                exc_info=True,
            )
    now = datetime.now(timezone.utc).isoformat()
    try:
        get_coaching_supabase().table("coaching_entitlements").update(
            {
                "status": "cancelled",
                "access_active": False,
                "revoked_at": now,
                "updated_at": now,
            }
        ).eq("id", ent_id).is_("granted_at", "null").execute()
    except Exception:  # noqa: BLE001
        _LOG.warning(
            "solo stale hold: entitlement cancel failed ent=%s",
            ent_id,
            exc_info=True,
        )
        return False
    return True


def supersede_solo_presale_holds_for_buyer(
    coach_id: str,
    *,
    email: Optional[str] = None,
    customer_id: Optional[str] = None,
    phone: Optional[str] = None,
    keep_entitlement_id: Optional[str] = None,
) -> int:
    """After charge-now pay, cancel leftover reserve holds for the same buyer."""
    coach_ids = community_member_coach_ids(coach_id) or [coach_id]
    identity = _solo_buyer_identity_keys(
        {
            "email": email,
            "stripe_customer_id": customer_id,
            "buyer_phone": phone,
        }
    )
    if not identity:
        return 0
    raw = _fetch_solo_presale_entitlement_rows(coach_ids, cap=1500)
    cleared = 0
    for row in raw:
        if row.get("granted_at"):
            continue
        ent_id = str(row.get("id") or "")
        if keep_entitlement_id and ent_id == str(keep_entitlement_id):
            continue
        if not (_solo_buyer_identity_keys(row) & identity):
            continue
        if _clear_stale_solo_presale_hold(row, dry_run=False):
            cleared += 1
    if cleared:
        _LOG.info(
            "solo supersede holds coach=%s cleared=%s keep=%s",
            coach_id,
            cleared,
            keep_entitlement_id,
        )
    return cleared


def _fetch_solo_presale_unpaid_entitlements(
    coach_id: str, *, limit: int = 200
) -> tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
    """Reserved / uncharged solo storefront entitlements for a coach community.

    Returns ``(chargeable, stale_already_paid)``. Stale rows are holds for buyers
    who already have a granted entitlement (old launch leftovers) — never bill
    those again; clear them instead.

    Includes card-on-file holds that never got a launch subscription (webhook
    create failed) — those still have ``stripe_customer_id`` and must be billed
    by recreating the sub on charge day.
    """
    coach_ids = community_member_coach_ids(coach_id) or [coach_id]
    cap = min(max(limit * 3, limit), 1500)
    raw = _fetch_solo_presale_entitlement_rows(coach_ids, cap=cap)
    paid_keys = _solo_paid_buyer_keys(raw)

    chargeable: List[Dict[str, Any]] = []
    stale: List[Dict[str, Any]] = []
    for row in raw:
        if row.get("granted_at"):
            continue
        customer_id = stripe_billing.normalize_stripe_customer_id(
            row.get("stripe_customer_id")
        )
        sub_id = stripe_billing.normalize_stripe_subscription_id(
            row.get("stripe_subscription_id")
        )
        if not customer_id and not sub_id:
            continue
        normalized = {
            **row,
            "stripe_customer_id": customer_id,
            "stripe_subscription_id": sub_id,
        }
        if paid_keys and (_solo_buyer_identity_keys(normalized) & paid_keys):
            stale.append(normalized)
            continue
        chargeable.append(normalized)
        if len(chargeable) >= limit:
            break
    return chargeable, stale


def _solo_coach_charge_offer(coach_id: str) -> tuple[int, str, str]:
    """amount_cents, currency, product_name for catch-up solo launch charges."""
    supa = get_coaching_supabase()
    offers = _load_offers(supa, coach_id)
    onboarding = _load_coach_onboarding_row(supa, coach_id)
    brand = "Coaching"
    try:
        rows = (
            supa.table("coaching_coaches")
            .select("brand_name, name")
            .eq("id", coach_id)
            .limit(1)
            .execute()
            .data
            or []
        )
        if rows:
            brand = (
                (rows[0].get("brand_name") or rows[0].get("name") or "").strip()
                or "Coaching"
            )
    except Exception:
        _LOG.debug("solo charge offer: coach lookup failed", exc_info=True)
    amount, currency = _resolve_coaching_price(offers, onboarding)
    return amount, currency, f"Coaching with {brand}"


def _solo_presale_lead_for_coach(
    coach_id: str, lead_id: str
) -> Optional[Dict[str, Any]]:
    """Load a storefront lead that belongs to this coach's community."""
    lead_id = (lead_id or "").strip()
    if not lead_id:
        return None
    coach_ids = community_member_coach_ids(coach_id) or [coach_id]
    supa = get_coaching_supabase()
    rows = (
        supa.table("coaching_presale_leads")
        .select("id, coach_id, email, phone, stripe_customer_id, card_saved_at")
        .eq("id", lead_id)
        .in_("coach_id", coach_ids)
        .limit(1)
        .execute()
        .data
        or []
    )
    return rows[0] if rows else None


def _solo_entitlement_matches_lead(
    ent: Mapping[str, Any], lead: Mapping[str, Any]
) -> bool:
    """True when an entitlement is the charge target for a Growth lead row."""
    lead_sub = stripe_billing.normalize_stripe_subscription_id(
        lead.get("launch_subscription_id")
    )
    ent_sub = stripe_billing.normalize_stripe_subscription_id(
        ent.get("stripe_subscription_id")
    )
    if lead_sub and ent_sub and lead_sub == ent_sub:
        return True
    lead_keys = _solo_buyer_identity_keys(
        {
            "email": lead.get("email"),
            "phone": lead.get("phone"),
            "buyer_phone": lead.get("phone"),
            "stripe_customer_id": lead.get("stripe_customer_id"),
        }
    )
    return bool(lead_keys and (lead_keys & _solo_buyer_identity_keys(ent)))


def charge_solo_presale_launch_subscriptions(
    coach_id: str,
    *,
    limit: int = 200,
    dry_run: bool = False,
    lead_id: Optional[str] = None,
) -> Dict[str, Any]:
    """Bill unpaid card-reserve entitlements for a coach now.

    Ends Stripe trials when present; recreates missing/canceled/incomplete
    subscriptions and charges immediately (same catch-up model as 2:1 launch).
    ``_fulfill_subscription_payment`` activates access on success.

    When ``lead_id`` is set, only entitlements matching that storefront lead
    are charged (Growth per-row Charge).
    """
    if not stripe_billing.is_configured():
        raise ValueError("billing_unavailable")

    only_lead = (lead_id or "").strip() or None
    rows, stale_holds = _fetch_solo_presale_unpaid_entitlements(coach_id, limit=limit)
    if only_lead:
        lead = _solo_presale_lead_for_coach(coach_id, only_lead)
        if not lead:
            return {
                "dry_run": dry_run,
                "kind": "solo",
                "lead_id": only_lead,
                "card_down": 0,
                "already_paid": 0,
                "scanned": 0,
                "charged": 0,
                "reactivated": 0,
                "recreated": 0,
                "skipped": 0,
                "no_payment_method": 0,
                "card_declined": 0,
                "failed": 0,
                "errors": [f"{only_lead}: lead not found for this coach"],
                "card_links": [],
                "note": "Lead not found.",
            }
        rows = [r for r in rows if _solo_entitlement_matches_lead(r, lead)]
        stale_holds = [r for r in stale_holds if _solo_entitlement_matches_lead(r, lead)]
    # Preview must stay DB-only — Stripe retrieves for ~20 holds blow past the
    # browser's default 15s timeout and Growth never reaches the real charge.
    # Hold sub ⇒ payment_method was required at create time. Customer-only rows
    # are treated as missing a reusable card (deposit without setup_future_usage).
    if dry_run:
        with_sub = 0
        need_card = 0
        skipped = 0
        for row in rows:
            customer_id = stripe_billing.normalize_stripe_customer_id(
                row.get("stripe_customer_id")
            )
            sub_id = stripe_billing.normalize_stripe_subscription_id(
                row.get("stripe_subscription_id")
            )
            if sub_id:
                with_sub += 1
            elif customer_id:
                need_card += 1
            else:
                skipped += 1
        already_paid = len(stale_holds)
        return {
            "dry_run": True,
            "kind": "solo",
            "card_down": len(rows),
            "already_paid": already_paid,
            "scanned": len(rows) + already_paid,
            "charged": with_sub,
            "reactivated": 0,
            "recreated": 0,
            "skipped": skipped,
            "no_payment_method": need_card,
            "card_declined": 0,
            "failed": 0,
            "errors": [],
            "card_links": [],
            "note": (
                "Preview only — dry_run skips Stripe. "
                f"{with_sub} with a hold sub, {need_card} need a card re-save link"
                + (
                    f", {already_paid} already paid (old holds will be cleared)."
                    if already_paid
                    else "."
                )
            ),
        }

    # Drop leftover holds for buyers who already paid on another entitlement
    # (past launches) before billing anyone else.
    already_paid = 0
    for stale in stale_holds:
        if _clear_stale_solo_presale_hold(stale, dry_run=False):
            already_paid += 1

    amount_cents, currency, product_name = _solo_coach_charge_offer(coach_id)
    charged = 0
    reactivated = 0
    recreated = 0
    skipped = 0
    no_payment_method = 0
    card_declined = 0
    failed = 0
    errors: List[str] = []
    card_links: List[Dict[str, Any]] = []
    supa = get_coaching_supabase()
    now = datetime.now(timezone.utc).isoformat()
    handle = _solo_coach_handle(coach_id)

    for row in rows:
        ent_id = str(row["id"])
        customer_id = stripe_billing.normalize_stripe_customer_id(
            row.get("stripe_customer_id")
        )
        sub_id = stripe_billing.normalize_stripe_subscription_id(
            row.get("stripe_subscription_id")
        )
        checkout_session_id = (
            str(row.get("stripe_checkout_session_id") or "").strip() or None
        )
        sub: Optional[Mapping[str, Any]] = None

        if sub_id:
            sub = stripe_billing.retrieve_subscription(
                sub_id,
                expand=["default_payment_method"],
            )
            status = (sub or {}).get("status")

            if status == "active":
                already_paid += 1
                if not dry_run:
                    try:
                        supa.table("coaching_entitlements").update(
                            {
                                "access_active": True,
                                "status": "active",
                                "granted_at": now,
                                "revoked_at": None,
                                "updated_at": now,
                            }
                        ).eq("id", ent_id).is_("granted_at", "null").execute()
                    except Exception as exc:  # noqa: BLE001
                        errors.append(f"{ent_id}: sync paid: {exc}")
                continue

            if status == "trialing":
                if dry_run:
                    charged += 1
                    if sub and _subscription_scheduled_to_cancel(sub):
                        reactivated += 1
                    continue
                try:
                    if sub and _subscription_scheduled_to_cancel(sub):
                        stripe_billing.reactivate_subscription(sub_id)
                        reactivated += 1
                    stripe_billing.end_subscription_trial_now(sub_id)
                    charged += 1
                except Exception as exc:  # noqa: BLE001
                    card_declined, failed = _record_launch_charge_failure(
                        lead_id=ent_id,
                        errors=errors,
                        exc=exc,
                        declined=card_declined,
                        failed=failed,
                    )
                continue

        if not customer_id:
            skipped += 1
            errors.append(f"{ent_id}: no stripe customer")
            continue

        # Attach deposit PI card when possible (broken for old deposits without
        # setup_future_usage — those need a re-collect link).
        pm_id = stripe_billing.ensure_customer_default_payment_method(
            customer_id,
            subscription=sub,
            checkout_session_id=checkout_session_id,
        )
        if not pm_id:
            no_payment_method += 1
            link_row = _solo_card_repair_link_for_entitlement(
                row,
                coach_id=coach_id,
                handle=handle,
                amount_cents=amount_cents,
                currency=currency,
                product_name=product_name,
                dry_run=dry_run,
            )
            if link_row:
                card_links.append(link_row)
            errors.append(
                f"{ent_id}: no reusable card — send card link to re-save"
            )
            continue

        if (
            sub_id
            and sub
            and (sub.get("status") not in (None, "trialing", "active"))
            and not dry_run
        ):
            stripe_billing.cancel_immediate_subscription(sub_id)

        if dry_run:
            recreated += 1
            charged += 1
            continue

        try:
            metadata = {
                "coach_id": str(row.get("coach_id") or coach_id),
                "reserve": "true",
                "entitlement_id": ent_id,
                "source": "solo_launch_charge",
            }
            if row.get("email"):
                metadata["buyer_email"] = str(row["email"])
            if row.get("buyer_phone"):
                metadata["phone"] = str(row["buyer_phone"])
            new_sub_id = stripe_billing.create_presale_reserve_subscription(
                customer_id=customer_id,
                checkout_session_id=checkout_session_id or "",
                trial_end=None,
                amount_cents=amount_cents,
                currency=currency,
                billing_interval="month",
                product_name=product_name,
                metadata=metadata,
                subscription=sub,
            )
            try:
                supa.table("coaching_entitlements").update(
                    {
                        "stripe_subscription_id": new_sub_id,
                        "stripe_customer_id": customer_id,
                        "updated_at": now,
                    }
                ).eq("id", ent_id).execute()
            except Exception as exc:  # noqa: BLE001
                errors.append(f"{ent_id}: save sub {new_sub_id}: {exc}")
            recreated += 1
            charged += 1
        except Exception as exc:  # noqa: BLE001
            # Card looked present but Stripe rejected — mint re-collect link.
            message, is_decline = _charge_failure_message(exc)
            if "payment method" in message.lower() or "customer_missing" in message.lower():
                no_payment_method += 1
                link_row = _solo_card_repair_link_for_entitlement(
                    row,
                    coach_id=coach_id,
                    handle=handle,
                    amount_cents=amount_cents,
                    currency=currency,
                    product_name=product_name,
                    dry_run=False,
                )
                if link_row:
                    card_links.append(link_row)
                errors.append(f"{ent_id}: {message} — send card link")
            else:
                card_declined, failed = _record_launch_charge_failure(
                    lead_id=ent_id,
                    errors=errors,
                    exc=exc,
                    declined=card_declined,
                    failed=failed,
                )

    emails_sent = 0
    if not dry_run and card_links:
        coach_label = _solo_coach_display_name(coach_id, product_name)
        emails_sent = _email_solo_card_repair_links(
            card_links,
            coach_id=coach_id,
            handle=handle,
            coach_label=coach_label,
        )

    if not dry_run:
        _LOG.info(
            "solo presale launch charge coach=%s attempted=%s invoiced=%s "
            "recreated=%s declined=%s no_pm=%s card_links=%s emailed=%s already_paid=%s",
            coach_id,
            len(rows),
            charged,
            recreated,
            card_declined,
            no_payment_method,
            len(card_links),
            emails_sent,
            already_paid,
        )

    note = (
        "Preview only — dry_run skips Stripe writes."
        if dry_run
        else "Stripe is invoicing now — access unlocks via webhook."
    )
    if card_links:
        note = (
            f"{len(card_links)} buyer(s) need to re-save their card. "
            f"Emailed {emails_sent}. Copy links below to text the rest."
        )

    return {
        "dry_run": dry_run,
        "kind": "solo",
        "card_down": len(rows),
        "already_paid": already_paid,
        "scanned": len(rows),
        "charged": charged,
        "reactivated": reactivated,
        "recreated": recreated,
        "skipped": skipped,
        "no_payment_method": no_payment_method,
        "card_declined": card_declined,
        "failed": failed,
        "errors": errors[:20],
        "card_links": card_links[:100],
        "emails_sent": emails_sent,
        "note": note,
    }


def _resolve_lead_stripe_customer_id(
    coach_id: str, lead_id: str
) -> tuple[Optional[str], Optional[str], Optional[str]]:
    """Return ``(customer_id, lead_kind, error)`` for a Growth lead the coach can see.

    Looks up 2:1 launch leads (Jacob/Nuno only) and storefront presale leads,
    then falls back to entitlements / Stripe subscription.customer.
    """
    lead_id = (lead_id or "").strip()
    if not lead_id:
        return None, None, "Lead id required."

    from app.services import coaching_cohort

    supa = get_coaching_supabase()
    coach_full = coaching_cohort._full_coach(coach_id, {"id": coach_id})
    is_2on1 = coaching_cohort._is_jacob_nuno_coach(coach_full)

    lead: Optional[Dict[str, Any]] = None
    kind: Optional[str] = None

    if is_2on1:
        rows = (
            supa.table("coaching_2on1_presale_leads")
            .select(
                "id, email, phone, stripe_customer_id, launch_subscription_id, "
                "stripe_checkout_session_id"
            )
            .eq("id", lead_id)
            .limit(1)
            .execute()
            .data
            or []
        )
        if rows:
            lead = rows[0]
            kind = "2on1_presale"

    if lead is None:
        coach_ids = community_member_coach_ids(coach_id) or [coach_id]
        rows = (
            supa.table("coaching_presale_leads")
            .select("id, coach_id, email, phone, stripe_customer_id, card_saved_at")
            .eq("id", lead_id)
            .in_("coach_id", coach_ids)
            .limit(1)
            .execute()
            .data
            or []
        )
        if rows:
            lead = rows[0]
            kind = "presale"

    if lead is None:
        return None, None, "Lead not found."

    customer_id = stripe_billing.normalize_stripe_customer_id(
        lead.get("stripe_customer_id")
    )
    sub_id = stripe_billing.normalize_stripe_subscription_id(
        lead.get("launch_subscription_id")
    )

    if not customer_id and kind == "presale":
        # Entitlement may hold the real customer/sub after enrichment.
        try:
            coach_ids = community_member_coach_ids(coach_id) or [coach_id]
            ents = (
                supa.table("coaching_entitlements")
                .select(
                    "id, email, buyer_phone, stripe_customer_id, "
                    "stripe_subscription_id, granted_at, status"
                )
                .in_("coach_id", coach_ids)
                .in_("status", ["reserved", "active"])
                .limit(500)
                .execute()
                .data
                or []
            )
        except Exception:
            ents = []
        for ent in ents:
            if not _solo_entitlement_matches_lead(ent, lead):
                continue
            customer_id = stripe_billing.normalize_stripe_customer_id(
                ent.get("stripe_customer_id")
            )
            if not sub_id:
                sub_id = stripe_billing.normalize_stripe_subscription_id(
                    ent.get("stripe_subscription_id")
                )
            if customer_id:
                break

    if not customer_id and sub_id:
        sub = stripe_billing.retrieve_subscription(sub_id)
        customer_id = stripe_billing.normalize_stripe_customer_id(
            (sub or {}).get("customer")
        )

    return customer_id, kind, None


def fetch_lead_stripe_payment_history(
    coach_id: str, lead_id: str, *, limit: int = 100
) -> Dict[str, Any]:
    """Stripe invoices + charges for one Growth lead (coach-scoped)."""
    if not stripe_billing.is_configured():
        raise ValueError("billing_unavailable")

    customer_id, kind, err = _resolve_lead_stripe_customer_id(coach_id, lead_id)
    if err == "Lead not found.":
        raise LookupError(err)
    if err:
        raise ValueError(err)
    if not customer_id:
        return {
            "lead_id": lead_id,
            "kind": kind,
            "stripe_customer_id": None,
            "items": [],
            "note": "No Stripe customer on file for this lead.",
        }

    items = stripe_billing.list_customer_payment_history(
        customer_id, limit=limit
    )
    return {
        "lead_id": lead_id,
        "kind": kind,
        "stripe_customer_id": customer_id,
        "items": items,
        "note": None if items else "No Stripe charges found for this customer.",
    }


def _solo_coach_handle(coach_id: str) -> str:
    try:
        rows = (
            get_coaching_supabase()
            .table("coaching_coaches")
            .select("handle")
            .eq("id", coach_id)
            .limit(1)
            .execute()
            .data
            or []
        )
        return str((rows[0] or {}).get("handle") or "").strip()
    except Exception:
        return ""


def _solo_coach_display_name(coach_id: str, product_name: str) -> str:
    prefix = "Coaching with "
    if product_name.startswith(prefix) and len(product_name) > len(prefix):
        return product_name[len(prefix) :].strip()
    try:
        rows = (
            get_coaching_supabase()
            .table("coaching_coaches")
            .select("brand_name, name")
            .eq("id", coach_id)
            .limit(1)
            .execute()
            .data
            or []
        )
        if rows:
            return str(
                rows[0].get("brand_name") or rows[0].get("name") or "your coach"
            ).strip()
    except Exception:
        pass
    return "your coach"


def _lookup_presale_lead_name(
    coach_id: str, *, email: Optional[str], phone: Optional[str]
) -> Optional[str]:
    try:
        q = (
            get_coaching_supabase()
            .table("coaching_presale_leads")
            .select("name")
            .eq("coach_id", coach_id)
            .limit(1)
        )
        if email:
            rows = q.eq("email", email.strip().lower()).execute().data or []
            if rows and rows[0].get("name"):
                return str(rows[0]["name"]).strip() or None
        if phone and len(phone) >= 7:
            rows = (
                get_coaching_supabase()
                .table("coaching_presale_leads")
                .select("name")
                .eq("coach_id", coach_id)
                .eq("phone", phone)
                .limit(1)
                .execute()
                .data
                or []
            )
            if rows and rows[0].get("name"):
                return str(rows[0]["name"]).strip() or None
    except Exception:
        _LOG.debug("presale lead name lookup failed", exc_info=True)
    return None


def _email_solo_card_repair_links(
    card_links: List[Dict[str, Any]],
    *,
    coach_id: str,
    handle: str,
    coach_label: str,
) -> int:
    """Email re-save / buy links to leads who need a card (best-effort)."""
    from app.services import coaching_emails

    storefront = (
        f"{stripe_billing.public_web_url().rstrip('/')}/{(handle or 'coaching').strip()}"
    )
    sent = 0
    for link in card_links:
        email = str(link.get("email") or "").strip().lower()
        if "@" not in email:
            continue
        url = str(link.get("url") or "").strip() or storefront
        name = link.get("name") or _lookup_presale_lead_name(
            coach_id, email=email, phone=link.get("phone")
        )
        try:
            ok = coaching_emails.send_coach_presale_reserve_retry(
                buyer_email=email,
                coach_label=coach_label,
                reserve_url=url,
                name=name,
            )
        except Exception:
            _LOG.warning(
                "solo card repair email failed email=%s", email, exc_info=True
            )
            ok = False
        if ok:
            sent += 1
            link["emailed"] = True
            if name and not link.get("name"):
                link["name"] = name
    return sent


def _2on1_card_repair_link_for_lead(
    row: Mapping[str, Any],
    *,
    dry_run: bool,
) -> Optional[Dict[str, Any]]:
    """Mint a $0 setup Checkout URL so a 2:1 lead can re-save their card."""
    customer_id = stripe_billing.normalize_stripe_customer_id(
        row.get("stripe_customer_id")
    )
    lead_id = str(row.get("id") or "")
    email = (row.get("email") or "").strip() or None
    phone = (row.get("phone") or "").strip() or None
    name = (row.get("name") or "").strip() or None
    base: Dict[str, Any] = {
        "entitlement_id": lead_id,
        "email": email,
        "phone": phone,
        "name": name,
        "url": None,
    }
    if dry_run or not customer_id:
        return base

    base_url = stripe_billing.public_web_url().rstrip("/")
    return_url = f"{base_url}/coaching/jacob-and-nuno/success?repair=1"
    metadata = {
        "repair_card": "true",
        "2on1_presale": "true",
        "lead_id": lead_id,
        "phone": phone or "",
        "source": (row.get("source") or "").strip() or "jacob-and-nuno",
        "name": name or "",
        "buyer_email": email if email and "@" in email else "",
        "launch_at": TWOON1_PRESALE_LAUNCH_AT,
    }
    try:
        url = stripe_billing.create_customer_card_setup_session(
            customer_id=customer_id,
            return_url=return_url,
            metadata=metadata,
            customer_email=email,
        )
        base["url"] = url
        return base
    except Exception as exc:  # noqa: BLE001
        _LOG.warning(
            "2on1 card repair link failed lead=%s: %s", lead_id, exc, exc_info=True
        )
        return base


def fulfill_2on1_presale_card_repair(session: Mapping[str, Any]) -> None:
    """After a 2:1 repair setup Checkout, attach card and charge immediately."""
    metadata = session.get("metadata") or {}
    if str(metadata.get("repair_card")) != "true":
        return
    if str(metadata.get("2on1_presale")) != "true":
        return

    lead_id = (metadata.get("lead_id") or "").strip()
    customer_id = stripe_billing.normalize_stripe_customer_id(session.get("customer"))
    phone = (metadata.get("phone") or "").strip()
    session_id = str(session.get("id") or "")
    if not customer_id:
        _LOG.warning(
            "2on1 card repair missing customer session=%s", session_id
        )
        return

    pm_id = stripe_billing.ensure_customer_default_payment_method(
        customer_id,
        checkout_session_id=session_id,
    )
    if not pm_id:
        _LOG.error(
            "2on1 card repair still has no PM lead=%s session=%s",
            lead_id,
            session_id,
        )
        return

    supa = get_coaching_supabase()
    lead_row: Dict[str, Any] = {
        "id": lead_id,
        "phone": phone,
        "email": metadata.get("buyer_email") or metadata.get("email"),
        "name": metadata.get("name"),
        "source": metadata.get("source") or "jacob-and-nuno",
        "stripe_customer_id": customer_id,
    }
    if lead_id:
        try:
            rows = (
                supa.table("coaching_2on1_presale_leads")
                .select(
                    "id, phone, email, name, source, stripe_customer_id, "
                    "launch_subscription_id"
                )
                .eq("id", lead_id)
                .limit(1)
                .execute()
                .data
                or []
            )
            if rows:
                lead_row = {**rows[0], **lead_row}
        except Exception:
            _LOG.warning(
                "2on1 card repair lead lookup failed lead=%s", lead_id, exc_info=True
            )

    # Cancel a stale past_due/incomplete hold before recreating.
    old_sub = stripe_billing.normalize_stripe_subscription_id(
        lead_row.get("launch_subscription_id")
    )
    if old_sub:
        stripe_billing.cancel_immediate_subscription(old_sub)

    sub_meta = _2on1_presale_subscription_metadata(lead_row)
    sub_meta["source"] = "2on1_card_repair_charge"
    try:
        new_sub_id = stripe_billing.create_2on1_presale_subscription(
            customer_id=customer_id,
            phone=sub_meta.get("phone") or phone,
            trial_end=None,
            metadata=sub_meta,
            payment_method_id=pm_id,
            checkout_session_id=session_id,
        )
    except Exception:
        _LOG.exception(
            "2on1 card repair charge failed lead=%s customer=%s",
            lead_id,
            customer_id,
        )
        return

    now = datetime.now(timezone.utc).isoformat()
    patch: Dict[str, Any] = {
        "stripe_customer_id": customer_id,
        "launch_subscription_id": new_sub_id,
        "card_saved_at": now,
        "stripe_checkout_session_id": session_id,
    }
    try:
        if lead_id:
            supa.table("coaching_2on1_presale_leads").update(patch).eq(
                "id", lead_id
            ).execute()
        elif phone:
            supa.table("coaching_2on1_presale_leads").update(patch).eq(
                "phone", phone
            ).execute()
    except Exception:
        _LOG.exception(
            "2on1 card repair lead update failed lead=%s sub=%s",
            lead_id,
            new_sub_id,
        )

    # If Stripe already collected the first invoice, stamp paid immediately.
    new_sub = stripe_billing.retrieve_subscription(new_sub_id)
    if stripe_billing.subscription_launch_charge_succeeded(new_sub):
        try:
            from app.services import coaching_2on1_launch as launch

            launch.record_launch_paid(
                phone=phone or (lead_row.get("phone") or ""),
                subscription_id=new_sub_id,
                email=(lead_row.get("email") or "").strip().lower() or None,
            )
        except Exception:
            _LOG.warning(
                "2on1 card repair paid stamp failed lead=%s sub=%s",
                lead_id,
                new_sub_id,
                exc_info=True,
            )


def _solo_card_repair_link_for_entitlement(
    row: Mapping[str, Any],
    *,
    coach_id: str,
    handle: str,
    amount_cents: int,
    currency: str,
    product_name: str,
    dry_run: bool,
) -> Optional[Dict[str, Any]]:
    """Mint a $0 setup Checkout URL so the buyer can re-save a reusable card."""
    customer_id = stripe_billing.normalize_stripe_customer_id(
        row.get("stripe_customer_id")
    )
    ent_id = str(row.get("id") or "")
    email = (row.get("email") or "").strip() or None
    phone = (row.get("buyer_phone") or "").strip() or None
    base = {
        "entitlement_id": ent_id,
        "email": email,
        "phone": phone,
        "name": None,
        "url": None,
    }
    if dry_run or not customer_id:
        return base

    base_url = stripe_billing.public_web_url().rstrip("/")
    path_handle = handle or "coaching"
    return_url = f"{base_url}/{path_handle}/success?repair=1"
    metadata = {
        "repair_card": "true",
        "reserve": "true",
        "coach_id": str(row.get("coach_id") or coach_id),
        "entitlement_id": ent_id,
        "reserve_amount_cents": str(int(amount_cents)),
        "reserve_currency": currency,
        "reserve_interval": "month",
        "reserve_product_name": product_name,
        "source": "solo_card_repair",
    }
    if email:
        metadata["buyer_email"] = email
    if phone:
        metadata["phone"] = phone
    try:
        url = stripe_billing.create_customer_card_setup_session(
            customer_id=customer_id,
            return_url=return_url,
            metadata=metadata,
            customer_email=email,
        )
        base["url"] = url
        return base
    except Exception as exc:  # noqa: BLE001
        _LOG.warning(
            "solo card repair link failed ent=%s: %s", ent_id, exc, exc_info=True
        )
        return base


def fulfill_solo_presale_card_repair(session: Mapping[str, Any]) -> None:
    """After a repair setup Checkout, attach card and charge the launch sub now."""
    metadata = session.get("metadata") or {}
    if str(metadata.get("repair_card")) != "true":
        return
    ent_id = (metadata.get("entitlement_id") or "").strip()
    coach_id = (metadata.get("coach_id") or "").strip()
    customer_id = stripe_billing.normalize_stripe_customer_id(session.get("customer"))
    if not ent_id or not customer_id:
        _LOG.warning(
            "solo card repair missing entitlement/customer session=%s",
            session.get("id"),
        )
        return

    session_id = str(session.get("id") or "")
    pm_id = stripe_billing.ensure_customer_default_payment_method(
        customer_id,
        checkout_session_id=session_id,
    )
    if not pm_id:
        _LOG.error(
            "solo card repair still has no PM ent=%s session=%s",
            ent_id,
            session_id,
        )
        return

    amount_raw = metadata.get("reserve_amount_cents")
    try:
        amount_cents = int(amount_raw) if amount_raw else 0
    except (TypeError, ValueError):
        amount_cents = 0
    if amount_cents <= 0:
        amount_cents, currency, product_name = _solo_coach_charge_offer(coach_id)
    else:
        currency = str(metadata.get("reserve_currency") or "usd")
        product_name = str(metadata.get("reserve_product_name") or "Coaching")

    try:
        new_sub_id = stripe_billing.create_presale_reserve_subscription(
            customer_id=customer_id,
            checkout_session_id=session_id,
            trial_end=None,
            amount_cents=amount_cents,
            currency=currency,
            billing_interval=str(metadata.get("reserve_interval") or "month"),
            product_name=product_name,
            metadata={
                **{str(k): str(v) for k, v in metadata.items() if v is not None},
                "reserve": "true",
                "source": "solo_card_repair_charge",
            },
        )
    except Exception:
        _LOG.exception(
            "solo card repair charge failed ent=%s session=%s", ent_id, session_id
        )
        return

    now = datetime.now(timezone.utc).isoformat()
    try:
        get_coaching_supabase().table("coaching_entitlements").update(
            {
                "stripe_subscription_id": new_sub_id,
                "stripe_customer_id": customer_id,
                "updated_at": now,
            }
        ).eq("id", ent_id).execute()
    except Exception:
        _LOG.exception("solo card repair entitlement update failed ent=%s", ent_id)
    _LOG.info(
        "solo card repair charged ent=%s sub=%s customer=%s",
        ent_id,
        new_sub_id,
        customer_id,
    )


def backfill_2on1_presale_billing_subscriptions(
    *, limit: int = 200, dry_run: bool = False
) -> Dict[str, Any]:
    """Create (or reactivate) trialing subs for card-down leads missing billing.

    Older presale checkouts cancelled the hold subscription at card save. This
    backfill schedules $100/mo billing on launch for those leads.

    ``dry_run=True`` is DB-only (no Stripe calls) so nginx doesn't 502 on preview.
    """
    from app.services import stripe_billing

    if not stripe_billing.is_configured():
        raise ValueError("billing_unavailable")

    rows = _fetch_2on1_presale_billing_candidates(limit=limit)

    trial_end = _2on1_presale_trial_end()

    if dry_run:
        created = 0
        reactivate_candidates = 0
        skipped = 0
        for row in rows:
            if not _lead_stripe_customer_id(row):
                skipped += 1
                continue
            sub_id = stripe_billing.normalize_stripe_subscription_id(
                row.get("launch_subscription_id")
            )
            if sub_id:
                reactivate_candidates += 1
            else:
                created += 1
        return {
            "dry_run": True,
            "trial_end": trial_end,
            "launch_at": TWOON1_PRESALE_LAUNCH_AT,
            "scanned": len(rows),
            "created": created,
            "reactivated": reactivate_candidates,
            "skipped": skipped,
            "failed": 0,
            "errors": [],
            "note": (
                "Preview only — dry_run skips Stripe. Set dry_run=false to queue "
                "the real backfill (runs in the background)."
            ),
        }

    created = 0
    reactivated = 0
    skipped = 0
    failed = 0
    errors: List[str] = []
    supa = get_coaching_supabase()

    for row in rows:
        lead_id = str(row["id"])
        customer_id = _maybe_repair_lead_stripe_customer_id(supa, lead_id, row)
        if not customer_id:
            skipped += 1
            continue

        sub_id = stripe_billing.normalize_stripe_subscription_id(
            row.get("launch_subscription_id")
        )
        checkout_session_id = (row.get("stripe_checkout_session_id") or "").strip() or None
        sub = None
        if sub_id:
            sub = stripe_billing.retrieve_subscription(
                sub_id,
                expand=["default_payment_method"],
            )
            status = (sub or {}).get("status")
            if status == "trialing":
                if sub and _subscription_scheduled_to_cancel(sub):
                    try:
                        stripe_billing.reactivate_subscription(sub_id)
                        reactivated += 1
                    except Exception as exc:  # noqa: BLE001
                        failed += 1
                        errors.append(f"{lead_id}: reactivate {sub_id}: {exc}")
                    continue
                skipped += 1
                continue
            if status == "active":
                skipped += 1
                continue

        pm_id = stripe_billing.resolve_customer_payment_method(
            customer_id,
            subscription=sub,
            checkout_session_id=checkout_session_id,
        )
        if not pm_id:
            failed += 1
            errors.append(f"{lead_id}: no payment method on file in Stripe")
            continue

        if sub_id and sub and (sub.get("status") not in (None, "trialing", "active")):
            stripe_billing.cancel_immediate_subscription(sub_id)

        try:
            metadata = _2on1_presale_subscription_metadata(row)
            new_sub_id = stripe_billing.create_2on1_presale_subscription(
                customer_id=customer_id,
                phone=metadata["phone"],
                trial_end=trial_end,
                metadata=metadata,
                payment_method_id=pm_id,
                subscription=sub,
                checkout_session_id=checkout_session_id,
            )
            supa.table("coaching_2on1_presale_leads").update(
                {"launch_subscription_id": new_sub_id}
            ).eq("id", lead_id).execute()
            created += 1
        except Exception as exc:  # noqa: BLE001
            failed += 1
            errors.append(f"{lead_id}: create sub: {exc}")
            _LOG.warning(
                "2on1 presale billing backfill failed lead=%s", lead_id, exc_info=True
            )

    return {
        "dry_run": dry_run,
        "trial_end": trial_end,
        "launch_at": TWOON1_PRESALE_LAUNCH_AT,
        "scanned": len(rows),
        "created": created,
        "reactivated": reactivated,
        "skipped": skipped,
        "failed": failed,
        "errors": errors[:20],
    }


def backfill_2on1_presale_confirmation_emails(*, limit: int = 200) -> Dict[str, int]:
    """Resend confirmation emails for card-saved leads that never got one."""
    return _run_2on1_presale_confirmation_emails(limit=limit, dry_run=False)


def preview_2on1_presale_confirmation_emails(*, limit: int = 500) -> Dict[str, int]:
    """Count card-saved leads with email who never got the confirmation message."""
    return _run_2on1_presale_confirmation_emails(limit=limit, dry_run=True)


def _run_2on1_presale_confirmation_emails(
    *, limit: int, dry_run: bool
) -> Dict[str, int]:
    supa = get_coaching_supabase()
    base = (
        supa.table("coaching_2on1_presale_leads")
        .select("phone, email, name")
        .is_("email_confirmation_sent_at", "null")
        .not_.is_("email", "null")
    )
    try:
        rows = (
            base.not_.is_("card_saved_at", "null")
            .limit(limit)
            .execute()
            .data
            or []
        )
    except Exception:
        rows = base.limit(limit).execute().data or []

    rows = [r for r in rows if "@" in str(r.get("email") or "")]
    if dry_run:
        return {"candidates": len(rows), "sent": 0, "skipped": 0}

    sent = 0
    skipped = 0
    for row in rows:
        if _maybe_send_2on1_presale_confirmation_email(
            phone=row["phone"],
            email=row.get("email"),
            name=row.get("name"),
        ):
            sent += 1
        else:
            skipped += 1
    return {"candidates": len(rows), "sent": sent, "skipped": skipped}


def send_2on1_presale_confirmation_sms(*, phone: str, name: Optional[str] = None) -> bool:
    """Best-effort instant confirmation SMS for a new 2:1 presale signup.

    Prefer email (`coaching_emails.send_2on1_presale_confirmation`) — SMS is
    optional when Twilio is configured. Never raises.
    """
    from app.services import twilio_sms

    to = (phone or "").strip()
    if len(to) < 7:
        return False
    if not twilio_sms.sms_configured():
        _LOG.info("2on1-confirm: twilio not configured; skipping confirmation SMS")
        return False

    first = (name or "").strip().split(" ")[0].lower() if name else ""
    greeting = f"yo {first} you're" if first else "yo you're"
    body = (
        f"{greeting} in for 2:1 with jacob & nuno — card's on file, $0 today. "
        "we'll text you when doors open for founding access. reply STOP to opt out."
    )
    try:
        twilio_sms.send_sms(to=to, body=body)
        return True
    except Exception:  # noqa: BLE001 — confirmation is best-effort
        _LOG.warning("2on1-confirm: confirmation SMS failed", exc_info=True)
        return False


def _resolve_coaching_price(
    offers: list[Dict[str, Any]], onboarding: Mapping[str, Any]
) -> tuple[int, str]:
    """Flat coaching price: cheapest published offer, else onboarding draft price,
    else the platform default. Lets a coach sell coaching with no offer catalog."""
    priced = [o for o in offers if (o.get("amount_cents") or 0) > 0]
    if priced:
        cheapest = min(priced, key=lambda o: o["amount_cents"])
        return int(cheapest["amount_cents"]), str(cheapest.get("currency") or "usd").lower()

    drafts: list[Dict[str, Any]] = []
    if isinstance(onboarding.get("offers"), list):
        drafts.extend([d for d in onboarding["offers"] if isinstance(d, dict)])
    if isinstance(onboarding.get("coach_offer"), dict):
        drafts.append(onboarding["coach_offer"])
    for d in drafts:
        cents = d.get("price_cents") or d.get("offer_price_cents")
        if cents and int(cents) > 0:
            return int(cents), str(d.get("currency") or "usd").lower()

    return (
        stripe_billing.default_coaching_price_cents(),
        stripe_billing.default_coaching_currency(),
    )


def _load_offers(supa, coach_id: str) -> list[Dict[str, Any]]:
    """Billable, active offers for a coach (the CTAs that go to checkout)."""
    try:
        rows = (
            supa.table("coaching_offers")
            .select(
                "id, slug, name, description, offer_type, amount_cents, currency, "
                "billing_interval, installment_count, requires_application, capacity, "
                "stripe_price_id, sort_order, metadata"
            )
            .eq("coach_id", coach_id)
            .eq("active", True)
            .order("sort_order", desc=False)
            .execute()
            .data
            or []
        )
    except Exception:
        return []
    # Surface offers that can be transacted (have a price), or that gate on an
    # application (no upfront price needed to apply).
    from app.services.coaching_publish import sanitize_offer_display_name

    out: list[Dict[str, Any]] = []
    for r in rows:
        if (r.get("amount_cents") or 0) <= 0 and r.get("offer_type") != "application":
            continue
        meta = r.get("metadata") if isinstance(r.get("metadata"), dict) else {}
        try:
            count = int((meta or {}).get("billing_interval_count") or 1)
        except (TypeError, ValueError):
            count = 1
        r = {
            **r,
            "name": sanitize_offer_display_name(str(r.get("name") or "")),
            "billing_interval_count": max(1, min(count, 36)),
        }
        out.append(r)
    return out


def _first_nonempty(*vals: Any) -> Any:
    for v in vals:
        if isinstance(v, str):
            if v.strip():
                return v.strip()
        elif isinstance(v, (list, tuple)):
            if v:
                return list(v)
        elif v not in (None, ""):
            return v
    return None


def _resolve_vsl_video_url(
    coach: Mapping[str, Any], pub: Mapping[str, Any]
) -> Any:
    """Profile jsonb URL, or recover from coach-vsl storage if a Save wiped it."""
    stored = _first_nonempty(pub.get("vsl_video_url"))
    if stored:
        return stored
    coach_id = str(coach.get("id") or "").strip()
    if not coach_id:
        return None
    try:
        from app.services import supabase_db

        recovered = supabase_db.resolve_coach_vsl_public_url(coach_id, None)
    except Exception:
        _LOG.warning("vsl recover failed coach=%s", coach_id, exc_info=True)
        return None
    if not recovered:
        return None
    # Best-effort backfill so the next read skips storage probing.
    try:
        from app.services.coaching_db import get_coaching_supabase

        supa = get_coaching_supabase()
        existing = (
            supa.table("coaching_coach_onboarding")
            .select("coach_public_profile")
            .eq("coach_id", coach_id)
            .limit(1)
            .execute()
        )
        prev: Dict[str, Any] = {}
        if existing.data and isinstance(existing.data[0].get("coach_public_profile"), dict):
            prev = dict(existing.data[0]["coach_public_profile"])
        if not (isinstance(prev.get("vsl_video_url"), str) and prev["vsl_video_url"].strip()):
            prev["vsl_video_url"] = recovered
            from datetime import datetime, timezone

            supa.table("coaching_coach_onboarding").upsert(
                {
                    "coach_id": coach_id,
                    "coach_public_profile": prev,
                    "updated_at": datetime.now(timezone.utc).isoformat(),
                },
                on_conflict="coach_id",
            ).execute()
    except Exception:
        _LOG.warning("vsl backfill failed coach=%s", coach_id, exc_info=True)
    return recovered


def _build_public_profile(
    coach: Mapping[str, Any], onboarding: Mapping[str, Any]
) -> Dict[str, Any]:
    """Merge the onboarding public-profile jsonb with the coach row + top-level
    onboarding fields so EVERY field a coach entered surfaces on the sales page.
    The jsonb wins; the coach columns / top-level onboarding fields backfill.
    """
    pub = onboarding.get("coach_public_profile")
    pub = dict(pub) if isinstance(pub, dict) else {}

    social = pub.get("social_links")
    social = dict(social) if isinstance(social, dict) else {}
    social = {
        "instagram_url": _first_nonempty(social.get("instagram_url"), coach.get("instagram_url")),
        "tiktok_url": _first_nonempty(social.get("tiktok_url"), coach.get("tiktok_url")),
        "youtube_url": _first_nonempty(social.get("youtube_url"), coach.get("youtube_url")),
        "website_url": _first_nonempty(social.get("website_url"), coach.get("website_url")),
    }
    social = {k: v for k, v in social.items() if v}

    profile: Dict[str, Any] = {
        "display_name": _first_nonempty(pub.get("display_name"), coach.get("name")),
        "brand_name": _first_nonempty(pub.get("brand_name"), coach.get("brand_name")),
        # The dashboard avatar uploader writes to coaches.photo_url, while the
        # onboarding editor writes the jsonb profile_photo_url. Honor either so an
        # uploaded pic always shows on the public page (jsonb wins when both set).
        "profile_photo_url": _first_nonempty(
            pub.get("profile_photo_url"), coach.get("photo_url")
        ),
        "bio": _first_nonempty(pub.get("bio"), coach.get("bio")),
        "one_line_promise": _first_nonempty(
            pub.get("one_line_promise"), onboarding.get("one_line_promise"), coach.get("pitch")
        ),
        "primary_result": _first_nonempty(pub.get("primary_result"), onboarding.get("primary_result")),
        "ideal_client": _first_nonempty(pub.get("ideal_client"), onboarding.get("ideal_client")),
        "ideal_client_traits": _first_nonempty(pub.get("ideal_client_traits")) or [],
        "client_requirements": _first_nonempty(
            pub.get("client_requirements"), onboarding.get("client_requirements")
        ),
        "proof_line": _first_nonempty(pub.get("proof_line"), coach.get("proof_line")),
        "years_training": _first_nonempty(pub.get("years_training"), coach.get("years_training")),
        "years_coaching": _first_nonempty(pub.get("years_coaching"), coach.get("years_coaching")),
        "clients_helped": _first_nonempty(pub.get("clients_helped"), coach.get("clients_helped")),
        "certifications": _first_nonempty(pub.get("certifications")) or [],
        "training_specialties": _first_nonempty(
            pub.get("training_specialties"), onboarding.get("training_specialties")
        ) or [],
        "best_for": _first_nonempty(pub.get("best_for"), onboarding.get("best_for")) or [],
        "testimonials": _first_nonempty(pub.get("testimonials"), onboarding.get("testimonials")) or [],
        "transformation_images": _first_nonempty(pub.get("transformation_images")) or [],
        "vsl_video_url": _resolve_vsl_video_url(coach, pub),
        "social_links": social,
    }
    landing_copy = pub.get("landing_copy")
    if isinstance(landing_copy, dict) and landing_copy:
        profile["landing_copy"] = landing_copy
    show_not_best = pub.get("show_not_best_for_publicly")
    if show_not_best is not None:
        profile["show_not_best_for_publicly"] = bool(show_not_best)
    return {k: v for k, v in profile.items() if v not in (None, "", [], {})}


def get_legal_doc(slug: str) -> Optional[Dict[str, Any]]:
    """One current legal document WITH body (the in-app viewer)."""
    supa = get_coaching_supabase()
    res = (
        supa.table("coaching_legal_documents")
        .select("slug, title, version, effective_date, body")
        .eq("slug", slug)
        .eq("is_current", True)
        .limit(1)
        .execute()
    )
    return _first_row(res)


def list_legal_docs() -> Dict[str, Any]:
    """Current legal docs (metadata only) + which slugs are required where."""
    supa = get_coaching_supabase()
    res = (
        supa.table("coaching_legal_documents")
        .select(
            "slug, title, version, effective_date, required_at_signup, "
            "required_at_intake, sort_order"
        )
        .eq("is_current", True)
        .order("sort_order", desc=False)
        .execute()
    )
    docs = res.data or []
    return {
        "docs": docs,
        "required_at_signup": [
            {"slug": d["slug"], "version": d["version"]}
            for d in docs
            if d.get("required_at_signup")
        ],
        "required_at_intake": [
            {"slug": d["slug"], "version": d["version"]}
            for d in docs
            if d.get("required_at_intake")
        ],
    }


# ─── Coach self-signup (claim username → start onboarding) ───────────────────

# Handles we never let a coach claim (collide with routes / the legacy seed).
_RESERVED_HANDLES = {
    "coach", "admin", "api", "app", "fitfo", "support", "help", "login",
    "signup", "join", "dashboard", "settings", "billing", "checkout",
    "success", "demo", "me", "new", "about", "pricing", "terms", "privacy",
}


def normalize_handle(raw: str) -> str:
    """Lowercase, strip a leading @, collapse spaces to dashes; storefront-safe."""
    h = (raw or "").strip().lower().lstrip("@")
    h = re.sub(r"\s+", "-", h)
    h = re.sub(r"[^a-z0-9_-]", "", h)
    return h


def handle_availability(raw: str) -> Dict[str, Any]:
    """Whether a username can be claimed, plus the normalized form + a reason."""
    handle = normalize_handle(raw)
    if len(handle) < 3:
        return {"handle": handle, "available": False, "reason": "too_short"}
    if len(handle) > 40:
        return {"handle": handle, "available": False, "reason": "too_long"}
    if not _HANDLE_RE.match(handle):
        return {"handle": handle, "available": False, "reason": "invalid"}
    if handle in _RESERVED_HANDLES:
        return {"handle": handle, "available": False, "reason": "reserved"}
    try:
        existing = (
            get_coaching_supabase()
            .table("coaching_coaches")
            .select("id")
            .eq("handle", handle)
            .limit(1)
            .execute()
            .data
            or []
        )
    except Exception:
        # On a read failure, don't claim availability we can't prove.
        return {"handle": handle, "available": False, "reason": "unavailable"}
    return {"handle": handle, "available": not existing, "reason": None if not existing else "taken"}


# Launch gate: only people with the shared admin access code can create a coach
# account. Set COACH_SIGNUP_ACCESS_CODE in the API env; this fallback keeps the
# gate on even if the env is missing (so randoms can never slip through).
_DEFAULT_COACH_SIGNUP_CODE = "fitfo-coach-launch"


def coach_signup_code() -> str:
    """The admin access code required to create a coach account."""
    return (os.environ.get("COACH_SIGNUP_ACCESS_CODE") or _DEFAULT_COACH_SIGNUP_CODE).strip()


def verify_coach_signup_code(code: Optional[str]) -> bool:
    """Constant-time check of a provided code against the configured one."""
    provided = (code or "").strip()
    if not provided:
        return False
    return hmac.compare_digest(provided, coach_signup_code())


def create_coach_signup(raw_handle: str, *, access_code: Optional[str] = None) -> Dict[str, Any]:
    """Claim a username and create a brand-new coach shell (no email/password yet).

    Gated by the shared admin access code (``access_code``) so only we can create
    coaches for now. Returns ``{"coach": {...}, "handle": ...}``. Email + password
    are collected at the end of onboarding (PATCH /coaching/me +
    POST /coaching/me/password). A placeholder email keeps the NOT NULL/unique
    constraint happy until then.
    """
    if not verify_coach_signup_code(access_code):
        raise ValueError("unauthorized")

    avail = handle_availability(raw_handle)
    if not avail["available"]:
        raise ValueError(avail["reason"] or "unavailable")
    handle = avail["handle"]

    payload: Dict[str, Any] = {
        "handle": handle,
        "name": handle,
        "email": f"pending+{handle}@signup.fitfo.app",
        "active": True,
    }
    try:
        res = (
            get_coaching_supabase()
            .table("coaching_coaches")
            .insert(payload)
            .execute()
        )
    except Exception as exc:
        # Most likely a race on the unique handle/email.
        raise ValueError("taken") from exc
    row = _first_row(res)
    if not row:
        raise ValueError("create_failed")
    return {
        "coach": {
            "id": row.get("id"),
            "handle": row.get("handle"),
            "name": row.get("name"),
            "email": None,
            "brand_name": row.get("brand_name"),
        },
        "handle": handle,
    }


def lookup_fitfo_account(username: str) -> Dict[str, Any]:
    """Confirm a FitFo @username exists (used by the web checkout's
    "I already have an account" path). Returns just enough to reassure the
    buyer — never the profile id — so the lookup can't be used to harvest data.
    """
    clean = (username or "").strip().lstrip("@").lower()
    if len(clean) < 3:
        return {"found": False}
    try:
        from app.services.supabase_db import get_profile_by_username

        prof = get_profile_by_username(clean)
    except Exception:
        prof = None
    if not prof:
        return {"found": False}
    full_name = (prof.get("full_name") or "").strip()
    first_name = full_name.split()[0] if full_name else None
    return {
        "found": True,
        "username": prof.get("username") or clean,
        "name": first_name,
        "avatar_url": prof.get("avatar_url"),
    }
