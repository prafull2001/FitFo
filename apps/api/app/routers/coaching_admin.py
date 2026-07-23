"""Admin coach management for coaching.

Lets the FitFo admin dashboard create coaches and set their dashboard passcode
(stored as sha256 hex on coaching_coaches.passcode_hash — the same hash
require_coach verifies). Gated by the shared admin token guard.
"""

from __future__ import annotations

import logging
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, BackgroundTasks, Depends, File, HTTPException, UploadFile, status
from pydantic import BaseModel, Field

from app.routers.admin_auth import require_admin_users_access
from app.services import coaching_public, email_send, supabase_db, twilio_sms
from app.services.coaching_auth import hash_password
from app.services.coaching_community import list_active_communities_for_admin
from app.services.coaching_db import SupabaseNotConfiguredError, get_coaching_supabase

_LOG = logging.getLogger(__name__)

router = APIRouter(
    prefix="/admin/coaching",
    tags=["admin-coaching"],
    dependencies=[Depends(require_admin_users_access)],
)

_SELECT = (
    "id, name, email, handle, brand_name, active, listed_in_discover, "
    "created_at, passcode_hash, password_hash"
)
_SELECT_LEGACY = (
    "id, name, email, handle, brand_name, active, "
    "created_at, passcode_hash, password_hash"
)

_LISTED_IN_DISCOVER_HINT = (
    "Apply sql/154_coaching_coach_listed_in_discover.sql, then retry."
)

_DETAIL_SELECT = (
    "id, name, email, handle, brand_name, bio, pitch, photo_url, timezone, "
    "instagram_url, tiktok_url, youtube_url, proof_line, years_training, "
    "years_coaching, clients_helped, ideal_client, "
    "active, listed_in_discover, created_at, onboarded_at, password_set_at, "
    "founder_price_cents, steady_price_cents, cohort_cap, "
    "one_on_one_capacity, one_on_one_price_cents, is_accepting_one_on_one, "
    "passcode_hash, password_hash"
)

_DETAIL_CORE_SELECT = (
    "id, name, email, handle, brand_name, bio, pitch, photo_url, timezone, "
    "active, listed_in_discover, created_at, onboarded_at, password_set_at, "
    "passcode_hash, password_hash"
)

_ONBOARDING_SELECT = (
    "coach_id, primary_platform, other_platforms, audience_size, audience_asks, "
    "specialties, experience_level, who_you_help, coaching_style, offer_goal, "
    "offer_level, offer_length_weeks, offer_days_per_week, offer_is_paid, "
    "offer_price_cents, testimonials, primary_result, one_line_promise, ideal_client, "
    "best_for, not_best_for, program_name, program_description, main_goal, "
    "program_experience_level, training_days_per_week, equipment, workout_length, "
    "split_type, body_focus, first_program_id, personalization_enabled, "
    "personalization_inputs, allowed_substitutions, progression_style, check_in_type, "
    "weekly_check_in_questions, client_questions_enabled, broadcasts_enabled, "
    "fit_check_config, offer_type, free_sample_workout_enabled, cta_text, "
    "publish_status, coach_public_profile, coach_private_profile, coach_offer, "
    "onboarding_step, raw, created_at, updated_at"
)


class CoachCreateRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=200)
    email: str = Field(..., min_length=3, max_length=320)
    handle: Optional[str] = Field(default=None, max_length=40)
    brand_name: Optional[str] = Field(default=None, max_length=200)
    password: Optional[str] = Field(default=None, min_length=6, max_length=128)
    active: bool = True
    listed_in_discover: bool = True


class PasswordRequest(BaseModel):
    password: str = Field(..., min_length=6, max_length=128)


class CoachUpdateRequest(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=200)
    email: Optional[str] = Field(default=None, min_length=3, max_length=320)
    handle: Optional[str] = Field(default=None, max_length=40)
    brand_name: Optional[str] = Field(default=None, max_length=200)
    active: Optional[bool] = None
    listed_in_discover: Optional[bool] = None
    presale_enabled: Optional[bool] = None


def _coach_out(row: Dict[str, Any]) -> Dict[str, Any]:
    """Never leak the hash; expose whether a password is set."""
    return {
        "id": row.get("id"),
        "name": row.get("name"),
        "email": row.get("email"),
        "handle": row.get("handle"),
        "brand_name": row.get("brand_name"),
        "active": row.get("active"),
        "listed_in_discover": row.get("listed_in_discover", True),
        "created_at": row.get("created_at"),
        "has_password": bool(row.get("password_hash")),
        "has_passcode": bool(row.get("passcode_hash")),
    }


def _coach_detail_out(row: Dict[str, Any]) -> Dict[str, Any]:
    """Full admin profile view — still never leaks password/passcode hashes."""
    return {
        **_coach_out(row),
        "bio": row.get("bio"),
        "pitch": row.get("pitch"),
        "photo_url": row.get("photo_url"),
        "timezone": row.get("timezone"),
        "onboarded_at": row.get("onboarded_at"),
        "password_set_at": row.get("password_set_at"),
        "founder_price_cents": row.get("founder_price_cents"),
        "steady_price_cents": row.get("steady_price_cents"),
        "cohort_cap": row.get("cohort_cap"),
        "one_on_one_capacity": row.get("one_on_one_capacity"),
        "one_on_one_price_cents": row.get("one_on_one_price_cents"),
        "is_accepting_one_on_one": row.get("is_accepting_one_on_one"),
    }


def _coach_stats(supa: Any, coach_id: str) -> Dict[str, int]:
    empty = {
        "clients_total": 0,
        "clients_active": 0,
        "clients_waitlist": 0,
        "clients_paused": 0,
        "clients_cancelled": 0,
        "programs_count": 0,
    }
    try:
        clients = (
            supa.table("coaching_clients")
            .select("status")
            .eq("coach_id", coach_id)
            .execute()
            .data
            or []
        )
        programs = (
            supa.table("coaching_programs")
            .select("id", count="exact")
            .eq("coach_id", coach_id)
            .execute()
        )
        programs_count = getattr(programs, "count", None)
        if programs_count is None:
            programs_count = len(programs.data or [])

        by_status: Dict[str, int] = {}
        for client in clients:
            status = str(client.get("status") or "unknown")
            by_status[status] = by_status.get(status, 0) + 1

        return {
            "clients_total": len(clients),
            "clients_active": by_status.get("active", 0),
            "clients_waitlist": by_status.get("waitlist", 0),
            "clients_paused": by_status.get("paused", 0),
            "clients_cancelled": by_status.get("cancelled", 0),
            "programs_count": int(programs_count or 0),
        }
    except Exception:
        return empty


