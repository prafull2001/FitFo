"""Admin endpoints for Telnyx SMS blasts (mass texts by audience).

Auth mirrors the other admin routers: X-Admin-Token header checked against
ADMIN_API_TOKEN (plus the ADMIN_USERS_ENABLED toggle).

Typical flow:
  1. GET  /admin/sms/audiences                → see recipient counts.
  2. POST /admin/sms/blast {dry_run: true}    → sanity-check count + cost.
  3. POST /admin/sms/blast                    → runs in the background,
                                                returns the batch_key.
  4. GET  /admin/sms/blast/{batch_key}        → sent/delivered/failed tallies
                                                (delivery receipts arrive via
                                                /webhooks/telnyx).
"""

from __future__ import annotations

import logging
import os
import re
import uuid
from typing import Any, Dict, Optional

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query
from pydantic import BaseModel, Field

from app.routers.admin_auth import require_admin_users_access
from app.services import sms_marketing, telnyx_sms
from app.services.supabase_db import normalize_phone_number

router = APIRouter(prefix="/admin/sms", tags=["admin-sms"])
_LOG = logging.getLogger(__name__)

_MAX_BODY_CHARS = 1000  # ~7 segments; anything longer is almost surely a mistake.


class BlastRequest(BaseModel):
    audience: str = Field(description="paid | unpaid | leads | everyone")
    body: str = Field(min_length=1, max_length=_MAX_BODY_CHARS)
    limit: Optional[int] = Field(default=None, ge=1, description="Cap recipients (e.g. a 10-person canary).")
    dry_run: bool = Field(default=False, description="Resolve + estimate only; nothing is sent.")
    batch_key: Optional[str] = Field(
        default=None,
        description="Re-use a key to resume a crashed batch idempotently; omit for a fresh one.",
    )


class TestSendRequest(BaseModel):
    phone: str
    body: str = Field(min_length=1, max_length=_MAX_BODY_CHARS)


class OptOutRequest(BaseModel):
    phone: str


def _require_configured() -> None:
    if not telnyx_sms.sms_configured():
        raise HTTPException(
            status_code=503,
            detail="Telnyx is not configured. Set TELNYX_API_KEY and TELNYX_FROM_NUMBER.",
        )


@router.get("/config")
def get_config(_: None = Depends(require_admin_users_access)) -> Dict[str, Any]:
    """Setup status for the dashboard — env presence only, never secret values."""

    def _set(name: str) -> bool:
        return bool((os.environ.get(name) or "").strip())

    return {
        "telnyx_configured": telnyx_sms.sms_configured(),
        "from_number": (os.environ.get("TELNYX_FROM_NUMBER") or "").strip() or None,
        "messaging_profile_set": _set("TELNYX_MESSAGING_PROFILE_ID"),
        "webhook_public_key_set": _set("TELNYX_PUBLIC_KEY"),
        "tables_ready": sms_marketing.tables_ready(),
        "send_rate_per_sec": (os.environ.get("TELNYX_SEND_RATE_PER_SEC") or "1").strip(),
        "allowed_prefixes": (
            os.environ.get("SMS_MARKETING_ALLOWED_PREFIXES") or "+1"
        ).strip(),
        "autoreply_enabled": (
            os.environ.get("TELNYX_AUTOREPLY_ENABLED") or "1"
        ).strip() not in ("0", "false", "False"),
    }


@router.get("/audiences")
def get_audiences(_: None = Depends(require_admin_users_access)) -> Dict[str, Any]:
    """Recipient counts per audience (opt-outs and non-US numbers excluded)."""
    return {"audiences": sms_marketing.audience_counts()}


@router.get("/batches")
def get_batches(
    limit: int = Query(default=15, ge=1, le=50),
    _: None = Depends(require_admin_users_access),
) -> Dict[str, Any]:
    """Recent blasts, newest first, with per-status rollups."""
    return {"batches": sms_marketing.recent_batches(limit=limit)}


