"""Per-coach presale access codes — manual SMS outreach + in-app redemption.

Unlike Jacob & Nuno 2:1 launch codes (``JN-XXXXXX`` on
``coaching_2on1_presale_leads``), these codes live on ``coaching_presale_leads``
and unlock a single coach's default community when redeemed from the mobile app.
Admin-issued codes do not require payment before redemption.
"""

from __future__ import annotations

import logging
import secrets
from datetime import datetime, timezone
from typing import Any, Dict, Mapping, Optional

from app.services.coaching_2on1_inbound import phone_candidates, phones_equivalent
from app.services.coaching_db import fetch_all_rows, get_coaching_supabase

_LOG = logging.getLogger(__name__)

_TABLE = "coaching_presale_leads"
_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
_CODE_BODY_LEN = 6

# Explicit coach handle → access-code prefix. Add new coaches here as they launch.
# Handles must match coaching_coaches.handle (Jesse's row is "jesse").
COACH_ACCESS_PREFIX_BY_HANDLE: dict[str, str] = {
    "jesse": "JW",
    "jesse_wilson7": "JW",
}

_KNOWN_PREFIXES = frozenset(COACH_ACCESS_PREFIX_BY_HANDLE.values())


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _gen_access_code(prefix: str) -> str:
    body = "".join(secrets.choice(_CODE_ALPHABET) for _ in range(_CODE_BODY_LEN))
    return f"{prefix}-{body}"


def _coach_row(coach_id: str) -> Optional[Dict[str, Any]]:
    cid = (coach_id or "").strip()
    if not cid:
        return None
    try:
        rows = (
            get_coaching_supabase()
            .table("coaching_coaches")
            .select(
                "id, name, brand_name, handle, email, photo_url, bio, launch_at, presale_enabled"
            )
            .eq("id", cid)
            .limit(1)
            .execute()
            .data
            or []
        )
        return rows[0] if rows else None
    except Exception:
        _LOG.warning("presale_access: coach lookup failed coach=%s", coach_id, exc_info=True)
        return None


def _parse_launch_at(raw: Any) -> Optional[datetime]:
    if not raw:
        return None
    try:
        return datetime.fromisoformat(str(raw).replace("Z", "+00:00"))
    except ValueError:
        return None


def coach_launch_still_pending(coach: Mapping[str, Any], *, now: Optional[datetime] = None) -> bool:
    """True when the coach has a future launch date (presale window still open)."""
    launch = _parse_launch_at(coach.get("launch_at"))
    if not launch:
        return False
    now = now or datetime.now(timezone.utc)
    if launch.tzinfo is None:
        launch = launch.replace(tzinfo=timezone.utc)
    return launch > now


def lead_is_card_reserved(lead: Mapping[str, Any]) -> bool:
    return bool((lead.get("card_saved_at") or "").strip())


def should_grant_presale_preview(
    lead: Mapping[str, Any],
    coach: Mapping[str, Any],
    *,
    now: Optional[datetime] = None,
) -> bool:
    """Card-on-file presale leads join early — full coaching unlocks at launch."""
    return lead_is_card_reserved(lead) and coach_launch_still_pending(coach, now=now)


def prefix_for_coach(coach: Mapping[str, Any]) -> str:
    """Return the access-code prefix for a coach (e.g. JW for Jesse Wilson)."""
    handle = (coach.get("handle") or "").strip().lower()
    if handle in COACH_ACCESS_PREFIX_BY_HANDLE:
        return COACH_ACCESS_PREFIX_BY_HANDLE[handle]
    cleaned = "".join(c for c in handle if c.isalnum())[:2].upper()
    return cleaned or "FX"


def prefix_for_coach_id(coach_id: str) -> str:
    coach = _coach_row(coach_id)
    if not coach:
        return "FX"
    return prefix_for_coach(coach)


