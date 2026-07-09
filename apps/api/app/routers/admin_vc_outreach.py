"""Admin VC / angel investor email outreach."""

from __future__ import annotations

import logging
from typing import Any, Optional

from fastapi import APIRouter, BackgroundTasks, Depends, File, Form, HTTPException, UploadFile
from pydantic import BaseModel, Field

import httpx

from app.routers.admin_auth import require_admin_users_access
from app.services import email_send
from app.services.apollo_investors import (
    ApolloNotConfiguredError,
    apollo_configured,
    run_apollo_import,
)
from app.services.openvc_import import import_openvc_csv, parse_openvc_csv
from app.services.vc_outreach import (
    DEFAULT_REPLY_TO,
    OutreachMetrics,
    PIPELINE_STATUSES,
    SEGMENT_MICRO,
    SEGMENTS,
    _sanitize_email,
    clear_outreach_cancel,
    create_contact,
    delete_contact,
    disable_autopilot,
    enable_autopilot,
    get_autopilot_status,
    get_outreach_status,
    is_outreach_cancelled,
    load_contacts,
    list_pipeline,
    plan_outreach_send,
    preview_email,
    request_outreach_cancel,
    run_autopilot_cycle,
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
    arr_usd: int = Field(default=115_000, ge=0, le=100_000_000)
    accounts: int = Field(default=20_000, ge=0, le=100_000_000)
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
    arr_usd: int = Field(default=115_000, ge=0, le=100_000_000)
    accounts: int = Field(default=20_000, ge=0, le=100_000_000)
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
    arr_usd: int = 115_000,
    accounts: int = 20_000,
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
def vc_outreach_apollo(
    body: VcOutreachApolloRequest,
    background_tasks: BackgroundTasks,
) -> dict[str, Any]:
    if body.dry_run:
        try:
            result = run_apollo_import(
                limit=body.limit,
                dry_run=True,
                mode=body.mode,
                segment=body.segment,
                targets=body.targets,
            )
        except ApolloNotConfiguredError as exc:
            raise HTTPException(status_code=503, detail=str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except httpx.HTTPStatusError as exc:
            raise HTTPException(
                status_code=502,
                detail=f"Apollo API error: {exc.response.status_code}",
            ) from exc
        return result.to_dict()

    if not apollo_configured():
        raise HTTPException(status_code=503, detail="Set APOLLO_API_KEY to import from Apollo.")
    if body.mode == "named" and not (body.targets or "").strip():
        raise HTTPException(status_code=400, detail="targets_required")

    background_tasks.add_task(
        _run_apollo_import_task,
        limit=body.limit,
        mode=body.mode,
        segment=body.segment,
        targets=body.targets,
    )
    return {
        "queued": True,
        "dry_run": False,
        "mode": body.mode,
        "segment": body.segment,
        "limit": body.limit,
        "searched": 0,
        "enriched": 0,
        "added": 0,
        "skipped_existing": 0,
        "skipped_no_email": 0,
        "skipped_invalid": 0,
        "failed_enrich": 0,
        "start_page": 0,
        "end_page": 0,
        "next_page": 0,
    }


def _run_apollo_import_task(
    *,
    limit: int,
    mode: str,
    segment: str,
    targets: Optional[str],
) -> None:
    try:
        result = run_apollo_import(
            limit=limit,
            dry_run=False,
            mode=mode,
            segment=segment,
            targets=targets,
        )
        _LOG.info(
            "Apollo import finished mode=%s segment=%s added=%s searched=%s",
            mode,
            segment,
            result.added,
            result.searched,
        )
    except Exception:
        _LOG.exception("Apollo background import failed mode=%s segment=%s", mode, segment)


def _run_openvc_import_task(*, csv_text: str, limit: int) -> None:
    try:
        result = import_openvc_csv(csv_text, limit=limit, dry_run=False)
        _LOG.info(
            "OpenVC import finished scanned=%s added=%s enriched=%s",
            result.funds_scanned,
            result.added,
            result.enriched,
        )
    except Exception:
        _LOG.exception("OpenVC background import failed")


@router.post("/openvc", dependencies=[Depends(require_admin_users_access)])
async def vc_outreach_openvc(
    background_tasks: BackgroundTasks,
    file: UploadFile = File(...),
    limit: int = Form(default=500),
    dry_run: str = Form(default="false"),
) -> dict[str, Any]:
    if not file.filename or not file.filename.lower().endswith(".csv"):
        raise HTTPException(status_code=400, detail="csv_file_required")
    raw = await file.read()
    if not raw:
        raise HTTPException(status_code=400, detail="empty_csv")
    try:
        csv_text = raw.decode("utf-8-sig")
    except UnicodeDecodeError as exc:
        raise HTTPException(status_code=400, detail="invalid_csv_encoding") from exc

    capped_limit = max(1, min(int(limit), 5000))
    preview = dry_run.strip().lower() in {"1", "true", "yes", "on"}
    if preview:
        try:
            return import_openvc_csv(csv_text, limit=capped_limit, dry_run=True).to_dict()
        except ApolloNotConfiguredError as exc:
            raise HTTPException(status_code=503, detail=str(exc)) from exc

    if not apollo_configured():
        raise HTTPException(status_code=503, detail="Set APOLLO_API_KEY to import OpenVC funds.")
    background_tasks.add_task(
        _run_openvc_import_task,
        csv_text=csv_text,
        limit=capped_limit,
    )
    return {
        "queued": True,
        "dry_run": False,
        "limit": capped_limit,
        "funds_in_csv": len(parse_openvc_csv(csv_text)),
    }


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


@router.post("/cancel", dependencies=[Depends(require_admin_users_access)])
def vc_outreach_cancel() -> dict[str, Any]:
    request_outreach_cancel()
    disable_autopilot("cancelled")
    return {"ok": True, "cancel_requested": True}


def _run_autopilot_task() -> None:
    try:
        run_autopilot_cycle()
    except Exception:
        _LOG.exception("VC outreach autopilot run failed")


@router.post("/autopilot", dependencies=[Depends(require_admin_users_access)])
def vc_outreach_autopilot(background_tasks: BackgroundTasks) -> dict[str, Any]:
    """One button: email every VC in the list, scrape more when it runs dry,
    and keep going day after day until everyone has been emailed."""
    if not email_send.email_configured():
        raise HTTPException(
            status_code=503,
            detail="RESEND_API_KEY is not configured. Emails cannot send.",
        )
    # Already mid-run: don't spin up a second concurrent sender.
    current = get_autopilot_status()
    if current["running"]:
        return {
            "ok": True,
            "queued": False,
            "already_running": True,
            "autopilot": current,
        }
    if is_outreach_cancelled():
        clear_outreach_cancel()
    enable_autopilot()
    _targets, meta = plan_outreach_send()
    background_tasks.add_task(_run_autopilot_task)
    return {
        "ok": True,
        "queued": True,
        "pending_total": meta["pending_total"],
        "remaining_today": meta["remaining_today"],
        "autopilot": get_autopilot_status(),
    }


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

    if is_outreach_cancelled():
        clear_outreach_cancel()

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
