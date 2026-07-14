"""Public coaching referral link dashboard — create links and view earnings."""

from __future__ import annotations

from typing import Any, Dict, List, Optional

from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import PlainTextResponse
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
    session_id: Optional[str] = Field(default=None, max_length=64)
    device_type: Optional[str] = Field(default=None, max_length=32)
    country_code: Optional[str] = Field(default=None, max_length=8)
    region: Optional[str] = Field(default=None, max_length=64)
    timezone: Optional[str] = Field(default=None, max_length=64)
    duration_seconds: Optional[int] = Field(default=None, ge=0, le=86_400)


class ReferralEventRequest(BaseModel):
    code: str = Field(..., min_length=4, max_length=24)
    session_id: str = Field(..., min_length=8, max_length=64)
    event_type: str = Field(..., min_length=1, max_length=40)
    step: Optional[str] = Field(default=None, max_length=64)
    duration_seconds: Optional[int] = Field(default=None, ge=0, le=86_400)
    device_type: Optional[str] = Field(default=None, max_length=32)
    country_code: Optional[str] = Field(default=None, max_length=8)
    region: Optional[str] = Field(default=None, max_length=64)
    timezone: Optional[str] = Field(default=None, max_length=64)


class ReferralDashboardResponse(BaseModel):
    view: str = "creator"
    creator_email: Optional[str] = None
    coach_handle: Optional[str] = None
    viewer_email: Optional[str] = None
    payout_model: Optional[str] = None
    payout_per_conversion_cents: Optional[int] = None
    total_payout_cents: Optional[int] = None
    processing_fee_bps_max: Optional[int] = None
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
    converters: Optional[List[Dict[str, Any]]] = None
    analytics: Optional[Dict[str, Any]] = None
    scope: Optional[str] = None
    scoped_link_id: Optional[str] = None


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


@router.get("/referrals/coaches")
def list_referral_coaches() -> Dict[str, List[Dict[str, Any]]]:
    """All coach storefronts for the referral link picker (no duo dedup)."""
    try:
        coaches = coaching_referral.list_referral_coach_options()
    except SupabaseNotConfiguredError:
        coaches = []
    return {"coaches": coaches}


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


def _request_client_ip(request: Request) -> Optional[str]:
    return coaching_referral.client_ip_from_headers(
        x_forwarded_for=request.headers.get("x-forwarded-for"),
        x_real_ip=request.headers.get("x-real-ip"),
        remote_host=request.client.host if request.client else None,
    )


@router.post("/referrals/click")
def record_referral_click(body: ReferralClickRequest, request: Request) -> Dict[str, Any]:
    """Record a storefront visit with ?ref=<code> (idempotent per page load)."""
    try:
        recorded = coaching_referral.record_referral_click(
            code=body.code,
            coach_handle=body.coach_handle,
            referrer=body.referrer,
            session_id=body.session_id,
            device_type=body.device_type,
            country_code=body.country_code,
            region=body.region,
            timezone=body.timezone,
            duration_seconds=body.duration_seconds,
            ip_address=_request_client_ip(request),
        )
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    return {"ok": recorded}


@router.post("/referrals/events")
def record_referral_event(body: ReferralEventRequest, request: Request) -> Dict[str, Any]:
    """Record funnel telemetry for a referral session."""
    try:
        recorded = coaching_referral.record_referral_event(
            code=body.code,
            session_id=body.session_id,
            event_type=body.event_type,
            step=body.step,
            duration_seconds=body.duration_seconds,
            device_type=body.device_type,
            country_code=body.country_code,
            region=body.region,
            timezone=body.timezone,
            ip_address=_request_client_ip(request),
        )
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    return {"ok": recorded}


