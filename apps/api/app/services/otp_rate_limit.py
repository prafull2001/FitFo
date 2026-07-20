"""Rate limits for SMS OTP (Telnyx/Twilio Verify) and Messaging SMS.

Phone/IP/global counters use Redis when available so all API workers share one
budget. Falls back to in-process limiters if Redis is down.

Device/session send limits are not enforced here: /auth/send-otp and
/auth/verify-otp do not currently accept a stable installation or device
identifier. When the mobile app starts sending one, add a per-device Redis
window (suggested: 5 sends / hour) alongside the phone and IP guards below.
"""

from __future__ import annotations

import logging
import os

from fastapi import HTTPException, Request, status

from app.services import redis_client
from app.services.rate_limit import RateLimiter

logger = logging.getLogger(__name__)

otp_send_limiter = RateLimiter()
link_phone_send_limiter = RateLimiter()
otp_verify_limiter = RateLimiter()
twilio_messaging_limiter = RateLimiter()
# Email OTP fallback when Redis is unavailable (per-process, best-effort).
email_otp_send_limiter = RateLimiter()

_GENERIC_RATE_LIMIT_DETAIL = "Too many attempts. Please try again later."


class TwilioRateLimitedError(RuntimeError):
    """Raised by SMS send wrappers when a hard budget is exhausted."""

    def __init__(
        self, message: str = "Too many attempts. Please try again later."
    ) -> None:
        super().__init__(message)
        self.message = message


# Backward-compatible alias used by Twilio Messaging and older call sites.
OtpRateLimitedError = TwilioRateLimitedError


def _shared_window_check(
    key: str,
    *,
    limit: int,
    window_seconds: float,
    process_limiter: RateLimiter | None = None,
) -> bool:
    """Fixed-window counter in Redis so limits are global across workers.

    Falls back to the per-process limiter if Redis is unreachable — degraded but
    never fails the request path on a limiter outage. Returns True when the hit
    is within ``limit``.
    """
    fallback = process_limiter or otp_send_limiter
    client = redis_client.try_get_client()
    if client is None:
        return fallback.check(key, limit=limit, window_seconds=window_seconds)
    redis_key = f"otp:rl:{key}"
    try:
        count = client.incr(redis_key)
        if count == 1:
            client.expire(redis_key, max(1, int(window_seconds)))
        return int(count) <= limit
    except Exception as exc:  # noqa: BLE001 - Redis transport errors vary
        logger.warning("otp_rate_limit redis error key=%s err=%s", key, exc)
        return fallback.check(key, limit=limit, window_seconds=window_seconds)


def _env_int(name: str, default: int) -> int:
    raw = (os.environ.get(name) or "").strip()
    if not raw:
        return default
    try:
        return max(1, int(raw))
    except ValueError:
        return default


def _env_float(name: str, default: float, *, minimum: float = 1.0) -> float:
    raw = (os.environ.get(name) or "").strip()
    if not raw:
        return default
    try:
        return max(minimum, float(raw))
    except ValueError:
        return default


def client_ip(request: Request) -> str:
    forwarded = (request.headers.get("X-Forwarded-For") or "").strip()
    if forwarded:
        return forwarded.split(",")[0].strip()
    if request.client and request.client.host:
        return request.client.host
    return "unknown"


def enforce_otp_send_global_budget() -> None:
    """Hard account-wide OTP send ceiling (last line of defense vs OTP spam)."""
    global_limit = _env_int("OTP_SEND_GLOBAL_LIMIT", 120)
    global_window = _env_float("OTP_SEND_GLOBAL_WINDOW_SECONDS", 3600.0)
    if not _shared_window_check(
        "otp:verify:global",
        limit=global_limit,
        window_seconds=global_window,
        process_limiter=otp_send_limiter,
    ):
        logger.error(
            "otp_send_global_budget_exhausted limit=%s window=%ss",
            global_limit,
            int(global_window),
        )
        raise TwilioRateLimitedError(_GENERIC_RATE_LIMIT_DETAIL)


# Backward-compatible name used by the Twilio Verify path.
enforce_twilio_verify_global_budget = enforce_otp_send_global_budget


