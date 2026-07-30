"""Admin endpoints for unified SMS + email campaigns.

Auth mirrors the other admin routers: X-Admin-Token checked against
ADMIN_API_TOKEN (plus the ADMIN_USERS_ENABLED toggle).

Typical flow:
  1. GET  /admin/campaigns/options          → segments, coaches, communities.
  2. POST /admin/campaigns/preview          → recipient count + sample.
  3. POST /admin/campaigns/send {dry_run}   → cost estimate, nothing sent.
  4. POST /admin/campaigns/send {limit: 10} → canary.
  5. POST /admin/campaigns/send             → full send in the background.
  6. GET  /admin/campaigns/{batch_key}      → delivery rollup.

/admin/campaigns/send-one is the single-recipient path (message one person).
"""

from __future__ import annotations

import logging
import os
import re
import uuid
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query
from pydantic import BaseModel, Field

from app.routers.admin_auth import require_admin_users_access
from app.services import campaigns, email_send, telnyx_sms

router = APIRouter(prefix="/admin/campaigns", tags=["admin-campaigns"])
_LOG = logging.getLogger(__name__)

_MAX_BODY_CHARS = 20_000
_MAX_SUBJECT_CHARS = 200


class AudienceSpec(BaseModel):
    segment: str = Field(description=f"One of {campaigns.SEGMENT_KEYS}")
    coach_id: Optional[str] = None
    community_id: Optional[str] = None
    profile_ids: List[str] = Field(default_factory=list)
    recipients: List[str] = Field(
        default_factory=list, description="Raw phones/emails for the manual segment."
    )


class PreviewRequest(BaseModel):
    channel: str = Field(description="sms | email")
    audience: AudienceSpec


class SendRequest(BaseModel):
    channel: str
    audience: AudienceSpec
    body: str = Field(min_length=1, max_length=_MAX_BODY_CHARS)
    subject: Optional[str] = Field(default=None, max_length=_MAX_SUBJECT_CHARS)
    name: Optional[str] = Field(default=None, max_length=200)
    limit: Optional[int] = Field(default=None, ge=1)
    dry_run: bool = False
    batch_key: Optional[str] = None


class SendOneRequest(BaseModel):
    channel: str
    recipient: str
    body: str = Field(min_length=1, max_length=_MAX_BODY_CHARS)
    subject: Optional[str] = Field(default=None, max_length=_MAX_SUBJECT_CHARS)


class EmailOptOutRequest(BaseModel):
    email: str


def _require_channel(channel: str) -> None:
    if channel not in campaigns.CHANNELS:
        raise HTTPException(
            status_code=422, detail=f"channel must be one of {campaigns.CHANNELS}"
        )


def _require_configured(channel: str) -> None:
    if not campaigns.channel_configured(channel):
        detail = (
            "Telnyx is not configured. Set TELNYX_API_KEY and TELNYX_FROM_NUMBER."
            if channel == "sms"
            else "Email is not configured. Set RESEND_API_KEY."
        )
        raise HTTPException(status_code=503, detail=detail)


@router.get("/config")
def get_config(_: None = Depends(require_admin_users_access)) -> Dict[str, Any]:
    """Channel readiness — env presence only, never secret values."""

    def _set(name: str) -> bool:
        return bool((os.environ.get(name) or "").strip())

    return {
        "sms": {
            "configured": telnyx_sms.sms_configured(),
            "from_number": (os.environ.get("TELNYX_FROM_NUMBER") or "").strip() or None,
            "messaging_profile_set": _set("TELNYX_MESSAGING_PROFILE_ID"),
            "webhook_public_key_set": _set("TELNYX_PUBLIC_KEY"),
            "send_rate_per_sec": (
                os.environ.get("TELNYX_SEND_RATE_PER_SEC") or "1"
            ).strip(),
            "allowed_prefixes": (
                os.environ.get("SMS_MARKETING_ALLOWED_PREFIXES") or "+1"
            ).strip(),
        },
        "email": {
            "configured": email_send.email_configured(),
            "from_address": (os.environ.get("RESEND_FROM") or "").strip()
            or "FitFo <noreply@fitfo.app>",
            "send_rate_per_sec": (
                os.environ.get("CAMPAIGN_EMAIL_RATE_PER_SEC") or "5"
            ).strip(),
        },
        "tables_ready": campaigns.tables_ready(),
    }


