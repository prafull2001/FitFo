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
    GET  /companies        list connected accounts (recover duplicate enrollments)
    POST /access_tokens    mint an embedded-chat token -> token
    POST /experiences      create a Chat experience    -> exp_...
    GET  /chat_channels/{id}  resolve channel by exp/channel id -> chat_feed_...
    PATCH /chat_channels/{id}  configure member posting and attachments
    POST /files               create file + presigned upload URL
    GET  /files/{id}          poll upload status
"""

from __future__ import annotations

import hashlib
import logging
import os
import re
import time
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


class WhopPlaceholderNotConfiguredError(WhopNotConfiguredError):
    """Raised when shared-room placeholder bot emails are missing from env."""


class WhopChatError(RuntimeError):
    """Raised when a Whop API call fails. Carries the HTTP status + detail."""

    def __init__(self, message: str, status_code: int = 502) -> None:
        super().__init__(message)
        self.status_code = status_code


class WhopMissingEmailError(WhopChatError):
    """Raised when a coach/client has no Whop-usable email to enroll with.

    Callers must resolve a real email before we hit ``POST /companies`` (Whop
    rejects sub-company creation without one).
    """

    def __init__(self, message: str = "whop_missing_email") -> None:
        super().__init__(message, status_code=409)


class WhopMissingDmPermissionError(WhopChatError):
    """Raised when the Whop API key/token lacks a DM management scope.

    Surfaces distinctly (``dms:message:manage`` / ``dms:channel:manage``) so the
    UI can show a specific "chat needs a permission" state instead of a generic
    "chat unavailable".
    """

    def __init__(self, message: str = "whop_missing_dm_permission") -> None:
        super().__init__(message, status_code=409)


_DM_PERMISSION_SCOPES = ("dms:message:manage", "dms:channel:manage")


def _is_missing_dm_permission(detail: str) -> bool:
    """True when a Whop error is an actor-missing-DM-scope authorization gap."""
    low = (detail or "").lower()
    return any(scope in low for scope in _DM_PERMISSION_SCOPES)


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


_MAX_COMPANY_TITLE_LEN = 40


def _fitfo_id_slug(fitfo_id: str) -> str:
    """Compact stable suffix for Whop titles (max 40 chars including display name)."""
    clean = str(fitfo_id).strip().lower()
    slug = re.sub(r"[^a-zA-Z0-9]", "", clean)
    if not slug:
        return "member"
    if len(slug) <= 16:
        return slug
    return hashlib.sha256(clean.encode()).hexdigest()[:10]


def _company_title(*, display_name: str, fitfo_id: str) -> str:
    """Whop requires unique connected-account titles (max 40 chars) under a platform."""
    label = (display_name or "Member").strip()
    suffix = _fitfo_id_slug(fitfo_id)
    title = f"{label} · {suffix}"
    if len(title) > _MAX_COMPANY_TITLE_LEN:
        max_label = max(1, _MAX_COMPANY_TITLE_LEN - len(suffix) - 3)
        label = label[:max_label].rstrip()
        title = f"{label} · {suffix}"
    if len(title) > _MAX_COMPANY_TITLE_LEN:
        title = f"FitFo · {suffix}"[:_MAX_COMPANY_TITLE_LEN]
    return title


_PLACEHOLDER_EMAIL_DOMAIN = "app.fitfo"
_WHOP_SYNTHETIC_DOMAIN = "fitfo.app"


def _is_internal_placeholder_email(email: str) -> bool:
    """FitFo DB placeholders — valid for our tables, not for Whop enrollment."""
    clean = email.strip().lower()
    return clean.endswith(f"@{_PLACEHOLDER_EMAIL_DOMAIN}")


def _is_whop_acceptable_inbox(email: Optional[str]) -> bool:
    """A real inbox we can enroll in Whop.

    We pass the coach/client email through as stored (including real ``fitfo.app``
    inboxes like ``jacob@fitfo.app``) and only reject blank/malformed values and
    the ``@app.fitfo`` roster placeholders that are never deliverable.
    """
    raw = (email or "").strip().lower()
    if not raw or "@" not in raw or _is_internal_placeholder_email(raw):
        return False
    local, _, domain = raw.partition("@")
    if not local or not domain:
        return False
    return True


def _synthetic_whop_email(fitfo_id: str) -> str:
    """Legacy synthetic address — Whop rejects these; kept for tests/docs only."""
    return f"member-{_fitfo_id_slug(fitfo_id)}@{_WHOP_SYNTHETIC_DOMAIN}"


_SHARED_PLACEHOLDER_EMAIL_ENV: Dict[str, str] = {
    "announcement": "WHOP_PLACEHOLDER_ANNOUNCEMENT_EMAIL",
    "general": "WHOP_PLACEHOLDER_GENERAL_EMAIL",
    "ask": "WHOP_PLACEHOLDER_ASK_EMAIL",
}


def shared_room_placeholder_email(room_type: str) -> str:
    """Real platform-owned inbox for a shared-room placeholder bot.

    Whop requires deliverable addresses on ``POST /companies``. Configure one env
    var per room type (announcement / general / ask); the same bot is reused for
    every coach so clients never need team-only domains.
    """
    clean_type = (room_type or "").strip().lower()
    env_name = _SHARED_PLACEHOLDER_EMAIL_ENV.get(clean_type)
    if not env_name:
        raise ValueError("invalid_shared_room_type")
    raw = _env(env_name)
    if not _is_whop_acceptable_inbox(raw):
        raise WhopPlaceholderNotConfiguredError(
            f"{env_name} is not set to a Whop-usable email; shared chat is unavailable."
        )
    return raw.strip().lower()


def ensure_shared_room_placeholder_user(*, room_type: str, display_name: str) -> str:
    """Enroll (or reuse) one platform-wide silent member per shared room type."""
    clean_type = (room_type or "").strip().lower()
    email = shared_room_placeholder_email(clean_type)
    return ensure_whop_user(
        email=email,
        name=display_name,
        fitfo_id=f"placeholder:{clean_type}",
        require_email=True,
    )


def _enrollment_email(email: Optional[str], fitfo_id: str) -> Optional[str]:
    """Email to send Whop on connected-account create, or None to omit the field.

    Whop rejects plus-address aliases, ``@app.fitfo`` roster placeholders, synthetic
    ``@fitfo.app`` addresses, and coach platform inboxes like ``coach@fitfo.app``.
    When None, enrollment relies on ``metadata.fitfo_id`` for idempotent recovery.
    """
    if _is_whop_acceptable_inbox(email):
        return (email or "").strip().lower()
    return None


def _owner_user_id_from_company(data: Dict[str, Any]) -> Optional[str]:
    owner = data.get("owner_user") or {}
    uid = owner.get("id") or data.get("user_id")
    return str(uid) if uid else None


def _find_enrolled_user_id(*, fitfo_id: str, email: Optional[str]) -> Optional[str]:
    """Look up an existing connected account by FitFo metadata or email."""
    biz = company_id()
    if not biz:
        return None

    want_id = str(fitfo_id).strip()
    want_email = (email or "").strip().lower()
    cursor: Optional[str] = None

    for _ in range(10):
        params: Dict[str, Any] = {"parent_company_id": biz, "first": 100}
        if cursor:
            params["after"] = cursor
        try:
            data = _request("GET", "/companies", params=params)
        except WhopChatError as exc:
            _LOG.warning("whop list companies failed: %s", exc)
            return None

        rows = data.get("data") or []
        if not isinstance(rows, list):
            break

        for row in rows:
            if not isinstance(row, dict):
                continue
            meta = row.get("metadata") or {}
            if isinstance(meta, dict) and str(meta.get("fitfo_id") or "") == want_id:
                uid = _owner_user_id_from_company(row)
                if uid:
                    return uid
            if want_email:
                owner = row.get("owner_user") or {}
                owner_email = str(
                    owner.get("email") or row.get("email") or ""
                ).strip().lower()
                if owner_email == want_email:
                    uid = _owner_user_id_from_company(row)
                    if uid:
                        return uid

        page_info = data.get("page_info") or {}
        if not isinstance(page_info, dict) or not page_info.get("has_next_page"):
            break
        cursor = page_info.get("end_cursor")
        if not cursor:
            break

    return None


def ensure_whop_user(
    *,
    email: Optional[str],
    name: Optional[str],
    fitfo_id: str,
    require_email: bool = False,
) -> str:
    """Create a Whop connected account for a FitFo user and return its user id.

    Each FitFo user gets a unique connected-company title (display name + fitfo_id)
    so coach and client rows with the same human name do not collide in Whop.
    Callers should persist the returned id and skip this once they have it.

    When ``require_email`` is set (real coach/client enrollment) and no Whop-usable
    email resolves, raise ``WhopMissingEmailError`` rather than calling
    ``POST /companies`` — Whop rejects sub-company creation without an email.
    """
    biz = company_id()
    if not biz:
        raise WhopNotConfiguredError("WHOP_COMPANY_ID is not set; chat is unavailable.")

    display_name = (name or email or f"FitFo {fitfo_id}").strip()
    stable_id = str(fitfo_id).strip()
    enrollment_email = _enrollment_email(email, stable_id)
    if require_email and not enrollment_email:
        _LOG.warning(
            "whop_user_enroll_skipped_missing_email fitfo_id=%s email_present=%s",
            stable_id,
            bool((email or "").strip()),
        )
        raise WhopMissingEmailError()
    payload: Dict[str, Any] = {
        "parent_company_id": biz,
        "title": _company_title(display_name=display_name, fitfo_id=stable_id),
        "metadata": {"fitfo_id": stable_id},
    }
    if enrollment_email:
        payload["email"] = enrollment_email
    existing = _find_enrolled_user_id(
        fitfo_id=stable_id,
        email=enrollment_email or email,
    )
    if existing:
        sync_user_display_name(user_id=existing, name=display_name)
        return existing

    _LOG.info(
        "whop_user_enroll fitfo_id=%s email_present=%s title=%s",
        stable_id,
        bool(enrollment_email),
        payload["title"],
    )

    try:
        data = _request("POST", "/companies", json=payload)
    except WhopChatError as exc:
        # Any 400 (duplicate title, duplicate/required email, …) may mean the
        # connected account already exists — recover it by fitfo_id/email
        # before giving up, so re-provisioning stays idempotent.
        if exc.status_code != 400:
            _LOG.warning(
                "whop_user_enroll_failed fitfo_id=%s email_present=%s error=%s",
                stable_id,
                bool(enrollment_email),
                exc,
            )
            raise
        existing = _find_enrolled_user_id(
            fitfo_id=stable_id,
            email=enrollment_email or email,
        )
        if not existing:
            _LOG.warning(
                "whop_user_enroll_failed_no_existing fitfo_id=%s email_present=%s error=%s",
                stable_id,
                bool(enrollment_email),
                exc,
            )
            raise
        sync_user_display_name(user_id=existing, name=display_name)
        return existing

    whop_user_id = _owner_user_id_from_company(data)
    if not whop_user_id:
        raise WhopChatError(f"whop_user_sync_no_id: {str(data)[:200]}")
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


def configure_chat_channel(
    channel_id: str,
    *,
    who_can_post: str = "everyone",
    who_can_react: str = "everyone",
    ban_media: bool = False,
    ban_urls: bool = False,
) -> None:
    """Apply moderation settings to a Whop chat channel (experience or DM feed)."""
    _request(
        "PATCH",
        f"/chat_channels/{channel_id}",
        json={
            "who_can_post": who_can_post,
            "who_can_react": who_can_react,
            "ban_media": ban_media,
            "ban_urls": ban_urls,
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

    try:
        data = _request("POST", "/dm_channels", json=payload)
    except WhopChatError as exc:
        if _is_missing_dm_permission(str(exc)):
            raise WhopMissingDmPermissionError() from exc
        raise
    channel_id = data.get("id") or data.get("channel_id")
    if not channel_id:
        raise WhopChatError(f"whop_dm_channel_missing: {str(data)[:200]}")
    return str(channel_id)


def add_dm_member(
    *, channel_id: str, user_id: str, as_user_id: Optional[str] = None
) -> None:
    """Ensure a Whop user can access an existing group DM.

    Whop only lets a DM's own members manage it, so the platform company key can
    be rejected with "You do not have access to manage this DM channel". When
    ``as_user_id`` (an existing participant, e.g. the coach) is supplied, retry
    the call with that member's access token.
    """

    def _post(token: Optional[str]) -> None:
        _request(
            "POST",
            "/dm_members",
            json={"channel_id": channel_id, "user_id": user_id},
            access_token=token,
        )

    try:
        _post(None)
        return
    except WhopChatError as exc:
        # A missing DM scope is a real, actionable failure — never swallow it, or
        # the member silently never joins and later GET /messages returns 403.
        if _is_missing_dm_permission(str(exc)):
            raise WhopMissingDmPermissionError() from exc
        # Reopening the community for an existing participant can be reported
        # as a duplicate membership by Whop. The member already has access.
        if exc.status_code in {400, 409}:
            return
        if not as_user_id or exc.status_code not in {401, 403}:
            raise

    token = create_access_token(user_id=as_user_id)
    try:
        _post(token)
    except WhopChatError as exc:
        if _is_missing_dm_permission(str(exc)):
            raise WhopMissingDmPermissionError() from exc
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


def create_message_as_user(
    *,
    user_id: str,
    channel_id: str,
    content: str,
    attachment_ids: Optional[List[str]] = None,
) -> Dict[str, Any]:
    """Post as the FitFo member, never as the platform's Whop API key."""
    token = create_access_token(user_id=user_id)
    payload: Dict[str, Any] = {
        "channel_id": channel_id,
        "content": content or "",
    }
    clean_ids = [str(item).strip() for item in (attachment_ids or []) if str(item).strip()]
    if clean_ids:
        payload["attachments"] = [{"id": file_id} for file_id in clean_ids]
    return _request(
        "POST",
        "/messages",
        json=payload,
        access_token=token,
    )