def enforce_twilio_messaging_budget(*, to: str) -> None:
    """Per-destination + global Messaging API caps for blast/nudge SMS."""
    to_key = (to or "").strip() or "unknown"
    per_to_limit = _env_int("TWILIO_SMS_LIMIT_PER_TO", 3)
    per_to_window = _env_float("TWILIO_SMS_TO_WINDOW_SECONDS", 3600.0)
    global_limit = _env_int("TWILIO_SMS_GLOBAL_LIMIT", 300)
    global_window = _env_float("TWILIO_SMS_GLOBAL_WINDOW_SECONDS", 3600.0)

    if not _shared_window_check(
        f"twilio:sms:to:{to_key}",
        limit=per_to_limit,
        window_seconds=per_to_window,
        process_limiter=twilio_messaging_limiter,
    ):
        raise TwilioRateLimitedError(
            "Too many texts to that number. Wait before sending again."
        )

    if not _shared_window_check(
        "twilio:sms:global",
        limit=global_limit,
        window_seconds=global_window,
        process_limiter=twilio_messaging_limiter,
    ):
        logger.error(
            "twilio_messaging_global_budget_exhausted limit=%s window=%ss",
            global_limit,
            int(global_window),
        )
        raise TwilioRateLimitedError(
            "SMS sending is temporarily rate-limited. Try again later."
        )


def enforce_send_otp_rate_limit(
    *,
    normalized_phone: str,
    request: Request,
) -> None:
    """Raise HTTP 429 when send-otp would exceed configured spend/abuse guards.

    Defaults (intentionally lenient for real-world NAT / TestFlight):
      * phone: 8 / 15 minutes + 20 / hour
      * IP: 60 / hour
      * resend cooldown: 20 seconds
    """
    cooldown_seconds = _env_float(
        "OTP_SEND_COOLDOWN_SECONDS", 20.0, minimum=0.0
    )
    phone_limit = _env_int("OTP_SEND_LIMIT_PER_PHONE", 8)
    phone_window = _env_float("OTP_SEND_PHONE_WINDOW_SECONDS", 900.0)
    phone_hour_limit = _env_int("OTP_SEND_LIMIT_PER_PHONE_HOUR", 20)
    phone_hour_window = _env_float("OTP_SEND_PHONE_HOUR_WINDOW_SECONDS", 3600.0)
    ip_limit = _env_int("OTP_SEND_LIMIT_PER_IP", 60)
    ip_window = _env_float("OTP_SEND_IP_WINDOW_SECONDS", 3600.0)

    ip = client_ip(request)
    if ip != "unknown" and not _shared_window_check(
        f"otp:ip:{ip}",
        limit=ip_limit,
        window_seconds=ip_window,
        process_limiter=otp_send_limiter,
    ):
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=_GENERIC_RATE_LIMIT_DETAIL,
        )

    if cooldown_seconds > 0 and not _shared_window_check(
        f"otp:phone:cooldown:{normalized_phone}",
        limit=1,
        window_seconds=cooldown_seconds,
        process_limiter=otp_send_limiter,
    ):
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=_GENERIC_RATE_LIMIT_DETAIL,
        )

    if not _shared_window_check(
        f"otp:phone:{normalized_phone}",
        limit=phone_limit,
        window_seconds=phone_window,
        process_limiter=otp_send_limiter,
    ):
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=_GENERIC_RATE_LIMIT_DETAIL,
        )

    if not _shared_window_check(
        f"otp:phone:hour:{normalized_phone}",
        limit=phone_hour_limit,
        window_seconds=phone_hour_window,
        process_limiter=otp_send_limiter,
    ):
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=_GENERIC_RATE_LIMIT_DETAIL,
        )


def enforce_verify_otp_rate_limit(
    *,
    normalized_phone: str,
    request: Request | None = None,
) -> None:
    """Throttle Verify check attempts (costs money + brute-force surface).

    Defaults: 10 attempts / phone / 15 minutes; 60 attempts / IP / hour.
    """
    phone_limit = _env_int("OTP_VERIFY_LIMIT_PER_PHONE", 10)
    phone_window = _env_float("OTP_VERIFY_PHONE_WINDOW_SECONDS", 900.0)
    ip_limit = _env_int("OTP_VERIFY_LIMIT_PER_IP", 60)
    ip_window = _env_float("OTP_VERIFY_IP_WINDOW_SECONDS", 3600.0)

    if request is not None:
        ip = client_ip(request)
        if ip != "unknown" and not _shared_window_check(
            f"otp:verify:ip:{ip}",
            limit=ip_limit,
            window_seconds=ip_window,
            process_limiter=otp_verify_limiter,
        ):
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail=_GENERIC_RATE_LIMIT_DETAIL,
            )

    if not _shared_window_check(
        f"otp:verify:phone:{normalized_phone}",
        limit=phone_limit,
        window_seconds=phone_window,
        process_limiter=otp_verify_limiter,
    ):
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=_GENERIC_RATE_LIMIT_DETAIL,
        )


