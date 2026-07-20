"""Phone OTP fallback when Twilio Verify is unavailable.

When ``SMS_OTP_FALLBACK_ENABLED=1``, ``/auth/send-otp`` stores a 5-digit code in
Redis (same lifecycle as :mod:`email_verify`) and delivers it by email instead of
SMS:

  * If the user has a linked email (profile or login credential), send the code
    directly to them.
  * Otherwise email ``support@fitfo.app`` with the code plus a draft SMS the team
    can forward to the user's phone.

``/auth/verify-otp`` checks Redis before Twilio when a fallback code is pending
or when the fallback mode is enabled.
"""

from __future__ import annotations

import hmac
import logging
import os
import secrets
from dataclasses import dataclass
from typing import Any, Dict, Optional

from app.services import email_send, redis_client, ses_send
from app.services.email_verify import (
    CODE_TTL_SECONDS,
    MAX_CHECK_ATTEMPTS,
    EmailDeliveryError,
    EmailVerifyNotConfiguredError,
    _hash_code,
)
from app.services.supabase_db import is_placeholder_profile_email

logger = logging.getLogger(__name__)

_KEY_PREFIX = "phone_otp:"
# Match Telnyx Verify SMS OTPs (mobile OTP UI expects 5 digits for phone).
CODE_LENGTH = 5


def _env_bool(name: str, *, default: bool) -> bool:
    raw = (os.environ.get(name) or "").strip().lower()
    if not raw:
        return default
    return raw in {"1", "true", "yes", "on"}


def sms_fallback_enabled() -> bool:
    """When True, skip Twilio and always deliver codes via email/support."""
    return _env_bool("SMS_OTP_FALLBACK_ENABLED", default=False)


def sms_fallback_on_twilio_error() -> bool:
    """When True, a Twilio failure on send falls back to email/support delivery."""
    return _env_bool("SMS_OTP_FALLBACK_ON_TWILIO_ERROR", default=True)


def support_inbox() -> str:
    return (os.environ.get("SMS_OTP_FALLBACK_SUPPORT_EMAIL") or "support@fitfo.app").strip()


@dataclass(frozen=True)
class PhoneOtpSendResult:
    channel: str  # "email" | "support"
    user_message: str
    delivery_hint: str


def _redis_key(phone: str) -> str:
    return f"{_KEY_PREFIX}{(phone or '').strip()}"


def _generate_code() -> str:
    return f"{secrets.randbelow(10 ** CODE_LENGTH):0{CODE_LENGTH}d}"


def _email_hint(email: str) -> str:
    clean = (email or "").strip().lower()
    if "@" not in clean:
        return "***"
    local, _, domain = clean.partition("@")
    return f"{(local[0] if local else '')}***@{domain}"


def resolve_profile_contact_email(profile: Optional[Dict[str, Any]]) -> Optional[str]:
    """Best email to reach a phone-auth user when SMS is down."""
    if not profile:
        return None
    profile_id = str(profile.get("id") or "").strip()
    primary = str(profile.get("email") or "").strip().lower()
    if primary and not is_placeholder_profile_email(primary):
        return primary

    if profile_id:
        try:
            from app.services import profile_login_credentials

            for cred in profile_login_credentials.list_login_credentials(profile_id):
                if cred.get("consumed"):
                    continue
                cred_email = str(cred.get("email") or "").strip().lower()
                if cred_email and not is_placeholder_profile_email(cred_email):
                    return cred_email
        except Exception:
            logger.warning(
                "phone_otp_fallback credential lookup failed profile=%s",
                profile_id,
                exc_info=True,
            )
    return None


def has_pending_code(phone: str) -> bool:
    client = redis_client.try_get_client()
    if client is None:
        return False
    return bool(client.hget(_redis_key(phone), "code_hash"))


