"""SMS OTP provider selection (Telnyx Verify production default, Twilio rollback).

No automatic fallback between providers — a Telnyx failure never charges Twilio
and vice versa. Set OTP_PROVIDER=twilio only for explicit manual rollback.
"""

from __future__ import annotations

import logging
import os
from dataclasses import dataclass
from enum import Enum
from functools import lru_cache
from typing import Protocol

from app.services import telnyx_verify, twilio_verify

logger = logging.getLogger(__name__)

SMS_OTP_UNAVAILABLE_MESSAGE = twilio_verify.SMS_OTP_UNAVAILABLE_MESSAGE


class OtpProviderName(str, Enum):
    TELNYX = "telnyx"
    TWILIO = "twilio"


class OtpVerifyOutcome(str, Enum):
    ACCEPTED = "accepted"
    REJECTED = "rejected"
    EXPIRED = "expired"
    MAX_ATTEMPTS_EXCEEDED = "max_attempts_exceeded"


@dataclass(frozen=True)
class OtpSendResult:
    status: str
    provider: str


class OTPProvider(Protocol):
    name: str

    def send_code(self, phone_number: str) -> OtpSendResult: ...

    def verify_code(self, phone_number: str, code: str) -> OtpVerifyOutcome: ...


class TelnyxVerifyProvider:
    name = OtpProviderName.TELNYX.value

    def send_code(self, phone_number: str) -> OtpSendResult:
        result = telnyx_verify.send_sms_otp(phone_number)
        return OtpSendResult(status=result.status or "pending", provider=self.name)

    def verify_code(self, phone_number: str, code: str) -> OtpVerifyOutcome:
        result = telnyx_verify.check_sms_otp(phone_number, code)
        mapping = {
            telnyx_verify.TelnyxVerifyResponseCode.ACCEPTED: OtpVerifyOutcome.ACCEPTED,
            telnyx_verify.TelnyxVerifyResponseCode.REJECTED: OtpVerifyOutcome.REJECTED,
            telnyx_verify.TelnyxVerifyResponseCode.EXPIRED: OtpVerifyOutcome.EXPIRED,
            telnyx_verify.TelnyxVerifyResponseCode.MAX_ATTEMPTS_EXCEEDED: (
                OtpVerifyOutcome.MAX_ATTEMPTS_EXCEEDED
            ),
        }
        return mapping.get(result.response_code, OtpVerifyOutcome.REJECTED)


class TwilioVerifyProvider:
    name = OtpProviderName.TWILIO.value

    def send_code(self, phone_number: str) -> OtpSendResult:
        verification = twilio_verify.send_sms_otp(phone_number)
        status_value = str(getattr(verification, "status", "pending") or "pending")
        return OtpSendResult(status=status_value, provider=self.name)

    def verify_code(self, phone_number: str, code: str) -> OtpVerifyOutcome:
        verification_check = twilio_verify.check_sms_otp(phone_number, code)
        is_valid = bool(getattr(verification_check, "valid", False))
        status_value = str(getattr(verification_check, "status", "") or "").lower()
        if is_valid or status_value == "approved":
            return OtpVerifyOutcome.ACCEPTED
        return OtpVerifyOutcome.REJECTED


def configured_provider_name() -> OtpProviderName:
    raw = (os.environ.get("OTP_PROVIDER") or "telnyx").strip().lower()
    if raw == OtpProviderName.TWILIO.value:
        return OtpProviderName.TWILIO
    if raw and raw != OtpProviderName.TELNYX.value:
        logger.warning(
            "unknown OTP_PROVIDER=%r; defaulting to telnyx",
            raw,
        )
    return OtpProviderName.TELNYX


@lru_cache
def get_otp_provider() -> OTPProvider:
    name = configured_provider_name()
    if name == OtpProviderName.TWILIO:
        logger.info("otp_provider selected=twilio (manual rollback)")
        return TwilioVerifyProvider()
    logger.info("otp_provider selected=telnyx")
    return TelnyxVerifyProvider()


def reset_otp_provider_cache() -> None:
    """Test helper — clear provider singleton after env changes."""
    get_otp_provider.cache_clear()
