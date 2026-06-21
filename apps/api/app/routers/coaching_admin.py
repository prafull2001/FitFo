"""Admin coach management for coaching.

Lets the FitFo admin dashboard create coaches and set their dashboard passcode
(stored as sha256 hex on coaching_coaches.passcode_hash — the same hash
require_coach verifies). Gated by the shared admin token guard.
"""

from __future__ import annotations

from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field

from app.routers.admin_auth import require_admin_users_access
from app.services.coaching_auth import hash_password
from app.services.coaching_db import SupabaseNotConfiguredError, get_coaching_supabase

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
