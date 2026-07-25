"""Admin-managed FitFo Pro codes and coaching claim code minting."""

from __future__ import annotations

import logging
import secrets
import string
from datetime import datetime, timedelta, timezone
from typing import Any, Literal, Optional

from app.services.coaching_db import SupabaseNotConfiguredError, get_coaching_supabase
from app.services.supabase_db import get_supabase

_LOG = logging.getLogger(__name__)

CodeType = Literal["pro_trial", "pro_pass"]
_CLAIM_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"
_PRO_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def normalize_code(code: str) -> str:
    return code.strip().upper()


def _parse_dt(value: Any) -> Optional[datetime]:
    if not isinstance(value, str) or not value.strip():
        return None
    text = value.strip()
    if text.endswith("Z"):
        text = f"{text[:-1]}+00:00"
    try:
        parsed = datetime.fromisoformat(text)
    except ValueError:
        return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc)


def _generate_code(prefix: str = "", *, length: int = 6) -> str:
    suffix = "".join(secrets.choice(_PRO_ALPHABET) for _ in range(length))
    if prefix:
        return f"{prefix}-{suffix}"
    return suffix


def _table_available() -> bool:
    try:
        get_supabase().table("admin_managed_codes").select("id").limit(1).execute()
        return True
    except Exception as exc:
        _LOG.warning("admin_managed_codes table unavailable: %s", exc)
        return False


def list_managed_codes(*, code_type: Optional[CodeType] = None) -> list[dict[str, Any]]:
    if not _table_available():
        return []
    query = (
        get_supabase()
        .table("admin_managed_codes")
        .select(
            "id, code_type, code, label, trial_days, expires_at, offering_id, "
            "active, redemption_count, notes, created_at, updated_at"
        )
        .order("created_at", desc=True)
        .limit(200)
    )
    if code_type:
        query = query.eq("code_type", code_type)
    return query.execute().data or []


def get_active_pro_trial_row(code: str) -> Optional[dict[str, Any]]:
    normalized = normalize_code(code)
    if not normalized or not _table_available():
        return None
    try:
        rows = (
            get_supabase()
            .table("admin_managed_codes")
            .select("*")
            .eq("code_type", "pro_trial")
            .eq("active", True)
            .ilike("code", normalized)
            .limit(1)
            .execute()
            .data
            or []
        )
    except Exception as exc:
        _LOG.warning("get_active_pro_trial_row failed: %s", exc)
        return None
    return rows[0] if rows else None


def get_active_pro_pass_row(code: str) -> Optional[dict[str, Any]]:
    normalized = normalize_code(code)
    if not normalized or not _table_available():
        return None
    try:
        rows = (
            get_supabase()
            .table("admin_managed_codes")
            .select("*")
            .eq("code_type", "pro_pass")
            .eq("active", True)
            .ilike("code", normalized)
            .limit(1)
            .execute()
            .data
            or []
        )
    except Exception as exc:
        _LOG.warning("get_active_pro_pass_row failed: %s", exc)
        return None
    return rows[0] if rows else None


def record_redemption(code_type: CodeType, code: str) -> None:
    normalized = normalize_code(code)
    if not normalized or not _table_available():
        return
    try:
        rows = (
            get_supabase()
            .table("admin_managed_codes")
            .select("id, redemption_count")
            .eq("code_type", code_type)
            .ilike("code", normalized)
            .limit(1)
            .execute()
            .data
            or []
        )
        if not rows:
            return
        row = rows[0]
        get_supabase().table("admin_managed_codes").update(
            {
                "redemption_count": int(row.get("redemption_count") or 0) + 1,
                "updated_at": _now_iso(),
            }
        ).eq("id", row["id"]).execute()
    except Exception as exc:
        _LOG.warning("record_redemption failed code=%s: %s", normalized, exc)