def _fetch_coach_row(supa: Any, coach_id: str) -> Optional[Dict[str, Any]]:
    """Load a coach row, falling back to fewer columns on older schemas."""
    last_exc: Optional[Exception] = None
    for select in (_DETAIL_SELECT, _DETAIL_CORE_SELECT, _SELECT):
        try:
            res = (
                supa.table("coaching_coaches")
                .select(select)
                .eq("id", coach_id)
                .limit(1)
                .execute()
            )
            if res.data:
                return res.data[0]
            return None
        except Exception as exc:
            last_exc = exc
            continue
    if last_exc:
        raise last_exc
    return None


def _fetch_onboarding_row(supa: Any, coach_id: str) -> Optional[Dict[str, Any]]:
    try:
        res = (
            supa.table("coaching_coach_onboarding")
            .select(_ONBOARDING_SELECT)
            .eq("coach_id", coach_id)
            .limit(1)
            .execute()
        )
        return res.data[0] if res.data else None
    except Exception:
        return None


@router.get("/coaches")
def list_coaches() -> List[Dict[str, Any]]:
    try:
        supa = get_coaching_supabase()
        try:
            res = (
                supa.table("coaching_coaches")
                .select(_SELECT)
                .order("created_at", desc=True)
                .execute()
            )
        except Exception:
            # Pre-migration 154 tenants.
            res = (
                supa.table("coaching_coaches")
                .select(_SELECT_LEGACY)
                .order("created_at", desc=True)
                .execute()
            )
        return [_coach_out(r) for r in (res.data or [])]
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Failed to list coaches: {exc}") from exc


@router.get("/communities")
def list_communities() -> List[Dict[str, Any]]:
    """Active coaching communities for admin claim-code minting."""
    try:
        return list_active_communities_for_admin()
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500, detail=f"Failed to list communities: {exc}"
        ) from exc


@router.get("/coaches/{coach_id}")
def get_coach(coach_id: str) -> Dict[str, Any]:
    try:
        supa = get_coaching_supabase()
        row = _fetch_coach_row(supa, coach_id)
        if not row:
            raise HTTPException(status_code=404, detail="Coach not found.")

        return {
            "coach": _coach_detail_out(row),
            "onboarding": _fetch_onboarding_row(supa, coach_id),
            "stats": _coach_stats(supa, coach_id),
        }
    except HTTPException:
        raise
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Failed to load coach: {exc}") from exc


def _is_missing_listed_column(exc: BaseException) -> bool:
    text = str(exc).lower()
    return "listed_in_discover" in text and (
        "column" in text or "schema cache" in text or "does not exist" in text
    )


@router.post("/coaches", status_code=status.HTTP_201_CREATED)
def create_coach(body: CoachCreateRequest) -> Dict[str, Any]:
    payload: Dict[str, Any] = {
        "name": body.name.strip(),
        "email": body.email.strip().lower(),
        "active": body.active,
        "listed_in_discover": body.listed_in_discover,
    }
    if body.handle:
        payload["handle"] = body.handle.strip().lower()
    if body.brand_name:
        payload["brand_name"] = body.brand_name.strip()
    if body.password:
        payload["password_hash"] = hash_password(body.password)

    try:
        res = get_coaching_supabase().table("coaching_coaches").insert(payload).execute()
        if not res.data:
            raise HTTPException(status_code=400, detail="Coach not created.")
        return _coach_out(res.data[0])
    except HTTPException:
        raise
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        if _is_missing_listed_column(exc):
            raise HTTPException(
                status_code=400,
                detail=f"Test coach flag needs DB migration. {_LISTED_IN_DISCOVER_HINT}",
            ) from exc
        # Most likely a unique-violation on email/handle.
        raise HTTPException(status_code=400, detail=f"Could not create coach: {exc}") from exc


@router.patch("/coaches/{coach_id}")
def update_coach(coach_id: str, body: CoachUpdateRequest) -> Dict[str, Any]:
    # Keep falsey booleans (listed_in_discover=False marks a test coach).
    raw = body.model_dump(exclude_unset=True)
    patch: Dict[str, Any] = {}
    for key, value in raw.items():
        if key == "listed_in_discover" or value is not None:
            patch[key] = value
    if "email" in patch:
        patch["email"] = str(patch["email"]).strip().lower()
    if "handle" in patch:
        patch["handle"] = str(patch["handle"]).strip().lower()
    if not patch:
        raise HTTPException(status_code=400, detail="No fields to update.")
    try:
        res = (
            get_coaching_supabase()
            .table("coaching_coaches")
            .update(patch)
            .eq("id", coach_id)
            .execute()
        )
        if not res.data:
            raise HTTPException(status_code=404, detail="Coach not found.")
        return _coach_out(res.data[0])
    except HTTPException:
        raise
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        if _is_missing_listed_column(exc):
            raise HTTPException(
                status_code=400,
                detail=f"Test coach flag needs DB migration. {_LISTED_IN_DISCOVER_HINT}",
            ) from exc
        raise HTTPException(status_code=400, detail=f"Could not update coach: {exc}") from exc


