"""Telnyx inbound webhook receiver.

Set as the Webhook URL on the "FitFo" messaging profile (Inbound tab):

    https://api.fitfo.app/webhooks/telnyx

Handles:
  * message.received  — logs to ``sms_inbound_messages``; STOP records an
    opt-out in ``sms_opt_outs`` (+ confirmation reply), START clears it,
    HELP gets a support auto-reply.
  * message.finalized — delivery receipts; stamps ``sms_send_log`` rows
    (delivered / delivery_failed) by telnyx_message_id.

Requests are authenticated via Telnyx's Ed25519 signature
(telnyx-signature-ed25519 + telnyx-timestamp headers, verified against
TELNYX_PUBLIC_KEY). Bad signatures get 401 so spoofed posts can't poison the
opt-out list. Valid-but-malformed payloads get 200 so Telnyx doesn't
retry-storm (same convention as the RevenueCat/Sendblue receivers).
"""

from __future__ import annotations

import json
import logging
import os
from typing import Any, Dict, Optional

from fastapi import APIRouter, BackgroundTasks, HTTPException, Request

from app.services import sms_marketing, telnyx_sms

_LOG = logging.getLogger(__name__)

router = APIRouter(tags=["webhooks"])

_DEFAULT_STOP_REPLY = (
    "You've been unsubscribed from FitFo texts and won't receive any more "
    "messages. Reply START to re-subscribe."
)
_DEFAULT_START_REPLY = "You're re-subscribed to FitFo texts. Reply STOP to opt out."
_DEFAULT_HELP_REPLY = (
    "FitFo: support@fitfo.app for help. Msg&data rates may apply. "
    "Reply STOP to opt out."
)


def _autoreply_enabled() -> bool:
    return (os.environ.get("TELNYX_AUTOREPLY_ENABLED") or "1").strip() not in (
        "0",
        "false",
        "False",
    )


def _keyword_reply(keyword: str) -> Optional[str]:
    if keyword == "stop":
        return (os.environ.get("TELNYX_STOP_REPLY") or "").strip() or _DEFAULT_STOP_REPLY
    if keyword == "start":
        return (os.environ.get("TELNYX_START_REPLY") or "").strip() or _DEFAULT_START_REPLY
    if keyword == "help":
        return (os.environ.get("TELNYX_HELP_REPLY") or "").strip() or _DEFAULT_HELP_REPLY
    return None


def _send_reply_bg(to: str, body: str) -> None:
    try:
        telnyx_sms.send_sms(to=to, body=body)
    except Exception:
        _LOG.warning("telnyx_webhook: auto-reply to %s failed", to, exc_info=True)


def _first_to_entry(payload: Dict[str, Any]) -> Dict[str, Any]:
    to_list = payload.get("to")
    if isinstance(to_list, list) and to_list and isinstance(to_list[0], dict):
        return to_list[0]
    return {}


def _handle_inbound(payload: Dict[str, Any], background_tasks: BackgroundTasks) -> None:
    from_info = payload.get("from")
    from_number = (
        str(from_info.get("phone_number") or "").strip()
        if isinstance(from_info, dict)
        else ""
    )
    if not from_number:
        _LOG.info("telnyx_webhook inbound without from number: %s", payload)
        return

    text = str(payload.get("text") or "")
    keyword = sms_marketing.classify_inbound_keyword(text)

    try:
        from app.services.supabase_db import get_supabase

        get_supabase().table("sms_inbound_messages").insert(
            {
                "phone": from_number,
                "to_number": str(_first_to_entry(payload).get("phone_number") or "") or None,
                "body": text[:2000] or None,
                "telnyx_message_id": str(payload.get("id") or "") or None,
                "keyword": keyword,
            }
        ).execute()
    except Exception:
        _LOG.exception("telnyx_webhook: failed to log inbound from %s", from_number)

    # Mirror into the marketing inbox so replies reach a human. Keyword traffic
    # is logged there but not forwarded — STOP/START/HELP are already handled
    # automatically below, and forwarding them would bury the real replies.
    try:
        from app.services import marketing_inbound

        marketing_inbound.record_inbound(
            channel="sms",
            from_address=from_number,
            to_address=str(_first_to_entry(payload).get("phone_number") or "") or None,
            body=text,
            keyword=keyword,
            provider="telnyx",
            provider_message_id=str(payload.get("id") or "") or None,
        )
    except Exception:
        _LOG.exception("telnyx_webhook: marketing inbound capture failed")

    if keyword == "stop":
        sms_marketing.record_opt_out(from_number, source="sms_stop", last_message=text)
    elif keyword == "start":
        sms_marketing.clear_opt_out(from_number)

    _LOG.info("telnyx_webhook inbound from=%s keyword=%s", from_number, keyword)

    if keyword and _autoreply_enabled() and telnyx_sms.sms_configured():
        reply = _keyword_reply(keyword)
        if reply:
            background_tasks.add_task(_send_reply_bg, from_number, reply)


def _handle_finalized(payload: Dict[str, Any]) -> None:
    message_id = str(payload.get("id") or "").strip()
    to_entry = _first_to_entry(payload)
    status = str(to_entry.get("status") or "").strip().lower()
    if not message_id or not status:
        return

    errors = payload.get("errors")
    error_text: Optional[str] = None
    if isinstance(errors, list) and errors:
        error_text = "; ".join(
            str(e.get("title") or e.get("detail") or e) for e in errors if e
        )

    mapped = "delivered" if status == "delivered" else "failed"
    if status != "delivered" and not error_text:
        error_text = status  # e.g. delivery_failed, sending_failed
    sms_marketing.update_delivery_status(
        telnyx_message_id=message_id, status=mapped, error=error_text
    )

    # The same receipt also settles a marketing_sends row when the message came
    # from a campaign. Both are attempted because the two send paths coexist:
    # blasts write sms_send_log, campaigns write marketing_sends, and a receipt
    # does not say which one it belongs to.
    try:
        from app.services import marketing_tracking

        marketing_tracking.apply_sms_delivery(
            provider_message_id=message_id, status=mapped, error=error_text
        )
    except Exception:
        _LOG.exception("telnyx_webhook: marketing delivery update failed")


@router.post("/webhooks/telnyx")
async def telnyx_webhook(
    request: Request, background_tasks: BackgroundTasks
) -> Dict[str, bool]:
    raw_body = await request.body()

    if not telnyx_sms.verify_webhook_signature(
        raw_body=raw_body,
        signature_b64=request.headers.get("telnyx-signature-ed25519"),
        timestamp=request.headers.get("telnyx-timestamp"),
    ):
        raise HTTPException(status_code=401, detail="Invalid Telnyx signature.")

    try:
        envelope = json.loads(raw_body) if raw_body else {}
    except (json.JSONDecodeError, UnicodeDecodeError) as exc:
        _LOG.warning("telnyx_webhook bad JSON err=%s raw=%r", exc, raw_body[:1000])
        return {"ok": True}

    data = envelope.get("data") if isinstance(envelope, dict) else None
    if not isinstance(data, dict):
        return {"ok": True}

    event_type = str(data.get("event_type") or "")
    payload = data.get("payload")
    if not isinstance(payload, dict):
        return {"ok": True}

    try:
        if event_type == "message.received":
            _handle_inbound(payload, background_tasks)
        elif event_type == "message.finalized":
            _handle_finalized(payload)
        else:
            _LOG.info("telnyx_webhook unhandled event_type=%s", event_type)
    except Exception:
        # Never bubble handler bugs into a 500 — Telnyx would retry-storm.
        _LOG.exception("telnyx_webhook handler failed event=%s", event_type)

    return {"ok": True}
