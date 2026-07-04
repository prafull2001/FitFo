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
from app.services.coaching_db import SupabaseNotConfiguredError, get_coaching_supabase

_LOG = logging.getLogger(__name__)

router = APIRouter(
    prefix="/admin/coaching",
    tags=["admin-coaching"],
    dependencies=[Depends(require_admin_users_access)],
)

_SELECT = "id, name, email, handle, brand_name, active, created_at, passcode_hash, password_hash"

_DETAIL_SELECT = (
    "id, name, email, handle, brand_name, bio, pitch, photo_url, timezone, "
    "instagram_url, tiktok_url, youtube_url, proof_line, years_training, "
    "years_coaching, clients_helped, ideal_client, "
    "active, created_at, onboarded_at, password_set_at, "
    "founder_price_cents, steady_price_cents, cohort_cap, "
    "one_on_one_capacity, one_on_one_price_cents, is_accepting_one_on_one, "
    "passcode_hash, password_hash"
)

_DETAIL_CORE_SELECT = (
    "id, name, email, handle, brand_name, bio, pitch, photo_url, timezone, "
    "active, created_at, onboarded_at, password_set_at, "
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


class PasswordRequest(BaseModel):
    password: str = Field(..., min_length=6, max_length=128)


class CoachUpdateRequest(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=200)
    email: Optional[str] = Field(default=None, min_length=3, max_length=320)
    handle: Optional[str] = Field(default=None, max_length=40)
    brand_name: Optional[str] = Field(default=None, max_length=200)
    active: Optional[bool] = None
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
        res = (
            get_coaching_supabase()
            .table("coaching_coaches")
            .select(_SELECT)
            .order("created_at", desc=True)
            .execute()
        )
        return [_coach_out(r) for r in (res.data or [])]
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Failed to list coaches: {exc}") from exc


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


@router.post("/coaches", status_code=status.HTTP_201_CREATED)
def create_coach(body: CoachCreateRequest) -> Dict[str, Any]:
    payload: Dict[str, Any] = {
        "name": body.name.strip(),
        "email": body.email.strip().lower(),
        "active": body.active,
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
        # Most likely a unique-violation on email/handle.
        raise HTTPException(status_code=400, detail=f"Could not create coach: {exc}") from exc


@router.patch("/coaches/{coach_id}")
def update_coach(coach_id: str, body: CoachUpdateRequest) -> Dict[str, Any]:
    patch = {k: v for k, v in body.model_dump(exclude_unset=True).items() if v is not None}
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


class CoachPresaleBlastRequest(BaseModel):
    message: str = Field(min_length=1, max_length=1200)
    only_pending: bool = Field(default=True)
    dry_run: bool = Field(default=True)
    limit: Optional[int] = Field(default=None, ge=1, le=50_000)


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

    if not twilio_sms.sms_configured():
        raise HTTPException(
            status_code=503,
            detail=(
                "Twilio SMS is not configured. Set TWILIO_MESSAGING_SERVICE_SID "
                "or TWILIO_SMS_FROM on the API."
            ),
        )

    background_tasks.add_task(
        blast.run_blast,
        coach_id,
        message=message,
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
