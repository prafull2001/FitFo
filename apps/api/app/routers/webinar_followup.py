"""HTTP surface for automated webinar follow-up DMs.

Two audiences, guarded by the existing dependencies:
  * Coach (``require_coach``): configure a session's follow-up, read campaign
    metrics + recipients, retry failed deliveries.
  * Client (``require_profile_id``): read their interactive DM state, submit a
    structured button response, record an offer click.

All campaign/offer data is resolved server-side from persisted records; the
client never supplies an offer, redirect, or campaign id it can forge.
"""

from __future__ import annotations

from typing import Any, Dict, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field

from app.routers.deps import require_profile_id
from app.services import webinar_followup
from app.services.coaching_auth import require_coach

router = APIRouter(prefix="/coaching", tags=["webinar-followup"])


# Map service error codes → HTTP status.
_ERROR_STATUS = {
    "session_not_found": 404,
    "campaign_not_found": 404,
    "recipient_not_found": 404,
    "user_not_found": 404,
    "forbidden": 403,
    "offer_required": 400,
    "invalid_offer": 400,
    "invalid_response": 400,
    "invalid_username": 400,
    "message_required": 400,
    "message_too_long": 400,
    "send_failed": 502,
}


def _raise(exc: webinar_followup.WebinarFollowupError) -> None:
    code = str(exc)
    raise HTTPException(status_code=_ERROR_STATUS.get(code, 400), detail=code)


# ── coach: config ────────────────────────────────────────────────────────────

class FollowupConfigRequest(BaseModel):
    enabled: bool = False
    coaching_offer_id: Optional[str] = None
    message_copy: Optional[str] = Field(default=None, max_length=webinar_followup.MESSAGE_MAX_LEN)
    no_show_message_copy: Optional[str] = Field(
        default=None, max_length=webinar_followup.MESSAGE_MAX_LEN
    )


@router.get("/live-sessions/{session_id}/followup")
def get_followup_config(
    session_id: str,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    coach_id = str(coach["id"])
    session = webinar_followup.get_session(session_id)
    if not session or str(session.get("coach_id")) != coach_id:
        raise HTTPException(status_code=404, detail="session_not_found")
    stored = webinar_followup.get_config(session_id)
    defaults = webinar_followup.default_config_for_session(session)
    config = stored or {
        "live_session_id": session_id,
        "enabled": defaults["enabled"],
        "coaching_offer_id": defaults["coaching_offer_id"],
        "message_copy": defaults["message_copy"],
        "no_show_message_copy": defaults["no_show_message_copy"],
    }
    if not (config.get("no_show_message_copy") or "").strip():
        config = {**config, "no_show_message_copy": defaults["no_show_message_copy"]}
    return {
        "config": config,
        "offers": webinar_followup.list_active_offers(coach_id),
        "has_active_offer": defaults["has_active_offer"],
        "response_buttons": [
            {"id": "interested", "label": "I’m interested"},
            {"id": "not_interested", "label": "Not right now"},
        ],
    }


@router.put("/live-sessions/{session_id}/followup")
def update_followup_config(
    session_id: str,
    body: FollowupConfigRequest,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    try:
        config = webinar_followup.upsert_config(
            str(coach["id"]),
            session_id,
            enabled=body.enabled,
            coaching_offer_id=body.coaching_offer_id,
            message_copy=body.message_copy,
            no_show_message_copy=body.no_show_message_copy,
        )
    except webinar_followup.WebinarFollowupError as exc:
        _raise(exc)
    return {"config": config}


# ── coach: dashboard ─────────────────────────────────────────────────────────

@router.get("/webinar-followups")
def list_campaigns(coach: Dict[str, Any] = Depends(require_coach)) -> Dict[str, Any]:
    return {"campaigns": webinar_followup.campaign_summaries(str(coach["id"]))}


class CampaignMessagesRequest(BaseModel):
    message_copy: Optional[str] = Field(default=None, max_length=webinar_followup.MESSAGE_MAX_LEN)
    no_show_message_copy: Optional[str] = Field(
        default=None, max_length=webinar_followup.MESSAGE_MAX_LEN
    )


@router.patch("/webinar-followups/{campaign_id}")
def update_campaign_messages(
    campaign_id: str,
    body: CampaignMessagesRequest,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    try:
        campaign = webinar_followup.update_campaign_messages(
            str(coach["id"]),
            campaign_id,
            message_copy=body.message_copy,
            no_show_message_copy=body.no_show_message_copy,
        )
    except webinar_followup.WebinarFollowupError as exc:
        _raise(exc)
    return {"campaign": campaign}


@router.get("/webinar-followups/{campaign_id}/recipients")
def list_campaign_recipients(
    campaign_id: str,
    filter: str = Query(default="all"),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    try:
        return webinar_followup.campaign_recipients(
            str(coach["id"]), campaign_id, filter_key=filter, limit=limit, offset=offset
        )
    except webinar_followup.WebinarFollowupError as exc:
        _raise(exc)


@router.post("/webinar-followups/{campaign_id}/retry")
def retry_failed(
    campaign_id: str,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    try:
        return webinar_followup.retry_failed_deliveries(str(coach["id"]), campaign_id)
    except webinar_followup.WebinarFollowupError as exc:
        _raise(exc)


class AddRecipientRequest(BaseModel):
    username: str = Field(..., min_length=1, max_length=40)
    audience: str = Field(default="attended")  # attended | no_show


@router.post("/webinar-followups/{campaign_id}/recipients")
def add_campaign_recipient(
    campaign_id: str,
    body: AddRecipientRequest,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """Add a FitFo @username to this Outreach campaign and send the DM."""
    try:
        return webinar_followup.add_recipient_by_username(
            str(coach["id"]),
            campaign_id,
            body.username,
            audience=body.audience,
        )
    except webinar_followup.WebinarFollowupError as exc:
        _raise(exc)


class BlastRequest(BaseModel):
    message: str = Field(..., min_length=1, max_length=webinar_followup.MESSAGE_MAX_LEN)
    filter: str = Field(default="all")


@router.post("/webinar-followups/{campaign_id}/blast")
def blast_campaign_message(
    campaign_id: str,
    body: BlastRequest,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    """Mass-DM everyone matching the filter with a coach follow-up message."""
    try:
        return webinar_followup.blast_followup_message(
            str(coach["id"]),
            campaign_id,
            filter_key=body.filter,
            message_template=body.message,
        )
    except webinar_followup.WebinarFollowupError as exc:
        _raise(exc)


# ── client: responses ────────────────────────────────────────────────────────

class RespondRequest(BaseModel):
    response: str  # 'interested' | 'not_interested'


@router.post("/webinar-followup/{recipient_id}/respond")
def respond(
    recipient_id: str,
    body: RespondRequest,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    try:
        return webinar_followup.submit_response(profile_id, recipient_id, body.response)
    except webinar_followup.WebinarFollowupError as exc:
        _raise(exc)


@router.post("/webinar-followup/{recipient_id}/offer-click")
def offer_click(
    recipient_id: str,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    try:
        return webinar_followup.record_offer_click(profile_id, recipient_id)
    except webinar_followup.WebinarFollowupError as exc:
        _raise(exc)
