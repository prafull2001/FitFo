"""Coach discount links — percent-off or $X-first-week codes via ?discount=CODE."""

from __future__ import annotations

import logging
import re
from datetime import datetime, timezone
from typing import Any, Dict, List, Mapping, Optional

from app.services import stripe_billing
from app.services.coaching_db import get_coaching_supabase

_LOG = logging.getLogger(__name__)

_CODE_RE = re.compile(r"^[A-Z0-9]{3,24}$")
_DEFAULT_INTRO_PRICE_CENTS = 100  # $1
_DEFAULT_INTRO_DAYS = 7

_PROMO_SELECT_INTRO = (
    "id, code, kind, discount_pct, discount_duration_months, max_uses, "
    "used_count, active, expires_at, notes, created_at, stripe_coupon_id, "
    "intro_price_cents, intro_days"
)
_PROMO_SELECT_COUPON = (
    "id, code, kind, discount_pct, discount_duration_months, max_uses, "
    "used_count, active, expires_at, notes, created_at, stripe_coupon_id"
)
_PROMO_SELECT_BASE = (
    "id, code, kind, discount_pct, discount_duration_months, max_uses, "
    "used_count, active, expires_at, notes, created_at"
)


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
    intro_cents = row.get("intro_price_cents")
    intro_days = row.get("intro_days")
    try:
        intro_cents_i = int(intro_cents) if intro_cents is not None else None
    except (TypeError, ValueError):
        intro_cents_i = None
    try:
        intro_days_i = int(intro_days) if intro_days is not None else None
    except (TypeError, ValueError):
        intro_days_i = None
    return {
        "id": row.get("id"),
        "code": code,
        "kind": row.get("kind") or "discount",
        "discount_pct": row.get("discount_pct"),
        "discount_duration_months": row.get("discount_duration_months"),
        "intro_price_cents": intro_cents_i,
        "intro_days": intro_days_i,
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
    rows: List[Dict[str, Any]] = []
    for cols in (_PROMO_SELECT_INTRO, _PROMO_SELECT_COUPON, _PROMO_SELECT_BASE):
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
            if cols == _PROMO_SELECT_BASE:
                raise
    return [_row_public(r, handle=handle) for r in rows]


def create_discount_link(
    coach_id: str,
    *,
    handle: str,
    code: str,
    discount_pct: Optional[int] = None,
    discount_duration_months: Optional[int] = 1,
    intro_price_cents: Optional[int] = None,
    intro_days: Optional[int] = None,
    max_uses: Optional[int] = None,
    expires_at: Optional[str] = None,
    notes: Optional[str] = None,
) -> Dict[str, Any]:
    """Create a coach discount link. Three shapes, picked by which fields are set:

      - ``discount_pct`` only: plain percent-off coupon (``discount_duration_months``
        months, or forever when ``None``).
      - ``intro_price_cents`` only (``discount_pct`` omitted): "$X for the first
        ``intro_days`` days" — ``$0`` is a true Stripe free trial, ``$1+`` is an
        amount-off once coupon sized to the coach's current price.
      - ``discount_pct`` AND ``intro_days`` together, with ``intro_price_cents``
        left ``None``: a free trial (``intro_days`` days) followed by
        ``discount_pct``% off for ``discount_duration_months`` month(s) once the
        trial ends — e.g. the lead-nurture drip's "3 days free + 25% off" TRY25
        tier (see ``coaching_drip_offers.ensure_promo_code``). This is NOT the
        ``intro_price_cents`` case — there is no dollar intro price, just a
        trial length riding alongside the percent coupon.

    ``intro_price_cents`` and ``discount_pct`` remain mutually exclusive: an
    intro *price* row and a percent row are different discount shapes and
    combining them would be ambiguous (which one wins on the first invoice?).
    """
    normalized = normalize_promo_code(code)
    if not normalized:
        raise ValueError("invalid_code")

    is_intro = intro_price_cents is not None
    if is_intro and discount_pct is not None:
        raise ValueError("intro_or_percent_only")

    coupon_id: Optional[str] = None
    pct: Optional[int] = None
    duration: Optional[int] = None
    intro_cents: Optional[int] = None
    intro_d: Optional[int] = None

    if is_intro:
        # Keep 0 — `or` would incorrectly fall back to the $1 default.
        intro_cents = int(intro_price_cents)  # type: ignore[arg-type]
        if intro_cents < 0 or intro_cents > 50_000:
            raise ValueError("invalid_intro_price")
        intro_d = int(intro_days or _DEFAULT_INTRO_DAYS)
        if intro_d < 1 or intro_d > 31:
            raise ValueError("invalid_intro_days")
        # $1+ coupons are minted at checkout (needs the coach's current monthly
        # price). $0 intros use Stripe trial_period_days instead.
    else:
        pct = int(discount_pct if discount_pct is not None else 0)
        if pct < 1 or pct > 90:
            raise ValueError("invalid_discount_pct")
        duration = discount_duration_months
        if duration is not None:
            duration = int(duration)
            if duration < 1 or duration > 36:
                raise ValueError("invalid_duration_months")
        coupon_id = stripe_billing.ensure_coach_discount_coupon(
            percent_off=pct,
            duration_months=duration,
        )
        if intro_days is not None:
            # Trial + first-month-percent combo (e.g. the drip's TRY25 tier):
            # intro_price_cents stays NULL — there is no dollar intro price —
            # but intro_days carries the free-trial length that precedes the
            # percent-off coupon. resolve_discount_for_checkout below reads
            # this combination to hand the checkout router both a
            # trial_period_days and a stripe_coupon_id.
            intro_d = int(intro_days)
            if intro_d < 1 or intro_d > 31:
                raise ValueError("invalid_intro_days")

    if max_uses is not None:
        max_uses = int(max_uses)
        if max_uses < 1:
            raise ValueError("invalid_max_uses")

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
        "intro_price_cents": intro_cents,
        "intro_days": intro_d,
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
        # Drop newer columns if migrations 168/183 are not applied yet.
        trimmed = dict(payload)
        if "intro_price_cents" in msg or "intro_days" in msg:
            if is_intro:
                raise ValueError("intro_week_unavailable") from exc
            trimmed.pop("intro_price_cents", None)
            trimmed.pop("intro_days", None)
            inserted = (
                supa.table("coaching_promo_codes")
                .insert(trimmed)
                .execute()
                .data
                or []
            )
        elif "stripe_coupon_id" in msg:
            trimmed.pop("stripe_coupon_id", None)
            try:
                inserted = (
                    supa.table("coaching_promo_codes")
                    .insert(trimmed)
                    .execute()
                    .data
                    or []
                )
            except Exception as exc2:  # noqa: BLE001
                msg2 = str(exc2).lower()
                if "intro_price_cents" in msg2 or "intro_days" in msg2:
                    if is_intro:
                        raise ValueError("intro_week_unavailable") from exc2
                    trimmed.pop("intro_price_cents", None)
                    trimmed.pop("intro_days", None)
                    inserted = (
                        supa.table("coaching_promo_codes")
                        .insert(trimmed)
                        .execute()
                        .data
                        or []
                    )
                else:
                    raise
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


def _select_promo_row(coach_id: str, code: str) -> Optional[Dict[str, Any]]:
    supa = get_coaching_supabase()
    for cols in (
        "id, coach_id, code, kind, discount_pct, discount_duration_months, "
        "max_uses, used_count, active, expires_at, stripe_coupon_id, "
        "intro_price_cents, intro_days",
        "id, coach_id, code, kind, discount_pct, discount_duration_months, "
        "max_uses, used_count, active, expires_at, stripe_coupon_id",
        "id, coach_id, code, kind, discount_pct, discount_duration_months, "
        "max_uses, used_count, active, expires_at",
    ):
        try:
            rows = (
                supa.table("coaching_promo_codes")
                .select(cols)
                .eq("coach_id", coach_id)
                .eq("kind", "discount")
                .eq("code", code)
                .limit(1)
                .execute()
                .data
                or []
            )
            return rows[0] if rows else None
        except Exception:
            continue
    return None


def _load_valid_discount_row(
    coach_id: str, raw_code: Optional[str]
) -> Optional[Dict[str, Any]]:
    """Return an active, redeemable discount row or raise ValueError.

    Returns ``None`` when no code was provided (checkout without a promo).
    """
    code = normalize_promo_code(raw_code)
    if not code:
        return None

    row = _select_promo_row(coach_id, code)
    if not row:
        raise ValueError("discount_not_found")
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

    intro_raw = row.get("intro_price_cents")
    intro_cents: Optional[int] = None
    if intro_raw is not None:
        try:
            intro_cents = int(intro_raw)
        except (TypeError, ValueError):
            intro_cents = None
    intro_days_raw = row.get("intro_days")
    intro_days: Optional[int] = None
    if intro_days_raw is not None:
        try:
            intro_days = int(intro_days_raw)
        except (TypeError, ValueError):
            intro_days = None

    pct_raw = row.get("discount_pct")
    pct: Optional[int] = None
    if pct_raw is not None:
        try:
            pct = int(pct_raw)
        except (TypeError, ValueError):
            pct = None

    if intro_cents is not None and intro_cents >= 0:
        return {
            **row,
            "code": str(row.get("code") or code),
            "discount_pct": pct,
            "discount_duration_months": None,
            "intro_price_cents": intro_cents,
            "intro_days": intro_days or _DEFAULT_INTRO_DAYS,
        }

    if pct is None or pct < 1 or pct > 100:
        raise ValueError("discount_invalid")

    duration = row.get("discount_duration_months")
    if duration is not None:
        duration = int(duration)

    return {
        **row,
        "code": str(row.get("code") or code),
        "discount_pct": pct,
        "discount_duration_months": duration,
        "intro_price_cents": None,
        # None for a plain percent row. Set only for the trial+percent combo
        # (intro_price_cents NULL, intro_days present) — previously this was
        # hardcoded to None here, silently dropping the trial length for that
        # combo before resolve_discount_for_checkout ever saw it.
        "intro_days": intro_days,
    }


def preview_discount_for_landing(
    coach_id: str, raw_code: Optional[str]
) -> Optional[Dict[str, Any]]:
    """Public landing preview — validates the code without touching Stripe."""
    row = _load_valid_discount_row(coach_id, raw_code)
    if not row:
        return None
    out: Dict[str, Any] = {
        "code": str(row["code"]),
        "discount_pct": row.get("discount_pct"),
        "discount_duration_months": row.get("discount_duration_months"),
        "intro_price_cents": row.get("intro_price_cents"),
        "intro_days": row.get("intro_days"),
    }
    return out


def resolve_discount_for_checkout(
    coach_id: str,
    raw_code: Optional[str],
    *,
    amount_cents: Optional[int] = None,
    currency: str = "usd",
) -> Optional[Dict[str, Any]]:
    """Validate an active discount code for checkout. Raises ValueError if invalid.

    Returns a dict shaped by the row's kind (see ``create_discount_link``):
      - plain percent row: ``stripe_coupon_id`` set, ``intro_days`` ``None``.
      - ``$0``/``$X`` intro-price row: ``intro_days`` set; ``stripe_coupon_id``
        is ``None`` for the ``$0`` true-trial case, set for ``$1+``.
      - trial+percent combo row: BOTH ``stripe_coupon_id`` and ``intro_days``
        set — the caller (``coaching_billing._resolve_checkout_discount`` /
        the checkout handlers) must apply the trial via
        ``trial_period_days=intro_days`` on the Checkout Session AND still
        pass the coupon through, unlike the ``$0``-intro case where the
        trial alone is the whole discount.
    """
    row = _load_valid_discount_row(coach_id, raw_code)
    if not row:
        return None

    intro_cents = row.get("intro_price_cents")
    if intro_cents is not None:
        price = int(amount_cents or 0)
        if price <= 0:
            raise ValueError("coaching_price_unavailable")
        intro = int(intro_cents)
        if intro < 0:
            raise ValueError("invalid_intro_price")
        if intro >= price:
            raise ValueError("intro_price_too_high")
        intro_d = int(row.get("intro_days") or _DEFAULT_INTRO_DAYS)
        # $0 = true free trial (Stripe trial_period_days). No once-coupon.
        if intro == 0:
            return {
                "id": str(row["id"]),
                "code": str(row["code"]),
                "discount_pct": None,
                "discount_duration_months": None,
                "intro_price_cents": 0,
                "intro_days": intro_d,
                "stripe_coupon_id": None,
            }
        amount_off = price - intro
        coupon_id = stripe_billing.ensure_coach_intro_price_coupon(
            amount_off_cents=amount_off,
            currency=currency,
            intro_price_cents=intro,
            price_cents=price,
        )
        # Cache the coupon for this price point (best-effort).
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
                "could not cache stripe_coupon_id on intro promo %s",
                row.get("id"),
                exc_info=True,
            )
        return {
            "id": str(row["id"]),
            "code": str(row["code"]),
            "discount_pct": None,
            "discount_duration_months": None,
            "intro_price_cents": intro,
            "intro_days": intro_d,
            "stripe_coupon_id": coupon_id,
        }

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
        "intro_price_cents": None,
        # Set only for the trial+percent combo row (free trial, then the
        # coupon above). Plain percent rows have no intro_days, so this stays
        # None for them — coupon-only behavior is unchanged. The checkout
        # router reads this to set Checkout Session trial_period_days
        # alongside discount_coupon_id.
        "intro_days": row.get("intro_days"),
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
