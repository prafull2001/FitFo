"""Outbound transactional email via Resend's HTTP API.

A dependency-light sender for coaching transactional mail (e.g. the client
payment-confirmation receipt). Mirrors ``twilio_sms.py``: env-based
credential/sender resolution, a ``*_configured()`` probe, and a ``send_email``
that raises on hard failures so callers decide retry/skip.

Sender resolution (first match wins):
  * explicit ``from_email`` arg (e.g. a coach's own verified sender)
  * RESEND_FROM env
  * a generic FitFo default

Requires RESEND_API_KEY.
https://resend.com/docs/api-reference/emails/send-email
"""

from __future__ import annotations

import logging
import os
import re
from pathlib import Path
from typing import Any, Dict, List, Optional, Union

import httpx
from dotenv import load_dotenv

logger = logging.getLogger(__name__)

_RESEND_ENDPOINT = "https://api.resend.com/emails"
_DEFAULT_FROM = "FitFo <noreply@fitfo.app>"


class EmailNotConfiguredError(RuntimeError):
    """Raised when no RESEND_API_KEY is configured."""


def _load_env_if_missing() -> None:
    if (os.environ.get("RESEND_API_KEY") or "").strip():
        return
    root = Path(__file__).resolve().parents[2]
    load_dotenv(root / ".env", override=False)


def _api_key() -> str:
    _load_env_if_missing()
    key = (os.environ.get("RESEND_API_KEY") or "").strip()
    if not key:
        raise EmailNotConfiguredError("Set RESEND_API_KEY to send email.")
    return key


def _default_sender() -> str:
    _load_env_if_missing()
    return (os.environ.get("RESEND_FROM") or "").strip() or _DEFAULT_FROM


def _clean_tag(value: Optional[str]) -> str:
    """Coerce to Resend's tag charset (ASCII word chars and dashes, <=256)."""
    return re.sub(r"[^A-Za-z0-9_-]", "_", str(value or "").strip())[:256]


def email_configured() -> bool:
    """True when an API key is available (sender always has a default)."""
    try:
        _api_key()
        return True
    except EmailNotConfiguredError:
        return False


def send_email(
    *,
    to: str,
    subject: str,
    html: str,
    from_email: Optional[str] = None,
    reply_to: Optional[str] = None,
    cc: Optional[Union[str, List[str]]] = None,
    bcc: Optional[Union[str, List[str]]] = None,
    headers: Optional[Dict[str, str]] = None,
    text: Optional[str] = None,
    tags: Optional[Dict[str, str]] = None,
) -> Dict[str, Any]:
    """Send one transactional email. Raises on config/HTTP errors.

    ``from_email`` overrides the env default (use a coach's verified sender when
    available). ``tags`` are Resend message tags, echoed back on every webhook
    event for that message — the marketing engine uses them to attribute a
    bounce or complaint to a campaign without a second lookup. Resend restricts
    tag names and values to ASCII letters, numbers, underscores and dashes, so
    anything else is coerced rather than rejected mid-send.

    Returns Resend's JSON response (includes the message ``id``).
    """
    api_key = _api_key()
    sender = (from_email or "").strip() or _default_sender()
    payload: Dict[str, Any] = {
        "from": sender,
        "to": [to],
        "subject": subject,
        "html": html,
    }
    if text:
        payload["text"] = text
    if reply_to:
        payload["reply_to"] = reply_to
    if cc:
        cc_list = [cc.strip()] if isinstance(cc, str) else [c.strip() for c in cc if c.strip()]
        if cc_list:
            payload["cc"] = cc_list
    if bcc:
        bcc_list = [bcc.strip()] if isinstance(bcc, str) else [c.strip() for c in bcc if c.strip()]
        if bcc_list:
            payload["bcc"] = bcc_list
    if headers:
        payload["headers"] = {k: v for k, v in headers.items() if k.strip() and v.strip()}
    if tags:
        cleaned_tags = [
            {"name": _clean_tag(name), "value": _clean_tag(value)}
            for name, value in tags.items()
            if _clean_tag(name) and _clean_tag(value)
        ]
        if cleaned_tags:
            payload["tags"] = cleaned_tags

    resp = httpx.post(
        _RESEND_ENDPOINT,
        headers={"Authorization": f"Bearer {api_key}"},
        json=payload,
        timeout=15.0,
    )
    resp.raise_for_status()
    return resp.json()
