"""Admin VC / angel investor email outreach."""

from __future__ import annotations

import logging
from typing import Any, Optional

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException
from pydantic import BaseModel, Field

import httpx

from app.routers.admin_auth import require_admin_users_access
from app.services import email_send
from app.services.apollo_investors import ApolloNotConfiguredError, import_investors_from_apollo
from app.services.vc_outreach import (
    DEFAULT_REPLY_TO,
    OutreachMetrics,
    get_outreach_status,
    preview_email,
    run_outreach_blast,
    send_test_email,
)

router = APIRouter(prefix="/admin/vc-outreach", tags=["admin-vc-outreach"])
_LOG = logging.getLogger(__name__)


class VcOutreachSendRequest(BaseModel):
    dry_run: bool = Field(default=True)
    limit: Optional[int] = Field(default=None, ge=1, le=500)
    skip_already_sent: bool = Field(default=True)
    arr_usd: int = Field(default=106_000, ge=0, le=100_000_000)
    accounts: int = Field(default=15_000, ge=0, le=100_000_000)
    weeks_live: int = Field(default=6, ge=1, le=520)
    reply_to: str = Field(default="arjun@fitfo.app", max_length=200)


class VcOutreachTestRequest(BaseModel):
    to: str = Field(..., min_length=5, max_length=200)
    arr_usd: int = Field(default=106_000, ge=0, le=100_000_000)
    accounts: int = Field(default=15_000, ge=0, le=100_000_000)
    weeks_live: int = Field(default=6, ge=1, le=520)
    reply_to: str = Field(default="arjun@fitfo.app", max_length=200)


class VcOutreachApolloRequest(BaseModel):
    limit: int = Field(default=100, ge=1, le=500)
    dry_run: bool = Field(default=True)


def _metrics(body: VcOutreachSendRequest | VcOutreachTestRequest) -> OutreachMetrics:
    return OutreachMetrics(
        arr_usd=body.arr_usd,
        accounts=body.accounts,
        weeks_live=body.weeks_live,
        reply_to=body.reply_to.strip(),
    )


@router.get("", dependencies=[Depends(require_admin_users_access)])
def vc_outreach_status(
    arr_usd: int = 106_000,
    accounts: int = 15_000,
    weeks_live: int = 6,
    reply_to: str = "arjun@fitfo.app",
) -> dict[str, Any]:
    metrics = OutreachMetrics(
        arr_usd=max(0, arr_usd),
        accounts=max(0, accounts),
        weeks_live=max(1, weeks_live),
        reply_to=reply_to.strip() or DEFAULT_REPLY_TO,
    )
    status = get_outreach_status()
    status["preview"] = preview_email(metrics=metrics)
    return status


@router.post("/test", dependencies=[Depends(require_admin_users_access)])
def vc_outreach_test(body: VcOutreachTestRequest) -> dict[str, Any]:
    if not email_send.email_configured():
        raise HTTPException(
            status_code=503,
            detail="RESEND_API_KEY is not configured. Emails cannot send.",
        )
    ok = send_test_email(to=body.to.strip(), metrics=_metrics(body))
    if not ok:
        raise HTTPException(status_code=400, detail="invalid_email")
    return {"ok": True, "to": body.to.strip()}


@router.post("/apollo", dependencies=[Depends(require_admin_users_access)])
def vc_outreach_apollo(body: VcOutreachApolloRequest) -> dict[str, Any]:
    try:
        result = import_investors_from_apollo(
            limit=body.limit,
            dry_run=body.dry_run,
        )
    except ApolloNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except httpx.HTTPStatusError as exc:
        raise HTTPException(
            status_code=502,
            detail=f"Apollo API error: {exc.response.status_code}",
        ) from exc
    return result.to_dict()


def _run_blast_task(
    *,
    metrics: OutreachMetrics,
    limit: Optional[int],
    skip_already_sent: bool,
) -> None:
    try:
        run_outreach_blast(
            metrics=metrics,
            dry_run=False,
            limit=limit,
            skip_already_sent=skip_already_sent,
        )
    except Exception:
        _LOG.exception("VC outreach blast failed")


@router.post("/send", dependencies=[Depends(require_admin_users_access)])
def vc_outreach_send(
    body: VcOutreachSendRequest,
    background_tasks: BackgroundTasks,
) -> dict[str, Any]:
    metrics = _metrics(body)
    if body.dry_run:
        result = run_outreach_blast(
            metrics=metrics,
            dry_run=True,
            limit=body.limit,
            skip_already_sent=body.skip_already_sent,
        )
        return result.to_dict()

    if not email_send.email_configured():
        raise HTTPException(
            status_code=503,
            detail="RESEND_API_KEY is not configured. Emails cannot send.",
        )

    candidates = run_outreach_blast(
        metrics=metrics,
        dry_run=True,
        limit=body.limit,
        skip_already_sent=body.skip_already_sent,
    ).candidates
    background_tasks.add_task(
        _run_blast_task,
        metrics=metrics,
        limit=body.limit,
        skip_already_sent=body.skip_already_sent,
    )
    return {
        "candidates": candidates,
        "sent": 0,
        "failed": 0,
        "skipped": 0,
        "dry_run": False,
        "queued": True,
    }
