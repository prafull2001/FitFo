"""Admin endpoints for manual creator payouts (three-stage authorization).

Auth mirrors the other admin routers: X-Admin-Token against ADMIN_API_TOKEN
(plus the ADMIN_USERS_ENABLED toggle).

  POST /admin/payouts                    → stage 1, draft (nothing moves)
  POST /admin/payouts/{id}/verify        → stage 2, re-type amount + name
  POST /admin/payouts/{id}/authorize     → stage 3, type token; SENDS MONEY
  POST /admin/payouts/{id}/cancel        → kill a draft/verified payout
  POST /admin/payouts/preflight          → checks only, no row written
"""

from __future__ import annotations

import logging
from typing import Any, Dict, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field

from app.routers.admin_auth import require_admin_users_access
from app.services import creator_payouts, stripe_billing

router = APIRouter(prefix="/admin/payouts", tags=["admin-payouts"])
_LOG = logging.getLogger(__name__)


class PreflightRequest(BaseModel):
    coach_id: str
    amount_cents: int = Field(gt=0)


class DraftRequest(BaseModel):
    coach_id: str
    amount_cents: int = Field(gt=0, le=creator_payouts.MAX_PAYOUT_CENTS)
    memo: str = Field(min_length=1, max_length=1000)
    currency: str = Field(default="usd", max_length=8)


class VerifyRequest(BaseModel):
    confirm_amount_cents: int = Field(gt=0)
    confirm_name: str = Field(min_length=1, max_length=200)


class AuthorizeRequest(BaseModel):
    confirm_token: str = Field(min_length=1, max_length=32)


@router.get("/config")
def get_config(_: None = Depends(require_admin_users_access)) -> Dict[str, Any]:
    """Readiness + limits for the dashboard."""
    return {
        "stripe_configured": stripe_billing.is_configured(),
        "tables_ready": creator_payouts.tables_ready(),
        "available_balance_cents": stripe_billing.available_balance_cents("usd"),
        "large_payout_cents": creator_payouts.LARGE_PAYOUT_CENTS,
        "max_payout_cents": creator_payouts.MAX_PAYOUT_CENTS,
        "verify_ttl_minutes": creator_payouts.VERIFY_TTL_MINUTES,
    }


@router.get("/recipients")
def get_recipients(_: None = Depends(require_admin_users_access)) -> Dict[str, Any]:
    """Everyone payable, with Connect readiness so the UI can explain blockers."""
    return {"recipients": creator_payouts.list_recipients()}


@router.post("/preflight")
def run_preflight(
    request: PreflightRequest, _: None = Depends(require_admin_users_access)
) -> Dict[str, Any]:
    try:
        return creator_payouts.preflight(request.coach_id, request.amount_cents)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.post("")
def create_draft(
    request: DraftRequest, _: None = Depends(require_admin_users_access)
) -> Dict[str, Any]:
    """Stage 1 — record intent. No money moves."""
    try:
        return creator_payouts.create_draft(
            coach_id=request.coach_id,
            amount_cents=request.amount_cents,
            memo=request.memo,
            currency=request.currency,
        )
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.post("/{payout_id}/verify")
def verify_payout(
    payout_id: str,
    request: VerifyRequest,
    _: None = Depends(require_admin_users_access),
) -> Dict[str, Any]:
    """Stage 2 — re-type the amount and recipient name. Still no money."""
    try:
        return creator_payouts.verify(
            payout_id=payout_id,
            confirm_amount_cents=request.confirm_amount_cents,
            confirm_name=request.confirm_name,
        )
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.post("/{payout_id}/authorize")
def authorize_payout(
    payout_id: str,
    request: AuthorizeRequest,
    _: None = Depends(require_admin_users_access),
) -> Dict[str, Any]:
    """Stage 3 — THIS SENDS MONEY. Requires the one-time code from stage 2."""
    try:
        return creator_payouts.authorize(
            payout_id=payout_id, confirm_token=request.confirm_token
        )
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=502, detail=f"Stripe transfer failed: {exc}"
        ) from exc


@router.post("/{payout_id}/cancel")
def cancel_payout(
    payout_id: str, _: None = Depends(require_admin_users_access)
) -> Dict[str, Any]:
    try:
        return creator_payouts.cancel(payout_id)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.get("")
def list_payouts(
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    _: None = Depends(require_admin_users_access),
) -> Dict[str, Any]:
    return creator_payouts.list_payouts(limit=limit, offset=offset)


@router.get("/{payout_id}")
def get_payout(
    payout_id: str, _: None = Depends(require_admin_users_access)
) -> Dict[str, Any]:
    try:
        return creator_payouts.get_payout(payout_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
