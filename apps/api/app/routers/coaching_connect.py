"""Coach-facing Stripe Express payouts: onboarding, earnings, splits.

Coaches connect an Express account (US-only for v1) so the escrow worker can
Transfer their share of each payment 8 days after it clears. Buyers never touch
Connect — checkout stays on FitFo's platform account.
"""

from __future__ import annotations

import logging
from typing import Any, Dict, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from app.services import coaching_payouts, stripe_billing
from app.services.coaching_auth import require_coach
from app.services.coaching_db import SupabaseNotConfiguredError, get_coaching_supabase

_LOG = logging.getLogger(__name__)

router = APIRouter(prefix="/coaching", tags=["coaching-connect"])

# Express onboarding is US-only for v1 (KYC/tax ops burden). International
# buyers are unaffected — the restriction is the coach payout destination.
_SUPPORTED_COUNTRIES = {"US"}


class OnboardRequest(BaseModel):
    country: Optional[str] = Field(default="US", max_length=2)


class PayoutRequestBody(BaseModel):
    note: Optional[str] = Field(default=None, max_length=500)


class SplitProposalBody(BaseModel):
    my_share_bps: int = Field(..., ge=1, le=9999)


def _coach_full_row(coach_id: str) -> Dict[str, Any]:
    """Load Connect status columns; tolerate missing migration-172 fields."""
    select_full = (
        "id, handle, email, stripe_account_id, stripe_account_status, "
        "stripe_charges_enabled, stripe_payouts_enabled, payouts_frozen"
    )
    select_legacy = (
        "id, handle, email, stripe_account_id, stripe_account_status, "
        "stripe_charges_enabled, stripe_payouts_enabled"
    )
    for columns in (select_full, select_legacy):
        try:
            rows = (
                get_coaching_supabase()
                .table("coaching_coaches")
                .select(columns)
                .eq("id", coach_id)
                .limit(1)
                .execute()
                .data
                or []
            )
        except Exception as exc:  # noqa: BLE001
            _LOG.info("coach connect select failed (%s): %s", columns, exc)
            continue
        if not rows:
            raise HTTPException(status_code=404, detail="coach_not_found")
        row = rows[0]
        row.setdefault("payouts_frozen", False)
        return row
    raise HTTPException(status_code=503, detail="billing_unavailable")


def _connect_status_payload(coach: Dict[str, Any], *, live: bool) -> Dict[str, Any]:
    account_id = (coach.get("stripe_account_id") or "").strip()
    out: Dict[str, Any] = {
        "connected": bool(account_id),
        "status": coach.get("stripe_account_status") or "none",
        "charges_enabled": bool(coach.get("stripe_charges_enabled")),
        "payouts_enabled": bool(coach.get("stripe_payouts_enabled")),
        "payouts_frozen": bool(coach.get("payouts_frozen")),
    }
    if not account_id or not live:
        return out
    # Live sync so the dashboard reflects reality right after hosted onboarding
    # (the account.updated webhook also syncs, but don't depend on it).
    try:
        account = stripe_billing.retrieve_account(account_id)
        status = stripe_billing.normalize_account_status(account)
        get_coaching_supabase().table("coaching_coaches").update(status).eq(
            "id", coach["id"]
        ).execute()
        out.update(
            {
                "status": status["stripe_account_status"],
                "charges_enabled": status["stripe_charges_enabled"],
                "payouts_enabled": status["stripe_payouts_enabled"],
            }
        )
        if status["stripe_payouts_enabled"]:
            # Bank connected: make sure the $0.05 verification deposit went out.
            coaching_payouts.ensure_bank_verification_deposit(account)
    except Exception as exc:  # noqa: BLE001 - stale DB status is still usable
        _LOG.info("connect status live sync failed (%s): %s", coach["id"], exc)
    return out


@router.post("/connect/onboard")
def start_connect_onboarding(
    body: OnboardRequest,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """Create the coach's Express account (if needed) and return the hosted
    onboarding link. Safe to call again — expired/incomplete links just mint a
    fresh AccountLink for the same account."""
    if not stripe_billing.is_configured():
        raise HTTPException(status_code=503, detail="billing_unavailable")
    country = (body.country or "US").strip().upper()
    if country not in _SUPPORTED_COUNTRIES:
        raise HTTPException(status_code=409, detail="country_not_supported_yet")

    try:
        row = _coach_full_row(str(coach["id"]))
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc

    account_id = (row.get("stripe_account_id") or "").strip()
    try:
        if not account_id:
            account_id = stripe_billing.create_connect_account(
                email=str(row.get("email") or ""),
                coach_id=str(row["id"]),
                country=country,
            )
            get_coaching_supabase().table("coaching_coaches").update(
                {"stripe_account_id": account_id, "stripe_account_status": "pending"}
            ).eq("id", row["id"]).execute()
        url = stripe_billing.create_account_link(
            account_id=account_id,
            handle=row.get("handle"),
        )
    except stripe_billing.StripeNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        _LOG.exception("connect onboarding failed coach=%s: %s", coach.get("id"), exc)
        raise HTTPException(status_code=502, detail="connect_onboarding_failed") from exc

    return {"url": url, "account_id": account_id}


@router.get("/connect/status")
def connect_status(coach: Dict[str, Any] = Depends(require_coach)) -> Dict[str, Any]:
    try:
        row = _coach_full_row(str(coach["id"]))
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    return _connect_status_payload(row, live=stripe_billing.is_configured())


@router.get("/me/earnings")
def my_earnings(coach: Dict[str, Any] = Depends(require_coach)) -> Dict[str, Any]:
    """Available / Pending-escrow / On-hold buckets for the earnings dashboard."""
    try:
        return coaching_payouts.coach_earnings_summary(str(coach["id"]))
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001 - never blank the payouts tab
        _LOG.exception("earnings summary failed coach=%s", coach.get("id"))
        raise HTTPException(
            status_code=503,
            detail="earnings_temporarily_unavailable",
        ) from exc


@router.post("/me/payouts/request")
def request_my_payout(
    body: PayoutRequestBody,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """Ask FitFo to release on-hold (pre-escrow) money — emails support@fitfo.app."""
    try:
        return coaching_payouts.request_payout(str(coach["id"]), body.note)
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@router.get("/me/partnership")
def my_partnership(coach: Dict[str, Any] = Depends(require_coach)) -> Dict[str, Any]:
    try:
        return coaching_payouts.partnership_view(str(coach["id"]))
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001 - solo coaches / missing tables
        _LOG.info("partnership view failed coach=%s: %s", coach.get("id"), exc)
        return {"partnership": None, "proposal": None}


@router.post("/me/partnership/proposals")
def propose_partnership_split(
    body: SplitProposalBody,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """Propose a new split of the duo coach pool; the partner must accept."""
    try:
        return coaching_payouts.propose_split(str(coach["id"]), body.my_share_bps)
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@router.post("/me/partnership/proposals/{proposal_id}/accept")
def accept_partnership_split(
    proposal_id: str,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    try:
        return coaching_payouts.respond_to_split_proposal(
            str(coach["id"]), proposal_id, accept=True
        )
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@router.post("/me/partnership/proposals/{proposal_id}/reject")
def reject_partnership_split(
    proposal_id: str,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    try:
        return coaching_payouts.respond_to_split_proposal(
            str(coach["id"]), proposal_id, accept=False
        )
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