@router.delete("/coaches/{coach_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_coach(coach_id: str) -> None:
    try:
        res = (
            get_coaching_supabase()
            .table("coaching_coaches")
            .delete()
            .eq("id", coach_id)
            .execute()
        )
        if not res.data:
            raise HTTPException(status_code=404, detail="Coach not found.")
        return None
    except HTTPException:
        raise
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not delete coach: {exc}") from exc


@router.post("/coaches/{coach_id}/password")
def set_password(coach_id: str, body: PasswordRequest) -> Dict[str, Any]:
    try:
        res = (
            get_coaching_supabase()
            .table("coaching_coaches")
            .update(
                {
                    "password_hash": hash_password(body.password),
                    "password_set_at": "now()",
                }
            )
            .eq("id", coach_id)
            .execute()
        )
        if not res.data:
            raise HTTPException(status_code=404, detail="Coach not found.")
        return _coach_out(res.data[0])
    except HTTPException:
        raise
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Could not set password: {exc}") from exc


@router.post("/coaches/{coach_id}/avatar")
async def upload_coach_avatar(
    coach_id: str,
    file: UploadFile = File(...),
) -> Dict[str, Any]:
    """Upload or replace a coach's profile photo (admin override)."""
    try:
        raw = await file.read()
        if len(raw) > supabase_db.COACH_AVATAR_MAX_UPLOAD_BYTES:
            raise HTTPException(status_code=400, detail="Photo must be smaller than 50 MB.")
        url = supabase_db.upload_coach_avatar_bytes(coach_id, raw)
        supa = get_coaching_supabase()
        res = (
            supa.table("coaching_coaches")
            .update({"photo_url": url})
            .eq("id", coach_id)
            .execute()
        )
        if not res.data:
            raise HTTPException(status_code=404, detail="Coach not found.")

        ob = _fetch_onboarding_row(supa, coach_id)
        if ob:
            pub = ob.get("coach_public_profile") or {}
            if not isinstance(pub, dict):
                pub = {}
            pub = {**pub, "profile_photo_url": url}
            supa.table("coaching_coach_onboarding").update(
                {"coach_public_profile": pub}
            ).eq("coach_id", coach_id).execute()

        row = _fetch_coach_row(supa, coach_id) or res.data[0]
        return _coach_detail_out({**row, "photo_url": url})
    except HTTPException:
        raise
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not upload photo: {exc}") from exc


# ─── Storefront 2-on-1 / community ───────────────────────────────────────


class AdminDuoCoachIn(BaseModel):
    name: str = Field(..., min_length=1, max_length=120)
    handle: Optional[str] = Field(default=None, max_length=120)
    role: Optional[str] = Field(default=None, max_length=80)
    specialty: Optional[str] = Field(default=None, max_length=200)
    photoUrl: Optional[str] = Field(default=None, max_length=2000)
    href: Optional[str] = Field(default=None, max_length=2000)
    coachId: Optional[str] = Field(default=None, max_length=64)


class AdminStorefrontDuoRequest(BaseModel):
    enabled: bool = True
    layout: str = Field(default="equal")  # "equal" | "lead"
    name: Optional[str] = Field(default=None, max_length=120)
    headline: Optional[str] = Field(default=None, max_length=200)
    tagline: Optional[str] = Field(default=None, max_length=400)
    coaches: List[AdminDuoCoachIn] = Field(default_factory=list)


@router.get("/coaches/{coach_id}/duo")
def get_coach_duo(coach_id: str) -> Dict[str, Any]:
    """Read a coach's storefront 2-on-1/community config (admin override)."""
    try:
        res = (
            get_coaching_supabase()
            .table("coaching_coaches")
            .select("storefront_duo")
            .eq("id", coach_id)
            .limit(1)
            .execute()
        )
        if not res.data:
            raise HTTPException(status_code=404, detail="Coach not found.")
        row = res.data[0]
    except HTTPException:
        raise
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Failed to load duo: {exc}") from exc
    return {"duo": row.get("storefront_duo")}


@router.put("/coaches/{coach_id}/duo")
def update_coach_duo(coach_id: str, body: AdminStorefrontDuoRequest) -> Dict[str, Any]:
    """Save a coach's storefront 2-on-1/community config (admin override).

    Presentational only — same plan/price/checkout. Stored as a JSON snapshot so
    the public storefront never resolves other coaches at read time.
    """
    layout = body.layout if body.layout in ("equal", "lead") else "equal"
    config = {
        "enabled": bool(body.enabled),
        "layout": layout,
        "name": (body.name or "").strip() or None,
        "headline": (body.headline or "").strip() or None,
        "tagline": (body.tagline or "").strip() or None,
        "coaches": [c.model_dump(exclude_none=True) for c in body.coaches],
    }
    try:
        res = (
            get_coaching_supabase()
            .table("coaching_coaches")
            .update({"storefront_duo": config})
            .eq("id", coach_id)
            .execute()
        )
        if not res.data:
            raise HTTPException(status_code=404, detail="Coach not found.")
    except HTTPException:
        raise
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not save duo: {exc}") from exc
    return {"duo": config}


# ─── Payouts / transactions ──────────────────────────────────────────────


class MarkPaidRequest(BaseModel):
    reference: Optional[str] = Field(default=None, max_length=200)
    # Only settle rows up to this ISO timestamp (defaults to now). Lets admin
    # close a payout period without capturing payments that land mid-export.
    through: Optional[str] = Field(default=None, max_length=40)


def _coach_name_map(supa: Any, coach_ids: List[str]) -> Dict[str, Dict[str, Any]]:
    if not coach_ids:
        return {}
    rows = (
        supa.table("coaching_coaches")
        .select("id, name, brand_name, handle, email")
        .in_("id", list(set(coach_ids)))
        .execute()
        .data
        or []
    )
    return {r["id"]: r for r in rows}


@router.get("/payouts")
def list_payouts() -> Dict[str, Any]:
    """Per-creator payout summary: gross collected, platform fee, net owed.

    Aggregates the transactions ledger. `net_unpaid_cents` is what FitFo still
    owes each coach (paid, non-refunded rows not yet marked paid_out).
    """
    try:
        supa = get_coaching_supabase()
        txns = (
            supa.table("coaching_transactions")
            .select(
                "coach_id, gross_cents, platform_fee_cents, net_cents, "
                "stripe_fee_cents, currency, status, paid_out_at, refunded_cents"
            )
            .order("created_at", desc=True)
            .execute()
            .data
            or []
        )
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc

    agg: Dict[str, Dict[str, Any]] = {}
    totals = {
        "gross_cents": 0,
        "platform_fee_cents": 0,
        "stripe_fee_cents": 0,
        "platform_net_cents": 0,
        "net_cents": 0,
        "net_unpaid_cents": 0,
        "transactions": 0,
    }
    for t in txns:
        cid = t["coach_id"]
        a = agg.setdefault(
            cid,
            {
                "coach_id": cid,
                "currency": (t.get("currency") or "usd").upper(),
                "gross_cents": 0,
                "platform_fee_cents": 0,
                "stripe_fee_cents": 0,
                "platform_net_cents": 0,
                "net_cents": 0,
                "net_unpaid_cents": 0,
                "transactions": 0,
            },
        )
        gross = int(t.get("gross_cents") or 0)
        fee = int(t.get("platform_fee_cents") or 0)
        net = int(t.get("net_cents") or 0)
        stripe_fee = int(t.get("stripe_fee_cents") or 0)
        refunded = int(t.get("refunded_cents") or 0)
        a["gross_cents"] += gross
        a["platform_fee_cents"] += fee
        a["stripe_fee_cents"] += stripe_fee
        a["platform_net_cents"] += fee - stripe_fee
        a["net_cents"] += net
        a["transactions"] += 1
        totals["gross_cents"] += gross
        totals["platform_fee_cents"] += fee
        totals["stripe_fee_cents"] += stripe_fee
        totals["platform_net_cents"] += fee - stripe_fee
        totals["net_cents"] += net
        totals["transactions"] += 1
        if t.get("status") != "refunded" and not t.get("paid_out_at"):
            owed = net - refunded
            a["net_unpaid_cents"] += owed
            totals["net_unpaid_cents"] += owed

    names = _coach_name_map(supa, list(agg.keys()))
    rows = []
    for cid, a in agg.items():
        coach = names.get(cid, {})
        rows.append(
            {
                **a,
                "coach_name": coach.get("brand_name") or coach.get("name") or "Unknown",
                "handle": coach.get("handle"),
                "email": coach.get("email"),
            }
        )
    rows.sort(key=lambda r: r["net_unpaid_cents"], reverse=True)
    return {"coaches": rows, "totals": totals}


@router.get("/transactions")
def list_transactions(
    coach_id: Optional[str] = None,
    limit: int = 100,
    offset: int = 0,
) -> Dict[str, Any]:
    """Every coaching transaction, newest first (optionally filtered by coach)."""
    limit = max(1, min(limit, 500))
    try:
        supa = get_coaching_supabase()
        q = supa.table("coaching_transactions").select(
            "id, coach_id, offer_id, kind, gross_cents, platform_fee_cents, net_cents, "
            "stripe_fee_cents, currency, status, refunded_cents, buyer_email, "
            "stripe_checkout_session_id, stripe_subscription_id, stripe_invoice_id, "
            "paid_out_at, payout_reference, created_at"
        )
        if coach_id:
            q = q.eq("coach_id", coach_id)
        rows = (
            q.order("created_at", desc=True).range(offset, offset + limit - 1).execute().data
            or []
        )
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc

    names = _coach_name_map(supa, [r["coach_id"] for r in rows])
    for r in rows:
        coach = names.get(r["coach_id"], {})
        r["coach_name"] = coach.get("brand_name") or coach.get("name") or "Unknown"
        r["handle"] = coach.get("handle")
    return {"transactions": rows, "limit": limit, "offset": offset}


@router.post("/payouts/{coach_id}/mark-paid")
def mark_payout_paid(coach_id: str, body: MarkPaidRequest) -> Dict[str, Any]:
    """Mark a coach's outstanding transactions as settled (FitFo paid them)."""
    try:
        supa = get_coaching_supabase()
        through = body.through or "now()"
        patch = {"paid_out_at": through if body.through else "now()"}
        if body.reference:
            patch["payout_reference"] = body.reference
        q = (
            supa.table("coaching_transactions")
            .update(patch)
            .eq("coach_id", coach_id)
            .is_("paid_out_at", "null")
            .neq("status", "refunded")
        )
        if body.through:
            q = q.lte("created_at", body.through)
        res = q.execute()
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    settled = len(res.data or [])
    return {"ok": True, "coach_id": coach_id, "settled": settled}


# ─── Escrow payouts (Stripe Express) ─────────────────────────────────────
#
# Full admin control over the automated payout pipeline: see every coach's
# Connect/banking state, freeze/unfreeze payouts, force-release or pull back
# escrowed money, approve coach "release my on-hold money" requests, convert
# legacy pre-escrow ledger rows, and manage duo partnerships/splits.


class FreezeRequest(BaseModel):
    frozen: bool


class PlatformFeeRequest(BaseModel):
    platform_fee_bps: int = Field(..., ge=0, le=5000)


class PartnershipUpsertRequest(BaseModel):
    coach_a: str = Field(..., min_length=1)
    coach_b: str = Field(..., min_length=1)
    coach_a_share_bps: int = Field(default=5000, ge=1, le=9999)
    active: bool = True


def _payouts_service():
    from app.services import coaching_payouts

    return coaching_payouts


@router.get("/escrow/overview")
def escrow_overview() -> Dict[str, Any]:
    """Per-coach payout control panel (connect state, buckets, open requests)."""
    try:
        return _payouts_service().admin_escrow_overview()
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.get("/escrow/allocations")
def escrow_allocations(
    coach_id: Optional[str] = None,
    status: Optional[str] = None,
    limit: int = 200,
) -> Dict[str, Any]:
    try:
        rows = _payouts_service().admin_list_allocations(coach_id, status, limit)
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    return {"allocations": rows}


@router.post("/escrow/allocations/{allocation_id}/release")
def escrow_release_allocation(allocation_id: str) -> Dict[str, Any]:
    """Skip the remaining window and transfer this allocation now."""
    try:
        return _payouts_service().admin_release_allocation_now(allocation_id)
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@router.post("/escrow/allocations/{allocation_id}/hold")
def escrow_hold_allocation(allocation_id: str) -> Dict[str, Any]:
    """Pull a pending allocation back into pre-escrow (needs approval to move)."""
    try:
        return _payouts_service().admin_hold_allocation(allocation_id)
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@router.post("/escrow/allocations/{allocation_id}/cancel")
def escrow_cancel_allocation(allocation_id: str) -> Dict[str, Any]:
    try:
        return _payouts_service().admin_cancel_allocation(allocation_id)
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@router.post("/escrow/coaches/{coach_id}/freeze")
def escrow_freeze_coach(coach_id: str, body: FreezeRequest) -> Dict[str, Any]:
    """Kill-switch: while frozen the worker never sends this coach money."""
    try:
        return _payouts_service().admin_set_payouts_frozen(coach_id, body.frozen)
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.post("/escrow/coaches/{coach_id}/platform-fee")
def escrow_set_platform_fee(
    coach_id: str, body: PlatformFeeRequest
) -> Dict[str, Any]:
    """Set this coach's FitFo platform fee (future payments only)."""
    try:
        return _payouts_service().admin_set_platform_fee_bps(
            coach_id, body.platform_fee_bps
        )
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except ValueError as exc:
        detail = str(exc)
        if detail == "coach_not_found":
            raise HTTPException(status_code=404, detail="Coach not found.") from exc
        raise HTTPException(status_code=400, detail=detail) from exc


@router.post("/escrow/coaches/{coach_id}/release-now")
def escrow_release_coach_now(coach_id: str) -> Dict[str, Any]:
    """Release everything FitFo holds for this coach (escrow + pre-escrow +
    legacy ledger rows). Transfers only go out if their Express account is
    payout-ready and not frozen; otherwise the money parks as on_hold."""
    try:
        return _payouts_service().admin_release_coach_now(coach_id)
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.post("/escrow/coaches/{coach_id}/verify-bank")
def escrow_verify_bank(coach_id: str) -> Dict[str, Any]:
    """(Re)send the $0.05 bank verification test deposit to this coach."""
    try:
        return _payouts_service().admin_send_bank_verification(coach_id)
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001 - Stripe unreachable/misconfigured
        raise HTTPException(status_code=502, detail="verification_failed") from exc


@router.post("/escrow/coaches/{coach_id}/convert-legacy")
def escrow_convert_legacy(coach_id: str) -> Dict[str, Any]:
    """Move pre-system ledger rows into the escrow pipeline (due immediately)."""
    try:
        converted = _payouts_service().admin_convert_legacy_transactions(coach_id)
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    return {"converted": converted}


@router.post("/escrow/requests/{request_id}/approve")
def escrow_approve_request(request_id: str) -> Dict[str, Any]:
    try:
        return _payouts_service().admin_decide_payout_request(request_id, approve=True)
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@router.post("/escrow/requests/{request_id}/deny")
def escrow_deny_request(request_id: str) -> Dict[str, Any]:
    try:
        return _payouts_service().admin_decide_payout_request(request_id, approve=False)
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@router.post("/escrow/run-release")
def escrow_run_release() -> Dict[str, Any]:
    """Manually kick the transfer worker (it also runs hourly on a schedule)."""
    try:
        return {"stats": _payouts_service().release_due_escrow(limit=500)}
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.get("/partnerships")
def list_partnerships() -> Dict[str, Any]:
    try:
        return {"partnerships": _payouts_service().admin_list_partnerships()}
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.post("/partnerships")
def upsert_partnership(body: PartnershipUpsertRequest) -> Dict[str, Any]:
    """Admin override: create/update/deactivate a payout duo directly."""
    try:
        return _payouts_service().admin_upsert_partnership(
            body.coach_a,
            body.coach_b,
            coach_a_share_bps=body.coach_a_share_bps,
            active=body.active,
        )
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


# ─── Presale leads ───────────────────────────────────────────────────────


@router.get("/coaches/{coach_id}/presale")
def list_presale_leads(coach_id: str) -> Dict[str, Any]:
    """Pre-launch interest signups for a coach (newest first) + counts."""
    try:
        supa = get_coaching_supabase()
        # Pool leads across the coach's community so the owner and every partner
        # show the same combined waitlist total in the admin.
        rows = coaching_public.fetch_community_presale_leads(coach_id)
        coach = (
            supa.table("coaching_coaches")
            .select("presale_enabled")
            .eq("id", coach_id)
            .limit(1)
            .execute()
            .data
        )
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    return {
        "coach_id": coach_id,
        "presale_enabled": bool(coach and coach[0].get("presale_enabled")),
        "total": len(rows),
        "notified": sum(1 for r in rows if r.get("notified_at")),
        "pending": sum(1 for r in rows if not r.get("notified_at")),
        "email_total": sum(1 for r in rows if "@" in str(r.get("email") or "")),
        "email_notified": sum(
            1 for r in rows if r.get("email_notified_at")
        ),
        "email_pending": sum(
            1
            for r in rows
            if "@" in str(r.get("email") or "") and not r.get("email_notified_at")
        ),
        "sms_configured": twilio_sms.sms_configured(),
        "email_configured": email_send.email_configured(),
        "leads": rows,
    }


@router.get("/coaches/{coach_id}/live-sessions")
def list_coach_live_sessions_admin(coach_id: str) -> Dict[str, Any]:
    """Live sessions for a coach community — used by admin webinar funnel UI."""
    from app.services.coaching_live import _list_sessions_for_community, derive_status

    try:
        rows = _list_sessions_for_community(coach_id)
    except Exception as exc:
        raise HTTPException(
            status_code=500, detail=f"Failed to list live sessions: {exc}"
        ) from exc

    sessions: List[Dict[str, Any]] = []
    for row in rows:
        if not isinstance(row, dict):
            continue
        sessions.append(
            {
                "id": row.get("id"),
                "title": row.get("title"),
                "status": derive_status(row),
                "is_public": bool(row.get("is_public")),
                "scheduled_start_at": row.get("scheduled_start_at"),
                "started_at": row.get("started_at"),
                "ended_at": row.get("ended_at"),
            }
        )
    return {"coach_id": coach_id, "sessions": sessions}


@router.get("/coaches/{coach_id}/webinar-funnel")
def get_coach_webinar_funnel(
    coach_id: str,
    session_id: str,
) -> Dict[str, Any]:
    """Signup vs attendance for webinar RSVPs against one live session."""
    from app.services import coaching_webinar_funnel

    sid = (session_id or "").strip()
    if not sid:
        raise HTTPException(status_code=400, detail="session_id is required.")
    try:
        return coaching_webinar_funnel.build_webinar_funnel(
            coach_id=coach_id,
            session_id=sid,
        )
    except LookupError:
        raise HTTPException(status_code=404, detail="Live session not found.") from None
    except PermissionError:
        raise HTTPException(
            status_code=403, detail="Session does not belong to this coach community."
        ) from None
    except Exception as exc:
        raise HTTPException(
            status_code=500, detail=f"Failed to build webinar funnel: {exc}"
        ) from exc


class CoachPresaleBlastRequest(BaseModel):
    message: str = Field(min_length=1, max_length=1200)
    only_pending: bool = Field(default=True)
    dry_run: bool = Field(default=True)
    limit: Optional[int] = Field(default=None, ge=1, le=50_000)
    source: Optional[str] = Field(default=None, max_length=64)
    webinar_audience: Optional[str] = Field(
        default=None,
        description="signed_up | attended | no_show | unmatched_signups (requires session_id)",
    )
    session_id: Optional[str] = Field(default=None, max_length=64)


@router.post("/coaches/{coach_id}/presale/blast")
def send_coach_presale_blast(
    coach_id: str,
    body: CoachPresaleBlastRequest,
    background_tasks: BackgroundTasks,
) -> Dict[str, Any]:
    """Text this coach's presale waitlist via Twilio. Preview with dry_run=true."""
    from app.services import coaching_presale_blast as blast

    message = body.message.strip()
    if not message:
        raise HTTPException(status_code=400, detail="Message is required.")

    candidates = blast.count_candidates(
        coach_id,
        only_pending=body.only_pending,
        limit=body.limit,
        source=body.source,
        webinar_audience=body.webinar_audience,
        session_id=body.session_id,
    )

    if body.dry_run:
        return blast.result_to_dict(
            blast.PresaleBlastResult(
                candidates=candidates,
                sent=0,
                failed=0,
                dry_run=True,
                queued=False,
            )
        )

    if not twilio_sms.sms_configured():
        raise HTTPException(
            status_code=503,
            detail=(
                "Twilio SMS is not configured. Set TWILIO_SMS_ENABLED=1 and "
                "TWILIO_MESSAGING_SERVICE_SID or TWILIO_SMS_FROM on the API."
            ),
        )

    background_tasks.add_task(
        blast.run_blast,
        coach_id,
        message=message,
        only_pending=body.only_pending,
        limit=body.limit,
        source=body.source,
        webinar_audience=body.webinar_audience,
        session_id=body.session_id,
    )
    return blast.result_to_dict(
        blast.PresaleBlastResult(
            candidates=candidates,
            sent=0,
            failed=0,
            dry_run=False,
            queued=True,
        )
    )


@router.post("/coaches/{coach_id}/presale/email-blast")
def send_coach_presale_email_blast(
    coach_id: str,
    body: CoachPresaleBlastRequest,
    background_tasks: BackgroundTasks,
) -> Dict[str, Any]:
    """Email this coach's presale waitlist via Resend. Preview with dry_run=true."""
    from app.services import coaching_presale_blast as blast

    message = body.message.strip()
    if not message:
        raise HTTPException(status_code=400, detail="Message is required.")

    candidates = blast.count_email_candidates(
        coach_id, only_pending=body.only_pending, limit=body.limit
    )

    if body.dry_run:
        return blast.result_to_dict(
            blast.PresaleBlastResult(
                candidates=candidates,
                sent=0,
                failed=0,
                dry_run=True,
                queued=False,
            )
        )

    if not email_send.email_configured():
        raise HTTPException(
            status_code=503,
            detail="RESEND_API_KEY is not configured — emails cannot send.",
        )

    try:
        supa = get_coaching_supabase()
        coach = (
            supa.table("coaching_coaches")
            .select("name, brand_name")
            .eq("id", coach_id)
            .limit(1)
            .execute()
            .data
        )
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc

    coach_row = coach[0] if coach else {}
    coach_label = (
        str(coach_row.get("brand_name") or coach_row.get("name") or "").strip()
        or "Your coach"
    )

    background_tasks.add_task(
        _run_coach_presale_email_blast_task,
        coach_id,
        message=message,
        coach_label=coach_label,
        only_pending=body.only_pending,
        limit=body.limit,
    )
    return blast.result_to_dict(
        blast.PresaleBlastResult(
            candidates=candidates,
            sent=0,
            failed=0,
            dry_run=False,
            queued=True,
        )
    )


def _run_coach_presale_email_blast_task(
    coach_id: str,
    *,
    message: str,
    coach_label: str,
    only_pending: bool,
    limit: Optional[int],
) -> None:
    from app.services import coaching_presale_blast as blast

    try:
        blast.run_email_blast(
            coach_id,
            message=message,
            coach_label=coach_label,
            only_pending=only_pending,
            limit=limit,
        )
    except Exception:
        _LOG.exception("coach presale email blast failed coach=%s", coach_id)


class CoachPresaleReserveRetryRequest(BaseModel):
    """SMS + email blast for waitlist leads who never got card-down in Stripe."""

    message: Optional[str] = Field(default=None, max_length=1200)
    dry_run: bool = Field(default=True)
    limit: Optional[int] = Field(default=None, ge=1, le=50_000)


@router.post("/coaches/{coach_id}/presale/reserve-retry-blast")
def send_coach_presale_reserve_retry_blast(
    coach_id: str,
    body: CoachPresaleReserveRetryRequest,
    background_tasks: BackgroundTasks,
) -> Dict[str, Any]:
    """Text + email no-card leads: spot didn't save — save it now (as Jesse)."""
    from app.services import coaching_presale_blast as blast

    counts = blast.no_card_channel_counts(coach_id, limit=body.limit)
    candidates = int(counts["candidates"])

    if body.dry_run:
        return {
            "candidates": candidates,
            "with_phone": counts["with_phone"],
            "with_email": counts["with_email"],
            "sent": 0,
            "failed": 0,
            "sms_sent": 0,
            "sms_failed": 0,
            "email_sent": 0,
            "email_failed": 0,
            "dry_run": True,
            "queued": False,
        }

    sms_ok = twilio_sms.sms_configured()
    email_ok = email_send.email_configured()
    if not sms_ok and not email_ok:
        raise HTTPException(
            status_code=503,
            detail=(
                "Neither Twilio SMS nor Resend is configured — cannot send "
                "reserve-retry blast."
            ),
        )

    try:
        supa = get_coaching_supabase()
        coach = (
            supa.table("coaching_coaches")
            .select("name, brand_name, handle")
            .eq("id", coach_id)
            .limit(1)
            .execute()
            .data
        )
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc

    coach_row = coach[0] if coach else {}
    coach_label = (
        str(coach_row.get("brand_name") or coach_row.get("name") or "").strip()
        or "Your coach"
    )
    handle = str(coach_row.get("handle") or "").strip().lstrip("@").lower()
    reserve_url = (
        f"https://www.fitfo.app/{handle}" if handle else "https://www.fitfo.app"
    )

    sms_message = (body.message or "").strip() or None

    background_tasks.add_task(
        _run_coach_presale_reserve_retry_task,
        coach_id,
        coach_label=coach_label,
        reserve_url=reserve_url,
        sms_message=sms_message,
        limit=body.limit,
    )
    return {
        "candidates": candidates,
        "with_phone": counts["with_phone"],
        "with_email": counts["with_email"],
        "sent": 0,
        "failed": 0,
        "sms_sent": 0,
        "sms_failed": 0,
        "email_sent": 0,
        "email_failed": 0,
        "dry_run": False,
        "queued": True,
    }


def _run_coach_presale_reserve_retry_task(
    coach_id: str,
    *,
    coach_label: str,
    reserve_url: str,
    sms_message: Optional[str],
    limit: Optional[int],
) -> None:
    from app.services import coaching_presale_blast as blast

    try:
        blast.run_reserve_retry_blast(
            coach_id,
            coach_label=coach_label,
            reserve_url=reserve_url,
            sms_message=sms_message,
            limit=limit,
        )
    except Exception:
        _LOG.exception("coach presale reserve-retry blast failed coach=%s", coach_id)


# ── Coaching subscribers panel ───────────────────────────────────────────────
#
# One place to see everyone paying for a coach: their code status, activity,
# which coach/offer they're on, with the ability to activate/deactivate, grant
# access to any FitFo user, and text/email them. The web UI feature-detects
# these endpoints (see /subscribers/capabilities) so buttons only appear once
# this build is deployed and the relevant channel (SMS/email) is configured.

_ENT_SELECT = (
    "id, coach_id, offer_id, client_id, profile_id, access_active, status, "
    "email, stripe_subscription_id, current_period_end, cancel_at_period_end, "
    "granted_at, claimed_at, claim_code, created_at"
)


class SubscriberAccessRequest(BaseModel):
    active: bool


class SubscriberGrantRequest(BaseModel):
    coach_id: str = Field(..., min_length=1, max_length=64)
    profile_id: str = Field(..., min_length=1, max_length=64)
    offer_id: Optional[str] = Field(default=None, max_length=64)


class SubscriberMessageRequest(BaseModel):
    entitlement_ids: List[str] = Field(..., min_length=1, max_length=500)
    channel: str = Field(..., pattern="^(sms|email)$")
    body: str = Field(..., min_length=1, max_length=5000)
    subject: Optional[str] = Field(default=None, max_length=200)


def _now_iso() -> str:
    from datetime import datetime, timezone

    return datetime.now(timezone.utc).isoformat()


@router.get("/subscribers/capabilities")
def subscriber_capabilities() -> Dict[str, Any]:
    """Feature-detection probe. The web panel calls this first: a 200 means the
    backend build is deployed; the flags tell the UI which action buttons to
    show (messaging depends on Twilio/Resend being configured)."""
    return {
        "ok": True,
        "features": {
            "list": True,
            "toggle_access": True,
            "grant": True,
            "message_sms": twilio_sms.sms_configured(),
            "message_email": email_send.email_configured(),
        },
    }


def _activity_for_profiles(
    supa: Any, profile_ids: List[str]
) -> Dict[str, Dict[str, Any]]:
    """last_workout_at + 30-day workout count per profile, best-effort."""
    ids = [p for p in {str(x) for x in profile_ids if x}]
    if not ids:
        return {}
    from datetime import datetime, timedelta, timezone

    since = (datetime.now(timezone.utc) - timedelta(days=30)).isoformat()
    out: Dict[str, Dict[str, Any]] = {pid: {"last_workout_at": None, "workouts_30d": 0} for pid in ids}
    try:
        rows = (
            supa.table("completed_workouts")
            .select("user_id, completed_at")
            .in_("user_id", ids)
            .gte("completed_at", since)
            .order("completed_at", desc=True)
            .limit(5000)
            .execute()
            .data
            or []
        )
        for r in rows:
            pid = str(r.get("user_id") or "")
            if pid not in out:
                continue
            out[pid]["workouts_30d"] += 1
            ts = r.get("completed_at")
            if ts and (out[pid]["last_workout_at"] is None or ts > out[pid]["last_workout_at"]):
                out[pid]["last_workout_at"] = ts
    except Exception:  # noqa: BLE001 - activity is decoration, never fail the list
        _LOG.exception("subscriber activity lookup failed")
    return out


@router.get("/subscribers")
def list_subscribers(
    coach_id: str = "",
    status_filter: str = "",
    search: str = "",
    limit: int = 200,
    offset: int = 0,
) -> Dict[str, Any]:
    """All coaching entitlements enriched with coach, offer, profile, and
    activity. Optional filters: coach_id, status_filter (active|inactive),
    and a free-text search over name/username/email/phone/claim_code."""
    limit = max(1, min(limit, 500))
    offset = max(0, offset)
    supa = get_coaching_supabase()

    query = supa.table("coaching_entitlements").select(_ENT_SELECT)
    if coach_id:
        query = query.eq("coach_id", coach_id)
    if status_filter == "active":
        query = query.eq("access_active", True)
    elif status_filter == "inactive":
        query = query.eq("access_active", False)
    ents = (
        query.order("created_at", desc=True)
        .range(offset, offset + limit - 1)
        .execute()
        .data
        or []
    )

    coach_ids = [e["coach_id"] for e in ents if e.get("coach_id")]
    coaches = _coach_name_map(supa, coach_ids)

    offer_ids = [e["offer_id"] for e in ents if e.get("offer_id")]
    offers: Dict[str, Dict[str, Any]] = {}
    if offer_ids:
        orows = (
            supa.table("coaching_offers")
            .select("id, name")
            .in_("id", list(set(offer_ids)))
            .execute()
            .data
            or []
        )
        offers = {o["id"]: o for o in orows}

    profile_ids = [e["profile_id"] for e in ents if e.get("profile_id")]
    profiles: Dict[str, Dict[str, Any]] = {}
    if profile_ids:
        prows = (
            supa.table("profiles")
            .select("id, full_name, username, phone, email, avatar_url, created_at")
            .in_("id", list(set(profile_ids)))
            .execute()
            .data
            or []
        )
        profiles = {p["id"]: p for p in prows}
    activity = _activity_for_profiles(supa, profile_ids)

    needle = (search or "").strip().lower()
    out: List[Dict[str, Any]] = []
    for e in ents:
        prof = profiles.get(e.get("profile_id") or "") or {}
        coach = coaches.get(e.get("coach_id") or "") or {}
        act = activity.get(e.get("profile_id") or "") or {}
        row = {
            "entitlement_id": e["id"],
            "access_active": bool(e.get("access_active")),
            "status": e.get("status"),
            "has_code": bool(e.get("claim_code")),
            "code_claimed": bool(e.get("claimed_at")),
            "claim_code": e.get("claim_code"),
            "current_period_end": e.get("current_period_end"),
            "cancel_at_period_end": bool(e.get("cancel_at_period_end")),
            "granted_at": e.get("granted_at"),
            "created_at": e.get("created_at"),
            "is_linked": bool(e.get("profile_id")),
            "coach": {
                "id": e.get("coach_id"),
                "name": coach.get("brand_name") or coach.get("name") or "—",
                "handle": coach.get("handle"),
            },
            "offer": (offers.get(e.get("offer_id") or "") or {}).get("name"),
            "profile": {
                "id": prof.get("id"),
                "full_name": prof.get("full_name"),
                "username": prof.get("username"),
                "phone": prof.get("phone"),
                "email": prof.get("email") or e.get("email"),
                "avatar_url": prof.get("avatar_url"),
            }
            if prof
            else {"email": e.get("email")},
            "activity": {
                "last_workout_at": act.get("last_workout_at"),
                "workouts_30d": act.get("workouts_30d", 0),
            },
        }
        if needle:
            hay = " ".join(
                str(v or "").lower()
                for v in [
                    row["profile"].get("full_name"),
                    row["profile"].get("username"),
                    row["profile"].get("email"),
                    row["profile"].get("phone"),
                    row.get("claim_code"),
                    row["coach"].get("name"),
                ]
            )
            if needle not in hay:
                continue
        out.append(row)

    return {"subscribers": out, "count": len(out), "limit": limit, "offset": offset}


@router.post("/subscribers/{entitlement_id}/access")
def set_subscriber_access(
    entitlement_id: str, body: SubscriberAccessRequest
) -> Dict[str, Any]:
    """Activate or deactivate a subscriber's coaching access."""
    supa = get_coaching_supabase()
    patch = {
        "access_active": body.active,
        "status": "active" if body.active else "canceled",
        "updated_at": _now_iso(),
    }
    updated = (
        supa.table("coaching_entitlements")
        .update(patch)
        .eq("id", entitlement_id)
        .execute()
        .data
        or []
    )
    if not updated:
        raise HTTPException(status_code=404, detail="Subscriber not found.")
    return {"ok": True, "entitlement_id": entitlement_id, "access_active": body.active}


@router.post("/subscribers/grant", status_code=status.HTTP_201_CREATED)
def grant_subscriber(body: SubscriberGrantRequest) -> Dict[str, Any]:
    """Give an existing FitFo user active access to a coach (admin comp/manual
    grant). Reactivates an existing entitlement for that coach+user if present,
    otherwise creates a fresh one — no Stripe, no claim code needed."""
    supa = get_coaching_supabase()

    prof = (
        supa.table("profiles")
        .select("id, email")
        .eq("id", body.profile_id)
        .limit(1)
        .execute()
        .data
        or []
    )
    if not prof:
        raise HTTPException(status_code=404, detail="User not found.")
    coach = (
        supa.table("coaching_coaches")
        .select("id")
        .eq("id", body.coach_id)
        .limit(1)
        .execute()
        .data
        or []
    )
    if not coach:
        raise HTTPException(status_code=404, detail="Coach not found.")

    now = _now_iso()
    existing = (
        supa.table("coaching_entitlements")
        .select("id")
        .eq("coach_id", body.coach_id)
        .eq("profile_id", body.profile_id)
        .limit(1)
        .execute()
        .data
        or []
    )
    if existing:
        ent_id = existing[0]["id"]
        supa.table("coaching_entitlements").update(
            {
                "access_active": True,
                "status": "active",
                "offer_id": body.offer_id,
                "updated_at": now,
            }
        ).eq("id", ent_id).execute()
        return {"ok": True, "entitlement_id": ent_id, "reactivated": True}

    payload = {
        "coach_id": body.coach_id,
        "profile_id": body.profile_id,
        "offer_id": body.offer_id,
        "email": (prof[0].get("email") or None),
        "access_active": True,
        "status": "active",
        "granted_at": now,
        "claimed_at": now,
        "created_at": now,
        "updated_at": now,
    }
    inserted = (
        supa.table("coaching_entitlements").insert(payload).execute().data or []
    )
    if not inserted:
        raise HTTPException(status_code=500, detail="Could not grant access.")
    return {"ok": True, "entitlement_id": inserted[0]["id"], "reactivated": False}


@router.get("/subscribers/user-search")
def subscriber_user_search(q: str = "", limit: int = 20) -> Dict[str, Any]:
    """Search all FitFo users to pick from when granting access."""
    needle = (q or "").strip()
    if len(needle) < 2:
        return {"users": []}
    limit = max(1, min(limit, 50))
    supa = get_coaching_supabase()
    like = f"%{needle}%"
    rows = (
        supa.table("profiles")
        .select("id, full_name, username, phone, email, avatar_url")
        .or_(
            f"full_name.ilike.{like},username.ilike.{like},"
            f"email.ilike.{like},phone.ilike.{like}"
        )
        .limit(limit)
        .execute()
        .data
        or []
    )
    return {"users": rows}


@router.post("/subscribers/message")
def message_subscribers(body: SubscriberMessageRequest) -> Dict[str, Any]:
    """Text or email selected subscribers. Reuses the same Twilio/Resend
    services as OTP and presale blasts — no new credentials."""
    if body.channel == "sms" and not twilio_sms.sms_configured():
        raise HTTPException(status_code=503, detail="SMS is not configured.")
    if body.channel == "email" and not email_send.email_configured():
        raise HTTPException(status_code=503, detail="Email is not configured.")

    supa = get_coaching_supabase()
    ents = (
        supa.table("coaching_entitlements")
        .select("id, profile_id, email")
        .in_("id", body.entitlement_ids)
        .execute()
        .data
        or []
    )
    profile_ids = [e["profile_id"] for e in ents if e.get("profile_id")]
    profiles: Dict[str, Dict[str, Any]] = {}
    if profile_ids:
        prows = (
            supa.table("profiles")
            .select("id, full_name, phone, email")
            .in_("id", list(set(profile_ids)))
            .execute()
            .data
            or []
        )
        profiles = {p["id"]: p for p in prows}

    sent = 0
    skipped = 0
    for e in ents:
        prof = profiles.get(e.get("profile_id") or "") or {}
        try:
            if body.channel == "sms":
                phone = (prof.get("phone") or "").strip()
                if not phone:
                    skipped += 1
                    continue
                twilio_sms.send_sms(to=phone, body=body.body)
            else:
                to = (prof.get("email") or e.get("email") or "").strip()
                if not to:
                    skipped += 1
                    continue
                email_send.send_email(
                    to=to,
                    subject=(body.subject or "A message from your Fitfo coach"),
                    html=f"<p>{body.body}</p>",
                    text=body.body,
                )
            sent += 1
        except Exception:  # noqa: BLE001 - one bad recipient must not abort the blast
            _LOG.exception("subscriber message failed ent=%s", e.get("id"))
            skipped += 1

    return {"ok": True, "sent": sent, "skipped": skipped, "channel": body.channel}


# ── Coaching link health (chat "not_linked" repair) ───────────────────────────


class LinkHealthRepairRequest(BaseModel):
    profile_id: str = Field(..., min_length=1, max_length=64)


class LinkHealthBatchRepairRequest(BaseModel):
    limit: int = Field(default=100, ge=1, le=500)


@router.get("/link-health")
def coaching_link_health(
    limit: int = 50,
    offset: int = 0,
    coach_id: Optional[str] = None,
) -> Dict[str, Any]:
    """Community members missing a coaching_clients roster row (blocks chat)."""
    try:
        from app.services import admin_coaching_link_health

        return admin_coaching_link_health.find_unlinked_members(
            limit=min(limit, 200),
            offset=max(offset, 0),
            coach_id=coach_id,
        )
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500, detail=f"link_health_scan_failed: {exc}"
        ) from exc


@router.get("/link-health/profile/{profile_id}")
def coaching_link_health_profile(profile_id: str) -> Dict[str, Any]:
    """Per-profile coaching link status for admin user detail."""
    try:
        from app.services import admin_coaching_link_health

        return admin_coaching_link_health.coaching_status_for_profile(profile_id)
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500, detail=f"link_health_profile_failed: {exc}"
        ) from exc


@router.post("/link-health/repair")
def coaching_link_health_repair(body: LinkHealthRepairRequest) -> Dict[str, Any]:
    """Repair coaching roster links for one FitFo profile."""
    try:
        from app.services import admin_coaching_link_health

        return admin_coaching_link_health.repair_profile_links(body.profile_id)
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500, detail=f"link_health_repair_failed: {exc}"
        ) from exc


@router.post("/link-health/repair-batch")
def coaching_link_health_repair_batch(
    body: LinkHealthBatchRepairRequest,
) -> Dict[str, Any]:
    """Repair up to ``limit`` profiles stuck without roster links."""
    try:
        from app.services import admin_coaching_link_health

        return admin_coaching_link_health.repair_unlinked_batch(limit=body.limit)
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500, detail=f"link_health_batch_failed: {exc}"
        ) from exc