def delete_message(*, message_id: str, as_user_id: Optional[str] = None) -> None:
    """Permanently delete a chat message.

    Tries the platform company API key first (channel admin); if Whop rejects
    that actor and ``as_user_id`` is supplied, retries with that user's token
    (the message author can always delete their own message).
    """
    clean_id = (message_id or "").strip()
    if not clean_id:
        raise WhopChatError("whop_message_id_missing", status_code=400)
    try:
        _request("DELETE", f"/messages/{clean_id}")
        return
    except WhopChatError as exc:
        if not as_user_id or exc.status_code not in {401, 403}:
            raise
    token = create_access_token(user_id=as_user_id)
    _request("DELETE", f"/messages/{clean_id}", access_token=token)


def upload_file_as_user(
    *,
    user_id: str,
    data: bytes,
    filename: str,
    content_type: Optional[str] = None,
    visibility: str = "public",
) -> str:
    """Upload bytes to Whop Files as a member; return the ready ``file_…`` id."""
    if not data:
        raise WhopChatError("whop_file_empty")
    token = create_access_token(user_id=user_id)
    created = _request(
        "POST",
        "/files",
        json={"filename": filename, "visibility": visibility},
        access_token=token,
    )
    file_id = str(created.get("id") or "")
    upload_url = created.get("upload_url")
    upload_headers = created.get("upload_headers") or {}
    if not file_id or not upload_url:
        raise WhopChatError("whop_file_create_missing_upload_url")

    put_headers: Dict[str, str] = {}
    if isinstance(upload_headers, dict):
        put_headers = {str(k): str(v) for k, v in upload_headers.items()}
    if content_type and "Content-Type" not in put_headers and "content-type" not in {
        key.lower() for key in put_headers
    }:
        put_headers["Content-Type"] = content_type

    try:
        with httpx.Client(timeout=httpx.Timeout(120.0)) as client:
            resp = client.put(upload_url, content=data, headers=put_headers)
    except httpx.HTTPError as exc:
        raise WhopChatError(f"whop_file_upload_failed: {exc}") from exc
    if resp.status_code >= 400:
        raise WhopChatError(
            f"whop_file_upload_failed: {resp.status_code}", status_code=resp.status_code
        )

    for _ in range(40):
        meta = _request("GET", f"/files/{file_id}", access_token=token)
        status = str(meta.get("upload_status") or "")
        if status == "ready":
            return file_id
        if status == "failed":
            raise WhopChatError("whop_file_upload_failed")
        time.sleep(0.5)
    raise WhopChatError("whop_file_upload_timeout")


def get_file_as_user(*, user_id: str, file_id: str) -> Dict[str, Any]:
    """Fetch file metadata (including a fresh URL) as a member."""
    token = create_access_token(user_id=user_id)
    data = _request("GET", f"/files/{file_id}", access_token=token)
    return data if isinstance(data, dict) else {}


def _resolve_channel_id(experience_or_channel_id: str) -> str:
    """Resolve a chat_feed_ channel id from a Chat experience (or channel) id."""
    data = _request("GET", f"/chat_channels/{experience_or_channel_id}")
    channel_id = data.get("id") or data.get("channel_id")
    if not channel_id:
        raise WhopChatError(f"whop_channel_unresolved: {str(data)[:200]}")
    return str(channel_id)
