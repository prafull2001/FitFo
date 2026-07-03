"""Sendblue inbound webhook receiver — the 2:1 launch command center.

Flow: manual SMS / IG / email / stories tell people to text ``FITFO`` to the
Sendblue line (+1 845-866-5930). Sendblue POSTs each inbound message here. We:

  1. Match the sender to a ``coaching_2on1_presale_leads`` row and stamp their
     pipeline status (``texted_in`` on first contact) + the message body.
  2. Log every inbound/outbound message to ``coaching_2on1_messages``.
  3. Run keyword classification synchronously (fast); LLM refinement + Sendblue
     tag sync run in a background task.
  4. When ``SENDBLUE_AGENT_ENABLED=1`` (default), a conversational agent replies
     in the background — walks them through onboarding, sends their personal
     launch link, and answers questions. Falls back to a simple link auto-reply
     when the agent is off.

Set the receive webhook to this URL in your Sendblue dashboard / CLI:

    sendblue webhooks add https://api.fitfo.app/webhooks/sendblue --type receive

Also point outbound messages (dashboard + API sends) at:

    sendblue webhooks add https://api.fitfo.app/webhooks/sendblue --type outbound

We always return 200 (even on malformed JSON / send failures) so Sendblue
marks delivery successful and doesn't retry-storm.
"""

from __future__ import annotations

import json
import logging
import os
from pathlib import Path
from typing import Any, Optional

from dotenv import load_dotenv
from fastapi import APIRouter, BackgroundTasks, Request

from app.services import sendblue
from app.services.coaching_2on1_classify import run_inbound_classification_bg
from app.services.coaching_2on1_agent import agent_enabled, run_inbound_agent_bg
from app.services.coaching_2on1_faq import LAUNCH_CALL_SUMMARY, SUPPORT_EMAIL
from app.services.coaching_2on1_inbound import (
    STATUS_SENT_LINK,
    mark_link_sent_many,
    record_inbound,
)
from app.services.coaching_2on1_messages import log_message

_LOG = logging.getLogger(__name__)

router = APIRouter(tags=["webhooks"])


def _env(name: str, default: str) -> str:
    value = (os.environ.get(name) or "").strip()
    if value:
        return value
    root = Path(__file__).resolve().parents[2]
    load_dotenv(root / ".env", override=False)
    return (os.environ.get(name) or "").strip() or default


def _setup_link() -> str:
    return _env("SENDBLUE_SETUP_LINK", "https://www.fitfo.app/coaching/jacob-and-nuno")


def _launch_link_for(from_number: str) -> str:
    """Per-lead tracked launch link (fitfo.app/launch?u=HASH)."""
    try:
        from app.services import coaching_2on1_launch as launch

        info = launch.get_or_create_link_by_phone(from_number)
        link = (info or {}).get("link")
        if link:
            return str(link)
    except Exception:
        _LOG.warning("sendblue_webhook: launch link resolve failed", exc_info=True)
    return _setup_link()


_COACHES = ("jacob", "nuno")


def _coach_for_phone(phone: str) -> str:
    h = 0
    for ch in phone or "":
        h = (h * 31 + ord(ch)) & 0xFFFFFFFF
    return _COACHES[h % len(_COACHES)]


def _autoreply_text(name: Optional[str], link: str, *, phone: str = "") -> str:
    first = ((name or "").strip().split(" ") or [""])[0].strip().lower()
    coach = _coach_for_phone(phone)
    template = _env("SENDBLUE_AUTOREPLY", "")
    if template:
        return (
            template.replace("{name}", first or "there")
            .replace("{link}", link)
            .replace("{coach}", coach)
        )
    opener = f"yo {first} its {coach}" if first else f"yo its {coach}"
    return (
        f"{opener}. stoked you're in. the call is {LAUNCH_CALL_SUMMARY}. "
        f"get your access code here: {link} "
        f"questions about pricing, the app, or the call? text back here anytime. "
        f"billing or anything bigger: {SUPPORT_EMAIL}"
    )


def _autoreply_enabled() -> bool:
    return _env("SENDBLUE_AUTOREPLY_ENABLED", "1") not in {"0", "false", "False"}


