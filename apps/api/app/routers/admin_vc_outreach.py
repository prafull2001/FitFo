"""Admin VC / angel investor email outreach."""

from __future__ import annotations

import logging
from typing import Any, Optional

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException
from pydantic import BaseModel, Field

import httpx

from app.routers.admin_auth import require_admin_users_access
from app.services import email_send
from app.services.apollo_investors import (
    ApolloNotConfiguredError,
    import_fitfo_priority_targets,
    import_foundersuite_saas_funds,
    import_investors_from_apollo,
    import_named_targets,
)
from app.services.vc_outreach import (
    DEFAULT_REPLY_TO,
    OutreachMetrics,
    PIPELINE_STATUSES,
    SEGMENT_MICRO,
    SEGMENTS,
    _sanitize_email,
    create_contact,
    delete_contact,
    get_outreach_status,
    load_contacts,
    list_pipeline,
    preview_email,
    run_outreach_blast,
    send_test_email,
    update_contact,
)

router = APIRouter(prefix="/admin/vc-outreach", tags=["admin-vc-outreach"])
_LOG = logging.getLogger(__name__)


class VcOutreachSendRequest(BaseModel):
    dry_run: bool = Field(default=True)
    limit: Optional[int] = Field(default=None, ge=1, le=500)
    skip_already_sent: bool = Field(default=True)
    segment: Optional[str] = Field(default=None, max_length=32)
    arr_usd: int = Field(default=106_000, ge=0, le=100_000_000)
    accounts: int = Field(default=15_000, ge=0, le=100_000_000)
    weeks_live: int = Field(default=6, ge=1, le=520)
    reply_to: str = Field(default="arjun@fitfo.app", max_length=200)


class VcOutreachContactUpdate(BaseModel):
    email: str = Field(..., min_length=5, max_length=200)
    create: bool = Field(default=False)
    new_email: Optional[str] = Field(default=None, max_length=200)
    first_name: Optional[str] = Field(default=None, max_length=200)
    investor_name: Optional[str] = Field(default=None, max_length=200)
    fund_name: Optional[str] = Field(default=None, max_length=500)
    title: Optional[str] = Field(default=None, max_length=500)
    segment: Optional[str] = Field(default=None, max_length=32)
    status: Optional[str] = Field(default=None, max_length=32)
    last_touch: Optional[str] = Field(default=None, max_length=32)
    next_follow_up: Optional[str] = Field(default=None, max_length=32)
    notes: Optional[str] = Field(default=None, max_length=4000)
    commitment_usd: Optional[int] = Field(default=None, ge=0, le=100_000_000)


class VcOutreachTestRequest(BaseModel):
    to: str = Field(..., min_length=5, max_length=200)
    arr_usd: int = Field(default=106_000, ge=0, le=100_000_000)
    accounts: int = Field(default=15_000, ge=0, le=100_000_000)
    weeks_live: int = Field(default=6, ge=1, le=520)
    reply_to: str = Field(default="arjun@fitfo.app", max_length=200)


class VcOutreachApolloRequest(BaseModel):
    limit: int = Field(default=100, ge=1, le=500)
    dry_run: bool = Field(default=True)
    mode: str = Field(default="general", pattern="^(general|priority|named|saas_funds)$")
    segment: str = Field(default=SEGMENT_MICRO, max_length=32)
    targets: Optional[str] = Field(default=None, max_length=50_000)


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
        if body.mode == "named":
            if not (body.targets or "").strip():
                raise HTTPException(status_code=400, detail="targets_required")
            result = import_named_targets(
                targets_text=body.targets or "",
                dry_run=body.dry_run,
                limit=body.limit,
            )
        elif body.mode == "priority":
            result = import_fitfo_priority_targets(
                limit=body.limit,
                dry_run=body.dry_run,
            )
        elif body.mode == "saas_funds":
            result = import_foundersuite_saas_funds(
                limit=body.limit,
                dry_run=body.dry_run,
            )
        else:
            result = import_investors_from_apollo(
                limit=body.limit,
                dry_run=body.dry_run,
                segment=body.segment,
            )
    except ApolloNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except httpx.HTTPStatusError as exc:
        raise HTTPException(
            status_code=502,
            detail=f"Apollo API error: {exc.response.status_code}",
        ) from exc
    return result.to_dict()


@router.get("/contacts", dependencies=[Depends(require_admin_users_access)])
def vc_outreach_contacts() -> dict[str, Any]:
    return {
        "contacts": list_pipeline(),
        "segments": list(SEGMENTS),
        "statuses": list(PIPELINE_STATUSES),
    }


@router.post("/contacts", dependencies=[Depends(require_admin_users_access)])
def vc_outreach_update_contact(body: VcOutreachContactUpdate) -> dict[str, Any]:
    if body.create:
        created = create_contact(body.model_dump(exclude={"create", "new_email"}))
        if created is None:
            raise HTTPException(status_code=409, detail="duplicate_or_invalid_email")
        return {"ok": True, "contact": created}

    updates = body.model_dump(exclude_none=True, exclude={"create"})
    updates.pop("email", None)
    if not updates:
        raise HTTPException(status_code=400, detail="no_updates")
    updated = update_contact(body.email, updates)
    if updated is None:
        original = _sanitize_email(body.email)
        if not original or not any(c["email"] == original for c in load_contacts()):
            raise HTTPException(status_code=404, detail="contact_not_found")
        raise HTTPException(status_code=409, detail="duplicate_email")
    return {"ok": True, "contact": updated}


@router.delete("/contacts", dependencies=[Depends(require_admin_users_access)])
def vc_outreach_delete_contact(email: str) -> dict[str, Any]:
    if not delete_contact(email):
        raise HTTPException(status_code=404, detail="contact_not_found")
    return {"ok": True}


def _run_blast_task(
    *,
    metrics: OutreachMetrics,
    limit: Optional[int],
    skip_already_sent: bool,
    segment: Optional[str],
) -> None:
    try:
        run_outreach_blast(
            metrics=metrics,
            dry_run=False,
            limit=limit,
            skip_already_sent=skip_already_sent,
            segment=segment,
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
            segment=body.segment,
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
        segment=body.segment,
    )
    background_tasks.add_task(
        _run_blast_task,
        metrics=metrics,
        limit=body.limit,
        skip_already_sent=body.skip_already_sent,
        segment=body.segment,
    )
    out = candidates.to_dict()
    out["queued"] = True
    return out
