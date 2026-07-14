"""Admin coaching referral oversight — master view and per-person dashboards."""

from __future__ import annotations

from typing import Any, Dict, Optional

from fastapi import APIRouter, Depends, HTTPException, Query

from app.routers.admin_auth import require_admin_users_access
from app.services import coaching_referral
from app.services.coaching_db import SupabaseNotConfiguredError

router = APIRouter(
    prefix="/admin/referrals",
    tags=["admin-referrals"],
    dependencies=[Depends(require_admin_users_access)],
)


def _http_error(exc: coaching_referral.ReferralLinkError) -> HTTPException:
    status_by_code = {
        "coach_handle_required": 422,
        "creator_email_required": 422,
        "link_not_found": 404,
    }
    return HTTPException(status_code=status_by_code.get(exc.code, 400), detail=exc.code)


@router.get("/master")
def admin_referrals_master() -> Dict[str, Any]:
    try:
        return coaching_referral.get_admin_referrals_master()
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.get("/dashboard")
def admin_referrals_dashboard(
    creator_email: Optional[str] = Query(default=None, max_length=320),
    coach_handle: Optional[str] = Query(default=None, max_length=64),
    viewer_email: Optional[str] = Query(default=None, max_length=320),
    link_id: Optional[str] = Query(default=None, max_length=64),
) -> Dict[str, Any]:
    try:
        return coaching_referral.get_admin_referrals_dashboard(
            creator_email=creator_email,
            coach_handle=coach_handle,
            viewer_email=viewer_email,
            link_id=link_id,
        )
    except coaching_referral.ReferralLinkError as exc:
        raise _http_error(exc) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.get("/interactions")
def admin_referrals_interactions(
    creator_email: Optional[str] = Query(default=None, max_length=320),
    coach_handle: Optional[str] = Query(default=None, max_length=64),
    viewer_email: Optional[str] = Query(default=None, max_length=320),
    link_id: Optional[str] = Query(default=None, max_length=64),
    all_links: bool = Query(default=False),
    limit: int = Query(default=250, ge=1, le=500),
) -> Dict[str, Any]:
    try:
        return coaching_referral.list_admin_referral_interactions(
            creator_email=creator_email,
            coach_handle=coach_handle,
            viewer_email=viewer_email,
            link_id=link_id,
            all_links=all_links,
            limit=limit,
        )
    except coaching_referral.ReferralLinkError as exc:
        raise _http_error(exc) from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
