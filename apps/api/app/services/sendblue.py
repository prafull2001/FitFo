"""Sendblue iMessage/SMS API client.

Sendblue is used as the *inbound* command center for the Jacob & Nuno 2:1
launch: manual texts (and IG/email/stories) drive people to text ``FITFO`` to
the Sendblue line, then replies within 24h of their last message are unlimited.
This module is the thin outbound side — sending the setup-link auto-reply and
any human follow-ups from the inbox.

Config (all required to send; missing config makes ``configured()`` return
False and ``send_message`` a no-op so the webhook never 500s):
  * SENDBLUE_API_KEY     — "sb-api-key-id" header   (from `sendblue show-keys`)
  * SENDBLUE_API_SECRET  — "sb-api-secret-key" header
  * SENDBLUE_NUMBER      — your dedicated line in E.164 (from `sendblue lines`)

Docs: https://docs.sendblue.com/api/
"""

from __future__ import annotations

import logging
import os
from pathlib import Path
from typing import Any, Mapping, Optional
from urllib.parse import quote

import httpx
from dotenv import load_dotenv

logger = logging.getLogger(__name__)

_API_BASE = "https://api.sendblue.co"
_SEND_MESSAGE_PATH = "/api/send-message"
_CONTACTS_V2 = "/api/v2/contacts"
_TIMEOUT_SECONDS = 15.0
_FITFO_TAG_PREFIX = "fitfo-"


def _load_env_if_missing() -> None:
    if (
        (os.environ.get("SENDBLUE_API_KEY") or "").strip()
        and (os.environ.get("SENDBLUE_API_SECRET") or "").strip()
        and (os.environ.get("SENDBLUE_NUMBER") or "").strip()
    ):
        return
    root = Path(__file__).resolve().parents[2]
    load_dotenv(root / ".env", override=False)


def _api_key() -> str:
    _load_env_if_missing()
    return (os.environ.get("SENDBLUE_API_KEY") or "").strip()


def _api_secret() -> str:
    _load_env_if_missing()
    return (os.environ.get("SENDBLUE_API_SECRET") or "").strip()


def get_number() -> str:
    """The dedicated Sendblue line in E.164 (the FITFO inbound number)."""
    _load_env_if_missing()
    return (os.environ.get("SENDBLUE_NUMBER") or "").strip()


def configured() -> bool:
    """True when key, secret, and a from-number are all set."""
    return bool(_api_key() and _api_secret() and get_number())


def _headers() -> dict[str, str]:
    return {
        "sb-api-key-id": _api_key(),
        "sb-api-secret-key": _api_secret(),
        "Content-Type": "application/json",
    }


def send_message(
    *,
    to: str,
    content: str,
    media_url: Optional[str] = None,
    send_style: Optional[str] = None,
) -> Optional[Mapping[str, Any]]:
    """Send a single iMessage/SMS via Sendblue.

    Returns the parsed JSON response, or ``None`` when Sendblue isn't configured
    or the call fails. Never raises — callers (webhook handlers) must stay 200.
    """
    if not configured():
        logger.warning("sendblue.send_message skipped: not configured")
        return None

    number = (to or "").strip()
    if len(number) < 7:
        logger.warning("sendblue.send_message skipped: invalid to=%r", to)
        return None

    payload: dict[str, Any] = {
        "number": number,
        "from_number": get_number(),
        "content": content,
    }
    if media_url:
        payload["media_url"] = media_url
    if send_style:
        payload["send_style"] = send_style

    try:
        resp = httpx.post(
            f"{_API_BASE}{_SEND_MESSAGE_PATH}",
            headers=_headers(),
            json=payload,
            timeout=_TIMEOUT_SECONDS,
        )
        resp.raise_for_status()
        return resp.json()
    except httpx.HTTPStatusError as exc:
        body = exc.response.text[:500] if exc.response is not None else ""
        logger.warning(
            "sendblue.send_message failed status=%s body=%s",
            exc.response.status_code if exc.response is not None else "?",
            body,
        )
    except Exception:
        logger.warning("sendblue.send_message error", exc_info=True)
    return None


def _contacts_configured() -> bool:
    return bool(_api_key() and _api_secret())


def get_contact(phone: str) -> Optional[Mapping[str, Any]]:
    """Fetch a Sendblue contact by phone. Returns None if missing or on failure."""
    if not _contacts_configured():
        return None
    number = (phone or "").strip()
    if len(number) < 7:
        return None
    try:
        resp = httpx.get(
            f"{_API_BASE}{_CONTACTS_V2}/{quote(number, safe='')}",
            headers=_headers(),
            timeout=_TIMEOUT_SECONDS,
        )
        if resp.status_code == 404:
            return None
        resp.raise_for_status()
        data = resp.json()
        return data if isinstance(data, dict) else None
    except Exception:
        logger.warning("sendblue.get_contact failed phone=%s", phone, exc_info=True)
        return None


def sync_lead_contact(
    *,
    phone: str,
    pipeline: Optional[str] = None,
    intent: Optional[str] = None,
    name: Optional[str] = None,
) -> None:
    """Mirror FitFo pipeline + intent onto a Sendblue contact. Never raises."""
    if not _contacts_configured():
        return
    number = (phone or "").strip()
    if len(number) < 7:
        return

    existing = get_contact(number) or {}
    prior_tags = [str(t) for t in (existing.get("tags") or []) if t]
    kept = [t for t in prior_tags if not t.startswith(_FITFO_TAG_PREFIX)]
    tags = list(kept)
    if pipeline:
        tags.append(f"{_FITFO_TAG_PREFIX}{pipeline}")
    if intent:
        tags.append(f"{_FITFO_TAG_PREFIX}intent-{intent}")

    custom_variables: dict[str, str] = {}
    if pipeline:
        custom_variables["fitfo_pipeline"] = pipeline
    if intent:
        custom_variables["fitfo_intent"] = intent

    payload: dict[str, Any] = {
        "sendblue_number": get_number(),
        "tags": tags,
    }
    if custom_variables:
        payload["custom_variables"] = custom_variables
    first = ((name or "").strip().split(" ") or [""])[0].strip()
    if first and not (existing.get("first_name") or "").strip():
        payload["first_name"] = first

    try:
        resp = httpx.put(
            f"{_API_BASE}{_CONTACTS_V2}/{quote(number, safe='')}",
            headers=_headers(),
            json=payload,
            timeout=_TIMEOUT_SECONDS,
        )
        if resp.status_code == 404:
            create_payload = {"number": number, **payload, "update_if_exists": True}
            resp = httpx.post(
                f"{_API_BASE}{_CONTACTS_V2}",
                headers=_headers(),
                json=create_payload,
                timeout=_TIMEOUT_SECONDS,
            )
        resp.raise_for_status()
    except Exception:
        logger.warning("sendblue.sync_lead_contact failed phone=%s", phone, exc_info=True)
