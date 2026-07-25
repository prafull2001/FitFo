"""Admin dashboard — create FitFo Pro codes and coaching claim codes."""

from __future__ import annotations

from typing import Any, Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field

from app.routers.admin_auth import require_admin_users_access
from app.services import admin_managed_codes

router = APIRouter(
    prefix="/admin/codes",
    tags=["admin-codes"],
    dependencies=[Depends(require_admin_users_access)],
)


class ProCodeCreateRequest(BaseModel):
    code: Optional[str] = Field(default=None, max_length=40)
    label: Optional[str] = Field(default=None, max_length=120)
    trial_days: Optional[int] = Field(default=3, ge=1, le=90)
    expires_at: Optional[str] = Field(
        default=None,
        description="ISO timestamp when the code stops working.",
    )
    offering_id: Optional[str] = Field(default=None, max_length=80)
    notes: Optional[str] = Field(default=None, max_length=500)


class ProPassCreateRequest(BaseModel):
    code: Optional[str] = Field(default=None, max_length=40)
    label: Optional[str] = Field(default=None, max_length=120)
    notes: Optional[str] = Field(default=None, max_length=500)


class CoachingClaimCreateRequest(BaseModel):
    community_id: str = Field(..., min_length=8)
    email: Optional[str] = Field(default=None, max_length=320)
    notes: Optional[str] = Field(default=None, max_length=500)
    # low_tier = Community $30; high_tier = 2:1 Coaching $100
    tier: Optional[Literal["low_tier", "high_tier"]] = None
    offer_id: Optional[str] = Field(default=None, max_length=64)


class CodeActiveRequest(BaseModel):
    active: bool = True


def _handle_service_error(exc: Exception) -> None:
    if isinstance(exc, LookupError):
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    raise HTTPException(status_code=500, detail=str(exc)) from exc


@router.get("")
def list_codes(
    type: Optional[Literal["pro_trial", "pro_pass"]] = None,
) -> dict[str, Any]:
    import os

    pro_codes = admin_managed_codes.list_managed_codes(code_type=type)
    coaching_claims = admin_managed_codes.list_recent_coaching_claim_codes()
    return {
        "pro_codes": pro_codes,
        "coaching_claims": coaching_claims,
        "env_pro_trial_codes": (os.environ.get("CREATOR_CODE_CODES") or "").strip(),
        "env_pro_pass_codes": (os.environ.get("CREATOR_PASS_CODES") or "").strip(),
    }


@router.post("/pro-trial", status_code=status.HTTP_201_CREATED)
def create_pro_trial_code(body: ProCodeCreateRequest) -> dict[str, Any]:
    try:
        row = admin_managed_codes.create_managed_code(
            code_type="pro_trial",
            code=body.code,
            label=body.label,
            trial_days=body.trial_days,
            expires_at=body.expires_at,
            offering_id=body.offering_id,
            notes=body.notes,
        )
    except Exception as exc:
        _handle_service_error(exc)
    return {"ok": True, "code": row}


@router.post("/pro-pass", status_code=status.HTTP_201_CREATED)
def create_pro_pass_code(body: ProPassCreateRequest) -> dict[str, Any]:
    try:
        row = admin_managed_codes.create_managed_code(
            code_type="pro_pass",
            code=body.code,
            label=body.label,
            notes=body.notes,
        )
    except Exception as exc:
        _handle_service_error(exc)
    return {"ok": True, "code": row}


@router.patch("/{code_id}")
def update_code_active(code_id: str, body: CodeActiveRequest) -> dict[str, Any]:
    try:
        row = admin_managed_codes.set_managed_code_active(code_id, active=body.active)
    except Exception as exc:
        _handle_service_error(exc)
    return {"ok": True, "code": row}


@router.post("/coaching-claim", status_code=status.HTTP_201_CREATED)
def create_coaching_claim_code(body: CoachingClaimCreateRequest) -> dict[str, Any]:
    try:
        result = admin_managed_codes.mint_coaching_claim_code(
            community_id=body.community_id,
            email=body.email,
            notes=body.notes,
            tier=body.tier,
            offer_id=body.offer_id,
        )
    except Exception as exc:
        _handle_service_error(exc)
    return {"ok": True, **result}
