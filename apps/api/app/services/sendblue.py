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

import httpx
from dotenv import load_dotenv

logger = logging.getLogger(__name__)

_API_BASE = "https://api.sendblue.co"
_SEND_MESSAGE_PATH = "/api/send-message"
_TIMEOUT_SECONDS = 15.0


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
