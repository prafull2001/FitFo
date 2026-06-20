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
