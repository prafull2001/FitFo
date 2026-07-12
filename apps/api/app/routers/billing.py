from __future__ import annotations

from typing import Literal, Optional

from fastapi import APIRouter, Depends
from pydantic import BaseModel

from app.routers.deps import require_profile_id
from app.services import admin_managed_codes, creator_codes, creator_pass, supabase_db
from app.services.supabase_db import (
    CreatorCodeAlreadyRedeemedError,
    ProfileNotFoundError,
)

router = APIRouter(prefix="/billing", tags=["billing"])


class CreatorCodeValidateRequest(BaseModel):
    code: str


class CreatorCodeValidateResponse(BaseModel):
    valid: bool
    code: str
    offering_id: Optional[str] = None
    expires_at: Optional[str] = None
    reason: Optional[Literal["expired", "unknown", "not_configured"]] = None


class CreatorPassRedeemRequest(BaseModel):
    code: str


class CreatorPassRedeemResponse(BaseModel):
    ok: bool
    code: str
    reason: Optional[Literal["unknown", "not_configured"]] = None


class CreatorCodeRedeemRequest(BaseModel):
    code: str


class CreatorCodeRedeemResponse(BaseModel):
    ok: bool
    code: str
    trial_expires_at: Optional[str] = None
    reason: Optional[
        Literal["expired", "unknown", "not_configured", "already_used"]
    ] = None


@router.post("/creator-code/validate", response_model=CreatorCodeValidateResponse)
def validate_creator_code(
    body: CreatorCodeValidateRequest,
    profile_id: str = Depends(require_profile_id),
) -> CreatorCodeValidateResponse:
    _ = profile_id
    result = creator_codes.validate_creator_code(body.code)
    return CreatorCodeValidateResponse(
        valid=result.valid,
        code=result.code,
        offering_id=result.offering_id,
        expires_at=result.expires_at,
        reason=result.reason,
    )


@router.post("/creator-code/redeem", response_model=CreatorCodeRedeemResponse)
def redeem_creator_code(
    body: CreatorCodeRedeemRequest,
    profile_id: str = Depends(require_profile_id),
) -> CreatorCodeRedeemResponse:
    redemption = creator_codes.redeem_creator_code_trial(body.code)
    if not redemption.ok or not redemption.trial_expires_at:
        return CreatorCodeRedeemResponse(
            ok=False,
            code=redemption.code,
            reason=redemption.reason,
        )
    try:
        profile = supabase_db.redeem_creator_code_trial(
            profile_id,
            code=redemption.code,
            trial_expires_at=redemption.trial_expires_at,
        )
    except CreatorCodeAlreadyRedeemedError:
        return CreatorCodeRedeemResponse(
            ok=False,
            code=redemption.code,
            reason="already_used",
        )
    except ProfileNotFoundError:
        return CreatorCodeRedeemResponse(
            ok=False,
            code=redemption.code,
            reason="unknown",
        )
    if admin_managed_codes.get_active_pro_trial_row(redemption.code):
        admin_managed_codes.record_redemption("pro_trial", redemption.code)
    # Use the persisted window so the idempotent same-code case returns the
    # original expiry rather than a freshly-computed one.
    persisted_expiry = (
        profile.get("creator_code_trial_expires_at") or redemption.trial_expires_at
    )
    return CreatorCodeRedeemResponse(
        ok=True,
        code=redemption.code,
        trial_expires_at=persisted_expiry,
    )


@router.post("/creator-pass/redeem", response_model=CreatorPassRedeemResponse)
def redeem_creator_pass(
    body: CreatorPassRedeemRequest,
    profile_id: str = Depends(require_profile_id),
) -> CreatorPassRedeemResponse:
    valid, normalized, reason = creator_pass.validate_creator_pass_redeem(body.code)
    if not valid:
        return CreatorPassRedeemResponse(ok=False, code=normalized, reason=reason)
    try:
        supabase_db.redeem_creator_pass(profile_id, code=normalized)
    except ProfileNotFoundError:
        return CreatorPassRedeemResponse(
            ok=False,
            code=normalized,
            reason="unknown",
        )
    if admin_managed_codes.get_active_pro_pass_row(normalized):
        admin_managed_codes.record_redemption("pro_pass", normalized)
    return CreatorPassRedeemResponse(ok=True, code=normalized)
