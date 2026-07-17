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
import re
import uuid
from typing import Any, Dict, Optional

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException
from pydantic import BaseModel, Field

from app.routers.admin_auth import require_admin_users_access
from app.services import sms_marketing, telnyx_sms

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


def _require_configured() -> None:
    if not telnyx_sms.sms_configured():
        raise HTTPException(
            status_code=503,
            detail="Telnyx is not configured. Set TELNYX_API_KEY and TELNYX_FROM_NUMBER.",
        )


@router.get("/audiences")
def get_audiences(_: None = Depends(require_admin_users_access)) -> Dict[str, Any]:
    """Recipient counts per audience (opt-outs and non-US numbers excluded)."""
    return {"audiences": sms_marketing.audience_counts()}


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
    """One-off send to a single number (your own phone) to verify the pipe."""
    _require_configured()
    try:
        message = telnyx_sms.send_sms(to=request.phone.strip(), body=request.body)
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Telnyx send failed: {exc}") from exc
    return {"sent": True, "telnyx_message_id": message.get("id")}
