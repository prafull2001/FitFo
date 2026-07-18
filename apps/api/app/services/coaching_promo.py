"""Coach discount links — percent-off codes buyers open via ?discount=CODE."""

from __future__ import annotations

import logging
import re
from datetime import datetime, timezone
from typing import Any, Dict, List, Mapping, Optional

from app.services import stripe_billing
from app.services.coaching_db import get_coaching_supabase

_LOG = logging.getLogger(__name__)

_CODE_RE = re.compile(r"^[A-Z0-9]{3,24}$")


def normalize_promo_code(raw: Optional[str]) -> Optional[str]:
    cleaned = (raw or "").strip().upper()
    if not cleaned or not _CODE_RE.match(cleaned):
        return None
    return cleaned


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _public_web_url() -> str:
    return stripe_billing.public_web_url().rstrip("/")


def discount_link_url(*, handle: str, code: str) -> str:
    clean_handle = (handle or "").strip().lower().lstrip("@")
    return f"{_public_web_url()}/{clean_handle}?discount={code}"


def _row_public(row: Mapping[str, Any], *, handle: str) -> Dict[str, Any]:
    code = str(row.get("code") or "")
    return {
        "id": row.get("id"),
        "code": code,
        "kind": row.get("kind") or "discount",
        "discount_pct": row.get("discount_pct"),
        "discount_duration_months": row.get("discount_duration_months"),
        "max_uses": row.get("max_uses"),
        "used_count": int(row.get("used_count") or 0),
        "active": bool(row.get("active")),
        "expires_at": row.get("expires_at"),
        "notes": row.get("notes"),
        "created_at": row.get("created_at"),
        "url": discount_link_url(handle=handle, code=code) if code else None,
    }


def list_discount_links(coach_id: str, *, handle: str) -> List[Dict[str, Any]]:
    supa = get_coaching_supabase()
    cols_with_coupon = (
        "id, code, kind, discount_pct, discount_duration_months, max_uses, "
        "used_count, active, expires_at, notes, created_at, stripe_coupon_id"
    )
    cols_base = (
        "id, code, kind, discount_pct, discount_duration_months, max_uses, "
        "used_count, active, expires_at, notes, created_at"
    )
    rows: List[Dict[str, Any]] = []
    for cols in (cols_with_coupon, cols_base):
        try:
            rows = (
                supa.table("coaching_promo_codes")
                .select(cols)
                .eq("coach_id", coach_id)
                .eq("kind", "discount")
                .order("created_at", desc=True)
                .limit(100)
                .execute()
                .data
                or []
            )
            break
        except Exception:
            if cols == cols_base:
                raise
    return [_row_public(r, handle=handle) for r in rows]


def create_discount_link(
    coach_id: str,
    *,
    handle: str,
    code: str,
    discount_pct: int,
    discount_duration_months: Optional[int] = 1,
    max_uses: Optional[int] = None,
    expires_at: Optional[str] = None,
    notes: Optional[str] = None,
) -> Dict[str, Any]:
    normalized = normalize_promo_code(code)
    if not normalized:
        raise ValueError("invalid_code")
    pct = int(discount_pct)
    if pct < 1 or pct > 90:
        raise ValueError("invalid_discount_pct")
    duration = discount_duration_months
    if duration is not None:
        duration = int(duration)
        if duration < 1 or duration > 36:
            raise ValueError("invalid_duration_months")
    if max_uses is not None:
        max_uses = int(max_uses)
        if max_uses < 1:
            raise ValueError("invalid_max_uses")

    coupon_id = stripe_billing.ensure_coach_discount_coupon(
        percent_off=pct,
        duration_months=duration,
    )

    payload: Dict[str, Any] = {
        "coach_id": coach_id,
        "code": normalized,
        "kind": "discount",
        "discount_pct": pct,
        "discount_duration_months": duration,
        "applies_to_tier": "any",
        "max_uses": max_uses,
        "used_count": 0,
        "active": True,
        "expires_at": expires_at or None,
        "notes": (notes or "").strip() or None,
        "stripe_coupon_id": coupon_id,
        "created_by": "coach",
    }

    supa = get_coaching_supabase()
    try:
        inserted = (
            supa.table("coaching_promo_codes")
            .insert(payload)
            .execute()
            .data
            or []
        )
    except Exception as exc:  # noqa: BLE001
        msg = str(exc).lower()
        if "duplicate" in msg or "unique" in msg:
            raise ValueError("code_already_exists") from exc
        # stripe_coupon_id column may be missing pre-migration 168.
        if "stripe_coupon_id" in msg:
            payload.pop("stripe_coupon_id", None)
            inserted = (
                supa.table("coaching_promo_codes")
                .insert(payload)
                .execute()
                .data
                or []
            )
        else:
            raise
    if not inserted:
        raise ValueError("create_failed")
    return _row_public(inserted[0], handle=handle)


def set_discount_link_active(
    coach_id: str, promo_id: str, *, active: bool, handle: str
) -> Dict[str, Any]:
    supa = get_coaching_supabase()
    rows = (
        supa.table("coaching_promo_codes")
        .update({"active": bool(active)})
        .eq("id", promo_id)
        .eq("coach_id", coach_id)
        .eq("kind", "discount")
        .execute()
        .data
        or []
    )
    if not rows:
        raise ValueError("not_found")
    return _row_public(rows[0], handle=handle)


def delete_discount_link(coach_id: str, promo_id: str) -> None:
    """Hard-delete a coach discount link. Redemptions cascade in Postgres."""
    supa = get_coaching_supabase()
    rows = (
        supa.table("coaching_promo_codes")
        .delete()
        .eq("id", promo_id)
        .eq("coach_id", coach_id)
        .eq("kind", "discount")
        .execute()
        .data
        or []
    )
    if not rows:
        raise ValueError("not_found")


