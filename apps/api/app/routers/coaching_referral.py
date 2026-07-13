"""Public coaching referral link dashboard — create links and view ARR earnings."""

from __future__ import annotations

from typing import Any, Dict, List, Optional

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, Field

from app.services import coaching_referral
from app.services.coaching_db import SupabaseNotConfiguredError

router = APIRouter(prefix="/coaching", tags=["coaching-referrals"])


class CreateReferralLinkRequest(BaseModel):
    label: str = Field(..., min_length=1, max_length=120)
    creator_name: str = Field(..., min_length=1, max_length=80)
    coach_handle: str = Field(..., min_length=1, max_length=64)
    creator_email: Optional[str] = Field(default=None, max_length=320)


class ReferralLinkResponse(BaseModel):
    id: str
    code: str
    label: str
    creator_name: str
    creator_email: Optional[str] = None
    coach_id: str
    coach_handle: str
    url: str
    created_at: Optional[str] = None
    stats: Optional[Dict[str, Any]] = None


class ReferralClickRequest(BaseModel):
    code: str = Field(..., min_length=4, max_length=24)
    coach_handle: Optional[str] = Field(default=None, max_length=64)
    referrer: Optional[str] = Field(default=None, max_length=500)


class ReferralDashboardResponse(BaseModel):
    view: str = "creator"
    creator_email: Optional[str] = None
    coach_handle: Optional[str] = None
    viewer_email: Optional[str] = None
    share_bps: int
    share_percent: float
    totals: Dict[str, Any]
    own_totals: Optional[Dict[str, Any]] = None
    partner_totals: Optional[Dict[str, Any]] = None
    funnel: Dict[str, Any]
    own_funnel: Optional[Dict[str, Any]] = None
    partner_funnel: Optional[Dict[str, Any]] = None
    timeseries: Dict[str, Any]
    own_timeseries: Optional[Dict[str, Any]] = None
    links: List[Dict[str, Any]]
    partner_links: Optional[List[Dict[str, Any]]] = None


def _referral_http_error(exc: coaching_referral.ReferralLinkError) -> HTTPException:
    status_by_code = {
        "coach_not_found": 404,
        "coach_handle_required": 422,
        "label_required": 422,
        "creator_name_required": 422,
        "creator_email_required": 422,
    }
    return HTTPException(
        status_code=status_by_code.get(exc.code, 400),
        detail=exc.code,
    )


@router.post("/referrals/links", response_model=ReferralLinkResponse)
def create_referral_link(body: CreateReferralLinkRequest) -> Dict[str, Any]:
    """Create a trackable referral link for a coach storefront."""
    try:
        return coaching_referral.create_referral_link(
            label=body.label,
            creator_name=body.creator_name,
            coach_handle=body.coach_handle,
            creator_email=body.creator_email,
        )
    except coaching_referral.ReferralLinkError as exc:
        raise _referral_http_error(exc) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.get("/referrals/links", response_model=List[ReferralLinkResponse])
def list_referral_links(
    creator_email: Optional[str] = Query(default=None, max_length=320),
    code: Optional[str] = Query(default=None, min_length=4, max_length=24),
) -> List[Dict[str, Any]]:
    """List referral links for a creator email, or fetch a single link by code."""
    if not creator_email and not code:
        raise HTTPException(status_code=422, detail="creator_email_or_code_required")
    try:
        return coaching_referral.list_referral_links(
            creator_email=creator_email,
            code=code,
        )
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.post("/referrals/click")
def record_referral_click(body: ReferralClickRequest) -> Dict[str, Any]:
    """Record a storefront visit with ?ref=<code> (idempotent per page load)."""
    try:
        recorded = coaching_referral.record_referral_click(
            code=body.code,
            coach_handle=body.coach_handle,
            referrer=body.referrer,
        )
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    return {"ok": recorded}


@router.get("/referrals/dashboard", response_model=ReferralDashboardResponse)
def referral_dashboard(
    creator_email: Optional[str] = Query(default=None, min_length=3, max_length=320),
    coach_handle: Optional[str] = Query(default=None, min_length=1, max_length=64),
    viewer_email: Optional[str] = Query(default=None, min_length=3, max_length=320),
) -> Dict[str, Any]:
    """Dashboard summary: creator earnings or coach storefront referral breakdown."""
    try:
        if coach_handle:
            if not viewer_email:
                raise coaching_referral.ReferralLinkError("creator_email_required")
            return coaching_referral.get_coach_referral_dashboard(
                coach_handle=coach_handle,
                viewer_email=viewer_email,
            )
        if not creator_email:
            raise coaching_referral.ReferralLinkError("creator_email_required")
        return coaching_referral.get_referral_dashboard(creator_email=creator_email)
    except coaching_referral.ReferralLinkError as exc:
        raise _referral_http_error(exc) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
