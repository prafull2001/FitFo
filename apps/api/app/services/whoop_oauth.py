"""WHOOP OAuth2 authorization-code client.

Unlike ``google_auth`` / ``apple_auth`` (which only *verify* ID tokens), WHOOP
requires a full server-side code exchange: the app opens WHOOP's consent page,
WHOOP redirects to our callback with a ``code``, and we exchange it for an
access + refresh token pair that we store (encrypted) and later refresh.

Endpoints / behaviour confirmed against https://developer.whoop.com/docs:
  * authorize  https://api.prod.whoop.com/oauth/oauth2/auth
  * token      https://api.prod.whoop.com/oauth/oauth2/token
  * ``offline`` scope is required to receive a refresh token
  * refresh requests must include client_id + client_secret + scope
  * token response: access_token, refresh_token, expires_in (seconds), scope

Env:
  * WHOOP_CLIENT_ID / WHOOP_CLIENT_SECRET — app credentials (Developer Dashboard)
  * WHOOP_REDIRECT_URI — must exactly match a redirect URI registered on the app
"""

from __future__ import annotations

import os
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, Optional
from urllib.parse import urlencode

import httpx
from dotenv import load_dotenv

from app.services import jwt_auth, supabase_db, whoop_crypto

AUTHORIZE_URL = "https://api.prod.whoop.com/oauth/oauth2/auth"
TOKEN_URL = "https://api.prod.whoop.com/oauth/oauth2/token"

# read:profile is needed to resolve the WHOOP user id we key webhooks on;
# offline yields a refresh token. The rest cover Recovery + Sleep + Strain.
DEFAULT_SCOPES = (
    "offline",
    "read:profile",
    "read:recovery",
    "read:sleep",
    "read:cycles",
)

# Refresh a little before the token actually expires to avoid racing a 401.
_REFRESH_SKEW_SECONDS = 120


class WhoopNotConfiguredError(RuntimeError):
    pass


class WhoopNotConnectedError(RuntimeError):
    pass


class WhoopOAuthError(RuntimeError):
    pass


def _load_env_if_missing() -> None:
    if (os.environ.get("WHOOP_CLIENT_ID") or "").strip():
        return
    root = Path(__file__).resolve().parents[2]
    load_dotenv(root / ".env", override=False)


def _client_id() -> str:
    _load_env_if_missing()
    value = (os.environ.get("WHOOP_CLIENT_ID") or "").strip()
    if not value:
        raise WhoopNotConfiguredError("Set WHOOP_CLIENT_ID for the WHOOP integration.")
    return value


def _client_secret() -> str:
    _load_env_if_missing()
    value = (os.environ.get("WHOOP_CLIENT_SECRET") or "").strip()
    if not value:
        raise WhoopNotConfiguredError(
            "Set WHOOP_CLIENT_SECRET for the WHOOP integration."
        )
    return value


def redirect_uri() -> str:
    _load_env_if_missing()
    value = (os.environ.get("WHOOP_REDIRECT_URI") or "").strip()
    if not value:
        raise WhoopNotConfiguredError(
            "Set WHOOP_REDIRECT_URI (e.g. https://api.fitfo.app/whoop/callback)."
        )
    return value


def is_configured() -> bool:
    try:
        _client_id()
        _client_secret()
        redirect_uri()
        whoop_crypto.is_configured()
        return True
    except (WhoopNotConfiguredError, whoop_crypto.WhoopCryptoNotConfiguredError):
        return False


def scope_string() -> str:
    return " ".join(DEFAULT_SCOPES)


def build_authorize_url(*, state: str) -> str:
    """WHOOP consent URL for the authorization-code flow."""
    params = {
        "response_type": "code",
        "client_id": _client_id(),
        "redirect_uri": redirect_uri(),
        "scope": scope_string(),
        "state": state,
    }
    return f"{AUTHORIZE_URL}?{urlencode(params)}"


def create_state(profile_id: str) -> str:
    return jwt_auth.create_whoop_state_token(subject=profile_id)


