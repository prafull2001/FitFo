"""Telnyx Verify SMS OTP provider (generate / deliver / validate via Telnyx).

OTP codes are never created or stored by FitFo. This module only calls Telnyx
Verify and maps responses into typed results for the auth router.

Env (required when OTP_PROVIDER=telnyx):
  * TELNYX_API_KEY
  * TELNYX_VERIFY_PROFILE_ID
"""

from __future__ import annotations

import logging
import os
import random
import time
import uuid
from dataclasses import dataclass
from enum import Enum
from pathlib import Path
from typing import Any, Optional
from urllib.parse import quote

import httpx
from dotenv import load_dotenv

logger = logging.getLogger(__name__)

_BASE_URL = "https://api.telnyx.com/v2"
_REQUEST_TIMEOUT_SECONDS = 10.0
_MAX_CONNECT_RETRIES = 1  # one limited retry after the first attempt
_RETRYABLE_STATUS = frozenset({500, 502, 503, 504})
_NO_RETRY_STATUS = frozenset({400, 401, 403, 422})


class TelnyxVerifyNotConfiguredError(RuntimeError):
    pass


class TelnyxVerifyRateLimitedError(RuntimeError):
    """Telnyx returned HTTP 429."""

    def __init__(self, message: str = "Too many attempts. Please try again later.") -> None:
        super().__init__(message)
        self.message = message


class TelnyxVerifyUnavailableError(RuntimeError):
    """Auth/config failure, 5xx, or network errors — map to HTTP 503."""

    def __init__(self, message: str = "Text verification isn't available right now.") -> None:
        super().__init__(message)
        self.message = message


class TelnyxVerifyResponseCode(str, Enum):
    ACCEPTED = "accepted"
    REJECTED = "rejected"
    EXPIRED = "expired"
    MAX_ATTEMPTS_EXCEEDED = "max_attempts_exceeded"


@dataclass(frozen=True)
class TelnyxSendResult:
    status: str
    verification_id: str


@dataclass(frozen=True)
class TelnyxVerifyResult:
    response_code: TelnyxVerifyResponseCode


def mask_phone_e164(phone: str) -> str:
    """Mask an E.164 number for logs, e.g. +1******1234."""
    raw = (phone or "").strip()
    digits = "".join(ch for ch in raw if ch.isdigit())
    if len(digits) < 4:
        return "***"
    last4 = digits[-4:]
    if raw.startswith("+") and digits.startswith("1") and len(digits) == 11:
        return f"+1******{last4}"
    if raw.startswith("+") and len(digits) > 4:
        cc_len = 1 if digits.startswith("1") else min(3, len(digits) - 4)
        return f"+{digits[:cc_len]}******{last4}"
    return f"******{last4}"


def _load_env_if_missing() -> None:
    if (os.environ.get("TELNYX_API_KEY") or "").strip() and (
        os.environ.get("TELNYX_VERIFY_PROFILE_ID") or ""
    ).strip():
        return
    root = Path(__file__).resolve().parents[2]
    load_dotenv(root / ".env", override=False)


def _api_key() -> str:
    _load_env_if_missing()
    key = (os.environ.get("TELNYX_API_KEY") or "").strip()
    if not key:
        raise TelnyxVerifyNotConfiguredError(
            "Set TELNYX_API_KEY for Telnyx Verify OTP delivery."
        )
    return key


def _verify_profile_id() -> str:
    _load_env_if_missing()
    profile_id = (os.environ.get("TELNYX_VERIFY_PROFILE_ID") or "").strip()
    if not profile_id:
        raise TelnyxVerifyNotConfiguredError(
            "Set TELNYX_VERIFY_PROFILE_ID for Telnyx Verify OTP delivery."
        )
    return profile_id


def verify_configured() -> bool:
    try:
        _api_key()
        _verify_profile_id()
        return True
    except TelnyxVerifyNotConfiguredError:
        return False


def _auth_headers() -> dict[str, str]:
    return {
        "Authorization": f"Bearer {_api_key()}",
        "Content-Type": "application/json",
    }


def _safe_error_code(payload: Any) -> Optional[str]:
    if not isinstance(payload, dict):
        return None
    errors = payload.get("errors")
    if isinstance(errors, list) and errors:
        first = errors[0]
        if isinstance(first, dict):
            code = first.get("code") or first.get("title")
            if code is not None:
                return str(code)
    data = payload.get("data")
    if isinstance(data, dict):
        code = data.get("response_code") or data.get("code")
        if code is not None:
            return str(code)
    return None


