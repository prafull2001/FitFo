from __future__ import annotations

import logging
import os
import re
from functools import lru_cache
from pathlib import Path
from typing import Any, Optional

from dotenv import load_dotenv
from twilio.base.exceptions import TwilioRestException
from twilio.rest import Client

logger = logging.getLogger(__name__)

_VERIFY_GEO_PERMISSION_CODES = frozenset({60605})
_VERIFY_FRAUD_GUARD_CODES = frozenset({60410, 60412})
_BLOCKED_COUNTRY_RE = re.compile(
    r"\b([A-Z]{2})\b is blocked(?: for sms channel)?",
    re.IGNORECASE,
)

_COUNTRY_DISPLAY: dict[str, str] = {
    "PH": "the Philippines",
    "US": "the United States",
    "CA": "Canada",
    "GB": "the United Kingdom",
    "AU": "Australia",
    "IN": "India",
    "ID": "Indonesia",
}

_SMS_OTP_UNAVAILABLE_MESSAGE = (
    "Text verification isn't available right now. Email support@fitfo.app with "
    "your phone number and we'll help you sign in. You can also sign in with "
    "Apple, Google, or email."
)

SMS_OTP_UNAVAILABLE_MESSAGE = _SMS_OTP_UNAVAILABLE_MESSAGE

_ALTERNATIVE_SIGNIN_HINT = _SMS_OTP_UNAVAILABLE_MESSAGE


def log_twilio_rest_exception(
    operation: str,
    exc: TwilioRestException,
    *,
    to_e164: Optional[str] = None,
) -> None:
    """
    Log Twilio REST failure fields (never auth secrets).

    Codes: https://www.twilio.com/docs/errors/<code>
    """
    tail = "?"
    if to_e164:
        digits = "".join(c for c in to_e164 if c.isdigit())
        if len(digits) >= 4:
            tail = digits[-4:]
    logger.warning(
        "twilio %s failed: http_status=%s method=%s uri=%s twilio_code=%s msg=%r "
        "details=%r to_tail=%s",
        operation,
        getattr(exc, "status", None),
        getattr(exc, "method", None),
        getattr(exc, "uri", None),
        getattr(exc, "code", None),
        getattr(exc, "msg", None),
        getattr(exc, "details", None),
        tail,
    )


def _twilio_credential_fingerprint() -> dict[str, Any]:
    """Non-secret shape of env Twilio vars (wrong SID/token pairing, empty vars)."""
    sid = (os.environ.get("TWILIO_ACCOUNT_SID") or "").strip()
    tok = (os.environ.get("TWILIO_AUTH_TOKEN") or "").strip()
    svc = (os.environ.get("TWILIO_SERVICE_SID") or "").strip()
    return {
        "account_sid_len": len(sid),
        "account_sid_suffix": sid[-6:] if len(sid) >= 6 else sid,
        "auth_token_len": len(tok),
        "service_sid_len": len(svc),
        "service_sid_suffix": svc[-6:] if len(svc) >= 6 else svc,
    }


def _load_env_if_missing() -> None:
    sid = (os.environ.get("TWILIO_ACCOUNT_SID") or "").strip()
    token = (os.environ.get("TWILIO_AUTH_TOKEN") or "").strip()
    service_sid = (os.environ.get("TWILIO_SERVICE_SID") or "").strip()
    friendly_name = (os.environ.get("TWILIO_VERIFY_FRIENDLY_NAME") or "").strip()
    if sid and token and service_sid and friendly_name:
        return
    root = Path(__file__).resolve().parents[2]
    load_dotenv(root / ".env", override=True)


class TwilioNotConfiguredError(RuntimeError):
    pass


@lru_cache
def _client() -> Client:
    _load_env_if_missing()
    account_sid = (os.environ.get("TWILIO_ACCOUNT_SID") or "").strip()
    auth_token = (os.environ.get("TWILIO_AUTH_TOKEN") or "").strip()
    if not account_sid or not auth_token:
        raise TwilioNotConfiguredError(
            "Set TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN for OTP delivery."
        )
    return Client(account_sid, auth_token)


@lru_cache
def _service_sid() -> str:
    _load_env_if_missing()
    service_sid = (os.environ.get("TWILIO_SERVICE_SID") or "").strip()
    if not service_sid:
        raise TwilioNotConfiguredError("Set TWILIO_SERVICE_SID for OTP delivery.")
    return service_sid


def _friendly_name() -> str:
    _load_env_if_missing()
    friendly_name = (os.environ.get("TWILIO_VERIFY_FRIENDLY_NAME") or "").strip()
    return friendly_name or "Fitfo"


def is_verify_geo_permission_error(exc: TwilioRestException) -> bool:
    """True when Twilio Verify Geo Permissions blocked delivery (error 60605)."""
    code = getattr(exc, "code", None)
    if code in _VERIFY_GEO_PERMISSION_CODES:
        return True
    detail = str(getattr(exc, "msg", None) or exc).lower()
    return (
        "geo-permission" in detail
        or "geo permission" in detail
        or "blocked by verify geo" in detail
    )