def profile_id_from_state(state: str) -> str:
    payload = jwt_auth.decode_whoop_state_token(state)
    return str(payload["sub"])


def _post_token(data: Dict[str, str]) -> Dict[str, Any]:
    try:
        response = httpx.post(
            TOKEN_URL,
            data=data,
            headers={"Content-Type": "application/x-www-form-urlencoded"},
            timeout=30.0,
        )
    except httpx.HTTPError as exc:
        raise WhoopOAuthError(f"WHOOP token request failed: {exc}") from exc
    if response.status_code >= 400:
        raise WhoopOAuthError(
            f"WHOOP token endpoint returned {response.status_code}: "
            f"{response.text[:300]}"
        )
    payload = response.json()
    if not isinstance(payload, dict) or "access_token" not in payload:
        raise WhoopOAuthError("WHOOP token response missing access_token.")
    return payload


def exchange_code(code: str) -> Dict[str, Any]:
    """Trade an authorization code for tokens."""
    return _post_token(
        {
            "grant_type": "authorization_code",
            "code": code,
            "client_id": _client_id(),
            "client_secret": _client_secret(),
            "redirect_uri": redirect_uri(),
        }
    )


def refresh_tokens(refresh_token: str) -> Dict[str, Any]:
    """Exchange a refresh token for a fresh access (and possibly refresh) token."""
    return _post_token(
        {
            "grant_type": "refresh_token",
            "refresh_token": refresh_token,
            "client_id": _client_id(),
            "client_secret": _client_secret(),
            # WHOOP requires the scope on refresh; offline keeps rotation working.
            "scope": "offline",
        }
    )


def expires_at_from_response(payload: Dict[str, Any]) -> datetime:
    expires_in = int(payload.get("expires_in") or 3600)
    return datetime.now(timezone.utc) + timedelta(seconds=expires_in)


def _parse_dt(value: Any) -> Optional[datetime]:
    if not isinstance(value, str) or not value:
        return None
    try:
        dt = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt


def _refresh_and_store(profile_id: str, row: Dict[str, Any]) -> str:
    """Force a token refresh for a connection ``row`` and persist the result."""
    refresh_enc = row.get("refresh_token_enc")
    if not refresh_enc:
        # No refresh token (offline scope not granted) — the stored access token
        # is all we have; return it and let the caller handle a possible 401.
        return whoop_crypto.decrypt_token(row["access_token_enc"])

    refreshed = refresh_tokens(whoop_crypto.decrypt_token(refresh_enc))
    new_access = refreshed["access_token"]
    new_refresh = refreshed.get("refresh_token")  # WHOOP may rotate it
    supabase_db.update_whoop_tokens(
        profile_id,
        access_token_enc=whoop_crypto.encrypt_token(new_access),
        refresh_token_enc=(
            whoop_crypto.encrypt_token(new_refresh) if new_refresh else refresh_enc
        ),
        token_expires_at=expires_at_from_response(refreshed).isoformat(),
    )
    return new_access


def _load_active_connection(profile_id: str) -> Dict[str, Any]:
    row = supabase_db.get_whoop_connection(profile_id)
    if row is None or row.get("revoked_at"):
        raise WhoopNotConnectedError("No active WHOOP connection for this profile.")
    return row


def get_valid_access_token(profile_id: str) -> str:
    """Return a usable access token for ``profile_id``, refreshing if near expiry.

    Raises :class:`WhoopNotConnectedError` when the profile has no live WHOOP
    connection (never linked or revoked).
    """
    row = _load_active_connection(profile_id)
    expires_at = _parse_dt(row.get("token_expires_at"))
    needs_refresh = (
        expires_at is None
        or expires_at <= datetime.now(timezone.utc) + timedelta(
            seconds=_REFRESH_SKEW_SECONDS
        )
    )
    if not needs_refresh:
        return whoop_crypto.decrypt_token(row["access_token_enc"])
    return _refresh_and_store(profile_id, row)


def force_refresh_access_token(profile_id: str) -> str:
    """Refresh regardless of expiry — used after an unexpected 401."""
    return _refresh_and_store(profile_id, _load_active_connection(profile_id))
