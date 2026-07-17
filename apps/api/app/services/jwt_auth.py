from __future__ import annotations

import os
from datetime import datetime, timedelta, timezone
from functools import lru_cache
from pathlib import Path
from typing import Any

import jwt
from dotenv import load_dotenv
from jwt import InvalidTokenError


def _load_env_if_missing() -> None:
    secret = (os.environ.get("APP_JWT_SECRET") or "").strip()
    if secret:
        return
    root = Path(__file__).resolve().parents[2]
    load_dotenv(root / ".env", override=True)


class JwtNotConfiguredError(RuntimeError):
    pass


class InvalidAccessTokenError(RuntimeError):
    pass


@lru_cache
def _jwt_secret() -> str:
    _load_env_if_missing()
    secret = (os.environ.get("APP_JWT_SECRET") or "").strip()
    if not secret:
        raise JwtNotConfiguredError("Set APP_JWT_SECRET for backend auth tokens.")
    return secret


def _jwt_expires_in_seconds() -> int:
    _load_env_if_missing()
    raw = (os.environ.get("APP_JWT_EXPIRES_IN_SECONDS") or "").strip()
    if not raw:
        return 60 * 60 * 24 * 30
    try:
        seconds = int(raw)
    except ValueError as exc:
        raise JwtNotConfiguredError(
            "APP_JWT_EXPIRES_IN_SECONDS must be an integer."
        ) from exc
    if seconds <= 0:
        raise JwtNotConfiguredError(
            "APP_JWT_EXPIRES_IN_SECONDS must be greater than zero."
        )
    return seconds


def create_access_token(*, subject: str, phone: str) -> str:
    now = datetime.now(timezone.utc)
    payload = {
        "sub": subject,
        "phone": phone,
        "iat": now,
        "exp": now + timedelta(seconds=_jwt_expires_in_seconds()),
    }
    return jwt.encode(payload, _jwt_secret(), algorithm="HS256")


def decode_access_token(token: str) -> dict[str, Any]:
    try:
        payload = jwt.decode(token, _jwt_secret(), algorithms=["HS256"])
    except InvalidTokenError as exc:
        raise InvalidAccessTokenError("Invalid or expired access token.") from exc

    subject = payload.get("sub")
    if not isinstance(subject, str) or not subject.strip():
        raise InvalidAccessTokenError("Invalid access token payload.")
    return payload


_PASSWORD_RESET_TTL_SECONDS = 60 * 60


def create_password_reset_token(*, subject: str, email: str) -> str:
    now = datetime.now(timezone.utc)
    payload = {
        "sub": subject,
        "email": email,
        "purpose": "password_reset",
        "iat": now,
        "exp": now + timedelta(seconds=_PASSWORD_RESET_TTL_SECONDS),
    }
    return jwt.encode(payload, _jwt_secret(), algorithm="HS256")


def decode_password_reset_token(token: str) -> dict[str, Any]:
    try:
        payload = jwt.decode(token, _jwt_secret(), algorithms=["HS256"])
    except InvalidTokenError as exc:
        raise InvalidAccessTokenError("Invalid or expired reset link.") from exc

    if payload.get("purpose") != "password_reset":
        raise InvalidAccessTokenError("Invalid reset link.")
    subject = payload.get("sub")
    email = payload.get("email")
    if not isinstance(subject, str) or not subject.strip():
        raise InvalidAccessTokenError("Invalid reset link.")
    if not isinstance(email, str) or not email.strip():
        raise InvalidAccessTokenError("Invalid reset link.")
    return payload


# WHOOP OAuth "state": a short-lived signed token that binds the WHOOP consent
# redirect back to the FitFo profile that started it. The callback is a public
# URL, so signing state prevents CSRF and cross-account linking.
_WHOOP_STATE_TTL_SECONDS = 60 * 10


def create_whoop_state_token(*, subject: str) -> str:
    now = datetime.now(timezone.utc)
    payload = {
        "sub": subject,
        "purpose": "whoop_oauth_state",
        "iat": now,
        "exp": now + timedelta(seconds=_WHOOP_STATE_TTL_SECONDS),
    }
    return jwt.encode(payload, _jwt_secret(), algorithm="HS256")


def decode_whoop_state_token(token: str) -> dict[str, Any]:
    try:
        payload = jwt.decode(token, _jwt_secret(), algorithms=["HS256"])
    except InvalidTokenError as exc:
        raise InvalidAccessTokenError("Invalid or expired WHOOP state.") from exc

    if payload.get("purpose") != "whoop_oauth_state":
        raise InvalidAccessTokenError("Invalid WHOOP state.")
    subject = payload.get("sub")
    if not isinstance(subject, str) or not subject.strip():
        raise InvalidAccessTokenError("Invalid WHOOP state.")
    return payload
