"""Self-owned email OTP: code lifecycle over Redis, delivery over SES/Resend.

The phone flow (``twilio_verify``) delegates code generation, storage, and
checking to Twilio. Email senders are pure transports, so here we own that
lifecycle:

  * a cryptographically-random 6-digit code (``secrets``)
  * stored as an **HMAC-SHA256 hash only** (never plaintext) in Redis, keyed by
    email, with a 10-minute TTL and a bounded attempt counter
  * single-use: a correct check deletes the key; too many wrong attempts burn it

Redis (``CELERY_BROKER_URL``) is the store so codes issued on one of the 4 API
workers verify on any other, and expiry is handled by Redis TTL.

Delivery transport (both senders share one signature, so they're interchangeable):
  * ``EMAIL_OTP_TRANSPORT=resend`` or ``=ses`` pins one explicitly
  * default ``auto``: prefer SES when it's configured, and **fall back to Resend**
    on any SES failure; with no AWS credentials present (launch state) this
    deterministically sends via Resend. Adding the AWS env vars later switches
    the preferred path to SES with no code change.

The whole feature is gated behind ``EMAIL_OTP_ENABLED`` (default off).
"""

from __future__ import annotations

import hashlib
import hmac
import logging
import os
import secrets
from pathlib import Path
from typing import Optional

from dotenv import load_dotenv

from app.services import email_send, redis_client, ses_send

logger = logging.getLogger(__name__)

CODE_LENGTH = 6
CODE_TTL_SECONDS = 600  # 10 minutes
MAX_CHECK_ATTEMPTS = 5

_KEY_PREFIX = "email_otp:"


class EmailVerifyNotConfiguredError(RuntimeError):
    """Raised when the pieces email OTP needs (Redis / signing secret) are absent."""


class EmailDeliveryError(RuntimeError):
    """Raised when no transport could deliver the code (after fallback)."""


def _env_bool(name: str, *, default: bool) -> bool:
    raw = (os.environ.get(name) or "").strip().lower()
    if not raw:
        return default
    return raw in {"1", "true", "yes", "on"}


def email_otp_enabled() -> bool:
    """Master switch. Defaults to False so the feature is dark until turned on."""
    return _env_bool("EMAIL_OTP_ENABLED", default=False)


def _otp_secret() -> bytes:
    """Signing key for code hashes. Prefers ``EMAIL_OTP_SECRET``; falls back to
    ``APP_JWT_SECRET`` so the feature works without a second secret to manage."""
    secret = (os.environ.get("EMAIL_OTP_SECRET") or "").strip()
    if not secret:
        root = Path(__file__).resolve().parents[2]
        load_dotenv(root / ".env", override=False)
        secret = (os.environ.get("EMAIL_OTP_SECRET") or "").strip()
    if not secret:
        secret = (os.environ.get("APP_JWT_SECRET") or "").strip()
    if not secret:
        raise EmailVerifyNotConfiguredError(
            "Set EMAIL_OTP_SECRET (or APP_JWT_SECRET) to sign email OTP codes."
        )
    return secret.encode("utf-8")


def _redis_key(email: str) -> str:
    return f"{_KEY_PREFIX}{email.strip().lower()}"


def _generate_code() -> str:
    return f"{secrets.randbelow(10 ** CODE_LENGTH):0{CODE_LENGTH}d}"


def _hash_code(code: str) -> str:
    return hmac.new(_otp_secret(), code.encode("utf-8"), hashlib.sha256).hexdigest()


def _forced_transport() -> Optional[str]:
    """``EMAIL_OTP_TRANSPORT`` pin: 'resend' | 'ses' | unset/'auto' (None)."""
    raw = (os.environ.get("EMAIL_OTP_TRANSPORT") or "").strip().lower()
    return raw if raw in {"resend", "ses"} else None


def _deliver(*, to: str, subject: str, html: str, text: str) -> str:
    """Send via the best available transport; returns the transport used.

    auto (default): SES when configured, falling back to Resend on any SES
    error so a bad/lapsed AWS setup can never block sign-ins. With no AWS
    credentials at all this goes straight to Resend (the launch state).
    """
    forced = _forced_transport()

    if forced == "resend":
        if not email_send.email_configured():
            raise EmailVerifyNotConfiguredError(
                "EMAIL_OTP_TRANSPORT=resend but RESEND_API_KEY is not configured."
            )
        _send_resend(to=to, subject=subject, html=html, text=text)
        return "resend"

    if forced == "ses":
        if not ses_send.email_configured():
            raise EmailVerifyNotConfiguredError(
                "EMAIL_OTP_TRANSPORT=ses but SES (region/credentials) is not configured."
            )
        ses_send.send_email(to=to, subject=subject, html=html, text=text)
        return "ses"

    # auto
    if ses_send.email_configured():
        try:
            ses_send.send_email(to=to, subject=subject, html=html, text=text)
            return "ses"
        except Exception as exc:  # noqa: BLE001 - any SES failure falls back
            logger.warning(
                "email_otp ses_send failed, falling back to resend err=%s", exc
            )
            if not email_send.email_configured():
                raise EmailDeliveryError(f"SES failed and Resend not configured: {exc}") from exc

    if not email_send.email_configured():
        raise EmailVerifyNotConfiguredError(
            "No email transport configured (need RESEND_API_KEY or SES credentials)."
        )
    _send_resend(to=to, subject=subject, html=html, text=text)
    return "resend"


