"""Rate limits for Twilio Verify OTP sends — each attempt costs money.

In-process limits match the voice-draft guard (see ``rate_limit``). With multiple
API workers, move the window to Redis so limits are global.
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
# Email OTP fallback when Redis is unavailable (per-process, best-effort).
email_otp_send_limiter = RateLimiter()


def _shared_window_check(key: str, *, limit: int, window_seconds: float) -> bool:
    """Fixed-window counter in Redis so limits are global across the 4 workers.

    Falls back to the per-process limiter if Redis is unreachable — degraded but
    never fails the request path on a limiter outage. Returns True when the hit
    is within ``limit``.
    """
    client = redis_client.try_get_client()
    if client is None:
        return email_otp_send_limiter.check(
            key, limit=limit, window_seconds=window_seconds
        )
    redis_key = f"otp:rl:{key}"
    try:
        count = client.incr(redis_key)
        if count == 1:
            client.expire(redis_key, int(window_seconds))
        return count <= limit
    except Exception as exc:  # noqa: BLE001 - Redis transport errors vary
        logger.warning("otp_rate_limit redis error key=%s err=%s", key, exc)
        return email_otp_send_limiter.check(
            key, limit=limit, window_seconds=window_seconds
        )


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


def enforce_send_otp_rate_limit(
    *,
    normalized_phone: str,
    request: Request,
) -> None:
    """Raise HTTP 429 when send-otp would exceed configured Twilio spend guards."""
    cooldown_seconds = _env_float(
        "OTP_SEND_COOLDOWN_SECONDS", 60.0, minimum=0.0
    )
    phone_limit = _env_int("OTP_SEND_LIMIT_PER_PHONE", 3)
    phone_window = _env_float("OTP_SEND_PHONE_WINDOW_SECONDS", 900.0)
    ip_limit = _env_int("OTP_SEND_LIMIT_PER_IP", 15)
    ip_window = _env_float("OTP_SEND_IP_WINDOW_SECONDS", 3600.0)

    ip = client_ip(request)
    if ip != "unknown" and not otp_send_limiter.check(
        f"otp:ip:{ip}",
        limit=ip_limit,
        window_seconds=ip_window,
    ):
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=(
                "Too many code requests from this network. "
                "Wait an hour and try again, or sign in with Apple or Google."
            ),
        )

    if cooldown_seconds > 0 and not otp_send_limiter.check(
        f"otp:phone:cooldown:{normalized_phone}",
        limit=1,
        window_seconds=cooldown_seconds,
    ):
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Please wait a minute before requesting another code.",
        )

    if not otp_send_limiter.check(
        f"otp:phone:{normalized_phone}",
        limit=phone_limit,
        window_seconds=phone_window,
    ):
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=(
                "Too many code requests for this number. "
                "Wait 15 minutes and try again, or sign in with Apple or Google."
            ),
        )


def enforce_link_phone_send_rate_limit(
    *,
    profile_id: str,
    normalized_phone: str,
) -> None:
    """Rate-limit authenticated phone-link OTP sends."""
    cooldown_seconds = _env_float(
        "OTP_LINK_COOLDOWN_SECONDS", 60.0, minimum=0.0
    )
    profile_limit = _env_int("OTP_LINK_LIMIT_PER_PROFILE", 5)
    profile_window = _env_float("OTP_LINK_PROFILE_WINDOW_SECONDS", 3600.0)

    if cooldown_seconds > 0 and not link_phone_send_limiter.check(
        f"link:profile:cooldown:{profile_id}",
        limit=1,
        window_seconds=cooldown_seconds,
    ):
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Please wait a minute before requesting another code.",
        )

    if not link_phone_send_limiter.check(
        f"link:profile:{profile_id}",
        limit=profile_limit,
        window_seconds=profile_window,
    ):
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many verification attempts. Wait an hour and try again.",
        )

    if not link_phone_send_limiter.check(
        f"link:phone:{normalized_phone}",
        limit=profile_limit,
        window_seconds=profile_window,
    ):
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many code requests for this number. Wait an hour and try again.",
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
        f"email:ip:{ip}", limit=ip_limit, window_seconds=ip_window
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
    ):
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Please wait a minute before requesting another code.",
        )

    if not _shared_window_check(
        f"email:{normalized_email}", limit=email_limit, window_seconds=email_window
    ):
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=(
                "Too many code requests for this email. "
                "Wait an hour and try again, or sign in with Apple or Google."
            ),
        )