def is_presale_access_code(code: str) -> bool:
    """True when ``code`` looks like a coach presale code (not JN-)."""
    canonical = canonical_presale_code(code)
    if not canonical or "-" not in canonical:
        return False
    prefix = canonical.split("-", 1)[0]
    return prefix in _KNOWN_PREFIXES


def canonical_presale_code(raw: str) -> str:
    """Rebuild ``PREFIX-XXXXXX`` from any user-typed variant."""
    compact = "".join(ch for ch in (raw or "").upper() if ch.isalnum())
    if not compact:
        return ""
    for prefix in sorted(_KNOWN_PREFIXES, key=len, reverse=True):
        if compact.startswith(prefix) and len(compact) == len(prefix) + _CODE_BODY_LEN:
            return f"{prefix}-{compact[len(prefix):]}"
    return compact


def _profile_still_claimed(profile_id: str) -> bool:
    pid = str(profile_id or "").strip()
    if not pid:
        return False
    try:
        from app.services.coaching_client import _profile_exists

        return _profile_exists(pid)
    except Exception:
        return False


def _coach_public(coach_id: Optional[str]) -> Optional[Dict[str, Any]]:
    if not coach_id:
        return None
    coach = _coach_row(str(coach_id))
    if not coach:
        return None
    return {
        "id": coach.get("id"),
        "name": coach.get("name"),
        "handle": coach.get("handle"),
        "brand_name": coach.get("brand_name"),
        "photo_url": coach.get("photo_url"),
        "bio": coach.get("bio"),
    }


def _community_display_name(coach: Mapping[str, Any]) -> str:
    return (
        (coach.get("brand_name") or "").strip()
        or (coach.get("name") or "").strip()
        or "Coaching"
    )


def issue_access_code(lead: Mapping[str, Any], *, force_new: bool = False) -> Optional[str]:
    """Mint or return the lead's community access code."""
    existing = (lead.get("community_access_code") or "").strip()
    if existing and not force_new:
        return existing
    lead_id = lead.get("id")
    coach_id = lead.get("coach_id")
    if not lead_id or not coach_id:
        return None

    coach = _coach_row(str(coach_id))
    if not coach:
        _LOG.warning("presale_access: no coach for lead=%s coach=%s", lead_id, coach_id)
        return None
    prefix = prefix_for_coach(coach)

    supa = get_coaching_supabase()
    for _ in range(5):
        code = _gen_access_code(prefix)
        patch: Dict[str, Any] = {"community_access_code": code, "code_issued_at": _now()}
        if force_new:
            patch["code_redeemed_at"] = None
            patch["redeemed_profile_id"] = None
        try:
            supa.table(_TABLE).update(patch).eq("id", lead_id).execute()
            _LOG.info(
                "presale_access: code issued lead=%s coach=%s code=%s force_new=%s",
                lead_id,
                coach_id,
                code,
                force_new,
            )
            return code
        except Exception:
            try:
                fallback = {"community_access_code": code}
                if force_new:
                    fallback["code_redeemed_at"] = None
                    fallback["redeemed_profile_id"] = None
                supa.table(_TABLE).update(fallback).eq("id", lead_id).execute()
                return code
            except Exception:
                _LOG.warning("presale_access: code collision, retrying", exc_info=True)
    return None