def _send_resend(*, to: str, subject: str, html: str, text: str) -> None:
    try:
        email_send.send_email(to=to, subject=subject, html=html, text=text)
    except Exception as exc:  # noqa: BLE001 - httpx/Resend errors vary
        raise EmailDeliveryError(f"Resend send failed: {exc}") from exc


def _email_hint(email: str) -> str:
    """Redact for logs: keep first char + domain (``a***@example.com``)."""
    clean = (email or "").strip().lower()
    if "@" not in clean:
        return "***"
    local, _, domain = clean.partition("@")
    head = local[0] if local else ""
    return f"{head}***@{domain}"


def render_code_email(code: str) -> tuple[str, str, str]:
    """Return ``(subject, html, text)`` for a verification-code email."""
    subject = f"{code} is your FitFo verification code"
    text = (
        f"Your FitFo verification code is {code}.\n\n"
        f"It expires in {CODE_TTL_SECONDS // 60} minutes. "
        "If you didn't request this, you can ignore this email."
    )
    html = f"""\
<!DOCTYPE html>
<html>
  <body style="margin:0;padding:0;background:#0b0b0b;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;">
    <div style="max-width:440px;margin:0 auto;padding:40px 24px;color:#f5f5f5;">
      <h1 style="font-size:20px;font-weight:700;margin:0 0 8px;">Verify your email</h1>
      <p style="font-size:15px;line-height:22px;color:#b5b5b5;margin:0 0 24px;">
        Enter this code in FitFo to finish signing in.
      </p>
      <div style="font-size:34px;font-weight:700;letter-spacing:10px;
                  background:#161616;border-radius:12px;padding:20px 0;
                  text-align:center;color:#ffffff;">{code}</div>
      <p style="font-size:13px;line-height:20px;color:#7a7a7a;margin:24px 0 0;">
        This code expires in {CODE_TTL_SECONDS // 60} minutes. If you didn't
        request it, you can safely ignore this email.
      </p>
    </div>
  </body>
</html>"""
    return subject, html, text


def send_code(email: str, *, intent: str) -> None:
    """Generate, store (hashed, TTL'd), and email a fresh verification code.

    Raises ``EmailVerifyNotConfiguredError`` if Redis/secret/transport are
    missing and ``EmailDeliveryError`` when no transport could deliver.
    A new send overwrites any outstanding code for the same address.
    """
    client = redis_client.try_get_client()
    if client is None:
        raise EmailVerifyNotConfiguredError(
            "CELERY_BROKER_URL is not configured; cannot store email OTP codes."
        )

    code = _generate_code()
    key = _redis_key(email)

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

    subject, html, text = render_code_email(code)
    transport = _deliver(
        to=email.strip().lower(), subject=subject, html=html, text=text
    )
    logger.info(
        "email_otp_sent email_hint=%s intent=%s transport=%s ttl=%s",
        _email_hint(email),
        intent,
        transport,
        CODE_TTL_SECONDS,
    )


def check_code(email: str, code: str) -> bool:
    """Validate a submitted code. Single-use, attempt-bounded, constant-time.

    Returns True only when the code matches an unexpired, not-yet-consumed entry
    within the attempt cap. Any terminal outcome (match, or attempts exhausted)
    deletes the stored entry.
    """
    client = redis_client.try_get_client()
    if client is None:
        raise EmailVerifyNotConfiguredError(
            "CELERY_BROKER_URL is not configured; cannot verify email OTP codes."
        )

    key = _redis_key(email)
    stored_hash = client.hget(key, "code_hash")
    if not stored_hash:
        # No outstanding code: never sent, already used, or expired.
        return False

    attempts = client.hincrby(key, "attempts", 1)
    if attempts > MAX_CHECK_ATTEMPTS:
        client.delete(key)
        logger.info("email_otp_attempts_exhausted email_hint=%s", _email_hint(email))
        return False

    candidate = _hash_code((code or "").strip())
    if hmac.compare_digest(candidate, stored_hash):
        client.delete(key)
        logger.info("email_otp_verified email_hint=%s", _email_hint(email))
        return True

    logger.info(
        "email_otp_mismatch email_hint=%s attempts=%s", _email_hint(email), attempts
    )
    return False


def peek_intent(email: str) -> Optional[str]:
    """Return the intent recorded when the current code was sent, if any."""
    client = redis_client.try_get_client()
    if client is None:
        return None
    value = client.hget(_redis_key(email), "intent")
    return value or None
