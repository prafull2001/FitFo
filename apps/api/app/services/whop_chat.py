"""Whop embedded-chat backend.

All Whop secret-key calls live here (never in the browser/app). FitFo is a
single Whop company (``WHOP_COMPANY_ID``); each FitFo user we want in chat is
enrolled as a Whop *connected account* so we can mint per-user access tokens for
the embedded ChatElement. A chat "room" is a Whop Chat *experience* whose
channel id (``chat_feed_...``) the frontend renders.

Env:
    WHOP_API_KEY        Bearer secret key (server-only)            [required]
    WHOP_COMPANY_ID     biz_...  the FitFo platform company         [required]
    WHOP_CHAT_APP_ID    app_...  the Whop Chat app (to create rooms) [required to create]
    WHOP_API_BASE       override base URL (default api.whop.com)    [optional]
    WHOP_API_VERSION    x-api-version date header (e.g. 2026-06-09) [optional]

REST endpoints used (https://docs.whop.com):
    POST /companies        enroll a connected account  -> owner_user.id
    POST /access_tokens    mint an embedded-chat token -> token
    POST /experiences      create a Chat experience    -> exp_...
    GET  /chat_channels/{id}  resolve channel by exp/channel id -> chat_feed_...
    PATCH /chat_channels/{id}  configure member posting and attachments
"""

from __future__ import annotations

import logging
import os
from typing import Any, Dict, List, Optional

import httpx

_LOG = logging.getLogger(__name__)

# Default scopes for the embedded chat components (from Whop's quickstart).
DEFAULT_SCOPED_ACTIONS: List[str] = [
    "chat:message:create",
    "chat:read",
    "dms:read",
    "dms:message:manage",
    "dms:channel:manage",
    "support_chat:read",
    "support_chat:message:create",
]

_TIMEOUT = httpx.Timeout(20.0)


class WhopNotConfiguredError(RuntimeError):
    """Raised when a required Whop env var is missing."""


class WhopChatError(RuntimeError):
    """Raised when a Whop API call fails. Carries the HTTP status + detail."""

    def __init__(self, message: str, status_code: int = 502) -> None:
        super().__init__(message)
        self.status_code = status_code


def _env(*names: str) -> str:
    for name in names:
        val = os.environ.get(name)
        if val and val.strip():
            return val.strip()
    return ""


def api_key() -> str:
    return _env("WHOP_API_KEY")


def company_id() -> str:
    return _env("WHOP_COMPANY_ID")


def chat_app_id() -> str:
    return _env("WHOP_CHAT_APP_ID")


def _base_url() -> str:
    return (_env("WHOP_API_BASE") or "https://api.whop.com/api/v1").rstrip("/")


def is_configured() -> bool:
    """True when we can at least mint tokens (key + company)."""
    return bool(api_key() and company_id())


def _headers() -> Dict[str, str]:
    key = api_key()
    if not key:
        raise WhopNotConfiguredError("WHOP_API_KEY is not set; chat is unavailable.")
    headers = {
        "Authorization": f"Bearer {key}",
        "Content-Type": "application/json",
    }
    version = _env("WHOP_API_VERSION")
    if version:
        # Whop date-versions the API; harmless if the deployment ignores it.
        headers["x-api-version"] = version
    return headers


def _request(
    method: str,
    path: str,
    *,
    json: Optional[Dict[str, Any]] = None,
    params: Optional[Dict[str, Any]] = None,
    access_token: Optional[str] = None,
) -> Dict[str, Any]:
    url = f"{_base_url()}{path}"
    headers = _headers()
    if access_token:
        headers["Authorization"] = f"Bearer {access_token}"
    try:
        with httpx.Client(timeout=_TIMEOUT) as client:
            resp = client.request(method, url, headers=headers, json=json, params=params)
    except httpx.HTTPError as exc:
        raise WhopChatError(f"whop_request_failed: {exc}") from exc

    if resp.status_code >= 400:
        detail = resp.text[:400]
        _LOG.warning("whop %s %s -> %s %s", method, path, resp.status_code, detail)
        raise WhopChatError(
            f"whop_error_{resp.status_code}: {detail}", status_code=resp.status_code
        )
    if not resp.content:
        return {}
    try:
        return resp.json()
    except ValueError as exc:
        raise WhopChatError(f"whop_bad_json: {exc}") from exc


# ─── User sync (connected accounts) ──────────────────────────────────────


def ensure_whop_user(*, email: Optional[str], name: Optional[str], fitfo_id: str) -> str:
    """Create a Whop connected account for a FitFo user and return its user id.

    Each call creates a new connected company under the FitFo platform company;
    callers should persist the returned id and skip this once they have it.
    """
    biz = company_id()
    if not biz:
        raise WhopNotConfiguredError("WHOP_COMPANY_ID is not set; chat is unavailable.")

    display_name = (name or email or f"FitFo {fitfo_id}").strip()
    payload: Dict[str, Any] = {
        "parent_company_id": biz,
        "title": display_name,
        "metadata": {"fitfo_id": str(fitfo_id)},
    }
    if email:
        payload["email"] = email.strip().lower()

    data = _request("POST", "/companies", json=payload)
    owner = data.get("owner_user") or {}
    whop_user_id = owner.get("id") or data.get("user_id")
    if not whop_user_id:
        raise WhopChatError(f"whop_user_sync_no_id: {str(data)[:200]}")
    whop_user_id = str(whop_user_id)
    sync_user_display_name(user_id=whop_user_id, name=display_name)
    return whop_user_id