def query_presale_leads_by_phone(
    phone: str,
    select: str,
    *,
    coach_id: str | None = None,
    limit: int | None = 1,
) -> list[Dict[str, Any]]:
    """Match coach presale leads by phone (10-digit vs +1, etc.)."""
    phone = (phone or "").strip()
    if not phone:
        return []

    candidates = phone_candidates(phone)
    supa = get_coaching_supabase()

    if candidates:
        try:
            q = (
                supa.table(_TABLE)
                .select(select)
                .in_("phone", candidates)
                .order("created_at", desc=True)
            )
            if coach_id:
                q = q.eq("coach_id", coach_id)
            if limit is not None:
                q = q.limit(limit if not coach_id else max(limit, 20))
            rows = q.execute().data or []
            if rows:
                if limit is not None and coach_id:
                    rows = rows[:limit]
                return rows
        except Exception:
            _LOG.warning(
                "presale_access: lead lookup by candidates failed phone=%s",
                phone,
                exc_info=True,
            )

    try:
        all_rows = fetch_all_rows(
            lambda: supa.table(_TABLE).select(select).order("created_at", desc=True)
        )
    except Exception:
        _LOG.warning("presale_access: lead lookup fallback failed", exc_info=True)
        return []

    matched = [
        row
        for row in all_rows
        if phones_equivalent(phone, str(row.get("phone") or ""))
        and (not coach_id or str(row.get("coach_id") or "") == str(coach_id))
    ]
    if limit is not None:
        return matched[:limit]
    return matched


def _select_lead_by_id(lead_id: str) -> Optional[Dict[str, Any]]:
    supa = get_coaching_supabase()
    for cols in (
        "id, coach_id, name, phone, email, community_access_code, code_redeemed_at, redeemed_profile_id",
        "id, coach_id, name, phone, email, community_access_code",
        "id, coach_id, name, phone, email",
    ):
        try:
            rows = (
                supa.table(_TABLE)
                .select(cols)
                .eq("id", lead_id)
                .limit(1)
                .execute()
                .data
                or []
            )
            if rows:
                return rows[0]
        except Exception:
            _LOG.warning(
                "presale_access: lead select failed lead=%s cols=%s",
                lead_id,
                cols,
                exc_info=True,
            )
    return None


def _access_code_result(lead: Mapping[str, Any], *, force_new: bool = False) -> Dict[str, Any]:
    code = issue_access_code(lead, force_new=force_new)
    if not code:
        _LOG.error(
            "presale_access: mint failed lead=%s — run migration 102?",
            lead.get("id"),
        )
    return {
        "lead_id": str(lead["id"]),
        "access_code": code or "",
        "name": lead.get("name"),
    }


def issue_access_code_for_lead_id(
    lead_id: str,
    *,
    force_new: bool = False,
) -> Optional[Dict[str, Any]]:
    lead_id = (lead_id or "").strip()
    if not lead_id:
        return None
    lead = _select_lead_by_id(lead_id)
    if not lead:
        return None
    return _access_code_result(lead, force_new=force_new)


def issue_access_code_for_phone(
    phone: str,
    *,
    coach_id: str | None = None,
    force_new: bool = False,
) -> Optional[Dict[str, Any]]:
    phone = (phone or "").strip()
    if not phone:
        return None
    for cols in (
        "id, coach_id, name, phone, email, community_access_code, code_redeemed_at, redeemed_profile_id",
        "id, coach_id, name, phone, email, community_access_code",
        "id, coach_id, name, phone, email",
    ):
        try:
            rows = query_presale_leads_by_phone(
                phone,
                cols,
                coach_id=coach_id,
                limit=1,
            )
            if rows:
                return _access_code_result(rows[0], force_new=force_new)
        except Exception:
            _LOG.warning(
                "presale_access: phone lookup failed phone=%s cols=%s",
                phone,
                cols,
                exc_info=True,
            )
    return None


def _lookup_lead_by_code(code: str) -> Optional[Dict[str, Any]]:
    canonical = canonical_presale_code(code)
    if not canonical:
        return None
    try:
        rows = (
            get_coaching_supabase()
            .table(_TABLE)
            .select(
                "id, coach_id, name, email, phone, community_access_code, "
                "code_redeemed_at, redeemed_profile_id"
            )
            .eq("community_access_code", canonical)
            .limit(1)
            .execute()
            .data
            or []
        )
        return rows[0] if rows else None
    except Exception:
        _LOG.warning("presale_access: code lookup failed code=%s", canonical, exc_info=True)
        return None