def _load_valid_discount_row(
    coach_id: str, raw_code: Optional[str]
) -> Optional[Dict[str, Any]]:
    """Return an active, redeemable discount row or raise ValueError.

    Returns ``None`` when no code was provided (checkout without a promo).
    """
    code = normalize_promo_code(raw_code)
    if not code:
        return None

    supa = get_coaching_supabase()
    rows = (
        supa.table("coaching_promo_codes")
        .select(
            "id, coach_id, code, kind, discount_pct, discount_duration_months, "
            "max_uses, used_count, active, expires_at, stripe_coupon_id"
        )
        .eq("coach_id", coach_id)
        .eq("kind", "discount")
        .eq("code", code)
        .limit(1)
        .execute()
        .data
        or []
    )
    if not rows:
        raise ValueError("discount_not_found")
    row = rows[0]
    if not row.get("active"):
        raise ValueError("discount_inactive")

    expires = row.get("expires_at")
    if expires:
        try:
            exp = datetime.fromisoformat(str(expires).replace("Z", "+00:00"))
            if exp.tzinfo is None:
                exp = exp.replace(tzinfo=timezone.utc)
            if exp <= datetime.now(timezone.utc):
                raise ValueError("discount_expired")
        except ValueError as exc:
            if str(exc) == "discount_expired":
                raise
            _LOG.warning("promo %s has bad expires_at: %r", row.get("id"), expires)

    max_uses = row.get("max_uses")
    used = int(row.get("used_count") or 0)
    if max_uses is not None and used >= int(max_uses):
        raise ValueError("discount_maxed_out")

    pct = int(row.get("discount_pct") or 0)
    if pct < 1 or pct > 100:
        raise ValueError("discount_invalid")

    duration = row.get("discount_duration_months")
    if duration is not None:
        duration = int(duration)

    return {
        **row,
        "code": str(row.get("code") or code),
        "discount_pct": pct,
        "discount_duration_months": duration,
    }


def preview_discount_for_landing(
    coach_id: str, raw_code: Optional[str]
) -> Optional[Dict[str, Any]]:
    """Public landing preview — validates the code without touching Stripe."""
    row = _load_valid_discount_row(coach_id, raw_code)
    if not row:
        return None
    return {
        "code": str(row["code"]),
        "discount_pct": int(row["discount_pct"]),
        "discount_duration_months": row.get("discount_duration_months"),
    }


def resolve_discount_for_checkout(
    coach_id: str, raw_code: Optional[str]
) -> Optional[Dict[str, Any]]:
    """Validate an active discount code for checkout. Raises ValueError if invalid."""
    row = _load_valid_discount_row(coach_id, raw_code)
    if not row:
        return None

    pct = int(row["discount_pct"])
    duration = row.get("discount_duration_months")
    coupon_id = (row.get("stripe_coupon_id") or "").strip() or None
    if not coupon_id:
        coupon_id = stripe_billing.ensure_coach_discount_coupon(
            percent_off=pct,
            duration_months=duration,
        )
        try:
            (
                get_coaching_supabase()
                .table("coaching_promo_codes")
                .update({"stripe_coupon_id": coupon_id})
                .eq("id", row["id"])
                .execute()
            )
        except Exception:
            _LOG.warning(
                "could not cache stripe_coupon_id on promo %s",
                row.get("id"),
                exc_info=True,
            )

    return {
        "id": str(row["id"]),
        "code": str(row["code"]),
        "discount_pct": pct,
        "discount_duration_months": duration,
        "stripe_coupon_id": coupon_id,
    }


def record_promo_redemption(
    *,
    promo_code_id: str,
    client_email: Optional[str] = None,
    client_id: Optional[str] = None,
    tier_at_redemption: Optional[str] = None,
    metadata: Optional[Dict[str, Any]] = None,
) -> None:
    """Atomically claim a use and write a redemption row. Best-effort."""
    supa = get_coaching_supabase()
    claimed = None
    try:
        claimed = supa.rpc("claim_promo_use", {"p_id": promo_code_id}).execute()
    except Exception:
        _LOG.warning(
            "claim_promo_use failed promo=%s", promo_code_id, exc_info=True
        )
        # Fall back to a soft increment if the RPC is unavailable.
        try:
            row = (
                supa.table("coaching_promo_codes")
                .select("used_count, max_uses, active")
                .eq("id", promo_code_id)
                .limit(1)
                .execute()
                .data
                or []
            )
            if row and row[0].get("active"):
                used = int(row[0].get("used_count") or 0)
                max_uses = row[0].get("max_uses")
                if max_uses is None or used < int(max_uses):
                    (
                        supa.table("coaching_promo_codes")
                        .update({"used_count": used + 1})
                        .eq("id", promo_code_id)
                        .execute()
                    )
                    claimed = True
        except Exception:
            _LOG.warning(
                "promo used_count fallback failed promo=%s",
                promo_code_id,
                exc_info=True,
            )
            return

    data = getattr(claimed, "data", claimed)
    if data is None:
        _LOG.info("promo %s could not be claimed (maxed or inactive)", promo_code_id)
        return

    try:
        supa.table("coaching_promo_redemptions").insert(
            {
                "promo_code_id": promo_code_id,
                "client_id": client_id,
                "client_email": (client_email or "").strip().lower() or None,
                "tier_at_redemption": tier_at_redemption,
                "metadata": metadata or {},
                "redeemed_at": _now_iso(),
            }
        ).execute()
    except Exception:
        _LOG.warning(
            "promo redemption insert failed promo=%s",
            promo_code_id,
            exc_info=True,
        )