def sync_user_display_name(*, user_id: str, name: str) -> None:
    """Push a company-scoped chat display name to Whop for an enrolled user."""
    biz = company_id()
    clean = (name or "").strip()
    if not user_id or not clean or not biz:
        return
    try:
        _request(
            "PATCH",
            f"/users/{user_id}",
            json={"name": clean},
            params={"company_id": biz},
        )
    except WhopChatError as exc:
        # Name sync is best-effort; chat still works with stale Whop labels.
        _LOG.warning("whop_user_name_sync_failed user=%s: %s", user_id, exc)


# ─── Access tokens (embedded chat) ───────────────────────────────────────


def create_access_token(
    *, user_id: str, scoped_actions: Optional[List[str]] = None
) -> str:
    """Mint a short-lived embedded-chat access token for a Whop user."""
    biz = company_id()
    if not biz:
        raise WhopNotConfiguredError("WHOP_COMPANY_ID is not set; chat is unavailable.")
    payload = {
        "company_id": biz,
        "user_id": user_id,
        "scoped_actions": scoped_actions or DEFAULT_SCOPED_ACTIONS,
    }
    data = _request("POST", "/access_tokens", json=payload)
    token = data.get("token")
    if not token:
        raise WhopChatError(f"whop_token_missing: {str(data)[:200]}")
    return str(token)


# ─── Channels (Chat experiences) ─────────────────────────────────────────


def create_chat_channel(*, name: str) -> Dict[str, str]:
    """Create a Whop Chat experience and resolve its channel id.

    Returns {"experience_id": "exp_...", "channel_id": "chat_feed_..."}.
    The channel_id is what the embedded ChatElement renders.
    """
    biz = company_id()
    app_id = chat_app_id()
    if not biz:
        raise WhopNotConfiguredError("WHOP_COMPANY_ID is not set; chat is unavailable.")
    if not app_id:
        raise WhopNotConfiguredError(
            "WHOP_CHAT_APP_ID is not set; cannot create chat channels."
        )

    exp = _request(
        "POST",
        "/experiences",
        json={"app_id": app_id, "company_id": biz, "name": (name or "Chat").strip()},
    )
    experience_id = exp.get("id")
    if not experience_id:
        raise WhopChatError(f"whop_experience_no_id: {str(exp)[:200]}")

    channel_id = _resolve_channel_id(str(experience_id))
    configure_chat_channel(channel_id)
    return {"experience_id": str(experience_id), "channel_id": channel_id}


def configure_chat_channel(channel_id: str) -> None:
    """Make an embedded coaching chat usable by its non-admin members.

    Whop chat experiences can default to admin-only posting and media disabled.
    In that state the embedded composer still renders, but its input, send, and
    attachment controls are intentionally disabled.  Coaching rooms are
    member conversations, so configure them explicitly rather than depending on
    the Whop dashboard defaults. This is safe to repeat when reopening an
    existing room.
    """
    _request(
        "PATCH",
        f"/chat_channels/{channel_id}",
        json={
            "who_can_post": "everyone",
            "who_can_react": "everyone",
            "ban_media": False,
            "ban_urls": False,
        },
    )


def create_dm_channel(*, user_ids: List[str], name: Optional[str] = None) -> str:
    """Create or retrieve a Whop DM containing exactly the supplied users."""
    participants = list(
        dict.fromkeys(user_id.strip() for user_id in user_ids if user_id.strip())
    )
    if len(participants) < 2:
        raise WhopChatError("whop_dm_requires_two_users")

    payload: Dict[str, Any] = {
        "with_user_ids": participants,
        "company_id": company_id(),
    }
    if name and name.strip():
        payload["custom_name"] = name.strip()

    data = _request("POST", "/dm_channels", json=payload)
    channel_id = data.get("id") or data.get("channel_id")
    if not channel_id:
        raise WhopChatError(f"whop_dm_channel_missing: {str(data)[:200]}")
    return str(channel_id)


def add_dm_member(*, channel_id: str, user_id: str) -> None:
    """Ensure a Whop user can access an existing group DM."""
    try:
        _request(
            "POST",
            "/dm_members",
            json={"channel_id": channel_id, "user_id": user_id},
        )
    except WhopChatError as exc:
        # Reopening the community for an existing participant can be reported
        # as a duplicate membership by Whop. The member already has access.
        if exc.status_code not in {400, 409}:
            raise


def list_messages_as_user(
    *, user_id: str, channel_id: str, limit: int = 100
) -> List[Dict[str, Any]]:
    """Fetch a DM as one of its participants for the native FitFo UI."""
    token = create_access_token(user_id=user_id)
    data = _request(
        "GET",
        "/messages",
        params={"channel_id": channel_id, "direction": "asc", "first": limit},
        access_token=token,
    )
    messages = data.get("data") or []
    return messages if isinstance(messages, list) else []


def create_message_as_user(*, user_id: str, channel_id: str, content: str) -> Dict[str, Any]:
    """Post as the FitFo member, never as the platform's Whop API key."""
    token = create_access_token(user_id=user_id)
    return _request(
        "POST",
        "/messages",
        json={"channel_id": channel_id, "content": content},
        access_token=token,
    )


def _resolve_channel_id(experience_or_channel_id: str) -> str:
    """Resolve a chat_feed_ channel id from a Chat experience (or channel) id."""
    data = _request("GET", f"/chat_channels/{experience_or_channel_id}")
    channel_id = data.get("id") or data.get("channel_id")
    if not channel_id:
        raise WhopChatError(f"whop_channel_unresolved: {str(data)[:200]}")
    return str(channel_id)