def preview_code(*, code: str, profile_id: str) -> Dict[str, Any]:
    """Resolve a presale access code without redeeming it."""
    profile_id = (profile_id or "").strip()
    lead = _lookup_lead_by_code(code)
    if not lead:
        raise ValueError("invalid_code")

    already = lead.get("code_redeemed_at")
    redeemed_profile_id = str(lead.get("redeemed_profile_id") or "")
    already_mine = bool(already) and redeemed_profile_id == profile_id
    if (
        already
        and redeemed_profile_id not in ("", profile_id)
        and _profile_still_claimed(redeemed_profile_id)
    ):
        raise ValueError("already_redeemed")

    coach = _coach_public(str(lead.get("coach_id") or ""))
    community_name = _community_display_name(coach or {})
    return {
        "coach": coach,
        "community_name": community_name,
        "already_claimed_by_me": already_mine,
        "paid": True,
        "checkout_url": None,
    }


def _ensure_client(
    *,
    profile_id: str,
    coach_id: str,
    lead: Mapping[str, Any],
    email: Optional[str] = None,
    name: Optional[str] = None,
) -> Optional[str]:
    from app.services.coaching_client import get_client_by_profile

    existing = get_client_by_profile(profile_id, coach_id=coach_id)
    if existing:
        return str(existing["id"])

    resolved_email = (email or "").strip().lower()
    if not resolved_email:
        resolved_email = (lead.get("email") or "").strip().lower()
    if not resolved_email:
        try:
            from app.services.supabase_db import get_profile_by_id

            prof = get_profile_by_id(profile_id)
            resolved_email = str((prof or {}).get("email") or "").strip().lower()
        except Exception:
            resolved_email = ""
    if not resolved_email:
        resolved_email = f"{profile_id}@app.fitfo"

    display_name = (
        (name or "").strip()
        or (lead.get("name") or "").strip()
        or "FitFo member"
    )
    supa = get_coaching_supabase()
    try:
        created = (
            supa.table("coaching_clients")
            .insert(
                {
                    "coach_id": coach_id,
                    "profile_id": profile_id,
                    "email": resolved_email,
                    "name": display_name,
                    "status": "active",
                    "linked_at": _now(),
                }
            )
            .execute()
            .data
            or []
        )
        if created:
            client_id = str(created[0]["id"])
            from app.services.coaching_client import sync_profile_intake_to_client

            sync_profile_intake_to_client(profile_id, client_id)
            return client_id
    except Exception:
        _LOG.warning(
            "presale_access: client create failed profile=%s coach=%s",
            profile_id,
            coach_id,
            exc_info=True,
        )
    existing = get_client_by_profile(profile_id, coach_id=coach_id)
    return str(existing["id"]) if existing else None


def _find_reserved_entitlement(
    *,
    coach_id: str,
    profile_id: Optional[str] = None,
    email: Optional[str] = None,
    phone: Optional[str] = None,
) -> Optional[Dict[str, Any]]:
    """Match an existing reserved entitlement from the storefront card-reserve flow."""
    supa = get_coaching_supabase()
    cid = str(coach_id or "").strip()
    if not cid:
        return None
    pid = str(profile_id or "").strip()
    if pid:
        try:
            rows = (
                supa.table("coaching_entitlements")
                .select("id, coach_id, profile_id, email, buyer_phone, status, access_active")
                .eq("coach_id", cid)
                .eq("profile_id", pid)
                .eq("status", "reserved")
                .limit(1)
                .execute()
                .data
                or []
            )
            if rows:
                return rows[0]
        except Exception:
            pass

    cleaned_email = str(email or "").strip().lower()
    if cleaned_email:
        try:
            rows = (
                supa.table("coaching_entitlements")
                .select("id, coach_id, profile_id, email, buyer_phone, status, access_active")
                .eq("coach_id", cid)
                .eq("email", cleaned_email)
                .eq("status", "reserved")
                .order("created_at", desc=True)
                .limit(1)
                .execute()
                .data
                or []
            )
            if rows:
                return rows[0]
        except Exception:
            pass

    cleaned_phone = str(phone or "").strip()
    if len(cleaned_phone) >= 7:
        candidates = phone_candidates(cleaned_phone)
        if candidates:
            try:
                rows = (
                    supa.table("coaching_entitlements")
                    .select("id, coach_id, profile_id, email, buyer_phone, status, access_active")
                    .eq("coach_id", cid)
                    .eq("status", "reserved")
                    .in_("buyer_phone", candidates)
                    .order("created_at", desc=True)
                    .limit(1)
                    .execute()
                    .data
                    or []
                )
                if rows:
                    return rows[0]
            except Exception:
                pass
    return None


