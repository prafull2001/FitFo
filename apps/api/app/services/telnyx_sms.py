"""Outbound SMS via the Telnyx v2 Messages API + webhook signature checks.

The marketing/engagement channel for the Telnyx number (+1-914-340-7889,
messaging profile "FitFo"). Separate from ``telnyx_verify`` (login OTP) and
``twilio_sms`` / ``sendblue`` (legacy blast channels).

Mirrors the ``email_send.py`` / ``twilio_sms.py`` idiom: lazy .env load, a
``*_configured()`` probe, and ``send_sms`` that raises on hard failure so
callers decide retry/skip.

Env:
  * TELNYX_API_KEY             — V2 API key (portal → API Keys).
  * TELNYX_FROM_NUMBER         — E.164 sender, e.g. +19143407889.
  * TELNYX_MESSAGING_PROFILE_ID — optional; pins sends to the FitFo profile.
  * TELNYX_PUBLIC_KEY          — base64 Ed25519 public key (portal → Public Key)
                                 used to verify inbound webhook signatures.
"""

from __future__ import annotations

import base64
import logging
import os
import time
from pathlib import Path
from typing import Any, Dict, Optional

import httpx
from dotenv import load_dotenv

logger = logging.getLogger(__name__)

_API_URL = "https://api.telnyx.com/v2/messages"
# Reject webhooks whose telnyx-timestamp is older/newer than this (replay guard).
_WEBHOOK_TOLERANCE_SECONDS = 300


class TelnyxNotConfiguredError(RuntimeError):
    pass


class TelnyxSendError(RuntimeError):
    """Telnyx rejected the send, carrying its own error text.

    httpx's raise_for_status only reports the status code, which turns every
    misconfiguration into an indistinguishable "400 Bad Request". Telnyx puts
    the actionable reason (unregistered number, profile mismatch, unapproved
    campaign) in the response body, so surface that to the admin instead.
    """


def _describe_api_errors(response: httpx.Response) -> str:
    """Human-readable summary of a Telnyx error body."""
    try:
        errors = response.json().get("errors")
    except ValueError:
        errors = None
    if isinstance(errors, list) and errors:
        parts = []
        for err in errors:
            if not isinstance(err, dict):
                continue
            code = str(err.get("code") or "").strip()
            title = str(err.get("title") or "").strip()
            detail = str(err.get("detail") or "").strip()
            text = " — ".join(p for p in (title, detail) if p) or "unknown error"
            parts.append(f"[{code}] {text}" if code else text)
        if parts:
            return "; ".join(parts)
    return f"HTTP {response.status_code}: {response.text[:300]}"


def _load_env_if_missing() -> None:
    if (os.environ.get("TELNYX_API_KEY") or "").strip() and (
        os.environ.get("TELNYX_FROM_NUMBER") or ""
    ).strip():
        return
    root = Path(__file__).resolve().parents[2]
    load_dotenv(root / ".env", override=False)


def _api_key() -> str:
    _load_env_if_missing()
    key = (os.environ.get("TELNYX_API_KEY") or "").strip()
    if not key:
        raise TelnyxNotConfiguredError("Set TELNYX_API_KEY to send SMS.")
    return key


def _from_number() -> str:
    _load_env_if_missing()
    sender = (os.environ.get("TELNYX_FROM_NUMBER") or "").strip()
    if not sender:
        raise TelnyxNotConfiguredError("Set TELNYX_FROM_NUMBER to send SMS.")
    return sender


def sms_configured() -> bool:
    """True when both an API key and a sender number are configured."""
    try:
        _api_key()
        _from_number()
        return True
    except TelnyxNotConfiguredError:
        return False


def _normalize_destination(to: str) -> str:
    """Coerce a typed number to E.164 — Telnyx 40310 rejects anything else.

    Admins type numbers the way they read them ("+1 914-520-7210", "(914)
    520-7210"), so every send path normalizes here rather than expecting each
    caller to remember the format.
    """
    raw = (to or "").strip()
    if not raw:
        raise TelnyxSendError("A destination phone number is required.")

    from app.services.supabase_db import normalize_phone_number

    try:
        return normalize_phone_number(raw)
    except ValueError as exc:
        raise TelnyxSendError(
            f"{raw!r} is not a valid phone number — enter a 10-digit US number "
            "or a full +country number."
        ) from exc


def send_sms(*, to: str, body: str) -> Dict[str, Any]:
    """Send a single SMS. Returns the Telnyx message payload (incl. ``id``).

    ``to`` is normalized to E.164 first, so any human-typed format works.
    Raises ``TelnyxNotConfiguredError`` / ``TelnyxSendError`` on failure
    (caller decides retry/skip).
    """
    to = _normalize_destination(to)
    payload: Dict[str, Any] = {
        "from": _from_number(),
        "to": to,
        "text": body,
    }
    profile_id = (os.environ.get("TELNYX_MESSAGING_PROFILE_ID") or "").strip()
    if profile_id:
        payload["messaging_profile_id"] = profile_id

    response = httpx.post(
        _API_URL,
        json=payload,
        headers={"Authorization": f"Bearer {_api_key()}"},
        timeout=30.0,
    )
    if response.status_code >= 400:
        detail = _describe_api_errors(response)
        logger.error(
            "telnyx send_sms failed to=%s status=%s body=%s",
            to,
            response.status_code,
            response.text[:500],
        )
        raise TelnyxSendError(detail)
    response.raise_for_status()
    data = response.json().get("data") or {}
    return data if isinstance(data, dict) else {}


# ---------------------------------------------------------------------------
# Webhook signature verification (Ed25519)
# ---------------------------------------------------------------------------

def _public_key() -> str:
    _load_env_if_missing()
    return (os.environ.get("TELNYX_PUBLIC_KEY") or "").strip()


def verify_webhook_signature(
    *,
    raw_body: bytes,
    signature_b64: Optional[str],
    timestamp: Optional[str],
) -> bool:
    """Verify a Telnyx webhook: Ed25519 over ``f"{timestamp}|{raw_body}"``.

    When TELNYX_PUBLIC_KEY is unset we accept with a warning so the endpoint
    works before the droplet .env is updated; once the key is set, verification
    is enforced (bad/missing signatures and stale timestamps are rejected).
    """
    public_key_b64 = _public_key()
    if not public_key_b64:
        logger.warning(
            "telnyx webhook accepted WITHOUT signature check — set TELNYX_PUBLIC_KEY"
        )
        return True

    if not signature_b64 or not timestamp:
        return False

    try:
        if abs(time.time() - float(timestamp)) > _WEBHOOK_TOLERANCE_SECONDS:
            return False
    except ValueError:
        return False

    try:
        from nacl.exceptions import BadSignatureError
        from nacl.signing import VerifyKey
    except ImportError:
        logger.error(
            "pynacl is not installed — cannot verify Telnyx webhook signature. "
            "pip install pynacl (it is in requirements.txt)."
        )
        return False

    try:
        verify_key = VerifyKey(base64.b64decode(public_key_b64))
        signed_message = timestamp.encode() + b"|" + raw_body
        verify_key.verify(signed_message, base64.b64decode(signature_b64))
        return True
    except (BadSignatureError, ValueError, TypeError):
        return False
