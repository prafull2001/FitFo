"""Admin business dashboard — GMV, ARR pipeline, and all closable leads."""

from __future__ import annotations

from typing import Any, Dict

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from app.routers.admin_auth import require_admin_users_access
from app.services.admin_business import get_business_overview
from app.services.coaching_db import SupabaseNotConfiguredError

router = APIRouter(
    prefix="/admin/business",
    tags=["admin-business"],
    dependencies=[Depends(require_admin_users_access)],
)


@router.get("")
def business_overview() -> Dict[str, Any]:
    try:
        return get_business_overview()
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Failed to load business overview: {exc}") from exc


class BusinessAccessCodeByPhoneRequest(BaseModel):
    phone: str = Field(min_length=7, max_length=32)
    coach_id: str | None = None


class BusinessAccessCodeLookupRequest(BaseModel):
    phone: str | None = None
    coach_id: str | None = None


def _issue_access_code_or_http(
    *,
    lead_id: str | None = None,
    phone: str | None = None,
    coach_id: str | None = None,
) -> dict[str, Any]:
    from app.services import coaching_2on1_launch as launch
    from app.services import coaching_presale_access as presale

    attempts: list = []
    if lead_id:
        attempts.extend(
            [
                lambda: launch.issue_access_code_for_lead_id(lead_id, force_new=True),
                lambda: presale.issue_access_code_for_lead_id(lead_id, force_new=True),
            ]
        )
    if phone:
        attempts.extend(
            [
                lambda: launch.issue_access_code_for_phone(phone, force_new=True),
                lambda: presale.issue_access_code_for_phone(
                    phone,
                    coach_id=coach_id,
                    force_new=True,
                ),
            ]
        )
    if not attempts:
        raise HTTPException(status_code=400, detail="Lead id or phone required")

    result: dict[str, Any] | None = None
    try:
        for attempt in attempts:
            candidate = attempt()
            if candidate and (candidate.get("access_code") or "").strip():
                result = candidate
                break
            if candidate and not result:
                result = candidate
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc

    if not result:
        raise HTTPException(status_code=404, detail="Lead not found")
    if not (result.get("access_code") or "").strip():
        raise HTTPException(
            status_code=500,
            detail="Could not mint access code — run sql/102 on Supabase",
        )
    return result


def _resolve_launch_link_or_http(*, lead_id: str | None = None, phone: str | None = None) -> dict[str, Any]:
    from app.services import coaching_2on1_launch as launch

    try:
        if lead_id:
            result = launch.resolve_launch_link_for_lead_id(lead_id)
        elif phone:
            result = launch.resolve_launch_link_for_phone(phone)
        else:
            raise HTTPException(status_code=400, detail="Lead id or phone required")
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc

    if not result or not result.get("link"):
        raise HTTPException(status_code=404, detail="Lead not found")
    return result


@router.post("/leads/{lead_id}/launch-link")
def issue_business_lead_launch_link(lead_id: str) -> dict[str, Any]:
    """Mint (if needed) a 2:1 presale lead's personal launch link for manual SMS."""
    return _resolve_launch_link_or_http(lead_id=lead_id)


@router.post("/launch-link")
def issue_business_lead_launch_link_by_phone(
    body: BusinessAccessCodeByPhoneRequest,
) -> dict[str, Any]:
    """Resolve a launch link matched by phone (manual SMS outreach)."""
    return _resolve_launch_link_or_http(phone=body.phone)


@router.post("/leads/{lead_id}/access-code")
def issue_business_lead_access_code(
    lead_id: str,
    body: BusinessAccessCodeLookupRequest | None = None,
) -> dict[str, Any]:
    """Mint (or return) a lead's community access code for manual SMS (2:1 or coach presale)."""
    lookup = body or BusinessAccessCodeLookupRequest()
    return _issue_access_code_or_http(
        lead_id=lead_id,
        phone=lookup.phone,
        coach_id=lookup.coach_id,
    )


@router.post("/access-code")
def issue_business_lead_access_code_by_phone(
    body: BusinessAccessCodeByPhoneRequest,
) -> dict[str, Any]:
    """Mint (or return) an access code matched by phone (manual SMS outreach)."""
    return _issue_access_code_or_http(phone=body.phone, coach_id=body.coach_id)
