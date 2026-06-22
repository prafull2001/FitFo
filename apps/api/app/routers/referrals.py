"""Referral endpoints — invite code, redeem-at-signup, progress tracking."""

from __future__ import annotations

from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field

from app.routers.deps import require_profile_id
from app.services import referrals, supabase_db

router = APIRouter(prefix="/referrals", tags=["referrals"])


class RedeemRequest(BaseModel):
    code: str = Field(..., min_length=2, max_length=40)


class ReferralItem(BaseModel):
    name: str
    avatar_url: Optional[str] = None
    status: Optional[str] = None
    joined_at: Optional[str] = None


class SummaryResponse(BaseModel):
    code: str
    link: str
    referred_count: int
    rewarded_count: int
    months_earned: int
    pro_bonus_expires_at: Optional[str] = None
    referrals: List[ReferralItem]


def _profile_or_404(profile_id: str) -> Dict[str, Any]:
    profile = supabase_db.get_profile_by_id(profile_id)
    if profile is None:
        raise HTTPException(status_code=404, detail="profile_not_found")
    return profile


@router.get("/me", response_model=SummaryResponse)
def my_referrals(profile_id: str = Depends(require_profile_id)) -> SummaryResponse:
    """The current user's invite code, link, and referral progress."""
    profile = _profile_or_404(profile_id)
    return SummaryResponse(**referrals.get_summary(profile))


@router.get("/validate")
def validate_code(code: str = Query(..., min_length=2, max_length=40)) -> Dict[str, Any]:
    """Lightweight check used to confirm/prefill a code on the signup screen."""
    referrer = referrals.find_referrer_by_code(code)
    if referrer is None:
        return {"valid": False}
    return {
        "valid": True,
        "referrer_name": referrer.get("full_name") or referrer.get("username") or "a friend",
    }


@router.post("/redeem")
def redeem(
    body: RedeemRequest,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    """Apply an invite code for the signed-in (newly created) account."""
    try:
        result = referrals.redeem(new_user_id=profile_id, code=body.code)
    except referrals.ReferralError as exc:
        # 409 for state conflicts (already referred / self), 400 for bad code.
        status = 400 if exc.code in {"invalid_code", "code_unavailable"} else 409
        raise HTTPException(status_code=status, detail=exc.code) from exc
    return result
