"""Sendblue inbound webhook receiver — the 2:1 launch command center.

Flow: manual SMS / IG / email / stories tell people to text ``FITFO`` to the
Sendblue line. Sendblue POSTs each inbound message here. We:

  1. Match the sender to a ``coaching_2on1_presale_leads`` row and stamp their
     pipeline status (``texted_in`` on first contact) + the message body.
  2. On the FITFO opt-in keyword, auto-reply with the setup link via Sendblue
     (replies within 24h of their text are unlimited on the AI Agent plan).

Set the receive webhook to this URL in your Sendblue dashboard / CLI:

    sendblue webhooks set-receive https://api.fitfo.app/webhooks/sendblue

Local/prod smoke test:

    curl -X POST https://api.fitfo.app/webhooks/sendblue \
      -H "Content-Type: application/json" \
      -d '{"from_number":"+15551234567","content":"FITFO","service":"iMessage"}'

Expected: HTTP 200  {"ok": true}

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
from fastapi import APIRouter, Request

from app.services import sendblue
from app.services.coaching_2on1_inbound import mark_link_sent, record_inbound

_LOG = logging.getLogger(__name__)

router = APIRouter(tags=["webhooks"])


def _env(name: str, default: str) -> str:
    value = (os.environ.get(name) or "").strip()
    if value:
        return value
    # Fall back to .env (mirrors the other service modules) if not yet loaded.
    root = Path(__file__).resolve().parents[2]
    load_dotenv(root / ".env", override=False)
    return (os.environ.get(name) or "").strip() or default


def _setup_link() -> str:
    return _env("SENDBLUE_SETUP_LINK", "https://www.fitfo.app/coaching/jacob-and-nuno")


def _launch_link_for(from_number: str) -> str:
    """Per-lead tracked launch link (fitfo.app/launch?u=HASH).

    Mints/fetches the lead's launch token so the text drops them on their own
    pay-first launch page (and stamps the open/click/paid funnel). Falls back to
    the static setup link if we can't resolve a personal link.
    """
    try:
        from app.services import coaching_2on1_launch as launch

        info = launch.get_or_create_link_by_phone(from_number)
        link = (info or {}).get("link")
        if link:
            return str(link)
    except Exception:
        _LOG.warning("sendblue_webhook: launch link resolve failed", exc_info=True)
    return _setup_link()


def _autoreply_text(name: Optional[str], link: str) -> str:
    first = ((name or "").strip().split(" ") or [""])[0].strip()
    hi = f"You're in{', ' + first if first else ''}! "
    template = _env("SENDBLUE_AUTOREPLY", "")
    if template:
        # Allow {name} / {link} placeholders in a custom env-configured reply.
        return template.replace("{name}", first or "there").replace("{link}", link)
    return (
        f"{hi}Here's your link to lock your spot for the launch: "
        f"{link} "
        "Reply here if you have any questions and we'll get you sorted."
    )


def _autoreply_enabled() -> bool:
    # Default ON; flip SENDBLUE_AUTOREPLY_ENABLED=0 to make this observe-only.
    return _env("SENDBLUE_AUTOREPLY_ENABLED", "1") not in {"0", "false", "False"}


def _extract(payload: Any, *keys: str) -> Optional[str]:
    if not isinstance(payload, dict):
        return None
    for key in keys:
        val = payload.get(key)
        if isinstance(val, str) and val.strip():
            return val.strip()
    return None


@router.post("/webhooks/sendblue")
async def sendblue_webhook(request: Request) -> dict[str, bool]:
    """Receive a Sendblue inbound message, capture status, auto-reply on opt-in."""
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

    from_number = _extract(payload, "from_number", "number", "from")
    content = _extract(payload, "content", "text", "body") or ""
    # Sendblue posts several event types to the receive hook; only inbound
    # messages carry a sender + content we act on. Ignore the rest quietly.
    if not from_number:
        _LOG.info("sendblue_webhook non-inbound payload=%s", payload)
        return {"ok": True}

    result = record_inbound(from_number=from_number, content=content)
    _LOG.info(
        "sendblue_webhook inbound from=%s opt_in=%s matched=%s first=%s status=%s",
        from_number,
        result.is_opt_in,
        result.matched,
        result.first_contact,
        result.status,
    )

    # Auto-reply with the setup link when they texted the FITFO keyword (or on
    # their first message even without the exact keyword, so no one is stranded).
    should_reply = _autoreply_enabled() and (result.is_opt_in or result.first_contact)
    if should_reply and sendblue.configured():
        sent = sendblue.send_message(
            to=from_number,
            content=_autoreply_text(result.name, _launch_link_for(from_number)),
        )
        if sent:
            for lead_id in result.lead_ids:
                mark_link_sent(lead_id)

    return {"ok": True}