def _deliver(*, to: str, subject: str, html: str, text: str) -> str:
    forced = (os.environ.get("EMAIL_OTP_TRANSPORT") or "").strip().lower()
    if forced == "resend":
        if not email_send.email_configured():
            raise EmailVerifyNotConfiguredError(
                "EMAIL_OTP_TRANSPORT=resend but RESEND_API_KEY is not configured."
            )
        email_send.send_email(to=to, subject=subject, html=html, text=text)
        return "resend"

    if forced == "ses":
        if not ses_send.email_configured():
            raise EmailVerifyNotConfiguredError(
                "EMAIL_OTP_TRANSPORT=ses but SES is not configured."
            )
        ses_send.send_email(to=to, subject=subject, html=html, text=text)
        return "ses"

    if ses_send.email_configured():
        try:
            ses_send.send_email(to=to, subject=subject, html=html, text=text)
            return "ses"
        except Exception as exc:
            logger.warning("phone_otp_fallback ses failed, falling back to resend err=%s", exc)
            if not email_send.email_configured():
                raise EmailDeliveryError(f"SES failed and Resend not configured: {exc}") from exc

    if not email_send.email_configured():
        raise EmailVerifyNotConfiguredError(
            "No email transport configured (need RESEND_API_KEY or SES credentials)."
        )
    email_send.send_email(to=to, subject=subject, html=html, text=text)
    return "resend"


def _render_user_code_email(*, code: str, phone: str) -> tuple[str, str, str]:
    subject = f"{code} is your FitFo login code"
    text = (
        f"Hi — FitFo text verification is temporarily unavailable, so we're "
        f"sending your login code by email instead.\n\n"
        f"Your code: {code}\n"
        f"Phone on your account: {phone}\n\n"
        f"It expires in {CODE_TTL_SECONDS // 60} minutes. Enter it in the app "
        f"where you'd normally type the text message code.\n\n"
        f"If you didn't request this, you can ignore this email."
    )
    html = f"""\
<!DOCTYPE html>
<html>
  <body style="margin:0;padding:0;background:#0b0b0b;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;">
    <div style="max-width:440px;margin:0 auto;padding:40px 24px;color:#f5f5f5;">
      <h1 style="font-size:20px;font-weight:700;margin:0 0 8px;">Your FitFo login code</h1>
      <p style="font-size:15px;line-height:22px;color:#b5b5b5;margin:0 0 16px;">
        Text verification is temporarily unavailable, so we emailed your code instead.
        Enter it in the app on the verification screen.
      </p>
      <div style="font-size:34px;font-weight:700;letter-spacing:10px;
                  background:#161616;border-radius:12px;padding:20px 0;
                  text-align:center;color:#ffffff;">{code}</div>
      <p style="font-size:13px;line-height:20px;color:#7a7a7a;margin:24px 0 0;">
        Expires in {CODE_TTL_SECONDS // 60} minutes · Account phone {phone}
      </p>
    </div>
  </body>
</html>"""
    return subject, html, text


def _render_support_email(
    *,
    code: str,
    phone: str,
    intent: str,
    display_name: Optional[str],
) -> tuple[str, str, str]:
    name = (display_name or "").strip() or "there"
    draft_sms = (
        f"Hi {name}! Sorry for the inconvenience — FitFo text verification is "
        f"temporarily unavailable. Your login code is: {code}. It expires in "
        f"{CODE_TTL_SECONDS // 60} minutes. Reply here if you need help."
    )
    subject = f"[SMS fallback] Login code for {phone}"
    text = (
        f"A user requested a phone login code but has no email on file.\n\n"
        f"Phone: {phone}\n"
        f"Intent: {intent}\n"
        f"Name: {display_name or '(not provided)'}\n"
        f"Code: {code}\n"
        f"Expires in: {CODE_TTL_SECONDS // 60} minutes\n\n"
        f"Draft text to send the user:\n"
        f"---\n{draft_sms}\n---\n"
    )
    html = f"""\
<!DOCTYPE html>
<html>
  <body style="font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;line-height:1.5;">
    <p><strong>Phone OTP fallback — manual SMS needed</strong></p>
    <ul>
      <li><strong>Phone:</strong> {phone}</li>
      <li><strong>Intent:</strong> {intent}</li>
      <li><strong>Name:</strong> {display_name or "(not provided)"}</li>
      <li><strong>Code:</strong> {code}</li>
      <li><strong>Expires:</strong> {CODE_TTL_SECONDS // 60} minutes</li>
    </ul>
    <p><strong>Draft text to send:</strong></p>
    <pre style="background:#f4f4f5;padding:12px;border-radius:8px;white-space:pre-wrap;">{draft_sms}</pre>
  </body>
</html>"""
    return subject, html, text