def create_managed_code(
    *,
    code_type: CodeType,
    code: Optional[str] = None,
    label: Optional[str] = None,
    trial_days: Optional[int] = None,
    expires_at: Optional[str] = None,
    offering_id: Optional[str] = None,
    notes: Optional[str] = None,
) -> dict[str, Any]:
    if not _table_available():
        raise RuntimeError(
            "admin_managed_codes table is missing. Run migration 104_admin_managed_codes.sql."
        )

    normalized = normalize_code(code) if code else ""
    if not normalized:
        prefix = "PRO" if code_type == "pro_trial" else "PASS"
        for _ in range(8):
            candidate = _generate_code(prefix)
            existing = (
                get_supabase()
                .table("admin_managed_codes")
                .select("id")
                .eq("code_type", code_type)
                .ilike("code", candidate)
                .limit(1)
                .execute()
                .data
            )
            if not existing:
                normalized = candidate
                break
        if not normalized:
            normalized = _generate_code(prefix, length=8)

    if code_type == "pro_trial":
        days = trial_days if trial_days is not None else 3
        days = max(1, min(int(days), 90))
    else:
        days = None

    payload: dict[str, Any] = {
        "code_type": code_type,
        "code": normalized,
        "label": (label or "").strip() or None,
        "trial_days": days,
        "expires_at": expires_at,
        "offering_id": (offering_id or "").strip() or None,
        "notes": (notes or "").strip() or None,
        "active": True,
        "redemption_count": 0,
        "created_at": _now_iso(),
        "updated_at": _now_iso(),
    }
    inserted = get_supabase().table("admin_managed_codes").insert(payload).execute().data or []
    if not inserted:
        raise RuntimeError("Could not create code.")
    return inserted[0]


def set_managed_code_active(code_id: str, *, active: bool) -> dict[str, Any]:
    if not _table_available():
        raise RuntimeError(
            "admin_managed_codes table is missing. Run migration 104_admin_managed_codes.sql."
        )
    updated = (
        get_supabase()
        .table("admin_managed_codes")
        .update({"active": active, "updated_at": _now_iso()})
        .eq("id", code_id)
        .execute()
        .data
        or []
    )
    if not updated:
        raise LookupError("Code not found.")
    return updated[0]


def _generate_claim_code(length: int = 8) -> str:
    return "".join(secrets.choice(_CLAIM_ALPHABET) for _ in range(length))


def _unique_claim_code() -> str:
    supa = get_coaching_supabase()
    for _ in range(8):
        code = _generate_claim_code()
        hit = (
            supa.table("coaching_entitlements")
            .select("id")
            .eq("claim_code", code)
            .limit(1)
            .execute()
            .data
        )
        if not hit:
            return code
    return _generate_claim_code(10)


def mint_coaching_claim_code(
    *,
    community_id: str,
    email: Optional[str] = None,
    notes: Optional[str] = None,
    tier: Optional[str] = None,
    offer_id: Optional[str] = None,
) -> dict[str, Any]:
    """Create an unclaimed coaching entitlement with a short app redeem code.

    Optional ``tier`` (``low_tier`` / ``high_tier``) picks the coach's matching
    published offer and pins the entitlement so the app opens the $30 community
    vs $100 coaching flow. Same resolution path as coach-hub mint.
    """
    from app.services import coaching_community
    from app.services.coaching_client_migration import (
        _is_missing_tier_column,
        _normalize_tier,
        _resolve_offer_id,
    )

    community = coaching_community.get_active_community_by_id(community_id)
    if not community:
        raise LookupError("Community not found or not active.")

    try:
        supa = get_coaching_supabase()
    except SupabaseNotConfiguredError as exc:
        raise RuntimeError("Coaching database is not configured.") from exc

    coach_id = str(community.get("coach_id") or "")
    if not coach_id:
        raise LookupError("Coach not found for this community.")

    coach = (
        supa.table("coaching_coaches")
        .select("id, name, brand_name, handle")
        .eq("id", coach_id)
        .limit(1)
        .execute()
        .data
        or []
    )
    if not coach:
        raise LookupError("Coach not found for this community.")

    norm_tier = _normalize_tier(tier)
    resolved_offer_id = _resolve_offer_id(
        coach_id, offer_id=offer_id, tier=norm_tier
    )
    if not resolved_offer_id:
        resolved_offer_id = community.get("offer_id")

    normalized_email = (email or "").strip().lower()
    if not normalized_email:
        normalized_email = f"admin-code+{secrets.token_hex(4)}@fitfo.app"

    now = _now_iso()
    claim_code = _unique_claim_code()

    payload: dict[str, Any] = {
        "coach_id": coach_id,
        "community_id": community_id,
        "offer_id": resolved_offer_id,
        "email": normalized_email,
        "access_active": True,
        "status": "active",
        "claim_code": claim_code,
        "granted_at": now,
        "created_at": now,
        "updated_at": now,
    }
    if norm_tier:
        payload["tier"] = norm_tier

    # Prefer insert-with-return; retry without tier when the column is not
    # present yet (199_coaching_entitlement_tier.sql not applied).
    try:
        inserted = (
            supa.table("coaching_entitlements").insert(payload).execute().data or []
        )
    except Exception as exc:
        if "tier" in payload and _is_missing_tier_column(exc):
            fallback = {k: v for k, v in payload.items() if k != "tier"}
            inserted = (
                supa.table("coaching_entitlements").insert(fallback).execute().data
                or []
            )
        else:
            raise
    if not inserted:
        raise RuntimeError("Could not mint coaching claim code.")

    row = inserted[0]
    coach_row = coach[0]
    return {
        "entitlement_id": row.get("id"),
        "claim_code": claim_code,
        "community": {
            "id": community.get("id"),
            "name": community.get("name"),
        },
        "coach": {
            "id": coach_row.get("id"),
            "name": coach_row.get("brand_name") or coach_row.get("name"),
            "handle": coach_row.get("handle"),
        },
        "email": normalized_email,
        "offer_id": resolved_offer_id,
        "tier": norm_tier,
        "notes": notes,
        "created_at": now,
    }