def _ensure_entitlement(
    *,
    profile_id: str,
    coach_id: str,
    lead: Mapping[str, Any],
    email: Optional[str] = None,
    client_id: Optional[str] = None,
    presale_preview: bool = False,
) -> None:
    supa = get_coaching_supabase()
    resolved_email = (email or "").strip().lower()
    if not resolved_email:
        resolved_email = (lead.get("email") or "").strip().lower()
    if not resolved_email:
        try:
            from app.services.supabase_db import get_profile_by_id

            prof = get_profile_by_id(profile_id)
            resolved_email = str((prof or {}).get("email") or "").strip().lower()
        except Exception:
            resolved_email = ""
    if not resolved_email:
        resolved_email = f"{profile_id}@app.fitfo"

    try:
        existing = (
            supa.table("coaching_entitlements")
            .select("id")
            .eq("coach_id", coach_id)
            .eq("profile_id", profile_id)
            .limit(1)
            .execute()
            .data
            or []
        )
        now = _now()
        patch: Dict[str, Any] = {
            "coach_id": coach_id,
            "profile_id": profile_id,
            "email": resolved_email,
            "access_active": True,
            "status": "reserved" if presale_preview else "active",
            "granted_at": None if presale_preview else now,
            "revoked_at": None,
            "updated_at": now,
        }
        if client_id:
            patch["client_id"] = client_id
        if existing:
            supa.table("coaching_entitlements").update(patch).eq(
                "id", existing[0]["id"]
            ).execute()
        else:
            patch["created_at"] = now
            supa.table("coaching_entitlements").insert(patch).execute()
    except Exception:
        _LOG.warning(
            "presale_access: entitlement grant failed profile=%s coach=%s",
            profile_id,
            coach_id,
            exc_info=True,
        )