@router.get("/referrals/dashboard", response_model=ReferralDashboardResponse)
def referral_dashboard(
    creator_email: Optional[str] = Query(default=None, min_length=3, max_length=320),
    coach_handle: Optional[str] = Query(default=None, min_length=1, max_length=64),
    viewer_email: Optional[str] = Query(default=None, min_length=3, max_length=320),
    link_id: Optional[str] = Query(default=None, min_length=8, max_length=64),
) -> Dict[str, Any]:
    """Dashboard summary: creator flat payouts or coach ARR share breakdown."""
    try:
        if coach_handle:
            if not viewer_email:
                raise coaching_referral.ReferralLinkError("creator_email_required")
            return coaching_referral.get_coach_referral_dashboard(
                coach_handle=coach_handle,
                viewer_email=viewer_email,
                link_id=link_id,
            )
        if not creator_email:
            raise coaching_referral.ReferralLinkError("creator_email_required")
        return coaching_referral.get_referral_dashboard(
            creator_email=creator_email,
            link_id=link_id,
        )
    except coaching_referral.ReferralLinkError as exc:
        raise _referral_http_error(exc) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.get("/referrals/interactions")
def referral_interactions(
    creator_email: Optional[str] = Query(default=None, min_length=3, max_length=320),
    coach_handle: Optional[str] = Query(default=None, min_length=1, max_length=64),
    viewer_email: Optional[str] = Query(default=None, min_length=3, max_length=320),
    link_id: Optional[str] = Query(default=None, min_length=8, max_length=64),
    limit: int = Query(default=250, ge=1, le=500),
) -> Dict[str, Any]:
    """Recent referral clicks and funnel events for the dashboard scope."""
    try:
        return coaching_referral.list_referral_interactions(
            creator_email=creator_email,
            coach_handle=coach_handle,
            viewer_email=viewer_email,
            link_id=link_id,
            limit=limit,
        )
    except coaching_referral.ReferralLinkError as exc:
        raise _referral_http_error(exc) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.get("/referrals/export/payout")
def export_payout_csv(
    creator_email: str = Query(..., min_length=3, max_length=320),
    days: Optional[int] = Query(default=None, ge=1, le=3650),
    link_id: Optional[str] = Query(default=None, min_length=8, max_length=64),
) -> PlainTextResponse:
    """CSV of paid conversions — required to receive public referral payouts."""
    try:
        csv_text = coaching_referral.export_creator_payout_csv(
            creator_email=creator_email,
            since_days=days,
            link_id=link_id,
        )
    except coaching_referral.ReferralLinkError as exc:
        raise _referral_http_error(exc) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    slug = creator_email.strip().lower()
    period = f"{days}d" if days else "lifetime"
    return PlainTextResponse(
        csv_text,
        media_type="text/csv",
        headers={
            "Content-Disposition": f'attachment; filename="fitfo-referral-payout-{slug}-{period}.csv"'
        },
    )


@router.get("/referrals/export/master")
def export_master_csv(
    creator_email: Optional[str] = Query(default=None, min_length=3, max_length=320),
    coach_handle: Optional[str] = Query(default=None, min_length=1, max_length=64),
    viewer_email: Optional[str] = Query(default=None, min_length=3, max_length=320),
    days: Optional[int] = Query(default=None, ge=1, le=3650),
    link_id: Optional[str] = Query(default=None, min_length=8, max_length=64),
) -> PlainTextResponse:
    """Full click/event/conversion export for analysis."""
    try:
        csv_text = coaching_referral.export_dashboard_master_csv(
            creator_email=creator_email,
            coach_handle=coach_handle,
            viewer_email=viewer_email,
            since_days=days,
            link_id=link_id,
        )
    except coaching_referral.ReferralLinkError as exc:
        raise _referral_http_error(exc) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    slug = (creator_email or coach_handle or "export").strip().lower()
    period = f"{days}d" if days else "lifetime"
    return PlainTextResponse(
        csv_text,
        media_type="text/csv",
        headers={
            "Content-Disposition": f'attachment; filename="fitfo-referral-master-{slug}-{period}.csv"'
        },
    )