def _request_json(
    method: str,
    path: str,
    *,
    json_body: dict[str, Any],
    masked_phone: str,
    correlation_id: str,
) -> tuple[int, Any]:
    """POST/GET Telnyx with one jittered retry on connection/5xx only."""
    url = f"{_BASE_URL}{path}"
    last_exc: Optional[BaseException] = None

    for attempt in range(_MAX_CONNECT_RETRIES + 1):
        try:
            with httpx.Client(timeout=_REQUEST_TIMEOUT_SECONDS) as client:
                response = client.request(
                    method,
                    url,
                    json=json_body,
                    headers=_auth_headers(),
                )
        except (httpx.TimeoutException, httpx.NetworkError, httpx.TransportError) as exc:
            last_exc = exc
            logger.warning(
                "telnyx_verify network_error method=%s path=%s attempt=%s "
                "correlation_id=%s phone=%s err=%s",
                method,
                path,
                attempt,
                correlation_id,
                masked_phone,
                type(exc).__name__,
            )
            if attempt >= _MAX_CONNECT_RETRIES:
                raise TelnyxVerifyUnavailableError() from exc
            time.sleep(0.15 + random.uniform(0.0, 0.35))
            continue

        status = response.status_code
        try:
            payload: Any = response.json()
        except ValueError:
            payload = None

        safe_code = _safe_error_code(payload)
        logger.info(
            "telnyx_verify response method=%s path=%s status=%s "
            "telnyx_error_code=%s correlation_id=%s phone=%s",
            method,
            path,
            status,
            safe_code or "-",
            correlation_id,
            masked_phone,
        )

        if status == 429:
            raise TelnyxVerifyRateLimitedError()

        if status in (401, 403):
            logger.error(
                "telnyx_verify auth_or_config_failure status=%s "
                "telnyx_error_code=%s correlation_id=%s phone=%s",
                status,
                safe_code or "-",
                correlation_id,
                masked_phone,
            )
            raise TelnyxVerifyUnavailableError()

        if status in _NO_RETRY_STATUS or 400 <= status < 500:
            logger.warning(
                "telnyx_verify client_error status=%s telnyx_error_code=%s "
                "correlation_id=%s phone=%s",
                status,
                safe_code or "-",
                correlation_id,
                masked_phone,
            )
            raise TelnyxVerifyUnavailableError()

        if status in _RETRYABLE_STATUS:
            last_exc = httpx.HTTPStatusError(
                f"Telnyx {status}",
                request=response.request,
                response=response,
            )
            if attempt >= _MAX_CONNECT_RETRIES:
                raise TelnyxVerifyUnavailableError() from last_exc
            time.sleep(0.15 + random.uniform(0.0, 0.35))
            continue

        if status >= 500:
            raise TelnyxVerifyUnavailableError()

        return status, payload

    raise TelnyxVerifyUnavailableError() from last_exc


def send_sms_otp(phone: str) -> TelnyxSendResult:
    """Create a Telnyx SMS verification for an E.164 phone number."""
    from app.services import otp_rate_limit

    otp_rate_limit.enforce_otp_send_global_budget()

    masked = mask_phone_e164(phone)
    correlation_id = uuid.uuid4().hex[:12]
    body = {
        "phone_number": phone,
        "verify_profile_id": _verify_profile_id(),
        "timeout_secs": 300,
    }
    _status, payload = _request_json(
        "POST",
        "/verifications/sms",
        json_body=body,
        masked_phone=masked,
        correlation_id=correlation_id,
    )
    data = (payload or {}).get("data") if isinstance(payload, dict) else None
    verification_id = ""
    status_value = "pending"
    if isinstance(data, dict):
        verification_id = str(data.get("id") or "")
        status_value = str(data.get("status") or "pending")
    logger.info(
        "telnyx_verify send ok correlation_id=%s phone=%s status=%s",
        correlation_id,
        masked,
        status_value,
    )
    return TelnyxSendResult(status=status_value or "pending", verification_id=verification_id)


def check_sms_otp(phone: str, code: str) -> TelnyxVerifyResult:
    """Verify a submitted code. Success only when response_code == accepted."""
    masked = mask_phone_e164(phone)
    correlation_id = uuid.uuid4().hex[:12]
    encoded_phone = quote(phone, safe="")
    body = {
        "code": code,
        "verify_profile_id": _verify_profile_id(),
    }
    _status, payload = _request_json(
        "POST",
        f"/verifications/by_phone_number/{encoded_phone}/actions/verify",
        json_body=body,
        masked_phone=masked,
        correlation_id=correlation_id,
    )
    data = (payload or {}).get("data") if isinstance(payload, dict) else None
    raw_code = ""
    if isinstance(data, dict):
        raw_code = str(data.get("response_code") or "").strip().lower()

    mapping = {
        "accepted": TelnyxVerifyResponseCode.ACCEPTED,
        "rejected": TelnyxVerifyResponseCode.REJECTED,
        "expired": TelnyxVerifyResponseCode.EXPIRED,
        "max_attempts_exceeded": TelnyxVerifyResponseCode.MAX_ATTEMPTS_EXCEEDED,
    }
    response_code = mapping.get(raw_code, TelnyxVerifyResponseCode.REJECTED)
    logger.info(
        "telnyx_verify check correlation_id=%s phone=%s response_code=%s",
        correlation_id,
        masked,
        response_code.value,
    )
    return TelnyxVerifyResult(response_code=response_code)