def _extract(payload: Any, *keys: str) -> Optional[str]:
    if not isinstance(payload, dict):
        return None
    for key in keys:
        val = payload.get(key)
        if isinstance(val, str) and val.strip():
            return val.strip()
    return None


def _is_outbound(payload: Any) -> bool:
    return isinstance(payload, dict) and payload.get("is_outbound") is True


def _handle_outbound(payload: dict[str, Any]) -> None:
    """Log outbound messages sent from the Sendblue dashboard or API."""
    to_number = _extract(payload, "to_number", "number") or ""
    content = _extract(payload, "content", "text", "body") or ""
    handle = _extract(payload, "message_handle", "handle")
    if not to_number or not content:
        return

    from app.services.coaching_2on1_inbound import find_leads_by_phone

    leads = find_leads_by_phone(to_number)
    lead_id = str(leads[0]["id"]) if leads else None
    pipeline = (leads[0].get("pipeline_status") if leads else None) or None
    log_message(
        phone=to_number,
        direction="outbound",
        content=content,
        lead_id=lead_id,
        pipeline_status=str(pipeline) if pipeline else None,
        sendblue_handle=handle,
    )


def _queue_classification(
    background_tasks: BackgroundTasks,
    *,
    result: Any,
    content: str,
    pipeline_status: str,
) -> None:
    """LLM refinement + Sendblue contact sync — never blocks the webhook."""
    if not content.strip():
        return
    background_tasks.add_task(
        run_inbound_classification_bg,
        message_id=result.message_id,
        lead_ids=result.lead_ids,
        phone=result.phone,
        content=content,
        current_status=pipeline_status,
        keyword_intent=result.keyword_intent,
        name=result.name,
    )


@router.post("/webhooks/sendblue")
async def sendblue_webhook(
    request: Request, background_tasks: BackgroundTasks
) -> dict[str, bool]:
    """Receive Sendblue inbound/outbound messages."""
    raw_body = await request.body()

    payload: Any = None
    if raw_body:
        try:
            payload = json.loads(raw_body)
        except (json.JSONDecodeError, UnicodeDecodeError) as exc:
            _LOG.warning(
                "sendblue_webhook bad JSON err=%s raw=%r", exc, raw_body[:1000]
            )
            return {"ok": True}

    if isinstance(payload, dict) and _is_outbound(payload):
        _handle_outbound(payload)
        return {"ok": True}

    from_number = _extract(payload, "from_number", "number", "from")
    content = _extract(payload, "content", "text", "body") or ""
    handle = _extract(payload, "message_handle", "handle")
    if not from_number:
        _LOG.info("sendblue_webhook non-message payload=%s", payload)
        return {"ok": True}

    result = record_inbound(
        from_number=from_number, content=content, sendblue_handle=handle
    )
    pipeline_status = result.status or ""

    _LOG.info(
        "sendblue_webhook inbound from=%s opt_in=%s matched=%s first=%s status=%s intent=%s",
        from_number,
        result.is_opt_in,
        result.matched,
        result.first_contact,
        pipeline_status,
        result.keyword_intent,
    )

    should_reply = (
        _autoreply_enabled()
        and not agent_enabled()
        and (result.is_opt_in or result.first_contact)
    )
    if should_reply and sendblue.configured():
        reply_body = _autoreply_text(
            result.name, _launch_link_for(from_number), phone=from_number
        )
        sent = sendblue.send_message(to=from_number, content=reply_body)
        if sent:
            mark_link_sent_many(result.lead_ids)
            pipeline_status = STATUS_SENT_LINK
            log_message(
                phone=from_number,
                direction="outbound",
                content=reply_body,
                lead_id=result.lead_id,
                pipeline_status=pipeline_status,
                sendblue_handle=_extract(sent, "message_handle", "handle") if isinstance(sent, dict) else None,
            )

    _queue_classification(
        background_tasks,
        result=result,
        content=content,
        pipeline_status=pipeline_status,
    )

    if agent_enabled():
        background_tasks.add_task(
            run_inbound_agent_bg,
            message_id=result.message_id,
            lead_ids=result.lead_ids,
            phone=result.phone,
            content=content,
            name=result.name,
            pipeline_status=pipeline_status,
        )

    return {"ok": True}
