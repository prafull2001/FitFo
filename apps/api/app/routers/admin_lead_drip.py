"""Admin endpoints for the 31-day coaching lead-nurture email drip.

Auth mirrors the other admin routers: X-Admin-Token header checked against
ADMIN_API_TOKEN (plus the ADMIN_USERS_ENABLED toggle) via
``require_admin_users_access``.

Typical flow:
  1. GET  /admin/lead-drip/status                 -> counts by status.
  2. POST /admin/lead-drip/enroll {limit}          -> scan lead tables, enroll new leads.
  3. POST /admin/lead-drip/tick {limit, dry_run}   -> send everything due.
  4. GET  /admin/lead-drip/preview/{day}           -> eyeball one day's email (no send).
  5. POST /admin/lead-drip/test-send {to, days}    -> send the real series to one address.

Not registered in main.py by this file — wiring the router and the
recurring tick call is done separately.
"""

from __future__ import annotations

import logging
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import HTMLResponse
from pydantic import BaseModel, Field

from app.routers.admin_auth import require_admin_users_access
from app.services import coaching_lead_drip

router = APIRouter(prefix="/admin/lead-drip", tags=["admin-lead-drip"])
_LOG = logging.getLogger(__name__)


class EnrollRequest(BaseModel):
    limit: int = Field(default=500, ge=1, le=5000)


class TickRequest(BaseModel):
    limit: int = Field(default=200, ge=1, le=2000)
    dry_run: bool = False


class TestSendRequest(BaseModel):
    to: str
    coach_handle: Optional[str] = None
    days: Optional[List[int]] = None
    name: Optional[str] = None


@router.get("/status")
def get_status(
    email: Optional[str] = Query(default=None, description="Look up one address instead of counts."),
    _: None = Depends(require_admin_users_access),
) -> Dict[str, Any]:
    return coaching_lead_drip.drip_status(email=email)


@router.post("/enroll")
def enroll(
    request: EnrollRequest, _: None = Depends(require_admin_users_access)
) -> Dict[str, Any]:
    return coaching_lead_drip.enroll_pending_leads(limit=request.limit)


@router.post("/tick")
def tick(
    request: TickRequest, _: None = Depends(require_admin_users_access)
) -> Dict[str, Any]:
    return coaching_lead_drip.run_drip_tick(limit=request.limit, dry_run=request.dry_run)


@router.get("/preview/{day}", response_class=HTMLResponse)
def preview(
    day: int,
    coach_handle: Optional[str] = Query(default=None),
    name: Optional[str] = Query(default=None),
    _: None = Depends(require_admin_users_access),
) -> HTMLResponse:
    """Renders and returns the raw HTML for one day, so it can be eyeballed
    directly in a browser/admin iframe."""
    try:
        rendered = coaching_lead_drip.preview_day(day, coach_handle=coach_handle, name=name)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except Exception as exc:
        _LOG.warning("lead-drip preview failed day=%s coach_handle=%s: %s", day, coach_handle, exc)
        raise HTTPException(status_code=502, detail=f"Preview failed: {exc}") from exc
    return HTMLResponse(content=rendered["html"])


@router.post("/test-send")
def test_send(
    request: TestSendRequest, _: None = Depends(require_admin_users_access)
) -> Dict[str, Any]:
    try:
        return coaching_lead_drip.send_test_series(
            to=request.to,
            coach_handle=request.coach_handle,
            days=request.days,
            name=request.name,
        )
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except Exception as exc:
        _LOG.warning("lead-drip test-send failed to=%s: %s", request.to, exc)
        raise HTTPException(status_code=502, detail=f"Test send failed: {exc}") from exc