def send_code(
    *,
    phone: str,
    intent: str,
    profile: Optional[Dict[str, Any]] = None,
    full_name: Optional[str] = None,
) -> PhoneOtpSendResult:
    """Generate, store, and deliver a phone login code without Twilio."""
    client = redis_client.try_get_client()
    if client is None:
        raise EmailVerifyNotConfiguredError(
            "CELERY_BROKER_URL is not configured; cannot store phone OTP codes."
        )

    normalized_phone = (phone or "").strip()
    code = _generate_code()
    key = _redis_key(normalized_phone)

    pipe = client.pipeline()
    pipe.delete(key)
    pipe.hset(
        key,
        mapping={
            "code_hash": _hash_code(code),
            "intent": intent,
            "attempts": 0,
        },
    )
    pipe.expire(key, CODE_TTL_SECONDS)
    pipe.execute()

    display_name = (
        (full_name or "").strip()
        or str((profile or {}).get("full_name") or "").strip()
        or None
    )
    contact_email = resolve_profile_contact_email(profile)

    if contact_email:
        subject, html, text = _render_user_code_email(code=code, phone=normalized_phone)
        transport = _deliver(to=contact_email, subject=subject, html=html, text=text)
        logger.info(
            "phone_otp_fallback_sent channel=email phone_hint=%s email_hint=%s "
            "intent=%s transport=%s",
            normalized_phone[-4:],
            _email_hint(contact_email),
            intent,
            transport,
        )
        return PhoneOtpSendResult(
            channel="email",
            delivery_hint=_email_hint(contact_email),
            user_message=(
                "Text verification is temporarily unavailable. "
                f"We emailed a 5-digit code to {_email_hint(contact_email)} — "
                "enter it on the next screen."
            ),
        )

    support_to = support_inbox()
    subject, html, text = _render_support_email(
        code=code,
        phone=normalized_phone,
        intent=intent,
        display_name=display_name,
    )
    transport = _deliver(to=support_to, subject=subject, html=html, text=text)
    logger.info(
        "phone_otp_fallback_sent channel=support phone_hint=%s intent=%s transport=%s",
        normalized_phone[-4:],
        intent,
        transport,
    )
    return PhoneOtpSendResult(
        channel="support",
        delivery_hint=support_to,
        user_message=(
            "Text verification is temporarily unavailable. "
            "Our team will text you a login code shortly — usually within a few "
            "minutes. Enter it on the next screen when it arrives."
        ),
    )


def check_code(phone: str, code: str) -> bool:
    """Validate a fallback phone code. Single-use and attempt-bounded."""
    client = redis_client.try_get_client()
    if client is None:
        raise EmailVerifyNotConfiguredError(
            "CELERY_BROKER_URL is not configured; cannot verify phone OTP codes."
        )

    key = _redis_key((phone or "").strip())
    stored_hash = client.hget(key, "code_hash")
    if not stored_hash:
        return False

    attempts = client.hincrby(key, "attempts", 1)
    if attempts > MAX_CHECK_ATTEMPTS:
        client.delete(key)
        logger.info("phone_otp_fallback_attempts_exhausted phone_hint=%s", phone[-4:])
        return False

    candidate = _hash_code((code or "").strip())
    if hmac.compare_digest(candidate, stored_hash):
        client.delete(key)
        logger.info("phone_otp_fallback_verified phone_hint=%s", phone[-4:])
        return True

    logger.info(
        "phone_otp_fallback_mismatch phone_hint=%s attempts=%s",
        phone[-4:],
        attempts,
    )
    return False