def enforce_link_phone_send_rate_limit(
    *,
    profile_id: str,
    normalized_phone: str,
    request: Request | None = None,
) -> None:
    """Rate-limit authenticated phone-link / merge OTP sends."""
    cooldown_seconds = _env_float(
        "OTP_LINK_COOLDOWN_SECONDS", 60.0, minimum=0.0
    )
    profile_limit = _env_int("OTP_LINK_LIMIT_PER_PROFILE", 5)
    profile_window = _env_float("OTP_LINK_PROFILE_WINDOW_SECONDS", 3600.0)

    if request is not None:
        ip = client_ip(request)
        ip_limit = _env_int("OTP_SEND_LIMIT_PER_IP", 60)
        ip_window = _env_float("OTP_SEND_IP_WINDOW_SECONDS", 3600.0)
        if ip != "unknown" and not _shared_window_check(
            f"otp:ip:{ip}",
            limit=ip_limit,
            window_seconds=ip_window,
            process_limiter=otp_send_limiter,
        ):
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail=_GENERIC_RATE_LIMIT_DETAIL,
            )

    if cooldown_seconds > 0 and not _shared_window_check(
        f"link:profile:cooldown:{profile_id}",
        limit=1,
        window_seconds=cooldown_seconds,
        process_limiter=link_phone_send_limiter,
    ):
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=_GENERIC_RATE_LIMIT_DETAIL,
        )

    if not _shared_window_check(
        f"link:profile:{profile_id}",
        limit=profile_limit,
        window_seconds=profile_window,
        process_limiter=link_phone_send_limiter,
    ):
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=_GENERIC_RATE_LIMIT_DETAIL,
        )

    if not _shared_window_check(
        f"link:phone:{normalized_phone}",
        limit=profile_limit,
        window_seconds=profile_window,
        process_limiter=link_phone_send_limiter,
    ):
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=_GENERIC_RATE_LIMIT_DETAIL,
        )


def enforce_send_email_otp_rate_limit(
    *,
    email: str,
    request: Request,
) -> None:
    """Raise HTTP 429 when send-email-otp exceeds spend/abuse guards.

    Redis-backed (shared across workers) with a per-process fallback. Mirrors the
    phone guard: a short per-email cooldown, a per-email window, and a per-IP cap.
    """
    normalized_email = (email or "").strip().lower()
    cooldown_seconds = _env_float("EMAIL_OTP_SEND_COOLDOWN_SECONDS", 60.0, minimum=0.0)
    email_limit = _env_int("EMAIL_OTP_SEND_LIMIT_PER_EMAIL", 5)
    email_window = _env_float("EMAIL_OTP_SEND_EMAIL_WINDOW_SECONDS", 3600.0)
    ip_limit = _env_int("EMAIL_OTP_SEND_LIMIT_PER_IP", 20)
    ip_window = _env_float("EMAIL_OTP_SEND_IP_WINDOW_SECONDS", 3600.0)

    ip = client_ip(request)
    if ip != "unknown" and not _shared_window_check(
        f"email:ip:{ip}",
        limit=ip_limit,
        window_seconds=ip_window,
        process_limiter=email_otp_send_limiter,
    ):
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=(
                "Too many code requests from this network. "
                "Wait an hour and try again, or sign in with Apple or Google."
            ),
        )

    if cooldown_seconds > 0 and not _shared_window_check(
        f"email:cooldown:{normalized_email}",
        limit=1,
        window_seconds=cooldown_seconds,
        process_limiter=email_otp_send_limiter,
    ):
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Please wait a minute before requesting another code.",
        )

    if not _shared_window_check(
        f"email:{normalized_email}",
        limit=email_limit,
        window_seconds=email_window,
        process_limiter=email_otp_send_limiter,
    ):
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=(
                "Too many code requests for this email. "
                "Wait an hour and try again, or sign in with Apple or Google."
            ),
        )
