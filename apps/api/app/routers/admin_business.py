"""Admin business dashboard — GMV, ARR pipeline, and all closable leads."""

from __future__ import annotations

import logging
from typing import Any, Dict

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException
from pydantic import BaseModel, Field

from app.routers.admin_auth import require_admin_users_access
from app.services import email_send
from app.services.admin_business import (
    get_business_overview,
    list_failed_payments,
    run_failed_payment_email_blast,
)
from app.services.coaching_db import SupabaseNotConfiguredError
from app.services.failed_payment_recovery import (
    run_account_grant_blast,
    run_account_grant_preview,
)

_LOG = logging.getLogger(__name__)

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


@router.get("/failed-payments")
def get_failed_payments() -> Dict[str, Any]:
    """Past-due coaching subscriptions (renewal charge failed) with emails."""
    try:
        return list_failed_payments()
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500, detail=f"Failed to load failed payments: {exc}"
        ) from exc


class FailedPaymentBlastRequest(BaseModel):
    dry_run: bool = False
    limit: int | None = Field(default=None, ge=1, le=500)


@router.post("/failed-payments/email-blast")
def send_failed_payment_email_blast(
    body: FailedPaymentBlastRequest,
    background_tasks: BackgroundTasks,
) -> Dict[str, Any]:
    """Email every past-due subscriber that their payment failed (Resend)."""
    try:
        candidates = list_failed_payments()["count"]
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc

    if body.limit is not None:
        candidates = min(candidates, body.limit)

    if body.dry_run:
        return {"candidates": candidates, "sent": 0, "failed": 0, "dry_run": True, "queued": False}

    if not email_send.email_configured():
        raise HTTPException(
            status_code=503,
            detail="RESEND_API_KEY is not configured — emails cannot send.",
        )

    background_tasks.add_task(_run_failed_payment_blast_task, limit=body.limit)
    return {"candidates": candidates, "sent": 0, "failed": 0, "dry_run": False, "queued": True}


def _run_failed_payment_blast_task(*, limit: int | None) -> None:
    try:
        result = run_failed_payment_email_blast(limit=limit)
        _LOG.info("failed-payment email blast finished: %s", result)
    except Exception:
        _LOG.exception("failed-payment email blast crashed")


class FailedPaymentAccountBlastRequest(BaseModel):
    limit: int | None = Field(default=None, ge=1, le=500)


class FailedPaymentAccountPreviewRequest(BaseModel):
    limit: int | None = Field(default=None, ge=1, le=500)
    to: str | None = Field(default=None, max_length=320)


@router.post("/failed-payments/account-blast/preview")
def preview_failed_payment_account_blast(
    body: FailedPaymentAccountPreviewRequest,
) -> Dict[str, Any]:
    """Render every failed-payment person's account-ready email to an internal inbox.

    No database writes — preview only.
    """
    try:
        candidates = list_failed_payments()["count"]
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc

    if body.limit is not None:
        candidates = min(candidates, body.limit)

    if not email_send.email_configured():
        raise HTTPException(
            status_code=503,
            detail="RESEND_API_KEY is not configured — emails cannot send.",
        )

    try:
        result = run_account_grant_preview(to=body.to, limit=body.limit)
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500, detail=f"Account preview blast failed: {exc}"
        ) from exc

    return {**result, "candidates": candidates, "queued": False}


@router.post("/failed-payments/account-blast")
def send_failed_payment_account_blast(
    body: FailedPaymentAccountBlastRequest,
    background_tasks: BackgroundTasks,
) -> Dict[str, Any]:
    """Provision accounts for past-due subscribers and email each their access code."""
    try:
        candidates = list_failed_payments()["count"]
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc

    if body.limit is not None:
        candidates = min(candidates, body.limit)

    if not email_send.email_configured():
        raise HTTPException(
            status_code=503,
            detail="RESEND_API_KEY is not configured — emails cannot send.",
        )

    background_tasks.add_task(_run_failed_payment_account_blast_task, limit=body.limit)
    return {
        "candidates": candidates,
        "granted": 0,
        "sent": 0,
        "failed": 0,
        "queued": True,
    }


def _run_failed_payment_account_blast_task(*, limit: int | None) -> None:
    try:
        result = run_account_grant_blast(limit=limit)
        _LOG.info("failed-payment account grant blast finished: %s", result)
    except Exception:
        _LOG.exception("failed-payment account grant blast crashed")