@router.get("/options")
def get_options(_: None = Depends(require_admin_users_access)) -> Dict[str, Any]:
    """Everything the audience builder needs to render its pickers."""
    try:
        coaches = campaigns.list_coaches()
    except Exception:
        _LOG.warning("campaigns: coach list failed", exc_info=True)
        coaches = []
    try:
        communities = campaigns.list_communities()
    except Exception:
        _LOG.warning("campaigns: community list failed", exc_info=True)
        communities = []
    return {
        "segments": campaigns.list_segments(),
        "coaches": coaches,
        "communities": communities,
    }


@router.get("/people")
def search_people(
    q: str = Query(min_length=2),
    limit: int = Query(default=20, ge=1, le=50),
    _: None = Depends(require_admin_users_access),
) -> Dict[str, Any]:
    """Search users by name, username, email, or phone."""
    return {"people": campaigns.search_people(q, limit=limit)}


@router.post("/preview")
def preview(
    request: PreviewRequest, _: None = Depends(require_admin_users_access)
) -> Dict[str, Any]:
    """Resolve an audience without composing or sending anything."""
    _require_channel(request.channel)
    try:
        return campaigns.audience_preview(
            request.channel, request.audience.model_dump()
        )
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.post("/send")
def send(
    request: SendRequest,
    background_tasks: BackgroundTasks,
    _: None = Depends(require_admin_users_access),
) -> Dict[str, Any]:
    _require_channel(request.channel)
    spec = request.audience.model_dump()

    if request.dry_run:
        try:
            return campaigns.run_campaign(
                batch_key=request.batch_key or "dry-run",
                channel=request.channel,
                spec=spec,
                body=request.body,
                subject=request.subject,
                limit=request.limit,
                dry_run=True,
            )
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc

    _require_configured(request.channel)
    if request.channel == "email" and not (request.subject or "").strip():
        raise HTTPException(status_code=422, detail="Email campaigns need a subject.")

    batch_key = (request.batch_key or "").strip() or (
        f"{request.channel}-{request.audience.segment}-{uuid.uuid4().hex[:12]}"
    )
    if not re.fullmatch(r"[A-Za-z0-9._-]{1,120}", batch_key):
        raise HTTPException(status_code=422, detail="batch_key must be [A-Za-z0-9._-]")

    background_tasks.add_task(
        campaigns.run_campaign_bg,
        batch_key=batch_key,
        channel=request.channel,
        spec=spec,
        body=request.body,
        subject=request.subject,
        limit=request.limit,
        name=request.name,
    )
    _LOG.info(
        "campaign queued batch=%s channel=%s segment=%s",
        batch_key,
        request.channel,
        request.audience.segment,
    )
    return {
        "queued": True,
        "batch_key": batch_key,
        "status_url": f"/admin/campaigns/{batch_key}",
    }


@router.post("/send-one")
def send_one(
    request: SendOneRequest, _: None = Depends(require_admin_users_access)
) -> Dict[str, Any]:
    """Message a single person — the 'text this one user' path."""
    _require_channel(request.channel)
    _require_configured(request.channel)
    try:
        result = campaigns.send_one(
            channel=request.channel,
            recipient=request.recipient,
            body=request.body,
            subject=request.subject,
        )
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Send failed: {exc}") from exc
    return {"sent": True, **result}


@router.get("")
def list_campaigns(
    limit: int = Query(default=25, ge=1, le=100),
    _: None = Depends(require_admin_users_access),
) -> Dict[str, Any]:
    return {"campaigns": campaigns.list_campaigns(limit=limit)}


@router.get("/email-opt-outs")
def get_email_opt_outs(
    search: Optional[str] = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    _: None = Depends(require_admin_users_access),
) -> Dict[str, Any]:
    return campaigns.list_email_opt_outs(search=search, limit=limit, offset=offset)


@router.post("/email-opt-outs")
def add_email_opt_out(
    request: EmailOptOutRequest, _: None = Depends(require_admin_users_access)
) -> Dict[str, Any]:
    try:
        campaigns.record_email_opt_out(request.email, source="manual")
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return {"ok": True}


@router.delete("/email-opt-outs/{email}")
def remove_email_opt_out(
    email: str, _: None = Depends(require_admin_users_access)
) -> Dict[str, Any]:
    campaigns.clear_email_opt_out(email)
    return {"ok": True}


@router.get("/send-log")
def get_send_log(
    batch_key: str = Query(min_length=1),
    status: Optional[str] = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    _: None = Depends(require_admin_users_access),
) -> Dict[str, Any]:
    return campaigns.list_send_log(
        batch_key=batch_key, status=status, limit=limit, offset=offset
    )


# Declared last so the literal paths above win over this catch-all.
@router.get("/{batch_key}")
def get_status(
    batch_key: str, _: None = Depends(require_admin_users_access)
) -> Dict[str, Any]:
    return campaigns.batch_status(batch_key)
