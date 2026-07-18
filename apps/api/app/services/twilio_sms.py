"""Outbound SMS via the Twilio Messaging API.

Separate from ``twilio_verify`` (which is OTP/Verify only). Used for one-off
marketing/launch blasts — e.g. texting the 2:1 coaching presale list that the
program is live.

Sender resolution (first match wins):
  * TWILIO_MESSAGING_SERVICE_SID — a Messaging Service (recommended; handles
    number pools, opt-out, and compliance).
  * TWILIO_SMS_FROM — a single E.164 phone number you own in Twilio.

Reuses the account credentials already configured for Verify
(TWILIO_ACCOUNT_SID / TWILIO_AUTH_TOKEN).
"""

from __future__ import annotations

import logging
import os
from functools import lru_cache
from pathlib import Path

from dotenv import load_dotenv
from twilio.base.exceptions import TwilioRestException
from twilio.rest import Client

from app.services.twilio_verify import (
    TwilioNotConfiguredError,
    log_twilio_rest_exception,
)

logger = logging.getLogger(__name__)


def _load_env_if_missing() -> None:
    creds_ok = bool(
        (os.environ.get("TWILIO_ACCOUNT_SID") or "").strip()
        and (os.environ.get("TWILIO_AUTH_TOKEN") or "").strip()
    )
    sender_ok = bool(
        (os.environ.get("TWILIO_MESSAGING_SERVICE_SID") or "").strip()
        or (os.environ.get("TWILIO_SMS_FROM") or "").strip()
    )
    if creds_ok and sender_ok:
        return
    root = Path(__file__).resolve().parents[2]
    load_dotenv(root / ".env", override=False)


@lru_cache
def _client() -> Client:
    _load_env_if_missing()
    account_sid = (os.environ.get("TWILIO_ACCOUNT_SID") or "").strip()
    auth_token = (os.environ.get("TWILIO_AUTH_TOKEN") or "").strip()
    if not account_sid or not auth_token:
        raise TwilioNotConfiguredError(
            "Set TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN to send SMS."
        )
    return Client(account_sid, auth_token)


def _sender_kwargs() -> dict[str, str]:
    """Twilio ``messages.create`` sender argument from env."""
    _load_env_if_missing()
    messaging_service_sid = (os.environ.get("TWILIO_MESSAGING_SERVICE_SID") or "").strip()
    if messaging_service_sid:
        return {"messaging_service_sid": messaging_service_sid}
    from_number = (os.environ.get("TWILIO_SMS_FROM") or "").strip()
    if from_number:
        return {"from_": from_number}
    raise TwilioNotConfiguredError(
        "Set TWILIO_MESSAGING_SERVICE_SID or TWILIO_SMS_FROM to send SMS."
    )


def sms_configured() -> bool:
    """True when both credentials and a sender are configured."""
    try:
        _client()
        _sender_kwargs()
        return True
    except TwilioNotConfiguredError:
        return False


def send_sms(*, to: str, body: str):
    """Send a single SMS. Raises on Twilio errors (caller decides retry/skip)."""
    from app.services import otp_rate_limit

    otp_rate_limit.enforce_twilio_messaging_budget(to=to)

    sender = _sender_kwargs()
    try:
        return _client().messages.create(to=to, body=body, **sender)
    except TwilioRestException as exc:
        log_twilio_rest_exception("messages.create", exc, to_e164=to)
        raise
