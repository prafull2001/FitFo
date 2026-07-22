from __future__ import annotations

import logging
import os
import threading
import time
from typing import Any, Dict, List, Optional

import httpx
import jwt
from jwt import InvalidTokenError, PyJWKClient


logger = logging.getLogger(__name__)

# Google ID tokens are issued under either of these `iss` values.
GOOGLE_ISSUERS = {"https://accounts.google.com", "accounts.google.com"}
GOOGLE_JWKS_URL = "https://www.googleapis.com/oauth2/v3/certs"
JWKS_CACHE_SECONDS = 60 * 60 * 12  # 12 hours
IDENTITY_TOKEN_LEEWAY_SECONDS = 60

# iOS browser PKCE uses the iOS OAuth client (public); native Android uses the
# Web client as `aud`. Accept both so either mobile path can call /auth/google.
_DEFAULT_IOS_CLIENT_ID = (
    "142191410615-ov4mnbuknref5ekh2pibt68810ahtl3u.apps.googleusercontent.com"
)


class GoogleAuthError(RuntimeError):
    pass


class GoogleAuthConfigError(RuntimeError):
    pass


def _google_web_client_id() -> str:
    """
    The native Android Google SDK is configured with the *Web* OAuth client ID,
    so those ID tokens carry it as `aud`. We always require this env var.
    """
    client_id = (os.environ.get("GOOGLE_WEB_CLIENT_ID") or "").strip()
    if not client_id:
        raise GoogleAuthConfigError(
            "Set GOOGLE_WEB_CLIENT_ID to the Google Web OAuth client ID."
        )
    return client_id


def _allowed_audiences() -> List[str]:
    """Web client (Android native) + iOS client (browser PKCE)."""
    audiences = [_google_web_client_id()]
    ios_client_id = (
        os.environ.get("GOOGLE_IOS_CLIENT_ID") or ""
    ).strip() or _DEFAULT_IOS_CLIENT_ID
    if ios_client_id and ios_client_id not in audiences:
        audiences.append(ios_client_id)
    android_client_id = (os.environ.get("GOOGLE_ANDROID_CLIENT_ID") or "").strip()
    if android_client_id and android_client_id not in audiences:
        audiences.append(android_client_id)
    return audiences


_jwks_client: Optional[PyJWKClient] = None
_jwks_fetched_at: float = 0.0
_jwks_lock = threading.Lock()


def _get_jwks_client() -> PyJWKClient:
    """
    Return a PyJWKClient pinned to Google's JWKS endpoint. Google rotates keys
    periodically, so we re-create the client every JWKS_CACHE_SECONDS.
    """
    global _jwks_client, _jwks_fetched_at
    with _jwks_lock:
        now = time.time()
        if _jwks_client is None or (now - _jwks_fetched_at) > JWKS_CACHE_SECONDS:
            _jwks_client = PyJWKClient(GOOGLE_JWKS_URL, cache_keys=True)
            _jwks_fetched_at = now
        return _jwks_client


def verify_identity_token(id_token: str) -> Dict[str, Any]:
    """
    Verify a Google Sign-In ID token. Returns the decoded payload.

    Checks performed:
      - RS256 signature against Google's JWKS
      - audience in {GOOGLE_WEB_CLIENT_ID, GOOGLE_IOS_CLIENT_ID, …}
      - issuer in GOOGLE_ISSUERS (checked manually — Google uses two values)
      - exp not expired (with small leeway for clock skew)
    """
    audiences = _allowed_audiences()

    try:
        jwks_client = _get_jwks_client()
        signing_key = jwks_client.get_signing_key_from_jwt(id_token)
        payload = jwt.decode(
            id_token,
            signing_key.key,
            algorithms=["RS256"],
            audience=audiences,
            leeway=IDENTITY_TOKEN_LEEWAY_SECONDS,
        )
    except InvalidTokenError as exc:
        raise GoogleAuthError(f"Invalid Google identity token: {exc}") from exc
    except httpx.HTTPError as exc:
        raise GoogleAuthError(f"Unable to fetch Google JWKS: {exc}") from exc
    except Exception as exc:
        raise GoogleAuthError(f"Failed to verify Google identity token: {exc}") from exc

    issuer = payload.get("iss")
    if issuer not in GOOGLE_ISSUERS:
        raise GoogleAuthError("Google identity token has an unexpected issuer")

    subject = payload.get("sub")
    if not isinstance(subject, str) or not subject.strip():
        raise GoogleAuthError("Google identity token is missing a valid subject claim")

    return payload