def redeem_code(
    *,
    code: str,
    profile_id: str,
    email: Optional[str] = None,
    name: Optional[str] = None,
) -> Dict[str, Any]:
    """Redeem a coach presale access code for an app user."""
    profile_id = (profile_id or "").strip()
    if not profile_id:
        raise ValueError("missing_profile")

    lead = _lookup_lead_by_code(code)
    if not lead:
        raise ValueError("invalid_code")

    coach_id = str(lead.get("coach_id") or "").strip()
    if not coach_id:
        raise ValueError("community_unavailable")

    coach = _coach_row(coach_id) or {}
    presale_preview = should_grant_presale_preview(lead, coach)

    already = lead.get("code_redeemed_at")
    redeemed_profile_id = str(lead.get("redeemed_profile_id") or "")
    already_mine = bool(already) and redeemed_profile_id == profile_id
    if (
        already
        and redeemed_profile_id not in ("", profile_id)
        and _profile_still_claimed(redeemed_profile_id)
    ):
        raise ValueError("already_redeemed")

    from app.services.coaching_community import ensure_default_community

    community = ensure_default_community(coach_id)
    if not community:
        raise ValueError("community_unavailable")
    community_id = str(community["id"])

    client_id = _ensure_client(
        profile_id=profile_id,
        coach_id=coach_id,
        lead=lead,
        email=email,
        name=name,
    )

    reserved_ent = _find_reserved_entitlement(
        coach_id=coach_id,
        profile_id=profile_id,
        email=email or str(lead.get("email") or ""),
        phone=str(lead.get("phone") or ""),
    )
    if reserved_ent:
        supa = get_coaching_supabase()
        try:
            supa.table("coaching_entitlements").update(
                {
                    "profile_id": profile_id,
                    "client_id": client_id,
                    "access_active": True,
                    "status": "reserved",
                    "claimed_at": _now(),
                    "updated_at": _now(),
                }
            ).eq("id", reserved_ent["id"]).execute()
        except Exception:
            _LOG.warning(
                "presale_access: reserved entitlement link failed ent=%s",
                reserved_ent.get("id"),
                exc_info=True,
            )
    else:
        _ensure_entitlement(
            profile_id=profile_id,
            coach_id=coach_id,
            lead=lead,
            email=email,
            client_id=client_id,
            presale_preview=presale_preview,
        )

    supa = get_coaching_supabase()
    existing_member = (
        supa.table("coaching_community_members")
        .select("id")
        .eq("community_id", community_id)
        .eq("profile_id", profile_id)
        .limit(1)
        .execute()
        .data
        or []
    )
    if not existing_member:
        try:
            supa.table("coaching_community_members").insert(
                {
                    "community_id": community_id,
                    "profile_id": profile_id,
                    "role": "client",
                    "status": "active",
                }
            ).execute()
        except Exception:
            _LOG.warning("presale_access: community member insert race", exc_info=True)

    if not already:
        try:
            supa.table(_TABLE).update(
                {"code_redeemed_at": _now(), "redeemed_profile_id": profile_id}
            ).eq("id", lead["id"]).execute()
        except Exception:
            _LOG.warning("presale_access: redeem stamp failed", exc_info=True)

    if presale_preview:
        try:
            from app.services.coaching_client_chat import ensure_shared_chat_room

            ensure_shared_chat_room(coach_id, "presale")
        except Exception:
            _LOG.warning(
                "presale_access: presale room ensure failed coach=%s",
                coach_id,
                exc_info=True,
            )

    coach = _coach_public(coach_id)
    return {
        "ok": True,
        "community_id": community_id,
        "community_name": _community_display_name(coach or {}),
        "coach": coach,
        "presale_preview": presale_preview,
        "launch_at": coach_row_launch_at(coach_id) if presale_preview else None,
    }


def coach_row_launch_at(coach_id: str) -> Optional[str]:
    coach = _coach_row(coach_id)
    if not coach:
        return None
    raw = coach.get("launch_at")
    return str(raw) if raw else None


def access_code_for_lead_identity(
    *,
    coach_id: str,
    phone: Optional[str] = None,
    email: Optional[str] = None,
) -> Optional[str]:
    """Return (and mint if needed) the JW access code for a presale lead."""
    cleaned_phone = str(phone or "").strip()
    if len(cleaned_phone) >= 7:
        result = issue_access_code_for_phone(cleaned_phone, coach_id=coach_id)
        code = (result or {}).get("access_code") or ""
        if code:
            return code
    cleaned_email = str(email or "").strip().lower()
    if not cleaned_email:
        return None
    supa = get_coaching_supabase()
    try:
        rows = (
            supa.table(_TABLE)
            .select("id, coach_id, name, phone, email, community_access_code")
            .eq("coach_id", coach_id)
            .eq("email", cleaned_email)
            .order("created_at", desc=True)
            .limit(1)
            .execute()
            .data
            or []
        )
        if rows:
            return issue_access_code(rows[0]) or (rows[0].get("community_access_code") or None)
    except Exception:
        _LOG.warning(
            "presale_access: email lead lookup failed coach=%s email=%s",
            coach_id,
            cleaned_email,
            exc_info=True,
        )
    return None
