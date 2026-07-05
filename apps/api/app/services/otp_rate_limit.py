"""Rate limits for Twilio Verify OTP sends — each attempt costs money.

In-process limits match the voice-draft guard (see ``rate_limit``). With multiple
API workers, move the window to Redis so limits are global.
"""

from __future__ import annotations

import os

from fastapi import HTTPException, Request, status

from app.services.rate_limit import RateLimiter

otp_send_limiter = RateLimiter()
link_phone_send_limiter = RateLimiter()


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
