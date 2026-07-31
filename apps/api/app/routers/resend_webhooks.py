"""Resend inbound webhook — auto-mark VC outreach replies in the pipeline."""

from __future__ import annotations

import json
import logging
import os
from pathlib import Path
from typing import Any, Optional

from dotenv import load_dotenv
from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import Response

from app.services.vc_outreach import DEFAULT_REPLY_TO, record_inbound_reply

_LOG = logging.getLogger(__name__)

router = APIRouter(tags=["webhooks"])


def _webhook_secret() -> Optional[str]:
    secret = (os.environ.get("RESEND_WEBHOOK_SECRET") or "").strip()
    if secret:
        return secret
    root = Path(__file__).resolve().parents[2]
    load_dotenv(root / ".env", override=False)
    return (os.environ.get("RESEND_WEBHOOK_SECRET") or "").strip() or None


def _allowed_recipients() -> set[str]:
    raw = (os.environ.get("VC_OUTREACH_INBOUND_TO") or DEFAULT_REPLY_TO).strip()
    return {
        part.strip().lower()
        for part in raw.replace(";", ",").split(",")
        if part.strip()
    }


def _matches_inbound_recipient(data: dict[str, Any]) -> bool:
    allowed = _allowed_recipients()
    if not allowed:
        return True
    recipients: set[str] = set()
    for key in ("to", "cc", "bcc", "received_for"):
        value = data.get(key)
        if isinstance(value, str):
            recipients.add(value.strip().lower())
        elif isinstance(value, list):
            recipients.update(str(item).strip().lower() for item in value if str(item).strip())
    return bool(recipients & allowed)


def _verify_payload(payload: bytes, headers: dict[str, str]) -> dict[str, Any]:
    secret = _webhook_secret()
    if not secret:
        _LOG.error("RESEND_WEBHOOK_SECRET not set — refusing inbound webhook")
        raise HTTPException(status_code=503, detail="webhook not configured")

    svix_headers = {
        "svix-id": headers.get("svix-id") or headers.get("Svix-Id") or "",
        "svix-timestamp": headers.get("svix-timestamp") or headers.get("Svix-Timestamp") or "",
        "svix-signature": headers.get("svix-signature") or headers.get("Svix-Signature") or "",
    }
    if not svix_headers["svix-id"]:
        raise HTTPException(status_code=401, detail="missing webhook signature headers")

    try:
        from svix.webhooks import Webhook

        verified = Webhook(secret).verify(payload.decode("utf-8"), svix_headers)
    except Exception as exc:
        _LOG.warning("Resend webhook verification failed: %s", exc)
        raise HTTPException(status_code=401, detail="invalid signature") from exc

    if isinstance(verified, dict):
        return verified
    if isinstance(verified, str):
        return json.loads(verified)
    return json.loads(json.dumps(verified))


def _record_marketing_delivery(event_type: str, data: dict[str, Any]) -> None:
    """Apply a Resend delivery event to a marketing send, if it is one.

    Silent when the message id belongs to something else (a transactional
    receipt, a VC outreach email) — this webhook serves several features and a
    non-match is the normal case, not an error.
    """
    message_id = str(data.get("email_id") or data.get("id") or "").strip()
    if not message_id:
        return
    try:
        from app.services import marketing_tracking

        matched = marketing_tracking.apply_provider_event(
            provider_message_id=message_id,
            event_type=event_type,
            meta={"reason": data.get("reason") or data.get("bounce_type")},
        )
        if matched:
            _LOG.info("marketing delivery event %s for %s", event_type, message_id)
    except Exception:
        _LOG.exception("marketing: could not apply Resend event %s", event_type)


@router.post("/webhooks/resend")
async def resend_inbound_webhook(request: Request) -> Response:
    """Receive Resend ``email.received`` events and mark investor replies."""
    payload = await request.body()
    try:
        event = _verify_payload(payload, dict(request.headers))
    except HTTPException:
        raise
    except Exception as exc:
        _LOG.warning("Resend webhook parse failed: %s", exc)
        raise HTTPException(status_code=400, detail="invalid payload") from exc

    event_type = str(event.get("type") or "")
    data = event.get("data")
    if not isinstance(data, dict):
        return Response(status_code=204)

    # Delivery signal for the marketing engine. Only delivered/bounced/
    # complained are consumed — opens and clicks are counted by our own pixel
    # and redirect, and taking Resend's copy as well would double every number
    # on the dashboard.
    if event_type in ("email.delivered", "email.bounced", "email.complained"):
        _record_marketing_delivery(event_type, data)
        return Response(status_code=204)

    if event_type != "email.received":
        return Response(status_code=204)

    if not _matches_inbound_recipient(data):
        return Response(status_code=204)

    updated = record_inbound_reply(
        from_address=str(data.get("from") or ""),
        subject=str(data.get("subject") or ""),
        received_at=str(event.get("created_at") or data.get("created_at") or ""),
    )
    if updated:
        _LOG.info(
            "VC outreach reply recorded email=%s status=%s",
            updated.get("email"),
            updated.get("status"),
        )
    return Response(status_code=204)