@router.get("/send-log")
def get_send_log(
    batch_key: str = Query(min_length=1),
    status: Optional[str] = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    _: None = Depends(require_admin_users_access),
) -> Dict[str, Any]:
    """Per-recipient rows for one batch (detail + failures views)."""
    return sms_marketing.list_send_log(
        batch_key=batch_key, status=status, limit=limit, offset=offset
    )


@router.get("/opt-outs")
def get_opt_outs(
    search: Optional[str] = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    _: None = Depends(require_admin_users_access),
) -> Dict[str, Any]:
    return sms_marketing.list_opt_outs(search=search, limit=limit, offset=offset)


@router.post("/opt-outs")
def add_opt_out(
    request: OptOutRequest, _: None = Depends(require_admin_users_access)
) -> Dict[str, Any]:
    """Manually suppress a number (source=manual)."""
    try:
        phone = normalize_phone_number(request.phone)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    sms_marketing.record_opt_out(phone, source="manual")
    return {"ok": True, "phone": phone}


@router.delete("/opt-outs/{phone}")
def remove_opt_out(
    phone: str, _: None = Depends(require_admin_users_access)
) -> Dict[str, Any]:
    """Clear a suppression (e.g. someone opted back in over support email).

    Deletes the exact stored value — no normalization, so entries recorded in
    any historical format stay deletable.
    """
    sms_marketing.clear_opt_out(phone.strip())
    return {"ok": True}


@router.get("/inbound")
def get_inbound(
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    _: None = Depends(require_admin_users_access),
) -> Dict[str, Any]:
    """Recent inbound texts (STOP/START/HELP keywords + plain replies)."""
    return sms_marketing.list_inbound(limit=limit, offset=offset)


@router.post("/blast")
def start_blast(
    request: BlastRequest,
    background_tasks: BackgroundTasks,
    _: None = Depends(require_admin_users_access),
) -> Dict[str, Any]:
    if request.audience not in sms_marketing.AUDIENCES:
        raise HTTPException(
            status_code=422,
            detail=f"audience must be one of {sms_marketing.AUDIENCES}",
        )

    if request.dry_run:
        return sms_marketing.run_sms_blast(
            batch_key=request.batch_key or "dry-run",
            audience=request.audience,
            body=request.body,
            limit=request.limit,
            dry_run=True,
        )

    _require_configured()

    batch_key = (request.batch_key or "").strip() or (
        f"blast-{request.audience}-{uuid.uuid4().hex[:12]}"
    )
    if not re.fullmatch(r"[A-Za-z0-9._-]{1,120}", batch_key):
        raise HTTPException(status_code=422, detail="batch_key must be [A-Za-z0-9._-]")

    background_tasks.add_task(
        sms_marketing.run_sms_blast_bg,
        batch_key=batch_key,
        audience=request.audience,
        body=request.body,
        limit=request.limit,
    )
    _LOG.info("sms blast queued batch=%s audience=%s", batch_key, request.audience)
    return {
        "queued": True,
        "batch_key": batch_key,
        "status_url": f"/admin/sms/blast/{batch_key}",
    }


@router.get("/blast/{batch_key}")
def get_blast_status(
    batch_key: str, _: None = Depends(require_admin_users_access)
) -> Dict[str, Any]:
    return sms_marketing.batch_status(batch_key)


@router.post("/test-send")
def test_send(
    request: TestSendRequest, _: None = Depends(require_admin_users_access)
) -> Dict[str, Any]:
    """One-off send to a single number (your own phone) to verify the pipe.

    Any human-typed format works — send_sms normalizes to E.164 before the
    call, since Telnyx rejects anything else with a 40310.
    """
    _require_configured()
    phone = request.phone.strip()
    try:
        normalized = normalize_phone_number(phone)
    except ValueError as exc:
        raise HTTPException(
            status_code=422,
            detail=f"{phone!r} is not a valid phone number.",
        ) from exc
    try:
        message = telnyx_sms.send_sms(to=normalized, body=request.body)
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Telnyx send failed: {exc}") from exc
    return {
        "sent": True,
        "telnyx_message_id": message.get("id"),
        "phone": normalized,
    }