def list_recent_coaching_claim_codes(*, limit: int = 50) -> list[dict[str, Any]]:
    try:
        supa = get_coaching_supabase()
    except SupabaseNotConfiguredError:
        return []

    limit = max(1, min(limit, 100))
    rows = (
        supa.table("coaching_entitlements")
        .select(
            "id, claim_code, email, coach_id, community_id, offer_id, tier, "
            "claimed_at, profile_id, access_active, status, created_at"
        )
        .not_.is_("claim_code", "null")
        .order("created_at", desc=True)
        .limit(limit)
        .execute()
        .data
        or []
    )
    if not rows:
        return []

    coach_ids = sorted({str(row.get("coach_id") or "") for row in rows if row.get("coach_id")})
    community_ids = sorted(
        {str(row.get("community_id") or "") for row in rows if row.get("community_id")}
    )
    coaches: dict[str, dict[str, Any]] = {}
    communities: dict[str, dict[str, Any]] = {}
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
    if community_ids:
        community_rows = (
            supa.table("coaching_communities")
            .select("id, name")
            .in_("id", community_ids)
            .execute()
            .data
            or []
        )
        communities = {str(c["id"]): c for c in community_rows}

    out: list[dict[str, Any]] = []
    for row in rows:
        coach_id = str(row.get("coach_id") or "")
        community_id = str(row.get("community_id") or "")
        coach = coaches.get(coach_id) or {}
        community = communities.get(community_id) or {}
        out.append(
            {
                "entitlement_id": row.get("id"),
                "claim_code": row.get("claim_code"),
                "email": row.get("email"),
                "tier": row.get("tier"),
                "claimed": bool(row.get("claimed_at") or row.get("profile_id")),
                "claimed_at": row.get("claimed_at"),
                "access_active": row.get("access_active"),
                "status": row.get("status"),
                "created_at": row.get("created_at"),
                "source": "admin"
                if str(row.get("email") or "").startswith("admin-code+")
                else "checkout",
                "community": {
                    "id": community_id or None,
                    "name": community.get("name"),
                },
                "coach": {
                    "id": coach_id or None,
                    "name": coach.get("brand_name") or coach.get("name"),
                    "handle": coach.get("handle"),
                },
            }
        )
    return out


def pro_trial_redemption_for_code(
    code: str,
    *,
    now: Optional[datetime] = None,
) -> Optional[dict[str, Any]]:
    """Return trial redemption details for an active DB-managed pro trial code."""
    row = get_active_pro_trial_row(code)
    if not row:
        return None

    current = now or datetime.now(timezone.utc)
    if current.tzinfo is None:
        current = current.replace(tzinfo=timezone.utc)
    current = current.astimezone(timezone.utc)

    expires_at = _parse_dt(row.get("expires_at"))
    if expires_at and current >= expires_at:
        return None

    days = int(row.get("trial_days") or 3)
    days = max(1, min(days, 90))
    trial_end = current + timedelta(days=days)
    code_expires = expires_at.isoformat().replace("+00:00", "Z") if expires_at else None
    return {
        "code": normalize_code(code),
        "trial_expires_at": trial_end.isoformat().replace("+00:00", "Z"),
        "code_expires_at": code_expires,
        "offering_id": row.get("offering_id"),
        "managed_code_id": row.get("id"),
    }