def blocked_country_from_verify_error(exc: TwilioRestException) -> Optional[str]:
    detail = str(getattr(exc, "msg", None) or exc)
    match = _BLOCKED_COUNTRY_RE.search(detail)
    if match:
        return match.group(1).upper()
    return None


def country_label_from_code(code: Optional[str]) -> Optional[str]:
    if not code:
        return None
    return _COUNTRY_DISPLAY.get(code.upper(), code.upper())


def is_fraud_guard_error(exc: TwilioRestException) -> bool:
    """True when Verify Fraud Guard blocked delivery (60410 / 60412)."""
    code = getattr(exc, "code", None)
    if code in _VERIFY_FRAUD_GUARD_CODES:
        return True
    detail = str(getattr(exc, "msg", None) or exc).lower()
    return (
        "fraud guard" in detail
        or "fraudulent" in detail and "block" in detail
        or "60410" in detail
        or "60412" in detail
    )


def is_verify_delivery_blocked_error(exc: TwilioRestException) -> bool:
    return is_verify_geo_permission_error(exc) or is_fraud_guard_error(exc)


def user_facing_error(exc: TwilioRestException) -> Optional[str]:
    """
    Map Twilio Verify failures to short, actionable copy for auth endpoints.

    Returns None when the raw Twilio message should be shown instead.
    """
    detail = str(getattr(exc, "msg", None) or exc).lower()
    if "suspend" in detail or getattr(exc, "code", None) in {20003, 20404}:
        return _SMS_OTP_UNAVAILABLE_MESSAGE

    if is_fraud_guard_error(exc):
        return (
            "We couldn't send a verification text to that number right now. "
            "FitFo is still rolling out SMS in some countries — this isn't because "
            "of anything you did. "
            f"{_ALTERNATIVE_SIGNIN_HINT}"
        )

    if not is_verify_geo_permission_error(exc):
        return None

    country = blocked_country_from_verify_error(exc)
    label = country_label_from_code(country)
    if label:
        return (
            f"We can't send verification texts to {label} yet. "
            f"{_ALTERNATIVE_SIGNIN_HINT}"
        )
    return (
        "We can't send a verification text to that phone number's country yet. "
        f"{_ALTERNATIVE_SIGNIN_HINT}"
    )


def add_phone_to_verify_safe_list(phone: str) -> dict[str, Any]:
    """Add an E.164 number to Verify Safe List (bypasses geo / fraud blocks)."""
    normalized = (phone or "").strip()
    if not normalized.startswith("+") or len(normalized) < 8:
        raise ValueError("invalid_phone")
    try:
        row = _client().verify.v2.safelist.create(phone_number=normalized)
    except TwilioRestException as exc:
        log_twilio_rest_exception("safelist.create", exc, to_e164=normalized)
        raise
    return {"ok": True, "phone_number": normalized, "sid": getattr(row, "sid", None)}


def send_sms_otp(phone: str):
    # Global Verify budget — shared across all OTP entrypoints (send/link/merge).
    from app.services import otp_rate_limit

    otp_rate_limit.enforce_twilio_verify_global_budget()

    service = _client().verify.v2.services(_service_sid())
    desired_name = _friendly_name()
    logger.info(
        "twilio_verify send_sms_otp start fingerprint=%s", _twilio_credential_fingerprint(),
    )

    try:
        return service.verifications.create(
            to=phone,
            channel="sms",
            custom_friendly_name=desired_name,
        )
    except TwilioRestException as exc:
        detail = str(exc.msg or exc).lower()
        if "custom friendly name not allowed" not in detail:
            log_twilio_rest_exception("verifications.create", exc, to_e164=phone)
            raise

        # Some Verify services/accounts reject per-verification branding
        # overrides. In that case, fall back to the service-level friendly
        # name instead — but warn loudly so the operator notices, because
        # Twilio will quietly use whatever is configured on the Verify
        # Service in the Twilio Console (which may not be "Fitfo"). If the
        # SMS body shows the wrong brand, rename the Verify Service in the
        # Twilio Console to match TWILIO_VERIFY_FRIENDLY_NAME.
        logger.warning(
            "Twilio rejected custom_friendly_name=%r; falling back to the "
            "service-level friendly name configured in the Twilio Console. "
            "SMS body branding depends on Service SID %s. Rename the Verify "
            "Service in the Twilio Console to %r if the SMS shows the wrong "
            "name.",
            desired_name,
            _service_sid(),
            desired_name,
        )
        try:
            return service.verifications.create(
                to=phone,
                channel="sms",
            )
        except TwilioRestException as exc2:
            log_twilio_rest_exception(
                "verifications.create_fallback_no_custom_friendly_name",
                exc2,
                to_e164=phone,
            )
            raise


def check_sms_otp(phone: str, code: str):
    try:
        return _client().verify.v2.services(_service_sid()).verification_checks.create(
            to=phone,
            code=code,
        )
    except TwilioRestException as exc:
        log_twilio_rest_exception(
            "verification_checks.create",
            exc,
            to_e164=phone,
        )
        raise
