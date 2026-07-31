from __future__ import annotations

import logging
import os
import re
import time
import uuid
from datetime import datetime, timedelta, timezone
from functools import lru_cache
from pathlib import Path
from typing import Any, Dict, Iterable, List, Mapping, Optional, Tuple, Union

try:
    import phonenumbers
except ImportError:
    phonenumbers = None  # type: ignore[assignment,no-redef]


import httpx
from dotenv import load_dotenv
from supabase import Client, create_client

from app.services.http_cache import TtlCacheMap

_LOG = logging.getLogger(__name__)
_PROFILE_CACHE: TtlCacheMap[Optional[Dict[str, Any]]] = TtlCacheMap(60.0)
# Login preflight only needs a boolean — cache to avoid hammering Supabase on
# repeated account-status checks during OTP entry.
_PHONE_EXISTS_CACHE: TtlCacheMap[bool] = TtlCacheMap(120.0)

# Supabase's edge silently closes idle keep-alive connections. When a request
# reuses one of those already-dead pooled connections, httpx fails immediately
# with ``RemoteProtocolError: Server disconnected`` *before sending any bytes*.
# Such failures are safe to retry — nothing reached the server, so even
# non-idempotent writes (insert/upsert) can't double-apply on the retry.
_RETRYABLE_TRANSPORT_ERRORS: Tuple[type[Exception], ...] = (
    httpx.RemoteProtocolError,
    httpx.ConnectError,
    httpx.ConnectTimeout,
    httpx.ReadError,
    httpx.WriteError,
    httpx.PoolTimeout,
)
_TRANSPORT_MAX_RETRIES = 2


class _RetryingHTTPTransport(httpx.HTTPTransport):
    """httpx transport that transparently retries transient connection errors.

    Targets the stale keep-alive race against Supabase: on retry httpx opens a
    fresh connection, which succeeds. No backoff is needed because the failure
    happens at connection acquisition, not under load.
    """

    def handle_request(self, request: httpx.Request) -> httpx.Response:
        last_exc: Optional[Exception] = None
        for attempt in range(_TRANSPORT_MAX_RETRIES + 1):
            try:
                return super().handle_request(request)
            except _RETRYABLE_TRANSPORT_ERRORS as exc:
                last_exc = exc
                if attempt >= _TRANSPORT_MAX_RETRIES:
                    break
                _LOG.warning(
                    "Supabase request transient failure (%s %s), retrying "
                    "%d/%d: %s",
                    request.method,
                    request.url,
                    attempt + 1,
                    _TRANSPORT_MAX_RETRIES,
                    exc,
                )
        assert last_exc is not None
        raise last_exc


def _build_hardened_transport() -> _RetryingHTTPTransport:
    limits = httpx.Limits(
        max_connections=100,
        max_keepalive_connections=20,
        # Recycle idle connections quickly so we hit a server-closed socket
        # less often; the retry loop covers whatever slips through.
        keepalive_expiry=5.0,
    )
    # http2=False: the observed "Server disconnected" GOAWAY race lives on the
    # HTTP/2 path. HTTP/1.1 + retries is more robust against Supabase's edge.
    return _RetryingHTTPTransport(http2=False, limits=limits, retries=1)


def _harden_httpx_client(client: httpx.Client) -> None:
    """Swap a live httpx.Client's transport for our retrying one."""
    try:
        new_transport = _build_hardened_transport()
        old_transport = getattr(client, "_transport", None)
        client._transport = new_transport
        # Clear any per-host mounted transports so all traffic uses ours.
        if getattr(client, "_mounts", None):
            client._mounts = {}
        if old_transport is not None and old_transport is not new_transport:
            try:
                old_transport.close()
            except Exception:
                pass
    except Exception:
        # Never let hardening break client creation — fall back to defaults.
        _LOG.exception("Failed to harden Supabase httpx transport")


def _harden_supabase_client(client: Client) -> None:
    """Make every Supabase sub-client resilient to dropped keep-alives.

    Reaches into the postgrest/storage/auth sub-clients (lazily built on first
    access) and replaces their httpx transport. Best-effort and defensive:
    supabase-py internals vary across versions, so a missing attribute is fine.
    """
    for accessor in ("postgrest", "storage", "auth"):
        try:
            sub = getattr(client, accessor, None)
        except Exception:
            sub = None
        if sub is None:
            continue
        for attr in ("session", "_client", "_http_client"):
            session = getattr(sub, attr, None)
            if isinstance(session, httpx.Client):
                _harden_httpx_client(session)


def _load_env_if_missing() -> None:
    url = (os.environ.get("SUPABASE_URL") or "").strip()
    key = (os.environ.get("SUPABASE_SERVICE_ROLE_KEY") or "").strip()
    if url and key:
        return
    root = Path(__file__).resolve().parents[2]
    # override=True: fix stale empty vars from an earlier parse of KEY= with no value
    load_dotenv(root / ".env", override=True)


class SupabaseNotConfiguredError(RuntimeError):
    pass


class ProfileNotFoundError(RuntimeError):
    pass


class CreatorCodeAlreadyRedeemedError(RuntimeError):
    """Raised when an account has already used its one creator-code trial."""

    pass


class UsernameTakenError(RuntimeError):
    pass


class InstagramHandleTakenError(RuntimeError):
    """Raised when an Instagram handle is already linked to another profile."""

    pass


class EmailInUseError(RuntimeError):
    pass


_PLACEHOLDER_PROFILE_EMAIL_DOMAIN = "app.fitfo"


def is_placeholder_profile_email(email: Optional[str]) -> bool:
    """FitFo-internal roster placeholders — not valid member inboxes."""
    clean = (email or "").strip().lower()
    return not clean or clean.endswith(f"@{_PLACEHOLDER_PROFILE_EMAIL_DOMAIN}")


def _normalize_supabase_url(url: str) -> str:
    """Reduce SUPABASE_URL to the project root.

    supabase-py appends ``/rest/v1`` (and ``/auth/v1``, ``/storage/v1``) itself,
    so an env value that already ends in ``/rest/v1`` doubles the path and every
    request fails with PGRST125 "Invalid path specified in request URL".
    """
    clean = url.strip().rstrip("/")
    for suffix in ("/rest/v1", "/auth/v1", "/storage/v1"):
        if clean.endswith(suffix):
            clean = clean[: -len(suffix)]
            break
    return clean.rstrip("/")


@lru_cache
def _client() -> Client:
    _load_env_if_missing()
    url = _normalize_supabase_url(os.environ.get("SUPABASE_URL") or "")
    key = (os.environ.get("SUPABASE_SERVICE_ROLE_KEY") or "").strip()
    if not url or not key:
        raise SupabaseNotConfiguredError(
            "Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY for persistence."
        )
    client = create_client(url, key)
    _harden_supabase_client(client)
    return client


def get_supabase() -> Client:
    return _client()


def normalize_phone_number(phone: str, *, country_code: str | None = None) -> str:
    """
    Normalize to E.164 for Twilio + Supabase.

    Prefer `phonenumbers` when installed (correct national formats).
    When the client sends a national number without a leading +, pass
    `country_code` (ISO 3166-1 alpha-2) so parsing uses the user's picker
    instead of defaulting to US.
    """
    raw = (phone or "").strip()
    if not raw:
        raise ValueError("Phone number is required")

    pn = phonenumbers
    if pn is not None:
        from phonenumbers import NumberParseException, PhoneNumberFormat

        region = _resolve_phone_region(raw, country_code)

        try:
            parsed = pn.parse(raw, None if raw.startswith("+") else region)
        except NumberParseException:
            raise ValueError("Enter a valid phone number") from None

        if not pn.is_valid_number(parsed):
            raise ValueError("Enter a valid phone number")

        return pn.format_number(parsed, PhoneNumberFormat.E164)

    return _legacy_normalize_phone_digits(raw)


def _resolve_phone_region(raw: str, country_code: str | None) -> str:
    clean = (country_code or "").strip().upper()
    if len(clean) == 2 and clean.isalpha():
        return clean
    return _default_phone_region(raw)


def _default_phone_region(raw: str) -> str:
    """Best-effort ISO region when the user omits a + country prefix."""
    default = (os.environ.get("PHONE_DEFAULT_REGION") or "US").strip().upper()
    if len(default) != 2:
        default = "US"
    if raw.startswith("+"):
        return default

    digits = re.sub(r"\D", "", raw)
    # Australian national numbers use a leading 0 (04 mobile, 02/03/07/08 landline).
    if digits.startswith("0") and len(digits) in (9, 10):
        if digits.startswith("04"):
            return "AU"
        if digits.startswith("09"):
            return "LY"
        return "AU"
    # AU mobile without trunk 0: 4xxxxxxxx (9 digits).
    if len(digits) == 9 and digits.startswith("4"):
        return "AU"
    # UK mobile national format: 07xxxxxxxxx.
    if digits.startswith("07") and len(digits) == 11:
        return "GB"
    return default


def _legacy_normalize_phone_digits(phone: str) -> str:
    """
    Older Fitfo heuristic (pre libphonenumber). Still used only as an alternate
    lookup key when matching existing profile rows keyed with that format.
    """
    raw = (phone or "").strip()
    if not raw:
        raise ValueError("Phone number is required")

    digits = re.sub(r"\D", "", raw)
    if len(digits) == 10:
        return f"+1{digits}"
    if len(digits) == 11 and digits.startswith("1"):
        return f"+{digits}"
    if 8 <= len(digits) <= 15:
        return f"+{digits}"
    raise ValueError("Enter a valid phone number")


def _profile_phone_lookup_keys(raw_phone: str) -> List[str]:
    """Ordered keys to try against profiles.phone — canonical first."""
    raw = (raw_phone or "").strip()
    keys: List[str] = []

    def add(value: Optional[str]) -> None:
        clean = (value or "").strip()
        if clean and clean not in keys:
            keys.append(clean)

    try:
        add(normalize_phone_number(raw))
    except ValueError:
        pass
    try:
        add(_legacy_normalize_phone_digits(raw))
    except ValueError:
        pass

    digits = re.sub(r"\D", "", raw)
    if len(digits) == 11 and digits.startswith("1"):
        add(f"+{digits}")
        add(digits)
        add(digits[1:])
    elif len(digits) == 10:
        add(f"+1{digits}")
        add(f"1{digits}")
        add(digits)

    # Australian mobile national (04…) ↔ +61 E.164.
    if len(digits) == 10 and digits.startswith("04"):
        add(f"+61{digits[1:]}")
        add(digits)
    if len(digits) == 11 and digits.startswith("61"):
        add(f"+{digits}")
        add(f"+61{digits[2:]}")
        add(digits[2:])
    if len(digits) == 9 and digits.startswith("4"):
        add(f"+61{digits}")
    if len(digits) == 10 and digits.startswith("09"):
        add(f"+218{digits[1:]}")
        add(digits)
    if len(digits) == 11 and digits.startswith("218"):
        add(f"+{digits}")
        add(f"+218{digits[3:]}")

    for candidate in list(keys):
        add(candidate.lstrip("+"))

    return keys


def _require_bucket() -> str:
    bucket = (os.environ.get("SUPABASE_STORAGE_BUCKET") or "").strip()
    return bucket or "raw-media"


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


PROFILE_SELECT_FIELDS = (
    "id, full_name, username, instagram_handle, instagram_status, phone, email, apple_user_id, "
    "google_user_id, google_email, "
    "avatar_url, free_access_started_at, creator_pass_code, "
    "creator_pass_redeemed_at, creator_code_trial_code, "
    "creator_code_trial_expires_at, referral_code, pro_bonus_expires_at, "
    "pro_bonus_source, password_set_at, show_on_live_leaderboard, "
    "sms_opt_in_at, sms_opt_in_source, "
    "created_at, updated_at"
)
PROFILE_ONBOARDING_SELECT_FIELDS = (
    "user_id, goals, sex, training_split, training_splits, custom_split_notes, days_per_week, weight_lbs, "
    "height_inches, experience_level, age, birth_date, available_equipment, "
    "completed_at, created_at, updated_at"
)
BODY_WEIGHT_ENTRY_SELECT_FIELDS = (
    "id, user_id, weight_lbs, source, recorded_at, created_at, updated_at"
)
BODY_WAIST_ENTRY_SELECT_FIELDS = (
    "id, user_id, waist_in, source, recorded_at, created_at, updated_at"
)
BODY_PROGRESS_GOAL_SELECT_FIELDS = (
    "id, user_id, metric, target_value, created_at, updated_at"
)
FRIEND_CHALLENGE_SELECT_FIELDS = (
    "id, challenger_user_id, challenged_user_id, challenge_type, status, "
    "exercise_name, target_weight_lbs, target_percent_increase, "
    "challenger_baseline_weight_lbs, challenged_baseline_weight_lbs, "
    "challenger_progress, challenged_progress, winner_user_id, message, "
    "starts_at, ends_at, completed_at, created_at, updated_at"
)
USER_CUSTOM_EXERCISE_SELECT_FIELDS = (
    "id, user_id, name, muscle_group, created_at, updated_at"
)


def create_ingestion_job(
    source_url: str,
    *,
    provider_meta: Dict[str, Any],
    user_id: str,
) -> Dict[str, Any]:
    """Insert a row into ingestion_jobs. Returns the inserted row (incl. id)."""
    supa = get_supabase()
    payload = {
        "user_id": user_id,
        "source_url": source_url,
        "status": "pending",
        "provider_meta": provider_meta,
    }
    result = supa.table("ingestion_jobs").insert(payload).execute()
    if not result.data:
        raise RuntimeError("Supabase insert returned no data")
    return result.data[0]


def update_ingestion_job(
    job_id: str,
    *,
    status: Optional[str] = None,
    error: Optional[str] = None,
    provider_meta: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    supa = get_supabase()
    patch: Dict[str, Any] = {}
    if status is not None:
        patch["status"] = status
    if error is not None:
        patch["error"] = error
    if provider_meta is not None:
        patch["provider_meta"] = provider_meta
    if not patch:
        raise ValueError("No fields to update")
    result = supa.table("ingestion_jobs").update(patch).eq("id", job_id).execute()
    if not result.data:
        raise RuntimeError("Supabase update returned no data")
    return result.data[0]


def get_ingestion_job(job_id: str, *, user_id: Optional[str] = None) -> Dict[str, Any]:
    supa = get_supabase()
    query = supa.table("ingestion_jobs").select("*").eq("id", job_id)
    if user_id is not None:
        query = query.eq("user_id", user_id)
    result = query.single().execute()
    if not result.data:
        raise RuntimeError("Supabase select returned no data")
    return result.data


def merge_provider_meta(existing: Optional[Dict[str, Any]], updates: Dict[str, Any]) -> Dict[str, Any]:
    base = dict(existing or {})
    for k, v in updates.items():
        base[k] = v
    return base


def upsert_expo_push_token(
    user_id: str,
    expo_push_token: str,
    *,
    timezone: str | None = None,
) -> None:
    """Register or refresh an Expo push token for this profile."""
    supa = get_supabase()
    token = (expo_push_token or "").strip()
    if not token or len(token) > 512:
        raise ValueError("Invalid Expo push token")
    patch_time = _utc_now_iso()
    found = (
        supa.table("user_push_tokens")
        .select("id")
        .eq("user_id", user_id)
        .eq("expo_push_token", token)
        .limit(1)
        .execute()
    )
    if found.data:
        supa.table("user_push_tokens").update({"updated_at": patch_time}).eq(
            "user_id", user_id
        ).eq("expo_push_token", token).execute()
    else:
        supa.table("user_push_tokens").insert(
            {
                "user_id": user_id,
                "expo_push_token": token,
                "updated_at": patch_time,
            }
        ).execute()

    if timezone:
        update_profile_timezone(user_id, timezone)

    prune_expo_push_tokens_for_user(user_id)


def delete_expo_push_token(expo_push_token: str) -> None:
    """Remove a dead Expo token (e.g. DeviceNotRegistered) from all users."""
    token = (expo_push_token or "").strip()
    if not token:
        return
    try:
        get_supabase().table("user_push_tokens").delete().eq(
            "expo_push_token", token
        ).execute()
    except Exception:
        _LOG.debug("delete_expo_push_token failed", exc_info=True)


def prune_expo_push_tokens_for_user(user_id: str, *, keep: int = 1) -> None:
    """Drop stale device tokens so one alert doesn't fan out to old reinstall tokens."""
    uid = str(user_id or "").strip()
    if not uid:
        return
    keep_count = max(1, int(keep))
    supa = get_supabase()
    result = (
        supa.table("user_push_tokens")
        .select("id")
        .eq("user_id", uid)
        .order("updated_at", desc=True)
        .execute()
    )
    rows = result.data or []
    if len(rows) <= keep_count:
        return
    stale_ids = [
        str(row["id"])
        for row in rows[keep_count:]
        if row.get("id") is not None
    ]
    if not stale_ids:
        return
    supa.table("user_push_tokens").delete().in_("id", stale_ids).execute()


def update_profile_timezone(user_id: str, timezone_name: str) -> None:
    """Persist the user's IANA timezone for local-time push scheduling."""
    from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

    raw = (timezone_name or "").strip()
    if not raw or len(raw) > 64:
        return
    try:
        ZoneInfo(raw)
    except (ZoneInfoNotFoundError, KeyError):
        return

    supa = get_supabase()
    supa.table("profiles").update(
        {"timezone": raw, "updated_at": _utc_now_iso()}
    ).eq("id", user_id).execute()


def profile_show_on_live_leaderboard(user_id: str) -> bool:
    profile = get_profile_by_id(user_id)
    if profile is None:
        return True
    value = profile.get("show_on_live_leaderboard")
    if value is None:
        return True
    return bool(value)


def update_profile_show_on_live_leaderboard(user_id: str, *, visible: bool) -> bool:
    supa = get_supabase()
    result = (
        supa.table("profiles")
        .update(
            {
                "show_on_live_leaderboard": visible,
                "updated_at": _utc_now_iso(),
            }
        )
        .eq("id", user_id)
        .execute()
    )
    if not result.data:
        raise ProfileNotFoundError(f"Profile {user_id} not found")
    _PROFILE_CACHE.invalidate(user_id)
    if not visible:
        clear_active_workout_presence(user_id)
    return visible


def get_profile_timezone(user_id: str) -> Optional[str]:
    supa = get_supabase()
    result = (
        supa.table("profiles")
        .select("timezone")
        .eq("id", user_id)
        .limit(1)
        .execute()
    )
    if not result.data:
        return None
    value = result.data[0].get("timezone")
    return value.strip() if isinstance(value, str) and value.strip() else None


def list_expo_push_tokens_for_user(user_id: str) -> List[str]:
    """All registered device tokens for push (may be empty)."""
    supa = get_supabase()
    result = (
        supa.table("user_push_tokens")
        .select("expo_push_token")
        .eq("user_id", user_id)
        .execute()
    )
    out: List[str] = []
    for row in result.data or []:
        t = row.get("expo_push_token")
        if isinstance(t, str) and t.strip():
            out.append(t.strip())
    return out


def list_expo_push_tokens_for_user_delivery(user_id: str) -> List[str]:
    """Primary device token for one-time alerts (avoids duplicate stale tokens)."""
    token = list_primary_expo_push_token_for_user(user_id)
    return [token] if token else []


def list_primary_expo_push_token_for_user(user_id: str) -> Optional[str]:
    """Most recently updated Expo push token for one user (one alert per device)."""
    supa = get_supabase()
    result = (
        supa.table("user_push_tokens")
        .select("expo_push_token")
        .eq("user_id", user_id)
        .order("updated_at", desc=True)
        .limit(1)
        .execute()
    )
    for row in result.data or []:
        tok = row.get("expo_push_token")
        if isinstance(tok, str) and tok.strip():
            return tok.strip()
    return None


def list_expo_push_tokens_for_users(
    user_ids: List[str],
) -> Dict[str, List[str]]:
    """Bulk-fetch device tokens for many users at once (chunked IN queries).

    Returns {user_id: [tokens...]}; users with no tokens are omitted. Far
    cheaper than calling ``list_expo_push_tokens_for_user`` per user when
    fanning out a broadcast.
    """
    ids = [str(u).strip() for u in user_ids if u and str(u).strip()]
    if not ids:
        return {}

    supa = get_supabase()
    out: Dict[str, List[str]] = {}
    chunk_size = 200
    for offset in range(0, len(ids), chunk_size):
        chunk = ids[offset : offset + chunk_size]
        result = (
            supa.table("user_push_tokens")
            .select("user_id, expo_push_token")
            .in_("user_id", chunk)
            .execute()
        )
        for row in result.data or []:
            uid = str(row.get("user_id") or "").strip()
            tok = row.get("expo_push_token")
            if not uid or not isinstance(tok, str) or not tok.strip():
                continue
            out.setdefault(uid, []).append(tok.strip())
    return out


def list_primary_expo_push_tokens_for_users(
    user_ids: List[str],
) -> Dict[str, str]:
    """Most recently updated Expo push token per user (for one-notif broadcasts)."""
    ids = [str(u).strip() for u in user_ids if u and str(u).strip()]
    if not ids:
        return {}

    supa = get_supabase()
    out: Dict[str, str] = {}
    chunk_size = 200
    for offset in range(0, len(ids), chunk_size):
        chunk = ids[offset : offset + chunk_size]
        result = (
            supa.table("user_push_tokens")
            .select("user_id, expo_push_token, updated_at")
            .in_("user_id", chunk)
            .order("updated_at", desc=True)
            .execute()
        )
        for row in result.data or []:
            uid = str(row.get("user_id") or "").strip()
            tok = row.get("expo_push_token")
            if not uid or uid in out:
                continue
            if isinstance(tok, str) and tok.strip():
                out[uid] = tok.strip()
    return out


def list_user_ids_with_push_tokens(*, limit: Optional[int] = None) -> List[str]:
    """Distinct profile ids that have at least one registered Expo push token."""
    supa = get_supabase()
    user_ids: List[str] = []
    seen: set[str] = set()
    page_size = 1000
    offset = 0

    while True:
        result = (
            supa.table("user_push_tokens")
            .select("user_id")
            .range(offset, offset + page_size - 1)
            .execute()
        )
        rows = result.data or []
        if not rows:
            break

        for row in rows:
            user_id = str(row.get("user_id") or "").strip()
            if not user_id or user_id in seen:
                continue
            seen.add(user_id)
            user_ids.append(user_id)
            if limit is not None and len(user_ids) >= limit:
                return user_ids[:limit]

        if len(rows) < page_size:
            break
        offset += page_size

    if limit is not None:
        return user_ids[:limit]
    return user_ids


def list_profile_ids_created_between(
    *,
    start: datetime,
    end: datetime,
) -> List[str]:
    """Profile ids whose ``created_at`` falls in ``[start, end)`` (UTC)."""
    if start.tzinfo is None:
        start = start.replace(tzinfo=timezone.utc)
    if end.tzinfo is None:
        end = end.replace(tzinfo=timezone.utc)
    if end <= start:
        return []

    supa = get_supabase()
    start_iso = start.isoformat()
    end_iso = end.isoformat()
    user_ids: List[str] = []
    page_size = 1000
    offset = 0

    while True:
        result = (
            supa.table("profiles")
            .select("id")
            .gte("created_at", start_iso)
            .lt("created_at", end_iso)
            .range(offset, offset + page_size - 1)
            .execute()
        )
        rows = result.data or []
        if not rows:
            break
        for row in rows:
            user_id = str(row.get("id") or "").strip()
            if user_id:
                user_ids.append(user_id)
        if len(rows) < page_size:
            break
        offset += page_size

    return user_ids


def get_profile_created_at(user_id: str) -> Optional[datetime]:
    if not user_id:
        return None
    supa = get_supabase()
    result = (
        supa.table("profiles")
        .select("created_at")
        .eq("id", user_id)
        .limit(1)
        .execute()
    )
    rows = result.data or []
    if not rows:
        return None
    return _parse_utc_datetime(rows[0].get("created_at"))


def _parse_utc_datetime(value: Any) -> Optional[datetime]:
    raw = str(value or "").strip()
    if not raw:
        return None
    if raw.endswith("Z"):
        raw = f"{raw[:-1]}+00:00"
    try:
        parsed = datetime.fromisoformat(raw)
    except ValueError:
        return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc)


def _revenuecat_row_is_active_subscriber(
    row: Mapping[str, Any],
    *,
    now: datetime,
) -> bool:
    status = str(row.get("subscription_status") or "").strip().lower()
    if status in ("active", "trialing"):
        return True
    if status == "cancelled":
        expires_at = _parse_utc_datetime(row.get("expires_at"))
        if expires_at is not None and expires_at > now:
            return True
    return False


def _profile_has_timed_pro_bypass(
    profile: Mapping[str, Any],
    *,
    now: datetime,
) -> bool:
    if profile.get("creator_pass_redeemed_at"):
        return True
    trial_expires = _parse_utc_datetime(profile.get("creator_code_trial_expires_at"))
    return trial_expires is not None and trial_expires > now


def _revenuecat_row_is_churned_subscriber(
    row: Mapping[str, Any],
    *,
    now: datetime,
) -> bool:
    if _revenuecat_row_is_active_subscriber(row, now=now):
        return False
    status = str(row.get("subscription_status") or "").strip().lower()
    if status == "expired":
        return True
    if status == "cancelled":
        expires_at = _parse_utc_datetime(row.get("expires_at"))
        return expires_at is None or expires_at <= now
    if row.get("trial_started_at"):
        return True
    return False


def list_churned_winback_user_ids(*, limit: Optional[int] = None) -> List[str]:
    """Push-enabled users who are not currently active/trialing subscribers."""
    now = datetime.now(timezone.utc)
    push_user_ids = list_user_ids_with_push_tokens()
    if not push_user_ids:
        return []

    supa = get_supabase()
    rc_by_user: Dict[str, Dict[str, Any]] = {}
    profile_by_user: Dict[str, Dict[str, Any]] = {}
    chunk_size = 200

    for offset in range(0, len(push_user_ids), chunk_size):
        chunk = push_user_ids[offset : offset + chunk_size]
        rc_result = (
            supa.table("revenuecat_users")
            .select(
                "supabase_user_id, subscription_status, expires_at, trial_started_at"
            )
            .in_("supabase_user_id", chunk)
            .execute()
        )
        for row in rc_result.data or []:
            user_id = str(row.get("supabase_user_id") or "").strip()
            if user_id:
                rc_by_user[user_id] = row

        profile_fields = "id, creator_pass_redeemed_at"
        try:
            profile_result = (
                supa.table("profiles")
                .select(f"{profile_fields}, creator_code_trial_expires_at")
                .in_("id", chunk)
                .execute()
            )
        except Exception:
            profile_result = (
                supa.table("profiles")
                .select(profile_fields)
                .in_("id", chunk)
                .execute()
            )
        for row in profile_result.data or []:
            user_id = str(row.get("id") or "").strip()
            if user_id:
                profile_by_user[user_id] = row

    candidates: List[str] = []
    for user_id in push_user_ids:
        profile = profile_by_user.get(user_id) or {}
        if _profile_has_timed_pro_bypass(profile, now=now):
            continue

        rc_row = rc_by_user.get(user_id)
        if rc_row is not None and _revenuecat_row_is_active_subscriber(rc_row, now=now):
            continue

        candidates.append(user_id)
        if limit is not None and len(candidates) >= limit:
            break

    return candidates


def list_active_paying_user_ids(
    *,
    active_since_days: int = 7,
    limit: Optional[int] = None,
) -> List[str]:
    """Push-enabled users who are active/paying subscribers OR recently active in the app.

    Includes:
    - Active or trialing subscribers (via revenuecat_users)
    - Creator pass / creator code trial holders (via profiles)
    - Users who completed or saved a workout in the last ``active_since_days`` days

    Excludes users without any push token registered.
    """
    now = datetime.now(timezone.utc)
    cutoff_iso = (now - timedelta(days=active_since_days)).isoformat()

    push_user_ids = list_user_ids_with_push_tokens()
    if not push_user_ids:
        return []

    supa = get_supabase()
    rc_by_user: Dict[str, Dict[str, Any]] = {}
    profile_by_user: Dict[str, Dict[str, Any]] = {}
    recently_active: set[str] = set()
    chunk_size = 200

    for offset in range(0, len(push_user_ids), chunk_size):
        chunk = push_user_ids[offset : offset + chunk_size]

        rc_result = (
            supa.table("revenuecat_users")
            .select(
                "supabase_user_id, subscription_status, expires_at, trial_started_at"
            )
            .in_("supabase_user_id", chunk)
            .execute()
        )
        for row in rc_result.data or []:
            uid = str(row.get("supabase_user_id") or "").strip()
            if uid:
                rc_by_user[uid] = row

        profile_fields = "id, creator_pass_redeemed_at"
        try:
            profile_result = (
                supa.table("profiles")
                .select(f"{profile_fields}, creator_code_trial_expires_at")
                .in_("id", chunk)
                .execute()
            )
        except Exception:
            profile_result = (
                supa.table("profiles")
                .select(profile_fields)
                .in_("id", chunk)
                .execute()
            )
        for row in profile_result.data or []:
            uid = str(row.get("id") or "").strip()
            if uid:
                profile_by_user[uid] = row

        completed_result = (
            supa.table("completed_workouts")
            .select("user_id")
            .in_("user_id", chunk)
            .gte("completed_at", cutoff_iso)
            .execute()
        )
        for row in completed_result.data or []:
            uid = str(row.get("user_id") or "").strip()
            if uid:
                recently_active.add(uid)

        saved_result = (
            supa.table("saved_workouts")
            .select("user_id")
            .in_("user_id", chunk)
            .gte("created_at", cutoff_iso)
            .execute()
        )
        for row in saved_result.data or []:
            uid = str(row.get("user_id") or "").strip()
            if uid:
                recently_active.add(uid)

    candidates: List[str] = []
    for user_id in push_user_ids:
        rc_row = rc_by_user.get(user_id)
        profile = profile_by_user.get(user_id) or {}

        is_paying = (
            rc_row is not None and _revenuecat_row_is_active_subscriber(rc_row, now=now)
        ) or _profile_has_timed_pro_bypass(profile, now=now)

        if is_paying or user_id in recently_active:
            candidates.append(user_id)
            if limit is not None and len(candidates) >= limit:
                break

    return candidates


def create_transcript(
    job_id: str,
    *,
    text: str,
    segments: Optional[List[Dict[str, Any]]] = None,
    language: Optional[str] = None,
    model: Optional[str] = None,
) -> Dict[str, Any]:
    supa = get_supabase()
    payload: Dict[str, Any] = {
        "job_id": job_id,
        "text": text,
    }
    if segments is not None:
        payload["segments"] = segments
    if language is not None:
        payload["language"] = language
    if model is not None:
        payload["model"] = model
    result = supa.table("transcripts").insert(payload).execute()
    if not result.data:
        raise RuntimeError("Supabase insert (transcripts) returned no data")
    return result.data[0]


def get_transcript_by_job(job_id: str) -> Dict[str, Any]:
    supa = get_supabase()
    result = supa.table("transcripts").select("*").eq("job_id", job_id).single().execute()
    if not result.data:
        raise RuntimeError(f"No transcript found for job {job_id}")
    return result.data


def create_workout(
    job_id: str,
    *,
    user_id: str,
    title: Optional[str] = None,
    plan: Dict[str, Any],
    parser_model: Optional[str] = None,
    schema_version: int = 1,
) -> Dict[str, Any]:
    supa = get_supabase()
    payload: Dict[str, Any] = {
        "job_id": job_id,
        "user_id": user_id,
        "plan": plan,
        "schema_version": schema_version,
    }
    if title is not None:
        payload["title"] = title
    if parser_model is not None:
        payload["parser_model"] = parser_model
    result = supa.table("workouts").insert(payload).execute()
    if not result.data:
        raise RuntimeError("Supabase insert (workouts) returned no data")
    return result.data[0]


def get_workout_by_job(job_id: str, *, user_id: Optional[str] = None) -> Dict[str, Any]:
    supa = get_supabase()
    query = supa.table("workouts").select("*").eq("job_id", job_id)
    if user_id is not None:
        query = query.eq("user_id", user_id)
    result = query.single().execute()
    if not result.data:
        raise RuntimeError(f"No workout found for job {job_id}")
    return result.data


def list_saved_workouts(user_id: str) -> List[Dict[str, Any]]:
    supa = get_supabase()
    result = (
        supa.table("saved_workouts")
        .select("*")
        .eq("user_id", user_id)
        .order("saved_at", desc=True)
        .execute()
    )
    return list(result.data or [])


def count_saved_workouts(user_id: str) -> int:
    supa = get_supabase()
    result = (
        supa.table("saved_workouts")
        .select("id", count="exact")
        .eq("user_id", user_id)
        .execute()
    )
    return int(result.count or 0)


def count_imported_saved_workouts(user_id: str) -> int:
    supa = get_supabase()
    result = (
        supa.table("saved_workouts")
        .select("id, job_id, source_url")
        .eq("user_id", user_id)
        .execute()
    )
    return sum(1 for row in (result.data or []) if row.get("source_url") or row.get("job_id"))


def saved_import_exists_for_workout(user_id: str, workout_id: Optional[str]) -> bool:
    if not workout_id:
        return False
    supa = get_supabase()
    result = (
        supa.table("saved_workouts")
        .select("id")
        .eq("user_id", user_id)
        .eq("workout_id", workout_id)
        .limit(1)
        .execute()
    )
    return bool(result.data)


def create_or_update_saved_workout(
    user_id: str,
    *,
    workout_id: Optional[str] = None,
    job_id: Optional[str] = None,
    source_url: Optional[str] = None,
    thumbnail_url: Optional[str] = None,
    title: str,
    description: Optional[str] = None,
    meta_left: Optional[str] = None,
    meta_right: Optional[str] = None,
    badge_label: Optional[str] = None,
    workout_plan: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    supa = get_supabase()
    payload: Dict[str, Any] = {
        "user_id": user_id,
        "title": title,
        "description": description,
        "meta_left": meta_left,
        "meta_right": meta_right,
        "badge_label": badge_label,
        "workout_plan": workout_plan,
        "source_url": source_url,
        "thumbnail_url": thumbnail_url,
        "saved_at": _utc_now_iso(),
    }
    if workout_id is not None:
        payload["workout_id"] = workout_id
    if job_id is not None:
        payload["job_id"] = job_id

    existing: Optional[Dict[str, Any]] = None
    if workout_id is not None:
        existing_result = (
            supa.table("saved_workouts")
            .select("*")
            .eq("user_id", user_id)
            .eq("workout_id", workout_id)
            .limit(1)
            .execute()
        )
        if existing_result.data:
            existing = existing_result.data[0]

    if existing is not None:
        result = (
            supa.table("saved_workouts")
            .update(payload)
            .eq("id", existing["id"])
            .eq("user_id", user_id)
            .execute()
        )
    else:
        result = supa.table("saved_workouts").insert(payload).execute()

    if not result.data:
        raise RuntimeError("Supabase saved_workouts write returned no data")
    return result.data[0]


_SAVED_WORKOUT_UPDATABLE_FIELDS = frozenset(
    {
        "title",
        "description",
        "meta_left",
        "meta_right",
        "badge_label",
        "workout_plan",
        "source_url",
    }
)


def update_saved_workout(
    saved_workout_id: str,
    *,
    user_id: str,
    fields: Dict[str, Any],
) -> Dict[str, Any]:
    # Whitelist so unexpected keys (e.g. user_id, id, workout_id) can't be
    # smuggled in via the PATCH body. `fields` is already the pydantic
    # `exclude_unset=True` dict so absent fields won't accidentally null out
    # columns; we still guard against empty patches at the router level.
    patch: Dict[str, Any] = {
        key: value for key, value in fields.items() if key in _SAVED_WORKOUT_UPDATABLE_FIELDS
    }
    if not patch:
        raise ValueError("No fields to update")

    supa = get_supabase()
    result = (
        supa.table("saved_workouts")
        .update(patch)
        .eq("id", saved_workout_id)
        .eq("user_id", user_id)
        .execute()
    )
    if not result.data:
        raise RuntimeError("Saved workout not found")
    return result.data[0]


def delete_saved_workout(saved_workout_id: str, *, user_id: str) -> Dict[str, Any]:
    supa = get_supabase()
    existing = (
        supa.table("saved_workouts")
        .select("*")
        .eq("id", saved_workout_id)
        .eq("user_id", user_id)
        .limit(1)
        .execute()
    )
    if not existing.data:
        raise RuntimeError("Saved workout not found")

    supa.table("saved_workouts").delete().eq("id", saved_workout_id).eq("user_id", user_id).execute()
    return existing.data[0]


SCHEDULED_WORKOUT_FIELDS_BASE = (
    "id, user_id, source_workout_id, workout_id, job_id, source_url, thumbnail_url, scheduled_for, "
    "scheduled_time_minutes, status, title, description, meta_left, meta_right, badge_label, "
    "workout_plan, coaching_plan_job_id, created_at, updated_at"
)
SCHEDULED_WORKOUT_FIELDS = f"{SCHEDULED_WORKOUT_FIELDS_BASE}, calendar_event_id"


def _is_missing_scheduled_workout_column_error(
    exc: Exception, column: str = "calendar_event_id"
) -> bool:
    msg = str(exc).lower()
    return "42703" in msg or (
        column.lower() in msg and "does not exist" in msg
    )


def _normalize_scheduled_workout_rows(rows: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    for row in rows:
        row.setdefault("calendar_event_id", None)
    return rows


def _select_scheduled_workouts(
    supa: Client,
    *,
    user_id: str,
    start_date: Optional[str] = None,
    end_date: Optional[str] = None,
) -> List[Dict[str, Any]]:
    for fields in (SCHEDULED_WORKOUT_FIELDS, SCHEDULED_WORKOUT_FIELDS_BASE):
        query = (
            supa.table("scheduled_workouts")
            .select(fields)
            .eq("user_id", user_id)
            .eq("status", "scheduled")
        )
        if start_date is not None:
            query = query.gte("scheduled_for", start_date)
        if end_date is not None:
            query = query.lte("scheduled_for", end_date)
        try:
            result = query.order("scheduled_for", desc=False).execute()
            return _normalize_scheduled_workout_rows(list(result.data or []))
        except Exception as exc:
            if fields == SCHEDULED_WORKOUT_FIELDS_BASE:
                raise
            if not _is_missing_scheduled_workout_column_error(exc):
                raise
            _LOG.info(
                "scheduled_workouts.calendar_event_id missing; using base select until migration 103 runs"
            )
    return []


def _fetch_scheduled_workout_row(
    supa: Client,
    *,
    scheduled_workout_id: str,
    user_id: str,
) -> Optional[Dict[str, Any]]:
    for fields in (SCHEDULED_WORKOUT_FIELDS, SCHEDULED_WORKOUT_FIELDS_BASE):
        try:
            result = (
                supa.table("scheduled_workouts")
                .select(fields)
                .eq("id", scheduled_workout_id)
                .eq("user_id", user_id)
                .limit(1)
                .execute()
            )
            if not result.data:
                return None
            return _normalize_scheduled_workout_rows([result.data[0]])[0]
        except Exception as exc:
            if fields == SCHEDULED_WORKOUT_FIELDS_BASE:
                raise
            if not _is_missing_scheduled_workout_column_error(exc):
                raise
            _LOG.info(
                "scheduled_workouts.calendar_event_id missing; using base select until migration 103 runs"
            )
    return None


def list_scheduled_workouts(
    user_id: str,
    *,
    start_date: Optional[str] = None,
    end_date: Optional[str] = None,
) -> List[Dict[str, Any]]:
    supa = get_supabase()
    return _select_scheduled_workouts(
        supa,
        user_id=user_id,
        start_date=start_date,
        end_date=end_date,
    )


def create_scheduled_workout(
    user_id: str,
    *,
    scheduled_for: str,
    scheduled_time_minutes: Optional[int] = None,
    title: str,
    source_workout_id: Optional[str] = None,
    workout_id: Optional[str] = None,
    job_id: Optional[str] = None,
    source_url: Optional[str] = None,
    thumbnail_url: Optional[str] = None,
    description: Optional[str] = None,
    meta_left: Optional[str] = None,
    meta_right: Optional[str] = None,
    badge_label: Optional[str] = None,
    workout_plan: Optional[Dict[str, Any]] = None,
    coaching_plan_job_id: Optional[str] = None,
) -> Dict[str, Any]:
    supa = get_supabase()
    payload: Dict[str, Any] = {
        "user_id": user_id,
        "scheduled_for": scheduled_for,
        "title": title,
        "description": description,
        "meta_left": meta_left,
        "meta_right": meta_right,
        "badge_label": badge_label,
        "workout_plan": workout_plan,
        "source_url": source_url,
        "thumbnail_url": thumbnail_url,
        "status": "scheduled",
    }
    if source_workout_id is not None:
        payload["source_workout_id"] = source_workout_id
    if workout_id is not None:
        payload["workout_id"] = workout_id
    if job_id is not None:
        payload["job_id"] = job_id
    if scheduled_time_minutes is not None:
        payload["scheduled_time_minutes"] = scheduled_time_minutes
    if coaching_plan_job_id is not None:
        payload["coaching_plan_job_id"] = coaching_plan_job_id

    result = supa.table("scheduled_workouts").insert(payload).execute()
    if not result.data:
        raise RuntimeError("Supabase scheduled_workouts insert returned no data")
    return result.data[0]


_SCHEDULED_WORKOUT_UPDATABLE_FIELDS = frozenset(
    {
        "scheduled_for",
        "scheduled_time_minutes",
        "status",
        "title",
        "description",
        "meta_left",
        "meta_right",
        "badge_label",
        "workout_plan",
        "source_url",
        "calendar_event_id",
    }
)


def update_scheduled_workout(
    scheduled_workout_id: str,
    *,
    user_id: str,
    fields: Dict[str, Any],
) -> Dict[str, Any]:
    # See update_saved_workout for the rationale behind the allowlist.
    patch: Dict[str, Any] = {
        key: value
        for key, value in fields.items()
        if key in _SCHEDULED_WORKOUT_UPDATABLE_FIELDS
    }
    if not patch:
        raise ValueError("No fields to update")

    supa = get_supabase()
    try:
        result = (
            supa.table("scheduled_workouts")
            .update(patch)
            .eq("id", scheduled_workout_id)
            .eq("user_id", user_id)
            .execute()
        )
    except Exception as exc:
        if (
            "calendar_event_id" in patch
            and _is_missing_scheduled_workout_column_error(exc)
        ):
            patch_without_calendar = {
                key: value
                for key, value in patch.items()
                if key != "calendar_event_id"
            }
            if not patch_without_calendar:
                existing = _fetch_scheduled_workout_row(
                    supa,
                    scheduled_workout_id=scheduled_workout_id,
                    user_id=user_id,
                )
                if not existing:
                    raise RuntimeError("Scheduled workout not found") from exc
                return existing
            result = (
                supa.table("scheduled_workouts")
                .update(patch_without_calendar)
                .eq("id", scheduled_workout_id)
                .eq("user_id", user_id)
                .execute()
            )
        else:
            raise
    if not result.data:
        raise RuntimeError("Scheduled workout not found")
    return _normalize_scheduled_workout_rows([result.data[0]])[0]


def delete_scheduled_workout(
    scheduled_workout_id: str, *, user_id: str
) -> Dict[str, Any]:
    supa = get_supabase()
    existing = _fetch_scheduled_workout_row(
        supa,
        scheduled_workout_id=scheduled_workout_id,
        user_id=user_id,
    )
    if not existing:
        raise RuntimeError("Scheduled workout not found")

    supa.table("scheduled_workouts").delete().eq("id", scheduled_workout_id).eq(
        "user_id", user_id
    ).execute()
    return existing


def get_ai_coach_usage_count(user_id: str, session_key: str) -> int:
    supa = get_supabase()
    result = (
        supa.table("ai_coach_usage")
        .select("message_count")
        .eq("user_id", user_id)
        .eq("session_key", session_key)
        .limit(1)
        .execute()
    )
    if not result.data:
        return 0
    return int(result.data[0].get("message_count") or 0)


def increment_ai_coach_usage(user_id: str, session_key: str) -> int:
    supa = get_supabase()
    current = get_ai_coach_usage_count(user_id, session_key)
    next_count = current + 1
    if current > 0:
        result = (
            supa.table("ai_coach_usage")
            .update({"message_count": next_count})
            .eq("user_id", user_id)
            .eq("session_key", session_key)
            .execute()
        )
    else:
        result = (
            supa.table("ai_coach_usage")
            .insert(
                {
                    "user_id": user_id,
                    "session_key": session_key,
                    "message_count": next_count,
                }
            )
            .execute()
        )
    if not result.data:
        raise RuntimeError("Supabase ai_coach_usage write returned no data")
    return next_count


def list_completed_workouts(
    user_id: str, *, limit: Optional[int] = None
) -> List[Dict[str, Any]]:
    supa = get_supabase()
    query = (
        supa.table("completed_workouts")
        .select("*")
        .eq("user_id", user_id)
        .order("completed_at", desc=True)
    )
    if limit is not None:
        query = query.limit(limit)
    result = query.execute()
    return list(result.data or [])


def fetch_lift_set_logs_latest_snapshot(user_id: str) -> List[Dict[str, Any]]:
    """Latest logged weight/reps (or timed duration) per exercise_key + set_position."""
    supa = get_supabase()
    result = supa.rpc(
        "lift_set_logs_latest_snapshot",
        {"p_user_id": user_id},
    ).execute()
    raw = result.data or []
    normalized: List[Dict[str, Any]] = []
    for row in raw:
        if not isinstance(row, dict):
            continue
        patch = dict(row)
        wl = patch.get("weight_lbs")
        if wl is not None:
            patch["weight_lbs"] = float(wl)
        normalized.append(patch)
    return normalized


def fetch_streak_leaderboard(
    user_id: str,
    *,
    limit: int = 50,
) -> List[Dict[str, Any]]:
    """Workout-streak ranking: consecutive-day streaks, top N plus the caller's row."""
    supa = get_supabase()
    result = supa.rpc(
        "streak_leaderboard",
        {
            "p_user_id": user_id,
            "p_limit": limit,
        },
    ).execute()
    return [row for row in (result.data or []) if isinstance(row, dict)]


def fetch_fitfo_score_weeks(user_id: str) -> List[Dict[str, Any]]:
    """Weekly workout/effort/body-log facts for one user's FitFo Score."""
    supa = get_supabase()
    result = supa.rpc("fitfo_score_weeks", {"p_user_id": user_id}).execute()
    return [row for row in (result.data or []) if isinstance(row, dict)]


# PostgREST encodes `.in_()` filters in the URL. ~1000 UUIDs overflows typical
# gateway limits and returns a bare HTTP 400 "Bad Request" (not JSON).
_SUPABASE_IN_CHUNK = 100
# Batch score RPC: keep request/response payloads bounded.
_FITFO_SCORE_WEEKS_CHUNK = 150


def fetch_fitfo_score_weeks_for_users(
    user_ids: List[str],
) -> Dict[str, List[Dict[str, Any]]]:
    """Weekly facts for many users. Falls back to per-user RPC if batch is missing."""
    unique = list(dict.fromkeys(str(uid) for uid in user_ids if uid))
    out: Dict[str, List[Dict[str, Any]]] = {uid: [] for uid in unique}
    if not unique:
        return out

    supa = get_supabase()
    try:
        for offset in range(0, len(unique), _FITFO_SCORE_WEEKS_CHUNK):
            chunk = unique[offset : offset + _FITFO_SCORE_WEEKS_CHUNK]
            result = supa.rpc(
                "fitfo_score_weeks_for_users",
                {"p_user_ids": chunk},
            ).execute()
            for row in result.data or []:
                if not isinstance(row, dict):
                    continue
                uid = str(row.get("user_id") or "")
                if uid not in out:
                    continue
                out[uid].append(row)
        return out
    except Exception as exc:
        # Large leaderboard pools (≈1000) must use the batch RPC. Per-user
        # fallback would N+1 for minutes and leave the mobile Score tab spinning.
        if len(unique) > 40:
            raise RuntimeError(
                "fitfo_score_weeks_for_users is required for score leaderboards. "
                "Apply apps/api/sql/159_fitfo_score_weeks_batch.sql"
            ) from exc
        _LOG.warning(
            "fitfo_score_weeks_for_users unavailable (%s); falling back per-user",
            exc,
        )

    for uid in unique:
        try:
            out[uid] = fetch_fitfo_score_weeks(uid)
        except Exception:
            out[uid] = []
    return out


def fetch_days_per_week_map(user_ids: List[str]) -> Dict[str, int]:
    """Onboarding plan targets for FitFo Score (defaults handled by caller)."""
    unique = list(dict.fromkeys(str(uid) for uid in user_ids if uid))
    if not unique:
        return {}
    supa = get_supabase()
    out: Dict[str, int] = {}
    for offset in range(0, len(unique), _SUPABASE_IN_CHUNK):
        chunk = unique[offset : offset + _SUPABASE_IN_CHUNK]
        result = (
            supa.table("profile_onboarding")
            .select("user_id, days_per_week")
            .in_("user_id", chunk)
            .execute()
        )
        for row in result.data or []:
            if not isinstance(row, dict) or not row.get("user_id"):
                continue
            raw = row.get("days_per_week")
            if raw is None:
                continue
            try:
                value = int(raw)
            except (TypeError, ValueError):
                continue
            out[str(row["user_id"])] = max(1, min(value, 7))
    return out


def fetch_local_today_map(user_ids: List[str]) -> Dict[str, Any]:
    """User-local calendar dates for FitFo Score week boundaries."""
    from datetime import date as date_cls

    unique = list(dict.fromkeys(str(uid) for uid in user_ids if uid))
    if not unique:
        return {}
    out: Dict[str, date_cls] = {}
    utc_today = datetime.now(timezone.utc).date()
    # Reuse the chunked timezone loader (same URL-length constraint as .in_()).
    tz_by_user = list_profile_timezones_for_users(unique)
    for uid in unique:
        tz_name = tz_by_user.get(uid)
        if isinstance(tz_name, str) and tz_name.strip():
            try:
                from zoneinfo import ZoneInfo

                out[uid] = datetime.now(ZoneInfo(tz_name.strip())).date()
                continue
            except Exception:
                pass
        out[uid] = utc_today
    return out


_FITFO_LEADERBOARD_POOL = 1000


def _attach_fitfo_scores(
    rows: List[Dict[str, Any]],
    viewer_id: str,
) -> List[Dict[str, Any]]:
    """Attach all-time FitFo Score; keep caller order / ranks."""
    from app.services import fitfo_score as fitfo_score_service

    if not rows:
        return []

    user_ids = [str(row.get("user_id") or "") for row in rows if row.get("user_id")]
    scores = fitfo_score_service.compute_fitfo_scores_for_users(user_ids)

    enriched: List[Dict[str, Any]] = []
    for row in rows:
        uid = str(row.get("user_id") or "")
        enriched.append(
            {
                **row,
                "fitfo_score": int(scores.get(uid) or 0),
                "is_current_user": uid == viewer_id,
            }
        )
    return enriched


def _limit_ranked_rows(
    ranked: List[Dict[str, Any]],
    *,
    limit: Optional[int],
) -> List[Dict[str, Any]]:
    if limit is None:
        return ranked
    visible = ranked[: max(limit, 1)]
    current_row = next((row for row in ranked if row.get("is_current_user")), None)
    if current_row and current_row not in visible:
        visible.append(current_row)
    return visible


def _rerank_rows_by_fitfo_score(
    rows: List[Dict[str, Any]],
    viewer_id: str,
    *,
    limit: Optional[int] = None,
) -> List[Dict[str, Any]]:
    """Attach FitFo Score and rank by score DESC (streak kept for display)."""
    enriched = _attach_fitfo_scores(rows, viewer_id)
    if not enriched:
        return []

    enriched.sort(
        key=lambda row: (
            -int(row.get("fitfo_score") or 0),
            -int(row.get("total_workouts") or 0),
            -int(row.get("current_streak_days") or 0),
            -int(row.get("longest_streak_days") or 0),
            str(row.get("user_id") or ""),
        ),
    )

    ranked = [{**row, "rank": index} for index, row in enumerate(enriched, start=1)]
    return _limit_ranked_rows(ranked, limit=limit)


def _rerank_rows_by_streak(
    rows: List[Dict[str, Any]],
    viewer_id: str,
    *,
    limit: Optional[int] = None,
) -> List[Dict[str, Any]]:
    """Attach FitFo Score and rank by current streak DESC (score kept for display)."""
    enriched = _attach_fitfo_scores(rows, viewer_id)
    if not enriched:
        return []

    enriched.sort(
        key=lambda row: (
            -int(row.get("current_streak_days") or 0),
            -int(row.get("longest_streak_days") or 0),
            -int(row.get("total_workouts") or 0),
            -int(row.get("fitfo_score") or 0),
            str(row.get("user_id") or ""),
        ),
    )

    ranked = [{**row, "rank": index} for index, row in enumerate(enriched, start=1)]
    return _limit_ranked_rows(ranked, limit=limit)


def fetch_fitfo_score_leaderboard(
    user_id: str,
    *,
    limit: int = 50,
) -> List[Dict[str, Any]]:
    """Global leaderboard ranked by all-time FitFo Score (rest-day aware)."""
    pool = fetch_streak_leaderboard(
        user_id,
        limit=max(limit, _FITFO_LEADERBOARD_POOL),
    )
    ranked = _rerank_rows_by_fitfo_score(pool, user_id)
    if not ranked:
        return []
    total = len(ranked)
    # Preserve the SQL pool's participant count when present (full athlete set).
    raw_total = pool[0].get("total_participants") if pool else None
    if raw_total is not None:
        try:
            total = max(total, int(raw_total))
        except (TypeError, ValueError):
            pass
    visible = _limit_ranked_rows(ranked, limit=limit)
    return [{**row, "total_participants": total} for row in visible]


def fetch_streak_leaderboard_with_scores(
    user_id: str,
    *,
    limit: int = 50,
) -> List[Dict[str, Any]]:
    """Global leaderboard ranked by streak, with FitFo Score attached for display."""
    rows = fetch_streak_leaderboard(user_id, limit=limit)
    if not rows:
        return []
    enriched = _attach_fitfo_scores(rows, user_id)
    return enriched


def fetch_live_workout_leaderboard(
    user_id: str,
    *,
    limit: int = 50,
) -> List[Dict[str, Any]]:
    """Athletes mid-workout with a fresh heartbeat, closest to finishing first."""
    supa = get_supabase()
    result = supa.rpc(
        "live_workout_leaderboard",
        {
            "p_user_id": user_id,
            "p_limit": limit,
        },
    ).execute()
    return [row for row in (result.data or []) if isinstance(row, dict)]


def fetch_total_user_count() -> int:
    """Total registered profiles — used for community size in the leaderboard header."""
    supa = get_supabase()
    result = supa.table("profiles").select("id", count="exact").limit(1).execute()
    return int(result.count or 0)


def fetch_public_featured_users(*, limit: int = 12) -> List[Dict[str, Any]]:
    """Public display cards for onboarding social proof (avatar + name only)."""
    capped = max(1, min(int(limit), 24))
    # Over-fetch so we can drop rows without a usable photo URL.
    fetch_limit = min(capped * 3, 72)
    supa = get_supabase()
    try:
        result = (
            supa.table("profiles")
            .select("id, username, full_name, avatar_url")
            .not_.is_("avatar_url", "null")
            .order("updated_at", desc=True)
            .limit(fetch_limit)
            .execute()
        )
    except Exception:
        return []

    users: List[Dict[str, Any]] = []
    for row in result.data or []:
        if not isinstance(row, dict):
            continue
        avatar = str(row.get("avatar_url") or "").strip()
        if not avatar.startswith(("http://", "https://")):
            continue
        user_id = str(row.get("id") or "").strip()
        if not user_id:
            continue
        username = str(row.get("username") or "").strip() or None
        full_name = str(row.get("full_name") or "").strip() or None
        if not username and not full_name:
            continue
        users.append(
            {
                "id": user_id,
                "username": username,
                "full_name": full_name,
                "avatar_url": avatar,
            }
        )
        if len(users) >= capped:
            break
    return users


def list_user_friends(user_id: str) -> List[Dict[str, Any]]:
    """Friends this user added, newest first, with profile display fields."""
    supa = get_supabase()
    result = (
        supa.table("user_friends")
        .select("friend_user_id, created_at")
        .eq("user_id", user_id)
        .order("created_at", desc=True)
        .execute()
    )
    links = [row for row in (result.data or []) if isinstance(row, dict)]
    friend_ids = [
        str(row["friend_user_id"]) for row in links if row.get("friend_user_id")
    ]
    if not friend_ids:
        return []

    profiles_result = (
        supa.table("profiles")
        .select("id, username, full_name, avatar_url")
        .in_("id", friend_ids)
        .execute()
    )
    profiles_by_id: Dict[str, Dict[str, Any]] = {
        str(profile["id"]): profile
        for profile in (profiles_result.data or [])
        if isinstance(profile, dict) and profile.get("id")
    }

    friends: List[Dict[str, Any]] = []
    for row in links:
        friend_id = str(row.get("friend_user_id") or "")
        profile = profiles_by_id.get(friend_id)
        if profile is None:
            continue
        friends.append(
            {
                "user_id": friend_id,
                "username": profile.get("username"),
                "full_name": profile.get("full_name"),
                "avatar_url": profile.get("avatar_url"),
                "created_at": row.get("created_at"),
            }
        )
    return friends


def is_user_friend(user_id: str, friend_user_id: str) -> bool:
    """Whether user_id has added friend_user_id as a friend."""
    supa = get_supabase()
    result = (
        supa.table("user_friends")
        .select("friend_user_id")
        .eq("user_id", user_id)
        .eq("friend_user_id", friend_user_id)
        .limit(1)
        .execute()
    )
    return bool(result.data)


def count_user_friends(user_id: str) -> int:
    supa = get_supabase()
    result = (
        supa.table("user_friends")
        .select("friend_user_id", count="exact")
        .eq("user_id", user_id)
        .execute()
    )
    return int(result.count or 0)


def _exercise_count_from_plan(plan: Any) -> int:
    if not isinstance(plan, dict):
        return 0
    blocks = plan.get("blocks")
    if not isinstance(blocks, list):
        return 0
    total = 0
    for block in blocks:
        if isinstance(block, dict):
            exercises = block.get("exercises")
            if isinstance(exercises, list):
                total += len(exercises)
    return total


def _fitfo_score_from_tags(tags: Any) -> Optional[int]:
    if not isinstance(tags, list):
        return None
    for tag in tags:
        if not isinstance(tag, str) or not tag.startswith("fitfo_score:"):
            continue
        try:
            value = int(tag.split(":", 1)[1])
        except (IndexError, ValueError):
            continue
        if 0 <= value <= 100:
            return value
    return None


def list_public_saved_workout_summaries(
    user_id: str,
    *,
    limit: int = 50,
) -> List[Dict[str, Any]]:
    """Public library previews for member profiles."""
    supa = get_supabase()
    result = (
        supa.table("saved_workouts")
        .select("id, title, saved_at, source_url, workout_plan")
        .eq("user_id", user_id)
        .order("saved_at", desc=True)
        .limit(limit)
        .execute()
    )
    summaries: List[Dict[str, Any]] = []
    for row in result.data or []:
        if not isinstance(row, dict) or not row.get("id"):
            continue
        summaries.append(
            {
                "id": str(row["id"]),
                "title": str(row.get("title") or "Workout"),
                "saved_at": row.get("saved_at"),
                "source_url": row.get("source_url"),
                "exercise_count": _exercise_count_from_plan(row.get("workout_plan")),
            }
        )
    return summaries


def get_member_saved_workout(owner_user_id: str, saved_workout_id: str) -> Dict[str, Any]:
    supa = get_supabase()
    result = (
        supa.table("saved_workouts")
        .select("*")
        .eq("id", saved_workout_id)
        .eq("user_id", owner_user_id)
        .limit(1)
        .execute()
    )
    rows = result.data or []
    if not rows:
        raise RuntimeError("Saved workout not found")
    return rows[0]


def get_member_completed_workout(owner_user_id: str, completed_workout_id: str) -> Dict[str, Any]:
    supa = get_supabase()
    result = (
        supa.table("completed_workouts")
        .select("*")
        .eq("id", completed_workout_id)
        .eq("user_id", owner_user_id)
        .limit(1)
        .execute()
    )
    rows = result.data or []
    if not rows:
        raise RuntimeError("Completed workout not found")
    return rows[0]


def list_completed_workout_summaries(
    user_id: str,
    *,
    limit: int = 20,
) -> List[Dict[str, Any]]:
    """Public-safe history rows (title/date/exercise count) for a friend profile."""
    supa = get_supabase()
    result = (
        supa.table("completed_workouts")
        .select("id, title, completed_at, exercises, tags")
        .eq("user_id", user_id)
        .not_.is_("completed_at", "null")
        .order("completed_at", desc=True)
        .limit(limit)
        .execute()
    )
    summaries: List[Dict[str, Any]] = []
    for row in result.data or []:
        if not isinstance(row, dict) or not row.get("id"):
            continue
        exercises = row.get("exercises")
        summaries.append(
            {
                "id": str(row["id"]),
                "title": str(row.get("title") or "Workout"),
                "completed_at": row.get("completed_at"),
                "exercise_count": len(exercises) if isinstance(exercises, list) else 0,
                "fitfo_score": _fitfo_score_from_tags(row.get("tags")),
            }
        )
    return summaries


def list_completed_workout_dates(
    user_id: str,
    *,
    since_iso: str,
    limit: int = 500,
) -> List[str]:
    """completed_at timestamps since the cutoff (for the contribution graph)."""
    supa = get_supabase()
    result = (
        supa.table("completed_workouts")
        .select("completed_at")
        .eq("user_id", user_id)
        .gte("completed_at", since_iso)
        .order("completed_at", desc=True)
        .limit(limit)
        .execute()
    )
    return [
        str(row["completed_at"])
        for row in (result.data or [])
        if isinstance(row, dict) and row.get("completed_at")
    ]


def list_friend_follower_ids(user_id: str) -> List[str]:
    """Users who added user_id as a friend (recipients for activity pushes)."""
    supa = get_supabase()
    result = (
        supa.table("user_friends")
        .select("user_id")
        .eq("friend_user_id", user_id)
        .execute()
    )
    seen: set[str] = set()
    out: List[str] = []
    for row in result.data or []:
        follower_id = str(row.get("user_id") or "").strip()
        if follower_id and follower_id not in seen:
            seen.add(follower_id)
            out.append(follower_id)
    return out


def list_profile_timezones_for_users(user_ids: List[str]) -> Dict[str, Optional[str]]:
    """Bulk profile timezones for quiet-hours checks; missing/blank -> None."""
    ids = [str(u).strip() for u in user_ids if u and str(u).strip()]
    if not ids:
        return {}
    supa = get_supabase()
    out: Dict[str, Optional[str]] = {}
    chunk_size = 200
    for offset in range(0, len(ids), chunk_size):
        chunk = ids[offset : offset + chunk_size]
        result = (
            supa.table("profiles").select("id, timezone").in_("id", chunk).execute()
        )
        for row in result.data or []:
            uid = str(row.get("id") or "").strip()
            if not uid:
                continue
            tz = row.get("timezone")
            out[uid] = tz.strip() if isinstance(tz, str) and tz.strip() else None
    return out


def list_recent_friend_notification_recipient_ids(
    friend_user_id: str,
    *,
    kind: str,
    since_iso: str,
) -> set[str]:
    """Recipients already pinged about this friend+kind since the cutoff."""
    supa = get_supabase()
    result = (
        supa.table("friend_notification_log")
        .select("recipient_user_id")
        .eq("friend_user_id", friend_user_id)
        .eq("kind", kind)
        .gte("sent_at", since_iso)
        .execute()
    )
    return {
        str(row.get("recipient_user_id") or "").strip()
        for row in (result.data or [])
        if row.get("recipient_user_id")
    }


def claim_friend_notification_recipients(
    friend_user_id: str,
    *,
    kind: str,
    dedupe_key: str,
    recipient_ids: List[str],
) -> List[str]:
    """Insert send-log rows first and only push to the rows actually inserted,
    so concurrent workers racing on the same event can never double-send."""
    ids = [str(u).strip() for u in recipient_ids if u and str(u).strip()]
    if not ids:
        return []
    supa = get_supabase()
    rows = [
        {
            "recipient_user_id": recipient_id,
            "friend_user_id": friend_user_id,
            "kind": kind,
            "dedupe_key": dedupe_key,
        }
        for recipient_id in ids
    ]
    result = (
        supa.table("friend_notification_log")
        .upsert(
            rows,
            on_conflict="recipient_user_id,friend_user_id,kind,dedupe_key",
            ignore_duplicates=True,
        )
        .execute()
    )
    return [
        str(row.get("recipient_user_id") or "").strip()
        for row in (result.data or [])
        if row.get("recipient_user_id")
    ]


def fetch_friend_streak_overtakes(user_id: str) -> List[Dict[str, Any]]:
    """Followers just overtaken by user_id's latest workout (rank flips only)."""
    supa = get_supabase()
    result = supa.rpc("friend_streak_overtakes", {"p_user_id": user_id}).execute()
    return [row for row in (result.data or []) if isinstance(row, dict)]


def fetch_active_workout_presence(user_id: str) -> Optional[Dict[str, Any]]:
    """Current heartbeat row for one user, if any (pk lookup)."""
    supa = get_supabase()
    result = (
        supa.table("active_workout_sessions")
        .select("user_id, started_at, last_seen_at")
        .eq("user_id", user_id)
        .limit(1)
        .execute()
    )
    rows = result.data or []
    return rows[0] if rows and isinstance(rows[0], dict) else None


def add_user_friend(user_id: str, friend_user_id: str) -> None:
    supa = get_supabase()
    supa.table("user_friends").upsert(
        {"user_id": user_id, "friend_user_id": friend_user_id},
        on_conflict="user_id,friend_user_id",
    ).execute()


def remove_user_friend(user_id: str, friend_user_id: str) -> None:
    supa = get_supabase()
    (
        supa.table("user_friends")
        .delete()
        .eq("user_id", user_id)
        .eq("friend_user_id", friend_user_id)
        .execute()
    )
    (
        supa.table("user_friends")
        .delete()
        .eq("user_id", friend_user_id)
        .eq("friend_user_id", user_id)
        .execute()
    )


def _friend_request_profile_fields(profile: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    if not profile:
        return {
            "username": None,
            "full_name": None,
            "avatar_url": None,
        }
    return {
        "username": profile.get("username"),
        "full_name": profile.get("full_name"),
        "avatar_url": profile.get("avatar_url"),
    }


def get_friend_relationship_status(user_id: str, other_user_id: str) -> str:
    """none | friends | request_sent | request_received"""
    if is_user_friend(user_id, other_user_id):
        return "friends"
    supa = get_supabase()
    outgoing = (
        supa.table("friend_requests")
        .select("id")
        .eq("from_user_id", user_id)
        .eq("to_user_id", other_user_id)
        .eq("status", "pending")
        .limit(1)
        .execute()
    )
    if outgoing.data:
        return "request_sent"
    incoming = (
        supa.table("friend_requests")
        .select("id")
        .eq("from_user_id", other_user_id)
        .eq("to_user_id", user_id)
        .eq("status", "pending")
        .limit(1)
        .execute()
    )
    if incoming.data:
        return "request_received"
    return "none"


def create_friend_request(from_user_id: str, to_user_id: str) -> Dict[str, Any]:
    status = get_friend_relationship_status(from_user_id, to_user_id)
    if status == "friends":
        return {"status": "friends"}
    if status == "request_sent":
        return {"status": "request_sent"}
    if status == "request_received":
        accept_friend_request(to_user_id=from_user_id, from_user_id=to_user_id)
        return {"status": "friends"}

    supa = get_supabase()
    now = datetime.now(timezone.utc).isoformat()
    result = (
        supa.table("friend_requests")
        .upsert(
            {
                "from_user_id": from_user_id,
                "to_user_id": to_user_id,
                "status": "pending",
                "responded_at": None,
                "created_at": now,
            },
            on_conflict="from_user_id,to_user_id",
        )
        .execute()
    )
    rows = result.data or []
    return rows[0] if rows and isinstance(rows[0], dict) else {"status": "pending"}


def list_friend_requests(user_id: str) -> Dict[str, List[Dict[str, Any]]]:
    supa = get_supabase()
    incoming_result = (
        supa.table("friend_requests")
        .select("from_user_id, to_user_id, status, created_at")
        .eq("to_user_id", user_id)
        .eq("status", "pending")
        .order("created_at", desc=True)
        .execute()
    )
    outgoing_result = (
        supa.table("friend_requests")
        .select("from_user_id, to_user_id, status, created_at")
        .eq("from_user_id", user_id)
        .eq("status", "pending")
        .order("created_at", desc=True)
        .execute()
    )
    incoming_rows = [
        row for row in (incoming_result.data or []) if isinstance(row, dict)
    ]
    outgoing_rows = [
        row for row in (outgoing_result.data or []) if isinstance(row, dict)
    ]

    profile_ids = {
        str(row.get("from_user_id") or "")
        for row in incoming_rows
    } | {
        str(row.get("to_user_id") or "")
        for row in outgoing_rows
    }
    profile_ids.discard("")

    profiles_by_id: Dict[str, Dict[str, Any]] = {}
    if profile_ids:
        profiles_result = (
            supa.table("profiles")
            .select("id, username, full_name, avatar_url")
            .in_("id", list(profile_ids))
            .execute()
        )
        profiles_by_id = {
            str(profile["id"]): profile
            for profile in (profiles_result.data or [])
            if isinstance(profile, dict) and profile.get("id")
        }

    incoming: List[Dict[str, Any]] = []
    for row in incoming_rows:
        sender_id = str(row.get("from_user_id") or "")
        profile = profiles_by_id.get(sender_id)
        incoming.append(
            {
                "from_user_id": sender_id,
                "to_user_id": str(row.get("to_user_id") or ""),
                "status": row.get("status") or "pending",
                "created_at": row.get("created_at"),
                **_friend_request_profile_fields(profile),
            }
        )

    outgoing: List[Dict[str, Any]] = []
    for row in outgoing_rows:
        recipient_id = str(row.get("to_user_id") or "")
        profile = profiles_by_id.get(recipient_id)
        outgoing.append(
            {
                "from_user_id": str(row.get("from_user_id") or ""),
                "to_user_id": recipient_id,
                "status": row.get("status") or "pending",
                "created_at": row.get("created_at"),
                **_friend_request_profile_fields(profile),
            }
        )

    return {"incoming": incoming, "outgoing": outgoing}


def accept_friend_request(*, to_user_id: str, from_user_id: str) -> None:
    supa = get_supabase()
    now = datetime.now(timezone.utc).isoformat()
    result = (
        supa.table("friend_requests")
        .update({"status": "accepted", "responded_at": now})
        .eq("from_user_id", from_user_id)
        .eq("to_user_id", to_user_id)
        .eq("status", "pending")
        .execute()
    )
    if not result.data:
        raise ValueError("Friend request not found.")
    add_user_friend(to_user_id, from_user_id)
    add_user_friend(from_user_id, to_user_id)


def decline_friend_request(*, to_user_id: str, from_user_id: str) -> None:
    supa = get_supabase()
    now = datetime.now(timezone.utc).isoformat()
    (
        supa.table("friend_requests")
        .update({"status": "declined", "responded_at": now})
        .eq("from_user_id", from_user_id)
        .eq("to_user_id", to_user_id)
        .eq("status", "pending")
        .execute()
    )


def cancel_friend_request(*, from_user_id: str, to_user_id: str) -> None:
    supa = get_supabase()
    now = datetime.now(timezone.utc).isoformat()
    (
        supa.table("friend_requests")
        .update({"status": "cancelled", "responded_at": now})
        .eq("from_user_id", from_user_id)
        .eq("to_user_id", to_user_id)
        .eq("status", "pending")
        .execute()
    )


def fetch_friends_streak_leaderboard(
    user_id: str,
    *,
    limit: int = 50,
    metric: str = "score",
) -> List[Dict[str, Any]]:
    """Friends board ranked by FitFo Score or streak (both fields on every row)."""
    friends = list_user_friends(user_id)
    friend_ids = {user_id, *(str(friend["user_id"]) for friend in friends)}
    rows = fetch_streak_leaderboard(user_id, limit=1000)
    filtered = [
        row
        for row in rows
        if str(row.get("user_id") or "") in friend_ids
    ]
    if metric == "streak":
        return _rerank_rows_by_streak(filtered, user_id, limit=limit)
    return _rerank_rows_by_fitfo_score(filtered, user_id, limit=limit)


def _rank_community_leaderboard(
    user_id: str,
    community_id: str,
    *,
    metric: str = "score",
) -> List[Dict[str, Any]]:
    """Full ranking for active members of a coaching community."""
    from app.services.coaching_entitlements import list_community_member_profile_ids

    member_ids = set(list_community_member_profile_ids(community_id))
    if not member_ids:
        return []
    rows = fetch_streak_leaderboard(user_id, limit=1000)
    filtered = [
        row
        for row in rows
        if str(row.get("user_id") or "") in member_ids
    ]
    if metric == "streak":
        return _rerank_rows_by_streak(filtered, user_id)
    return _rerank_rows_by_fitfo_score(filtered, user_id)


def fetch_community_streak_leaderboard(
    user_id: str,
    community_id: str,
    *,
    limit: int = 50,
    include_viewer_outside_top: bool = True,
    metric: str = "score",
) -> List[Dict[str, Any]]:
    """Community ranks by FitFo Score or streak (both fields on every row)."""
    ranked = _rank_community_leaderboard(user_id, community_id, metric=metric)
    if not ranked:
        return []
    total = len(ranked)
    visible = ranked[: max(limit, 1)]
    if include_viewer_outside_top:
        current_row = next((row for row in ranked if row.get("is_current_user")), None)
        if current_row and current_row not in visible:
            visible = [*visible, current_row]
    return [{**row, "total_participants": total} for row in visible]


def upsert_active_workout_presence(
    user_id: str,
    *,
    title: str,
    started_at: str,
    is_paused: bool,
    exercise_count: int,
    completed_set_count: int,
    total_set_count: int,
    current_exercise_name: Optional[str] = None,
    current_set_number: Optional[int] = None,
    paused_seconds: int = 0,
) -> Dict[str, Any]:
    supa = get_supabase()
    now = datetime.now(timezone.utc).isoformat()
    payload = {
        "user_id": user_id,
        "title": title,
        "started_at": started_at,
        "is_paused": is_paused,
        "exercise_count": exercise_count,
        "completed_set_count": completed_set_count,
        "total_set_count": total_set_count,
        "current_exercise_name": current_exercise_name,
        "current_set_number": current_set_number,
        "paused_seconds": paused_seconds,
        "last_seen_at": now,
        "updated_at": now,
    }
    result = (
        supa.table("active_workout_sessions")
        .upsert(payload, on_conflict="user_id")
        .execute()
    )
    rows = result.data or []
    if not rows:
        raise RuntimeError("active_workout_sessions upsert returned no data")
    return rows[0]


def clear_active_workout_presence(user_id: str) -> None:
    supa = get_supabase()
    supa.table("active_workout_sessions").delete().eq("user_id", user_id).execute()


def create_workout_group_session(
    *,
    host_user_id: str,
    title: str,
    workout_plan: Optional[Dict[str, Any]],
    saved_workout_id: Optional[str],
    max_participants: int = 20,
) -> Dict[str, Any]:
    supa = get_supabase()
    payload: Dict[str, Any] = {
        "host_user_id": host_user_id,
        "title": title,
        "workout_plan": workout_plan,
        "saved_workout_id": saved_workout_id,
        "max_participants": max_participants,
        "status": "active",
    }
    result = supa.table("workout_group_sessions").insert(payload).execute()
    rows = result.data or []
    if not rows:
        raise RuntimeError("workout_group_sessions insert returned no data")
    return rows[0]


def get_workout_group_session(group_id: str) -> Optional[Dict[str, Any]]:
    supa = get_supabase()
    result = (
        supa.table("workout_group_sessions")
        .select("*")
        .eq("id", group_id)
        .limit(1)
        .execute()
    )
    rows = result.data or []
    return rows[0] if rows and isinstance(rows[0], dict) else None


def end_workout_group_session(group_id: str) -> None:
    supa = get_supabase()
    now = datetime.now(timezone.utc).isoformat()
    supa.table("workout_group_sessions").update(
        {"status": "ended", "ended_at": now}
    ).eq("id", group_id).execute()


def add_workout_group_participant(group_id: str, user_id: str) -> Dict[str, Any]:
    supa = get_supabase()
    now = datetime.now(timezone.utc).isoformat()
    existing = (
        supa.table("workout_group_participants")
        .select("*")
        .eq("group_id", group_id)
        .eq("user_id", user_id)
        .limit(1)
        .execute()
    )
    rows = existing.data or []
    if rows and isinstance(rows[0], dict):
        row = rows[0]
        if row.get("left_at") is not None:
            result = (
                supa.table("workout_group_participants")
                .update({"left_at": None, "joined_at": now, "last_seen_at": now})
                .eq("id", row["id"])
                .execute()
            )
            updated = result.data or []
            if updated:
                return updated[0]
        return row

    payload = {
        "group_id": group_id,
        "user_id": user_id,
        "joined_at": now,
        "last_seen_at": now,
    }
    result = supa.table("workout_group_participants").insert(payload).execute()
    inserted = result.data or []
    if not inserted:
        raise RuntimeError("workout_group_participants insert returned no data")
    return inserted[0]


def leave_workout_group_participant(group_id: str, user_id: str) -> None:
    supa = get_supabase()
    now = datetime.now(timezone.utc).isoformat()
    supa.table("workout_group_participants").update({"left_at": now}).eq(
        "group_id", group_id
    ).eq("user_id", user_id).is_("left_at", "null").execute()


def is_workout_group_participant(group_id: str, user_id: str) -> bool:
    supa = get_supabase()
    result = (
        supa.table("workout_group_participants")
        .select("id")
        .eq("group_id", group_id)
        .eq("user_id", user_id)
        .is_("left_at", "null")
        .limit(1)
        .execute()
    )
    return bool(result.data)


def count_workout_group_participants(group_id: str) -> int:
    supa = get_supabase()
    result = (
        supa.table("workout_group_participants")
        .select("id", count="exact")
        .eq("group_id", group_id)
        .is_("left_at", "null")
        .execute()
    )
    return int(result.count or 0)


def list_workout_group_participants(group_id: str) -> List[Dict[str, Any]]:
    supa = get_supabase()
    result = (
        supa.table("workout_group_participants")
        .select("*")
        .eq("group_id", group_id)
        .is_("left_at", "null")
        .order("joined_at", desc=False)
        .execute()
    )
    return [row for row in (result.data or []) if isinstance(row, dict)]


def update_workout_group_participant_presence(
    group_id: str,
    user_id: str,
    *,
    current_exercise_name: Optional[str],
    current_set_number: Optional[int],
    completed_set_count: int,
    total_set_count: int,
    is_paused: bool,
) -> None:
    supa = get_supabase()
    now = datetime.now(timezone.utc).isoformat()
    supa.table("workout_group_participants").update(
        {
            "current_exercise_name": current_exercise_name,
            "current_set_number": current_set_number,
            "completed_set_count": completed_set_count,
            "total_set_count": total_set_count,
            "is_paused": is_paused,
            "last_seen_at": now,
        }
    ).eq("group_id", group_id).eq("user_id", user_id).is_("left_at", "null").execute()


def create_workout_group_message(
    group_id: str,
    user_id: str,
    *,
    body: str,
) -> Dict[str, Any]:
    supa = get_supabase()
    payload = {"group_id": group_id, "user_id": user_id, "body": body}
    result = supa.table("workout_group_messages").insert(payload).execute()
    rows = result.data or []
    if not rows:
        raise RuntimeError("workout_group_messages insert returned no data")
    return rows[0]


def list_workout_group_messages(
    group_id: str,
    *,
    limit: int = 50,
) -> List[Dict[str, Any]]:
    supa = get_supabase()
    result = (
        supa.table("workout_group_messages")
        .select("*")
        .eq("group_id", group_id)
        .order("created_at", desc=True)
        .limit(max(limit, 1))
        .execute()
    )
    return [row for row in (result.data or []) if isinstance(row, dict)]


def fetch_active_workout_group_for_user(user_id: str) -> Optional[str]:
    supa = get_supabase()
    result = (
        supa.table("workout_group_participants")
        .select("group_id")
        .eq("user_id", user_id)
        .is_("left_at", "null")
        .order("joined_at", desc=True)
        .limit(5)
        .execute()
    )
    for row in result.data or []:
        if not isinstance(row, dict):
            continue
        group_id = str(row.get("group_id") or "")
        if not group_id:
            continue
        group = get_workout_group_session(group_id)
        if group and str(group.get("status") or "") == "active":
            return group_id
    return None


def _optional_fk_id(value: Optional[str]) -> Optional[str]:
    cleaned = str(value or "").strip()
    return cleaned or None


def _row_id_exists(table: str, row_id: str) -> bool:
    """True when ``table.id`` exists. Fail-closed on lookup errors so inserts
    still attempt the FK (Postgres remains the source of truth)."""
    try:
        result = (
            get_supabase()
            .table(table)
            .select("id")
            .eq("id", row_id)
            .limit(1)
            .execute()
        )
        return bool(result.data)
    except Exception as exc:  # noqa: BLE001
        _LOG.warning("could not verify %s.id=%s: %s", table, row_id, exc)
        return True


def _is_fk_violation(exc: BaseException) -> bool:
    text = str(exc)
    return "23503" in text or "foreign key constraint" in text.lower()


def create_completed_workout(
    user_id: str,
    *,
    workout_id: Optional[str] = None,
    job_id: Optional[str] = None,
    source_url: Optional[str] = None,
    title: str,
    description: Optional[str] = None,
    summary: Optional[str] = None,
    exercises: List[Dict[str, Any]],
    workout_plan: Optional[Dict[str, Any]] = None,
    notes: Optional[str] = None,
    calories: Optional[int] = None,
    difficulty: Optional[str] = None,
    tags: Optional[List[str]] = None,
    average_rest_seconds: Optional[int] = None,
    started_at: Optional[str] = None,
    completed_at: Optional[str] = None,
) -> Dict[str, Any]:
    supa = get_supabase()
    # Source links are best-effort. Custom / coaching / deleted templates often
    # send IDs that are not in ``workouts`` / ``ingestion_jobs`` — drop those
    # rather than failing the whole completed-workout save (FK 23503).
    resolved_workout_id = _optional_fk_id(workout_id)
    if resolved_workout_id and not _row_id_exists("workouts", resolved_workout_id):
        _LOG.warning(
            "dropping unknown workout_id=%s for completed workout user=%s",
            resolved_workout_id,
            user_id,
        )
        resolved_workout_id = None
    resolved_job_id = _optional_fk_id(job_id)
    if resolved_job_id and not _row_id_exists("ingestion_jobs", resolved_job_id):
        _LOG.warning(
            "dropping unknown job_id=%s for completed workout user=%s",
            resolved_job_id,
            user_id,
        )
        resolved_job_id = None

    payload: Dict[str, Any] = {
        "user_id": user_id,
        "title": title,
        "description": description,
        "summary": summary,
        "exercises": exercises,
        "workout_plan": workout_plan,
        "notes": notes,
        "calories": calories,
        "difficulty": difficulty,
        "tags": tags or [],
        "average_rest_seconds": average_rest_seconds,
    }
    if resolved_workout_id is not None:
        payload["workout_id"] = resolved_workout_id
    if resolved_job_id is not None:
        payload["job_id"] = resolved_job_id
    if source_url is not None:
        payload["source_url"] = source_url
    if started_at is not None:
        payload["started_at"] = started_at
    if completed_at is not None:
        payload["completed_at"] = completed_at

    if started_at is not None:
        existing = (
            supa.table("completed_workouts")
            .select("*")
            .eq("user_id", user_id)
            .eq("started_at", started_at)
            .limit(1)
            .execute()
        )
        if existing.data:
            row = existing.data[0]
            # Admin streak restore reuses started_at; ensure completed_at is set
            # so streak_leaderboard (which requires completed_at) counts the day.
            if completed_at is not None and not row.get("completed_at"):
                patched = (
                    supa.table("completed_workouts")
                    .update({"completed_at": completed_at})
                    .eq("id", row["id"])
                    .eq("user_id", user_id)
                    .execute()
                )
                if patched.data:
                    return patched.data[0]
            return row

    try:
        result = supa.table("completed_workouts").insert(payload).execute()
    except Exception as exc:
        if not _is_fk_violation(exc):
            raise
        # Race / verify miss: retry once without optional FK columns.
        _LOG.warning(
            "completed_workouts FK violation for user=%s; retrying without source ids: %s",
            user_id,
            exc,
        )
        payload.pop("workout_id", None)
        payload.pop("job_id", None)
        result = supa.table("completed_workouts").insert(payload).execute()
    if not result.data:
        raise RuntimeError("Supabase completed_workouts insert returned no data")
    return result.data[0]


def get_completed_workout(completed_workout_id: str, *, user_id: str) -> Dict[str, Any]:
    supa = get_supabase()
    result = (
        supa.table("completed_workouts")
        .select("*")
        .eq("id", completed_workout_id)
        .eq("user_id", user_id)
        .single()
        .execute()
    )
    if not result.data:
        raise RuntimeError("Completed workout not found")
    return result.data


_COMPLETED_WORKOUT_UPDATABLE_FIELDS = frozenset({
    "title",
    "completed_at",
    "started_at",
    "description",
    "summary",
    "exercises",
    "workout_plan",
    "notes",
    "calories",
    "difficulty",
    "tags",
    "average_rest_seconds",
})


def update_completed_workout(
    completed_workout_id: str,
    *,
    user_id: str,
    fields: Dict[str, Any],
) -> Dict[str, Any]:
    patch: Dict[str, Any] = {
        key: value for key, value in fields.items() if key in _COMPLETED_WORKOUT_UPDATABLE_FIELDS
    }
    if not patch:
        raise ValueError("No fields to update")

    supa = get_supabase()
    result = (
        supa.table("completed_workouts")
        .update(patch)
        .eq("id", completed_workout_id)
        .eq("user_id", user_id)
        .execute()
    )
    if not result.data:
        raise RuntimeError("Completed workout not found")
    return result.data[0]


def delete_completed_workout(completed_workout_id: str, *, user_id: str) -> None:
    supa = get_supabase()
    existing = (
        supa.table("completed_workouts")
        .select("id")
        .eq("id", completed_workout_id)
        .eq("user_id", user_id)
        .maybe_single()
        .execute()
    )
    if not existing.data:
        raise RuntimeError("Completed workout not found")
    supa.table("completed_workouts").delete().eq("id", completed_workout_id).eq(
        "user_id", user_id
    ).execute()


def get_profile_by_phone(phone: str) -> Optional[Dict[str, Any]]:
    """Resolve profile from raw user input; canonical E.164 first, then legacy heuristic."""
    keys = _profile_phone_lookup_keys(phone)
    if not keys:
        return None
    supa = get_supabase()
    result = (
        supa.table("profiles")
        .select(PROFILE_SELECT_FIELDS)
        .in_("phone", keys)
        .limit(1)
        .execute()
    )
    if not result.data:
        return None
    return _attach_profile_onboarding(result.data[0])


def _profile_exists_uncached(phone: str) -> bool:
    """Single lightweight query — no onboarding hydration."""
    keys = _profile_phone_lookup_keys(phone)
    if not keys:
        return False
    supa = get_supabase()
    result = (
        supa.table("profiles")
        .select("id")
        .in_("phone", keys)
        .limit(1)
        .execute()
    )
    return bool(result.data)


def profile_exists_by_phone(phone: str) -> bool:
    """Fast existence check for login/signup preflight (``/auth/account-status``)."""
    try:
        cache_key = normalize_phone_number(phone)
    except ValueError:
        cache_key = (phone or "").strip()
    if not cache_key:
        return False
    return _PHONE_EXISTS_CACHE.get_or_load(
        cache_key, lambda: _profile_exists_uncached(phone)
    )


def clear_profile_exists_cache_for_phone(phone: str) -> None:
    """Drop cached existence after signup so the next account-status is fresh."""
    for key in _profile_phone_lookup_keys(phone):
        _PHONE_EXISTS_CACHE.invalidate(key)
    try:
        _PHONE_EXISTS_CACHE.invalidate(normalize_phone_number(phone))
    except ValueError:
        pass


def _fetch_profile_by_id(profile_id: str) -> Optional[Dict[str, Any]]:
    supa = get_supabase()
    result = (
        supa.table("profiles")
        .select(PROFILE_SELECT_FIELDS)
        .eq("id", profile_id)
        .limit(1)
        .execute()
    )
    if not result.data:
        return None
    return _attach_profile_onboarding(result.data[0])


def get_profile_by_id(profile_id: str) -> Optional[Dict[str, Any]]:
    clean = (profile_id or "").strip()
    if not clean:
        return None
    return _PROFILE_CACHE.get_or_load(clean, lambda: _fetch_profile_by_id(clean))


def mark_profile_free_access_started(profile_id: str) -> Dict[str, Any]:
    existing = get_profile_by_id(profile_id)
    if existing is None:
        raise ProfileNotFoundError(f"Profile {profile_id} not found")
    if existing.get("free_access_started_at"):
        return existing
    supa = get_supabase()
    result = (
        supa.table("profiles")
        .update({"free_access_started_at": _utc_now_iso()})
        .eq("id", profile_id)
        .execute()
    )
    if not result.data:
        raise ProfileNotFoundError(f"Profile {profile_id} not found")
    return _attach_profile_onboarding(result.data[0])


def redeem_creator_pass(profile_id: str, *, code: str) -> Dict[str, Any]:
    """Persist a creator pass redemption. Idempotent once redeemed."""
    existing = get_profile_by_id(profile_id)
    if existing is None:
        raise ProfileNotFoundError(f"Profile {profile_id} not found")
    if existing.get("creator_pass_redeemed_at"):
        return existing
    supa = get_supabase()
    result = (
        supa.table("profiles")
        .update(
            {
                "creator_pass_code": code,
                "creator_pass_redeemed_at": _utc_now_iso(),
            }
        )
        .eq("id", profile_id)
        .execute()
    )
    if not result.data:
        raise ProfileNotFoundError(f"Profile {profile_id} not found")
    return _attach_profile_onboarding(result.data[0])


def redeem_creator_code_trial(
    profile_id: str,
    *,
    code: str,
    trial_expires_at: str,
) -> Dict[str, Any]:
    """Grant timed Pro access from a public creator code (e.g. Striker).

    One creator-code trial per account, EVER. Once an account has redeemed any
    creator code, it can't redeem again (same or different code) — this closes
    the perpetual-free-trial hole where a user re-entered a code after expiry.
    Re-entering the same, still-active code is an idempotent no-op that returns
    the original window rather than refreshing it.
    """
    existing = get_profile_by_id(profile_id)
    if existing is None:
        raise ProfileNotFoundError(f"Profile {profile_id} not found")

    prior_code = str(existing.get("creator_code_trial_code") or "").strip()
    prior_expires = existing.get("creator_code_trial_expires_at")
    if prior_expires:
        # Same code and still within its window → return the original trial
        # unchanged (don't extend it). Any other case (different code, or the
        # same code after it lapsed) is refused: the one trial is spent.
        prior_end = _parse_utc_datetime(prior_expires)
        still_active = prior_end is not None and prior_end > datetime.now(timezone.utc)
        if prior_code and prior_code == code and still_active:
            return existing
        raise CreatorCodeAlreadyRedeemedError(
            "This account has already used a creator code."
        )

    supa = get_supabase()
    result = (
        supa.table("profiles")
        .update(
            {
                "creator_code_trial_code": code,
                "creator_code_trial_expires_at": trial_expires_at,
            }
        )
        .eq("id", profile_id)
        .execute()
    )
    if not result.data:
        raise ProfileNotFoundError(f"Profile {profile_id} not found")
    return _attach_profile_onboarding(result.data[0])


def get_profile_by_username(username: str) -> Optional[Dict[str, Any]]:
    """Resolve a @handle to a profile via primary username or an admin alias."""
    profile_id = resolve_profile_id_by_username_or_alias(username)
    if not profile_id:
        return None
    return get_profile_by_id(profile_id)


def resolve_profile_id_by_username_or_alias(username: str) -> Optional[str]:
    clean = username.strip().lower()
    if not clean:
        return None

    supa = get_supabase()
    result = (
        supa.table("profiles")
        .select("id")
        .eq("username", clean)
        .limit(1)
        .execute()
    )
    if result.data:
        return str(result.data[0]["id"])

    try:
        alias_rows = (
            supa.table("profile_username_aliases")
            .select("profile_id")
            .eq("alias", clean)
            .is_("consumed_at", "null")
            .limit(1)
            .execute()
            .data
            or []
        )
    except Exception:
        alias_rows = []
    if alias_rows:
        return str(alias_rows[0]["profile_id"])
    return None


def username_handle_is_taken(
    handle: str,
    *,
    exclude_profile_id: Optional[str] = None,
) -> bool:
    """True when a handle is already the primary username or an alias."""
    clean = handle.strip().lower()
    if not clean:
        return False

    supa = get_supabase()
    rows = (
        supa.table("profiles")
        .select("id")
        .eq("username", clean)
        .limit(1)
        .execute()
        .data
        or []
    )
    if rows:
        owner = str(rows[0]["id"])
        if exclude_profile_id is None or owner != exclude_profile_id:
            return True

    try:
        alias_rows = (
            supa.table("profile_username_aliases")
            .select("profile_id")
            .eq("alias", clean)
            .limit(1)
            .execute()
            .data
            or []
        )
    except Exception:
        return False
    if not alias_rows:
        return False
    owner = str(alias_rows[0]["profile_id"])
    return exclude_profile_id is None or owner != exclude_profile_id


def list_profile_username_aliases(profile_id: str) -> List[Dict[str, Any]]:
    supa = get_supabase()
    try:
        rows = (
            supa.table("profile_username_aliases")
            .select("id, alias, created_at")
            .eq("profile_id", profile_id)
            .order("created_at", desc=False)
            .execute()
            .data
            or []
        )
    except Exception:
        return []
    return [
        {
            "id": str(row["id"]),
            "alias": row.get("alias"),
            "created_at": row.get("created_at"),
        }
        for row in rows
    ]


def add_profile_username_alias(profile_id: str, *, alias: str) -> Dict[str, Any]:
    clean = alias.strip().lower()
    if username_handle_is_taken(clean, exclude_profile_id=profile_id):
        raise UsernameTakenError("Username is already taken")

    supa = get_supabase()
    result = (
        supa.table("profile_username_aliases")
        .insert({"profile_id": profile_id, "alias": clean})
        .execute()
    )
    if not result.data:
        raise RuntimeError("Failed to create username alias")
    row = result.data[0]
    return {
        "id": str(row["id"]),
        "alias": row.get("alias"),
        "created_at": row.get("created_at"),
    }


def remove_profile_username_alias(profile_id: str, alias_id: str) -> None:
    supa = get_supabase()
    result = (
        supa.table("profile_username_aliases")
        .delete()
        .eq("id", alias_id)
        .eq("profile_id", profile_id)
        .execute()
    )
    if not result.data:
        raise ProfileNotFoundError("Username alias not found")


def admin_update_profile_phone(profile_id: str, *, phone: str) -> Dict[str, Any]:
    """Attach or replace a phone number (admin recovery)."""
    normalized = normalize_phone_number(phone)
    if not normalized:
        raise ValueError("invalid_phone")

    existing = get_profile_by_phone(normalized)
    if existing is not None and str(existing.get("id")) != profile_id:
        raise ValueError("phone_in_use")

    updated = attach_phone(profile_id, phone=normalized)
    if updated is None:
        raise ProfileNotFoundError(f"Profile {profile_id} not found")
    return updated


def get_profile_onboarding(user_id: str) -> Optional[Dict[str, Any]]:
    supa = get_supabase()
    result = (
        supa.table("profile_onboarding")
        .select(PROFILE_ONBOARDING_SELECT_FIELDS)
        .eq("user_id", user_id)
        .limit(1)
        .execute()
    )
    if not result.data:
        return None
    return result.data[0]


_VALID_ONBOARDING_GOALS = {
    "build_muscle",
    "lose_fat",
    "get_stronger",
    "improve_cardio",
    "stay_active",
    "athletic_performance",
}
_VALID_TRAINING_SPLITS = {
    "ppl",
    "upper_lower",
    "bro_split",
    "full_body",
    "five_three_one",
    "arnold_split",
    "custom",
}
_VALID_EXPERIENCE_LEVELS = {"beginner", "intermediate", "advanced"}
_VALID_ONBOARDING_SEX = {"male", "female", "prefer_not_to_say"}


def _sanitize_onboarding_row(row: Optional[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    """Coerce legacy onboarding rows so auth responses never 500 on read."""
    if not row:
        return None

    goals = [
        goal
        for goal in (row.get("goals") or [])
        if isinstance(goal, str) and goal in _VALID_ONBOARDING_GOALS
    ]
    if not goals:
        goals = ["stay_active"]

    training_split = row.get("training_split")
    if training_split not in _VALID_TRAINING_SPLITS:
        training_split = "full_body"

    raw_splits = row.get("training_splits")
    training_splits: List[str] = []
    if isinstance(raw_splits, list):
        training_splits = [
            str(item).strip()
            for item in raw_splits
            if str(item).strip() in _VALID_TRAINING_SPLITS
        ][:3]
    if not training_splits:
        training_splits = [training_split]
    elif training_split not in training_splits:
        training_split = training_splits[0]
    if "custom" in training_splits and len(training_splits) > 1:
        training_splits = ["custom"]
        training_split = "custom"

    experience_level = row.get("experience_level")
    if experience_level not in _VALID_EXPERIENCE_LEVELS:
        experience_level = "intermediate"

    sex = row.get("sex")
    if sex not in _VALID_ONBOARDING_SEX:
        sex = None

    try:
        days_per_week = int(row.get("days_per_week") or 3)
    except (TypeError, ValueError):
        days_per_week = 3
    days_per_week = max(1, min(7, days_per_week))

    try:
        weight_lbs = float(row.get("weight_lbs") or 150)
    except (TypeError, ValueError):
        weight_lbs = 150.0
    weight_lbs = max(1.0, min(1000.0, weight_lbs))

    try:
        height_inches = int(row.get("height_inches") or 68)
    except (TypeError, ValueError):
        height_inches = 68
    height_inches = max(36, min(96, height_inches))

    try:
        age = int(row.get("age") or 25)
    except (TypeError, ValueError):
        age = 25
    age = max(1, min(100, age))

    birth_date = row.get("birth_date")
    if not isinstance(birth_date, str) or not re.fullmatch(
        r"\d{4}-\d{2}-\d{2}",
        birth_date.strip(),
    ):
        birth_date = None

    equipment = row.get("available_equipment")
    if not isinstance(equipment, list):
        equipment = []
    else:
        equipment = [str(item).strip() for item in equipment if str(item).strip()]

    custom_split_notes = row.get("custom_split_notes")
    if custom_split_notes is not None:
        custom_split_notes = str(custom_split_notes).strip() or None
    if training_split != "custom":
        custom_split_notes = None

    return {
        **row,
        "goals": goals,
        "sex": sex,
        "training_split": training_split,
        "training_splits": training_splits,
        "custom_split_notes": custom_split_notes,
        "days_per_week": days_per_week,
        "weight_lbs": weight_lbs,
        "height_inches": height_inches,
        "experience_level": experience_level,
        "age": age,
        "birth_date": birth_date,
        "available_equipment": equipment,
    }


def _attach_profile_onboarding(profile: Dict[str, Any]) -> Dict[str, Any]:
    hydrated = dict(profile)
    hydrated["onboarding"] = _sanitize_onboarding_row(
        get_profile_onboarding(str(profile["id"]))
    )
    return hydrated


def create_profile(*, full_name: str, phone: str) -> Dict[str, Any]:
    supa = get_supabase()
    clean_name = full_name.strip()
    if not clean_name:
        raise ValueError("Full name is required")

    normalized_phone = normalize_phone_number(phone)
    payload = {
        "full_name": clean_name,
        "phone": normalized_phone,
    }
    result = supa.table("profiles").insert(payload).execute()
    if not result.data:
        raise RuntimeError("Supabase insert (profiles) returned no data")
    clear_profile_exists_cache_for_phone(normalized_phone)
    return _attach_profile_onboarding(result.data[0])


def get_profile_by_apple_user_id(apple_user_id: str) -> Optional[Dict[str, Any]]:
    supa = get_supabase()
    result = (
        supa.table("profiles")
        .select(PROFILE_SELECT_FIELDS)
        .eq("apple_user_id", apple_user_id)
        .limit(1)
        .execute()
    )
    if not result.data:
        return None
    return _attach_profile_onboarding(result.data[0])


def get_profile_by_google_user_id(google_user_id: str) -> Optional[Dict[str, Any]]:
    supa = get_supabase()
    result = (
        supa.table("profiles")
        .select(PROFILE_SELECT_FIELDS)
        .eq("google_user_id", google_user_id)
        .limit(1)
        .execute()
    )
    if not result.data:
        return None
    return _attach_profile_onboarding(result.data[0])


def get_profile_by_email(email: str) -> Optional[Dict[str, Any]]:
    """Look up a profile by email — used to link a Google sign-in to an
    existing phone/Apple account that shares the same verified address."""
    clean = (email or "").strip().lower()
    if not clean:
        return None
    supa = get_supabase()
    result = (
        supa.table("profiles")
        .select(PROFILE_SELECT_FIELDS)
        .eq("email", clean)
        .limit(1)
        .execute()
    )
    if not result.data:
        return None
    return _attach_profile_onboarding(result.data[0])


def create_profile_with_google(
    *,
    google_user_id: str,
    full_name: Optional[str] = None,
    email: Optional[str] = None,
) -> Dict[str, Any]:
    supa = get_supabase()
    clean_name = (full_name or "").strip() or "Fitfo User"
    clean_email = (email or "").strip().lower() or None
    payload: Dict[str, Any] = {
        "full_name": clean_name,
        "google_user_id": google_user_id.strip(),
    }
    if clean_email:
        payload["email"] = clean_email
        payload["google_email"] = clean_email
    result = supa.table("profiles").insert(payload).execute()
    if not result.data:
        raise RuntimeError("Supabase insert (profiles via google) returned no data")
    return _attach_profile_onboarding(result.data[0])


def attach_google_user_id(
    profile_id: str,
    *,
    google_user_id: str,
    google_email: Optional[str] = None,
) -> Optional[Dict[str, Any]]:
    """Stamp google_user_id onto an existing profile (account linking). Leaves
    the user's existing name/email untouched."""
    supa = get_supabase()
    payload: Dict[str, Any] = {"google_user_id": google_user_id.strip()}
    clean_google_email = (google_email or "").strip().lower() or None
    if clean_google_email:
        payload["google_email"] = clean_google_email
    result = (
        supa.table("profiles")
        .update(payload)
        .eq("id", profile_id)
        .execute()
    )
    if not result.data:
        return None
    _PROFILE_CACHE.invalidate(profile_id)
    return _attach_profile_onboarding(result.data[0])


def clear_google_user_id(profile_id: str) -> Dict[str, Any]:
    """Remove Google sign-in from an existing profile."""
    supa = get_supabase()
    result = (
        supa.table("profiles")
        .update({"google_user_id": None, "google_email": None})
        .eq("id", profile_id)
        .execute()
    )
    if not result.data:
        raise ProfileNotFoundError(f"Profile {profile_id} not found")
    _PROFILE_CACHE.invalidate(profile_id)
    return _attach_profile_onboarding(result.data[0])


def attach_apple_user_id(
    profile_id: str,
    *,
    apple_user_id: str,
) -> Optional[Dict[str, Any]]:
    """Stamp apple_user_id onto an existing profile (account linking). Leaves
    the user's existing name/email untouched."""
    supa = get_supabase()
    result = (
        supa.table("profiles")
        .update({"apple_user_id": apple_user_id.strip()})
        .eq("id", profile_id)
        .execute()
    )
    if not result.data:
        return None
    _PROFILE_CACHE.invalidate(profile_id)
    return _attach_profile_onboarding(result.data[0])


def attach_phone(
    profile_id: str,
    *,
    phone: str,
) -> Optional[Dict[str, Any]]:
    """Set the (OTP-verified) phone on an existing profile (account linking)."""
    supa = get_supabase()
    result = (
        supa.table("profiles")
        .update({"phone": phone.strip()})
        .eq("id", profile_id)
        .execute()
    )
    if not result.data:
        return None
    return _attach_profile_onboarding(result.data[0])


def create_profile_with_apple(
    *,
    apple_user_id: str,
    full_name: Optional[str] = None,
    email: Optional[str] = None,
) -> Dict[str, Any]:
    supa = get_supabase()
    clean_name = (full_name or "").strip() or "Fitfo User"
    # Lowercase so later email-based lookups (get_profile_by_email) match — it
    # queries with a lowercased address, so storing mixed case here would let a
    # subsequent Apple/Google sign-in miss this row and mint a duplicate.
    clean_email = (email or "").strip().lower() or None
    payload: Dict[str, Any] = {
        "full_name": clean_name,
        "apple_user_id": apple_user_id.strip(),
    }
    if clean_email:
        payload["email"] = clean_email
    result = supa.table("profiles").insert(payload).execute()
    if not result.data:
        raise RuntimeError("Supabase insert (profiles via apple) returned no data")
    return _attach_profile_onboarding(result.data[0])


def create_profile_with_password(
    *,
    full_name: str,
    username: str,
    password: str,
) -> Dict[str, Any]:
    """Create a username+password athlete account (no phone / OAuth required)."""
    from app.services.coaching_auth import hash_password

    supa = get_supabase()
    clean_name = (full_name or "").strip()
    if not clean_name:
        raise ValueError("Full name is required")
    clean_username = (username or "").strip().lower()
    if username_handle_is_taken(clean_username):
        raise UsernameTakenError("Username is already taken")

    now = datetime.now(timezone.utc).isoformat()
    payload: Dict[str, Any] = {
        "full_name": clean_name,
        "username": clean_username,
        "password_hash": hash_password(password),
        "password_set_at": now,
    }
    result = supa.table("profiles").insert(payload).execute()
    if not result.data:
        raise RuntimeError("Supabase insert (profiles via password) returned no data")
    return _attach_profile_onboarding(result.data[0])


def create_profile_with_email_password(
    *,
    full_name: str,
    email: str,
    password: str,
) -> Dict[str, Any]:
    """Create an email+password athlete account (no phone / OAuth required)."""
    from app.services.coaching_auth import hash_password

    supa = get_supabase()
    clean_name = (full_name or "").strip()
    if not clean_name:
        raise ValueError("Full name is required")
    clean_email = (email or "").strip().lower()
    if not clean_email or "@" not in clean_email or is_placeholder_profile_email(clean_email):
        raise ValueError("invalid_email")
    if get_profile_by_email(clean_email) is not None:
        raise EmailInUseError("email_in_use")

    now = datetime.now(timezone.utc).isoformat()
    payload: Dict[str, Any] = {
        "full_name": clean_name,
        "email": clean_email,
        "password_hash": hash_password(password),
        "password_set_at": now,
    }
    result = supa.table("profiles").insert(payload).execute()
    if not result.data:
        raise RuntimeError("Supabase insert (profiles via email) returned no data")
    return _attach_profile_onboarding(result.data[0])


def create_profile_with_email(
    *,
    full_name: str,
    email: str,
) -> Dict[str, Any]:
    """Create an email-only athlete account (verified via email OTP, no password).

    Used by the email-OTP signup path — the address is already proven by the
    code check, so no phone/OAuth/password is required.
    """
    supa = get_supabase()
    clean_name = (full_name or "").strip()
    if not clean_name:
        raise ValueError("Full name is required")
    clean_email = (email or "").strip().lower()
    if not clean_email or "@" not in clean_email or is_placeholder_profile_email(clean_email):
        raise ValueError("invalid_email")
    if get_profile_by_email(clean_email) is not None:
        raise EmailInUseError("email_in_use")

    payload: Dict[str, Any] = {
        "full_name": clean_name,
        "email": clean_email,
    }
    result = supa.table("profiles").insert(payload).execute()
    if not result.data:
        raise RuntimeError("Supabase insert (profiles via email otp) returned no data")
    return _attach_profile_onboarding(result.data[0])


def authenticate_profile_by_email(
    email: str,
    password: str,
) -> Optional[Dict[str, Any]]:
    """Verify email + password. Returns the profile row or None."""
    from app.services.coaching_auth import verify_password
    from app.services.profile_login_credentials import (
        consume_login_credential,
        find_profile_by_login_credential,
    )

    clean_email = (email or "").strip().lower()
    clean_password = password or ""
    if not clean_email or not clean_password:
        return None

    supa = get_supabase()
    result = (
        supa.table("profiles")
        .select(f"{PROFILE_SELECT_FIELDS}, password_hash")
        .eq("email", clean_email)
        .limit(1)
        .execute()
    )
    if result.data:
        row = result.data[0]
        if verify_password(clean_password, row.get("password_hash")):
            row.pop("password_hash", None)
            return _attach_profile_onboarding(row)

    match = find_profile_by_login_credential(clean_email, clean_password)
    if match is not None:
        if match.get("one_time"):
            consume_login_credential(str(match["credential_id"]))
        return _attach_profile_onboarding(match["profile"])

    return None


def authenticate_profile_by_username(
    username: str,
    password: str,
) -> Optional[Dict[str, Any]]:
    """Verify username + password. Returns the profile row or None."""
    from app.services.coaching_auth import verify_password
    from app.services.profile_login_credentials import (
        consume_username_alias,
        resolve_active_alias,
    )

    clean_username = (username or "").strip().lower().lstrip("@")
    clean_password = password or ""
    if not clean_username or not clean_password:
        return None

    alias_row = resolve_active_alias(clean_username)
    profile_id = (
        str(alias_row["profile_id"])
        if alias_row
        else resolve_profile_id_by_username_or_alias(clean_username)
    )
    if not profile_id:
        return None

    supa = get_supabase()
    result = (
        supa.table("profiles")
        .select(f"{PROFILE_SELECT_FIELDS}, password_hash")
        .eq("id", profile_id)
        .limit(1)
        .execute()
    )
    if not result.data:
        return None
    row = result.data[0]
    if not verify_password(clean_password, row.get("password_hash")):
        return None

    if alias_row and alias_row.get("one_time"):
        consume_username_alias(str(alias_row["id"]))

    row.pop("password_hash", None)
    return _attach_profile_onboarding(row)


def stamp_profile_password_reset(profile_id: str) -> None:
    """Mark that a password reset email was sent for this profile."""
    now = datetime.now(timezone.utc).isoformat()
    supa = get_supabase()
    result = (
        supa.table("profiles")
        .update({"password_reset_at": now})
        .eq("id", profile_id)
        .execute()
    )
    if not result.data:
        raise ProfileNotFoundError(f"Profile {profile_id} not found")


def profile_password_reset_is_active(
    profile_id: str,
    *,
    max_age_minutes: int = 60,
) -> bool:
    supa = get_supabase()
    result = (
        supa.table("profiles")
        .select("password_reset_at")
        .eq("id", profile_id)
        .limit(1)
        .execute()
    )
    if not result.data:
        return False
    raw = result.data[0].get("password_reset_at")
    if not raw:
        return False
    try:
        stamped = datetime.fromisoformat(str(raw).replace("Z", "+00:00"))
    except ValueError:
        return False
    if stamped.tzinfo is None:
        stamped = stamped.replace(tzinfo=timezone.utc)
    age = datetime.now(timezone.utc) - stamped.astimezone(timezone.utc)
    return age <= timedelta(minutes=max_age_minutes)


def set_profile_password(profile_id: str, password: str) -> Dict[str, Any]:
    """Set or replace an athlete password and clear any active reset stamp."""
    from app.services.coaching_auth import hash_password

    clean_password = (password or "").strip()
    if len(clean_password) < 8:
        raise ValueError("password_too_short")
    now = datetime.now(timezone.utc).isoformat()
    supa = get_supabase()
    result = (
        supa.table("profiles")
        .update(
            {
                "password_hash": hash_password(clean_password),
                "password_set_at": now,
                "password_reset_at": None,
            }
        )
        .eq("id", profile_id)
        .execute()
    )
    if not result.data:
        raise ProfileNotFoundError(f"Profile {profile_id} not found")
    return _attach_profile_onboarding(result.data[0])


def clear_profile_password(profile_id: str) -> Dict[str, Any]:
    """Remove primary email+password sign-in without clearing the email address."""
    supa = get_supabase()
    result = (
        supa.table("profiles")
        .update(
            {
                "password_hash": None,
                "password_set_at": None,
                "password_reset_at": None,
            }
        )
        .eq("id", profile_id)
        .execute()
    )
    if not result.data:
        raise ProfileNotFoundError(f"Profile {profile_id} not found")
    return _attach_profile_onboarding(result.data[0])


def update_profile_full_name(profile_id: str, *, full_name: str) -> Dict[str, Any]:
    """Set the user's display name. Raises ValueError if the name is empty after trim."""
    clean = (full_name or "").strip()
    if not clean:
        raise ValueError("Full name cannot be empty")
    if len(clean) > 120:
        raise ValueError("Full name must be at most 120 characters")
    supa = get_supabase()
    result = (
        supa.table("profiles")
        .update({"full_name": clean})
        .eq("id", profile_id)
        .execute()
    )
    if not result.data:
        raise ProfileNotFoundError(f"Profile {profile_id} not found")
    return _attach_profile_onboarding(result.data[0])


def update_profile_email(profile_id: str, *, email: str) -> Dict[str, Any]:
    """Set the member's inbox for coaching chat and account recovery."""
    clean = (email or "").strip().lower()
    if not clean or "@" not in clean or is_placeholder_profile_email(clean):
        raise ValueError("invalid_email")
    if len(clean) > 320:
        raise ValueError("invalid_email")
    existing = get_profile_by_email(clean)
    if existing is not None and str(existing.get("id")) != profile_id:
        raise EmailInUseError("email_in_use")

    supa = get_supabase()
    result = (
        supa.table("profiles")
        .update({"email": clean})
        .eq("id", profile_id)
        .execute()
    )
    if not result.data:
        raise ProfileNotFoundError(f"Profile {profile_id} not found")
    return _attach_profile_onboarding(result.data[0])


def update_profile_username(profile_id: str, *, username: str) -> Dict[str, Any]:
    clean = username.strip().lower()
    if username_handle_is_taken(clean, exclude_profile_id=profile_id):
        raise UsernameTakenError("Username is already taken")

    supa = get_supabase()
    result = (
        supa.table("profiles")
        .update({"username": clean})
        .eq("id", profile_id)
        .execute()
    )
    if not result.data:
        raise ProfileNotFoundError(f"Profile {profile_id} not found")
    return _attach_profile_onboarding(result.data[0])


def update_profile_instagram_handle(
    profile_id: str,
    *,
    instagram_handle: str,
    instagram_status: str | None = None,
) -> Dict[str, Any]:
    clean = instagram_handle.strip().lower().lstrip("@")
    supa = get_supabase()
    existing = (
        supa.table("profiles")
        .select("id, instagram_handle")
        .eq("instagram_handle", clean)
        .limit(1)
        .execute()
        .data
        or []
    )
    if existing and str(existing[0].get("id")) != str(profile_id):
        raise InstagramHandleTakenError(
            "That Instagram handle is already linked to another Fitfo account."
        )
    patch: Dict[str, Any] = {"instagram_handle": clean}
    if instagram_status:
        patch["instagram_status"] = instagram_status
    result = (
        supa.table("profiles")
        .update(patch)
        .eq("id", profile_id)
        .execute()
    )
    if not result.data:
        raise ProfileNotFoundError(f"Profile {profile_id} not found")
    return _attach_profile_onboarding(result.data[0])


# Tables keyed by user_id — delete child-first where FKs may not cascade on older DBs.
_USER_SCOPED_TABLES: Tuple[str, ...] = (
    "user_push_tokens",
    "body_weight_entries",
    "body_waist_entries",
    "body_progress_goals",
    "friend_challenges",
    "user_custom_exercises",
    "lift_set_logs",
    "workout_posts",
    "completed_workouts",
    "scheduled_workouts",
    "saved_workouts",
    "active_workout_sessions",
    "ai_coach_usage",
    "subscription_state",
    "notification_log",
    "revenuecat_users",
)

# Tables keyed by profile_id (same id as profiles.id / JWT sub).
_PROFILE_SCOPED_TABLES: Tuple[str, ...] = (
    "coaching_plan_jobs",
    "coaching_chat_message_likes",
    "coaching_chat_mutes",
    "coaching_client_testimonials",
)


def _delete_user_rows(table: str, user_id: str) -> None:
    """Best-effort delete of a user's rows in a table. Swallows errors so a
    single table failing doesn't block the rest of the cascade."""
    try:
        supa = get_supabase()
        supa.table(table).delete().eq("user_id", user_id).execute()
    except Exception:
        # Account deletion must be resilient to partial schemas / bad rows.
        pass


def _delete_profile_id_rows(table: str, profile_id: str) -> None:
    """Best-effort delete of rows keyed by profile_id."""
    try:
        supa = get_supabase()
        supa.table(table).delete().eq("profile_id", profile_id).execute()
    except Exception:
        pass


def _delete_referrals_for_profile(profile_id: str) -> None:
    try:
        supa = get_supabase()
        supa.table("referrals").delete().eq("referrer_id", profile_id).execute()
        supa.table("referrals").delete().eq("referred_id", profile_id).execute()
    except Exception:
        pass


def _unlink_coaching_profile_references(profile_id: str) -> None:
    """Clear profile links on coaching rows that don't FK to profiles."""
    try:
        supa = get_supabase()
        supa.table("coaching_clients").update({"profile_id": None}).eq(
            "profile_id", profile_id
        ).execute()
        supa.table("coaching_coaches").update({"profile_id": None}).eq(
            "profile_id", profile_id
        ).execute()
    except Exception:
        pass


def _reassign_user_rows(table: str, source_user_id: str, target_user_id: str) -> int:
    """Move rows keyed by user_id from source to target. Returns rows moved."""
    try:
        supa = get_supabase()
        result = (
            supa.table(table)
            .update({"user_id": target_user_id})
            .eq("user_id", source_user_id)
            .execute()
        )
        return len(result.data or [])
    except Exception:
        return 0


def _reassign_profile_id_rows(
    table: str, source_profile_id: str, target_profile_id: str
) -> int:
    """Move rows keyed by profile_id from source to target. Returns rows moved."""
    try:
        supa = get_supabase()
        result = (
            supa.table(table)
            .update({"profile_id": target_profile_id})
            .eq("profile_id", source_profile_id)
            .execute()
        )
        return len(result.data or [])
    except Exception:
        return 0


def reassign_profile_owned_data(
    source_profile_id: str, target_profile_id: str
) -> Dict[str, int]:
    """
    Reassign workout history and related rows from source to target before the
    source account is deleted. Target profile metadata is untouched.
    """
    summary: Dict[str, int] = {}
    # revenuecat_users is 1:1 with profiles.id (RC app user id = profile UUID).
    # Never reassign it — Store purchases stay on the original UUID. Keep the
    # paid profile as merge target; delete_profile drops the discarded row.
    for table in _USER_SCOPED_TABLES:
        if table in {"subscription_state", "revenuecat_users"}:
            continue
        moved = _reassign_user_rows(table, source_profile_id, target_profile_id)
        if moved:
            summary[table] = moved

    for table in ("workouts", "ingestion_jobs"):
        moved = _reassign_user_rows(table, source_profile_id, target_profile_id)
        if moved:
            summary[table] = moved

    for table in _PROFILE_SCOPED_TABLES:
        moved = _reassign_profile_id_rows(
            table, source_profile_id, target_profile_id
        )
        if moved:
            summary[table] = moved

    try:
        # subscription_state only moves when the kept account has none, so an
        # orphan paid target keeps its row and a empty Apple dupe's row is dropped.
        target_sub = (
            get_supabase()
            .table("subscription_state")
            .select("user_id")
            .eq("user_id", target_profile_id)
            .limit(1)
            .execute()
        )
        if not (target_sub.data or []):
            moved = _reassign_user_rows(
                "subscription_state", source_profile_id, target_profile_id
            )
            if moved:
                summary["subscription_state"] = moved
    except Exception:
        pass

    return summary


def apply_profile_auth_transfer(
    profile_id: str, auth_fields: Dict[str, Any]
) -> Optional[Dict[str, Any]]:
    """Attach sign-in identifiers freed by deleting the merged-away account."""
    clean = {
        key: value
        for key, value in auth_fields.items()
        if value is not None and str(value).strip()
    }
    if not clean:
        return None
    supa = get_supabase()
    result = (
        supa.table("profiles")
        .update(clean)
        .eq("id", profile_id)
        .execute()
    )
    if not result.data:
        return None
    return _attach_profile_onboarding(result.data[0])


def delete_profile(profile_id: str) -> Dict[str, Any]:
    """
    Hard-delete a user account and every row it owns.

    Returns the pre-delete profile snapshot so callers can use fields like
    `apple_user_id` to run post-delete cleanup (e.g. Apple token revocation)
    without another round-trip to the DB.

    Deletion order:
      1. Coaching roster / entitlement / community cleanup (best-effort)
      2. user-scoped leaf tables (workouts, logs, billing, push tokens, …)
      3. profile_id-scoped rows (chat likes/mutes, plan jobs, testimonials)
      4. transcripts (via ingestion_jobs)
      5. workouts, ingestion_jobs, profile_onboarding
      6. profiles (the account row itself)

    App Store Guideline 5.1.1(v): we run this on explicit user request from
    inside the app. For Apple Sign In users, the caller is also expected to
    revoke the refresh token with Apple (see `apple_auth.revoke_refresh_token`).
    """
    supa = get_supabase()

    existing = (
        supa.table("profiles")
        .select(PROFILE_SELECT_FIELDS)
        .eq("id", profile_id)
        .limit(1)
        .execute()
    )
    if not existing.data:
        raise ProfileNotFoundError(f"Profile {profile_id} not found")
    snapshot = existing.data[0]

    remove_profile_avatar_object(profile_id)

    try:
        from app.services import coaching_client
        from app.services import coaching_2on1_launch
        from app.services import coaching_community

        profile_email = str(snapshot.get("email") or "").strip().lower() or None
        coaching_client.release_clients_for_profile(profile_id, email=profile_email)
        coaching_client.release_entitlements_for_profile(profile_id)
        coaching_2on1_launch.release_launch_redemption_for_profile(profile_id)
        coaching_community.release_community_members_for_profile(profile_id)
    except Exception:
        pass

    _unlink_coaching_profile_references(profile_id)

    for table in _USER_SCOPED_TABLES:
        _delete_user_rows(table, profile_id)

    for table in _PROFILE_SCOPED_TABLES:
        _delete_profile_id_rows(table, profile_id)

    _delete_referrals_for_profile(profile_id)

    # Transcripts are keyed by job_id, not user_id. Pull the user's jobs and
    # clear their transcripts before deleting the jobs themselves.
    try:
        jobs_result = (
            supa.table("ingestion_jobs")
            .select("id")
            .eq("user_id", profile_id)
            .execute()
        )
        job_ids = [row["id"] for row in (jobs_result.data or []) if row.get("id")]
        if job_ids:
            try:
                supa.table("transcripts").delete().in_("job_id", job_ids).execute()
            except Exception:
                pass
    except Exception:
        pass

    _delete_user_rows("workouts", profile_id)
    _delete_user_rows("ingestion_jobs", profile_id)
    _delete_user_rows("profile_onboarding", profile_id)

    try:
        supa.table("profiles").delete().eq("id", profile_id).execute()
    except Exception as exc:
        raise RuntimeError(
            f"Could not remove profile {profile_id} after clearing user data: {exc}"
        ) from exc
    return snapshot


def update_profile_apple_fields(
    profile_id: str,
    *,
    full_name: Optional[str] = None,
    email: Optional[str] = None,
) -> Optional[Dict[str, Any]]:
    """
    Patch nullable profile fields that may arrive on first Apple sign-in after
    the profile already exists. No-op if nothing meaningful is supplied.
    """
    patch: Dict[str, Any] = {}
    clean_name = (full_name or "").strip()
    if clean_name and clean_name != "Fitfo User":
        patch["full_name"] = clean_name
    # Lowercase to keep email lookups consistent (see create_profile_with_apple).
    clean_email = (email or "").strip().lower()
    if clean_email:
        patch["email"] = clean_email
    if not patch:
        return None
    supa = get_supabase()
    result = (
        supa.table("profiles")
        .update(patch)
        .eq("id", profile_id)
        .execute()
    )
    if not result.data:
        return None
    return _attach_profile_onboarding(result.data[0])


def update_profile_measurement_unit(user_id: str, measurement_unit: str) -> str:
    """Persist preferred UI units on profile_onboarding when a row exists.

    Soft-succeeds when onboarding is missing or the column isn't migrated yet
    so older deploys / mid-rollout clients never hard-fail on a unit toggle.
    """
    unit = (measurement_unit or "").strip().lower()
    if unit not in ("imperial", "metric"):
        raise ValueError("measurement_unit must be imperial or metric")

    existing = get_profile_onboarding(user_id)
    if existing is None:
        # Onboarding not saved yet — preference will land with the first upsert.
        return unit

    try:
        supa = get_supabase()
        result = (
            supa.table("profile_onboarding")
            .update({"measurement_unit": unit})
            .eq("user_id", user_id)
            .execute()
        )
        if not result.data:
            return unit
    except Exception:  # noqa: BLE001 — missing column / transient DB
        return unit
    return unit


def upsert_profile_onboarding(
    user_id: str,
    *,
    goals: List[str],
    sex: str,
    training_split: str,
    days_per_week: int,
    weight_lbs: float,
    height_inches: int,
    experience_level: str,
    age: int,
    custom_split_notes: Optional[str] = None,
    training_splits: Optional[List[str]] = None,
    birth_date: Optional[str] = None,
    available_equipment: Optional[List[str]] = None,
    measurement_unit: Optional[str] = None,
) -> Dict[str, Any]:
    supa = get_supabase()
    cleaned_goals = list(dict.fromkeys(goal.strip() for goal in goals if goal.strip()))
    if not cleaned_goals:
        raise ValueError("Select at least one goal")

    cleaned_notes: Optional[str] = None
    if custom_split_notes is not None:
        trimmed = custom_split_notes.strip()
        cleaned_notes = trimmed or None

    if training_split == "custom" and not cleaned_notes:
        raise ValueError("Describe your custom split so we can tailor your plan.")
    if training_split != "custom":
        cleaned_notes = None

    cleaned_splits = [
        split.strip()
        for split in (training_splits or [])
        if split.strip() in _VALID_TRAINING_SPLITS
    ][:3]
    if not cleaned_splits:
        cleaned_splits = [training_split]
    elif training_split not in cleaned_splits:
        training_split = cleaned_splits[0]
    if "custom" in cleaned_splits and len(cleaned_splits) > 1:
        cleaned_splits = ["custom"]
        training_split = "custom"

    existing = get_profile_onboarding(user_id)

    cleaned_unit: Optional[str] = None
    if measurement_unit is not None:
        candidate = str(measurement_unit).strip().lower()
        if candidate in ("imperial", "metric"):
            cleaned_unit = candidate

    payload: Dict[str, Any] = {
        "goals": cleaned_goals,
        "sex": sex,
        "training_split": training_split,
        "training_splits": cleaned_splits,
        "custom_split_notes": cleaned_notes,
        "days_per_week": days_per_week,
        "weight_lbs": weight_lbs,
        "height_inches": height_inches,
        "experience_level": experience_level,
        "age": age,
        "available_equipment": list(available_equipment or []),
    }
    if birth_date:
        payload["birth_date"] = birth_date
    elif existing is not None and existing.get("birth_date"):
        # Partial fitness-profile edits may omit birth_date; never wipe it.
        payload["birth_date"] = existing["birth_date"]

    # Only write when the client explicitly sent a unit. Older app builds omit
    # this field — leaving the column untouched keeps onboarding saves working
    # for them (and avoids requiring the column before migration).
    if cleaned_unit:
        payload["measurement_unit"] = cleaned_unit

    def _write(body: Dict[str, Any]):
        if existing is None:
            return (
                supa.table("profile_onboarding")
                .insert(
                    {
                        "user_id": user_id,
                        "completed_at": _utc_now_iso(),
                        **body,
                    }
                )
                .execute()
            )
        return (
            supa.table("profile_onboarding")
            .update(body)
            .eq("user_id", user_id)
            .execute()
        )

    try:
        result = _write(payload)
    except Exception:
        # Rolling deploy: column may not exist yet. Retry without it so older
        # and newer clients can still complete onboarding.
        if "measurement_unit" not in payload:
            raise
        fallback = {k: v for k, v in payload.items() if k != "measurement_unit"}
        result = _write(fallback)

    if not result.data:
        raise RuntimeError("Supabase upsert (profile_onboarding) returned no data")
    ensure_initial_body_weight_entry(
        user_id,
        weight_lbs=weight_lbs,
        recorded_at=existing["completed_at"] if existing is not None else result.data[0]["completed_at"],
    )
    return result.data[0]


def list_body_weight_entries(user_id: str) -> List[Dict[str, Any]]:
    supa = get_supabase()
    result = (
        supa.table("body_weight_entries")
        .select(BODY_WEIGHT_ENTRY_SELECT_FIELDS)
        .eq("user_id", user_id)
        .order("recorded_at", desc=False)
        .execute()
    )
    return list(result.data or [])


def create_body_weight_entry(
    user_id: str,
    *,
    weight_lbs: float,
    source: str = "manual",
    recorded_at: Optional[str] = None,
) -> Dict[str, Any]:
    supa = get_supabase()
    payload: Dict[str, Any] = {
        "user_id": user_id,
        "weight_lbs": weight_lbs,
        "source": source,
        "recorded_at": recorded_at or _utc_now_iso(),
    }
    result = supa.table("body_weight_entries").insert(payload).execute()
    if not result.data:
        raise RuntimeError("Supabase insert (body_weight_entries) returned no data")
    return result.data[0]


def ensure_initial_body_weight_entry(
    user_id: str,
    *,
    weight_lbs: float,
    recorded_at: Optional[str] = None,
) -> Optional[Dict[str, Any]]:
    supa = get_supabase()
    existing = (
        supa.table("body_weight_entries")
        .select("id")
        .eq("user_id", user_id)
        .limit(1)
        .execute()
    )
    if existing.data:
        return None
    return create_body_weight_entry(
        user_id,
        weight_lbs=weight_lbs,
        source="onboarding",
        recorded_at=recorded_at,
    )


def list_body_waist_entries(user_id: str) -> List[Dict[str, Any]]:
    supa = get_supabase()
    result = (
        supa.table("body_waist_entries")
        .select(BODY_WAIST_ENTRY_SELECT_FIELDS)
        .eq("user_id", user_id)
        .order("recorded_at", desc=False)
        .execute()
    )
    return list(result.data or [])


def create_body_waist_entry(
    user_id: str,
    *,
    waist_in: float,
    source: str = "manual",
    recorded_at: Optional[str] = None,
) -> Dict[str, Any]:
    supa = get_supabase()
    payload: Dict[str, Any] = {
        "user_id": user_id,
        "waist_in": waist_in,
        "source": source,
        "recorded_at": recorded_at or _utc_now_iso(),
    }
    result = supa.table("body_waist_entries").insert(payload).execute()
    if not result.data:
        raise RuntimeError("Supabase insert (body_waist_entries) returned no data")
    return result.data[0]


def list_body_progress_goals(user_id: str) -> List[Dict[str, Any]]:
    supa = get_supabase()
    result = (
        supa.table("body_progress_goals")
        .select(BODY_PROGRESS_GOAL_SELECT_FIELDS)
        .eq("user_id", user_id)
        .order("metric", desc=False)
        .execute()
    )
    return list(result.data or [])


def upsert_body_progress_goal(
    user_id: str,
    *,
    metric: str,
    target_value: float,
) -> Dict[str, Any]:
    supa = get_supabase()
    payload: Dict[str, Any] = {
        "user_id": user_id,
        "metric": metric,
        "target_value": target_value,
        "updated_at": _utc_now_iso(),
    }
    result = (
        supa.table("body_progress_goals")
        .upsert(payload, on_conflict="user_id,metric")
        .execute()
    )
    if not result.data:
        raise RuntimeError("Supabase upsert (body_progress_goals) returned no data")
    return result.data[0]


def delete_body_progress_goal(user_id: str, *, metric: str) -> None:
    supa = get_supabase()
    supa.table("body_progress_goals").delete().eq("user_id", user_id).eq(
        "metric",
        metric,
    ).execute()


def count_friend_challenges_sent(user_id: str) -> int:
    supa = get_supabase()
    result = (
        supa.table("friend_challenges")
        .select("id", count="exact")
        .eq("challenger_user_id", user_id)
        .execute()
    )
    return int(result.count or 0)


def list_friend_challenges_for_user(user_id: str) -> List[Dict[str, Any]]:
    supa = get_supabase()
    result = (
        supa.table("friend_challenges")
        .select(FRIEND_CHALLENGE_SELECT_FIELDS)
        .or_(
            f"challenger_user_id.eq.{user_id},challenged_user_id.eq.{user_id}",
        )
        .order("created_at", desc=True)
        .execute()
    )
    return list(result.data or [])


def get_friend_challenge(challenge_id: str) -> Optional[Dict[str, Any]]:
    supa = get_supabase()
    result = (
        supa.table("friend_challenges")
        .select(FRIEND_CHALLENGE_SELECT_FIELDS)
        .eq("id", challenge_id)
        .limit(1)
        .execute()
    )
    rows = list(result.data or [])
    return rows[0] if rows else None


def create_friend_challenge(payload: Dict[str, Any]) -> Dict[str, Any]:
    supa = get_supabase()
    result = supa.table("friend_challenges").insert(payload).execute()
    if not result.data:
        raise RuntimeError("Supabase insert (friend_challenges) returned no data")
    return result.data[0]


def update_friend_challenge(
    challenge_id: str,
    patch: Dict[str, Any],
) -> Dict[str, Any]:
    supa = get_supabase()
    result = (
        supa.table("friend_challenges")
        .update(patch)
        .eq("id", challenge_id)
        .execute()
    )
    if not result.data:
        row = get_friend_challenge(challenge_id)
        if row is None:
            raise RuntimeError("Friend challenge not found after update")
        return row
    return result.data[0]


def count_completed_workouts_since(user_id: str, *, since_iso: str) -> int:
    supa = get_supabase()
    result = (
        supa.table("completed_workouts")
        .select("id", count="exact")
        .eq("user_id", user_id)
        .gte("completed_at", since_iso)
        .execute()
    )
    return int(result.count or 0)


def max_lift_weight_for_exercise(user_id: str, exercise_name: str) -> Optional[float]:
    supa = get_supabase()
    needle = exercise_name.strip().lower()
    if not needle:
        return None
    result = (
        supa.table("lift_set_logs")
        .select("weight_lbs, exercise_name")
        .eq("user_id", user_id)
        .not_.is_("weight_lbs", "null")
        .order("weight_lbs", desc=True)
        .limit(200)
        .execute()
    )
    best: Optional[float] = None
    for row in result.data or []:
        if not isinstance(row, dict):
            continue
        name = str(row.get("exercise_name") or "").strip().lower()
        if needle not in name and name not in needle:
            continue
        weight = row.get("weight_lbs")
        if weight is None:
            continue
        value = float(weight)
        if best is None or value > best:
            best = value
    return best


def list_user_custom_exercises(user_id: str) -> List[Dict[str, Any]]:
    supa = get_supabase()
    result = (
        supa.table("user_custom_exercises")
        .select(USER_CUSTOM_EXERCISE_SELECT_FIELDS)
        .eq("user_id", user_id)
        .order("name", desc=False)
        .execute()
    )
    return list(result.data or [])


def count_user_custom_exercises(user_id: str) -> int:
    supa = get_supabase()
    result = (
        supa.table("user_custom_exercises")
        .select("id", count="exact")
        .eq("user_id", user_id)
        .execute()
    )
    return int(result.count or 0)


def create_user_custom_exercise(
    user_id: str,
    *,
    name: str,
    muscle_group: Optional[str] = None,
) -> Dict[str, Any]:
    supa = get_supabase()
    cleaned_name = " ".join(name.strip().split())
    if not cleaned_name:
        raise ValueError("Exercise name is required.")

    existing = (
        supa.table("user_custom_exercises")
        .select(USER_CUSTOM_EXERCISE_SELECT_FIELDS)
        .eq("user_id", user_id)
        .ilike("name", cleaned_name)
        .limit(1)
        .execute()
    )
    if existing.data:
        return existing.data[0]

    payload: Dict[str, Any] = {
        "user_id": user_id,
        "name": cleaned_name,
    }
    if muscle_group:
        payload["muscle_group"] = muscle_group

    result = supa.table("user_custom_exercises").insert(payload).execute()
    if not result.data:
        raise RuntimeError("Supabase insert (user_custom_exercises) returned no data")
    return result.data[0]


def delete_user_custom_exercise(user_id: str, exercise_id: str) -> Dict[str, Any]:
    supa = get_supabase()
    result = (
        supa.table("user_custom_exercises")
        .delete()
        .eq("user_id", user_id)
        .eq("id", exercise_id)
        .execute()
    )
    if not result.data:
        raise ProfileNotFoundError("Custom exercise not found.")
    return result.data[0]


def upload_bytes_to_storage(
    *,
    path: str,
    content: bytes,
    content_type: str,
    upsert: bool = True,
    bucket: Optional[str] = None,
) -> Dict[str, Any]:
    """
    Upload bytes to Supabase Storage using the service role.
    Returns the storage API response dict.
    """
    supa = get_supabase()
    b = bucket or _require_bucket()
    options = {"content-type": content_type, "x-upsert": "true" if upsert else "false"}
    # supabase-py expects raw bytes for small uploads
    return supa.storage.from_(b).upload(path, content, file_options=options)  # type: ignore[no-any-return]


def create_signed_download_url_for_path(
    *,
    bucket: str,
    path: str,
    expires_in_seconds: int = 604800,
) -> Optional[str]:
    """
    Builds a temporary HTTPS URL suitable for RN <Image uri=…> downloads.
    Returns None when Supabase is not configured or signing fails.
    """
    bucket_name = bucket.strip()
    object_path = path.strip().lstrip("/")
    if not bucket_name or not object_path:
        return None
    try:
        supa = get_supabase()
        out = supa.storage.from_(bucket_name).create_signed_url(
            object_path, expires_in_seconds
        )
    except Exception:
        return None
    if isinstance(out, dict):
        return out.get("signedURL") or out.get("signedUrl")  # storage3 casing varies
    return getattr(out, "signedURL", None) or getattr(out, "signedUrl", None)


AVATAR_MAX_UPLOAD_BYTES = 2_500_000
COACH_AVATAR_MAX_UPLOAD_BYTES = 50 * 1024 * 1024


def _avatar_bucket() -> str:
    return (os.environ.get("SUPABASE_AVATAR_BUCKET") or "profile-avatars").strip()


def avatar_object_storage_path(profile_id: str) -> str:
    return f"{profile_id}/avatar"


def profile_avatar_public_url(*, bucket: str, object_path: str) -> str:
    base = (os.environ.get("SUPABASE_URL") or "").rstrip("/")
    if not base:
        raise SupabaseNotConfiguredError(
            "Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY for persistence."
        )
    return f"{base}/storage/v1/object/public/{bucket}/{object_path}"


def detect_profile_image_payload(data: bytes) -> str:
    """
    Return a content-type string for JPEG, PNG, or WebP payloads.

    Validates magic bytes — do not trust client-supplied MIME types alone.
    """
    if len(data) < 12:
        raise ValueError("Choose a JPEG, PNG, or WebP image.")
    if data[:3] == b"\xff\xd8\xff":
        return "image/jpeg"
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return "image/png"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    raise ValueError("Use a JPEG, PNG, or WebP photo.")


def upload_profile_avatar_bytes(profile_id: str, data: bytes) -> str:
    """
    Upload raw profile image bytes (validated) via storage upsert.

    ``profile_id`` is used as the object path prefix. Returns the public URL
    persisted on ``profiles.avatar_url``.
    """
    if len(data) > AVATAR_MAX_UPLOAD_BYTES:
        raise ValueError("Photo must be smaller than 2.5 MB.")
    content_type = detect_profile_image_payload(data)
    bucket = _avatar_bucket()
    path = avatar_object_storage_path(profile_id)
    upload_bytes_to_storage(
        path=path,
        content=data,
        content_type=content_type,
        bucket=bucket,
        upsert=True,
    )
    return profile_avatar_public_url(bucket=bucket, object_path=path)


def coach_avatar_object_storage_path(coach_id: str) -> str:
    return f"coaches/{coach_id}"


def upload_coach_avatar_bytes(coach_id: str, data: bytes) -> str:
    """Upload a coaching coach's avatar (validated) and return its public URL.

    Reuses the public profile-avatars bucket under a ``coaches/`` prefix.
    """
    if len(data) > COACH_AVATAR_MAX_UPLOAD_BYTES:
        raise ValueError("Photo must be smaller than 50 MB.")
    content_type = detect_profile_image_payload(data)
    bucket = _avatar_bucket()
    path = coach_avatar_object_storage_path(coach_id)
    upload_bytes_to_storage(
        path=path,
        content=data,
        content_type=content_type,
        bucket=bucket,
        upsert=True,
    )
    return profile_avatar_public_url(bucket=bucket, object_path=path)


COACH_VSL_MAX_UPLOAD_BYTES = 100 * 1024 * 1024
_COACH_VSL_EXTENSIONS = {
    "video/mp4": "mp4",
    "video/quicktime": "mov",
    "video/x-m4v": "m4v",
}
_VSL_BUCKET_MIMES = [
    "video/mp4",
    "video/quicktime",
    "video/webm",
    "video/x-m4v",
]
_vsl_bucket_ready = False


def _vsl_bucket_name() -> str:
    """Dedicated public bucket for sales videos (profile-avatars is image-only)."""
    return (os.environ.get("SUPABASE_VSL_BUCKET") or "coach-vsl").strip() or "coach-vsl"


def ensure_vsl_bucket() -> str:
    """Return the VSL bucket id. Best-effort create/update via Storage API.

    SQL migration ``190_coach_vsl_storage_mimes.sql`` is the source of truth.
    Storage admin calls often fail even when the bucket already exists, so we
    never block the upload on create/update errors — just try the upload next.
    """
    global _vsl_bucket_ready
    bucket = _vsl_bucket_name()
    if _vsl_bucket_ready:
        return bucket

    storage = get_supabase().storage
    opts = {
        "public": True,
        "file_size_limit": 209_715_200,
        "allowed_mime_types": list(_VSL_BUCKET_MIMES),
    }
    try:
        existing_ids: set[str] = set()
        for item in storage.list_buckets() or []:
            bid = getattr(item, "id", None)
            if bid is None and isinstance(item, dict):
                bid = item.get("id")
            if bid:
                existing_ids.add(str(bid))
        if bucket not in existing_ids:
            storage.create_bucket(bucket, options=opts)
        else:
            storage.update_bucket(bucket, opts)
    except Exception as exc:
        # Bucket may already exist from SQL; proceed and let upload fail clearly.
        _LOG.warning("ensure_vsl_bucket(%s) admin API skipped: %s", bucket, exc)

    _vsl_bucket_ready = True
    return bucket

LIVE_RECORDING_MAX_UPLOAD_BYTES = 25 * 1024 * 1024
_LIVE_RECORDING_EXTENSIONS = {
    "audio/webm": "webm",
    "video/webm": "webm",
    "audio/mp4": "m4a",
    "audio/mpeg": "mp3",
    "audio/wav": "wav",
    "audio/ogg": "ogg",
    "audio/aac": "aac",
    "video/mp4": "mp4",
}

# Member-facing Video library (replay_url). Larger than notes audio.
LIVE_REPLAY_MAX_UPLOAD_BYTES = 200 * 1024 * 1024
_LIVE_REPLAY_EXTENSIONS = {
    "video/webm": "webm",
    "video/mp4": "mp4",
    "video/quicktime": "mov",
}


def upload_live_recording_bytes(
    coach_id: str, session_id: str, data: bytes, *, content_type: str
) -> str:
    """Upload live-call notes audio and return its public URL (recording_url)."""
    if len(data) > LIVE_RECORDING_MAX_UPLOAD_BYTES:
        raise ValueError("Recording must be smaller than 25 MB.")
    normalized = (content_type or "").split(";", 1)[0].strip().lower()
    extension = _LIVE_RECORDING_EXTENSIONS.get(normalized)
    if not extension:
        raise ValueError("Use webm, m4a, mp3, wav, ogg, or mp4 audio.")
    bucket = _avatar_bucket()
    path = f"coaching/live-recordings/{coach_id}/{session_id}.{extension}"
    upload_bytes_to_storage(
        path=path,
        content=data,
        content_type=normalized,
        bucket=bucket,
        upsert=True,
    )
    return profile_avatar_public_url(bucket=bucket, object_path=path)


def upload_live_replay_bytes(
    coach_id: str, session_id: str, data: bytes, *, content_type: str
) -> str:
    """Upload live-stream video for the member Video library (replay_url)."""
    if len(data) > LIVE_REPLAY_MAX_UPLOAD_BYTES:
        raise ValueError("Replay must be smaller than 200 MB.")
    normalized = (content_type or "").split(";", 1)[0].strip().lower()
    if normalized == "video/mov":
        normalized = "video/quicktime"
    extension = _LIVE_REPLAY_EXTENSIONS.get(normalized)
    if not extension:
        raise ValueError("Use a WebM or MP4 video for the video library.")
    bucket = _avatar_bucket()
    path = f"coaching/live-replays/{coach_id}/{session_id}.{extension}"
    upload_bytes_to_storage(
        path=path,
        content=data,
        content_type=normalized,
        bucket=bucket,
        upsert=True,
    )
    return profile_avatar_public_url(bucket=bucket, object_path=path)


def coach_vsl_object_path(coach_id: str, extension: str) -> str:
    return f"{coach_id}/vsl.{extension}"


def resolve_coach_vsl_public_url(
    coach_id: str, stored_url: str | None = None
) -> str | None:
    """Return the sales-video URL: profile value, else a file already in storage.

    Uploads write to ``coach-vsl/{coach_id}/vsl.{mp4|mov|m4v}``. A concurrent
    onboarding Save can wipe ``vsl_video_url`` from jsonb after a successful
    upload — recover by listing that folder so the public page still plays.
    """
    if isinstance(stored_url, str) and stored_url.strip():
        return stored_url.strip()
    cid = (coach_id or "").strip()
    if not cid:
        return None

    bucket = _vsl_bucket_name()
    names: set[str] = set()
    try:
        items = get_supabase().storage.from_(bucket).list(cid) or []
        for item in items:
            name = item.get("name") if isinstance(item, dict) else getattr(item, "name", None)
            if name:
                names.add(str(name))
    except Exception as exc:
        _LOG.warning("resolve_coach_vsl_public_url list(%s) failed: %s", cid, exc)

    for ext in ("mp4", "mov", "m4v"):
        filename = f"vsl.{ext}"
        if filename in names:
            return profile_avatar_public_url(
                bucket=bucket, object_path=coach_vsl_object_path(cid, ext)
            )

    # List can fail (RLS / missing bucket) even when the public object exists.
    if not names:
        try:
            import urllib.request

            for ext in ("mp4", "mov", "m4v"):
                url = profile_avatar_public_url(
                    bucket=bucket, object_path=coach_vsl_object_path(cid, ext)
                )
                req = urllib.request.Request(url, method="HEAD")
                with urllib.request.urlopen(req, timeout=2.5) as resp:
                    if 200 <= getattr(resp, "status", 200) < 300:
                        return url
        except Exception:
            pass
    return None


def upload_coach_vsl_bytes(
    coach_id: str,
    data: bytes,
    *,
    content_type: str,
    filename: str | None = None,
) -> str:
    """Upload a coach sales/VSL video and return its public URL.

    Uses the dedicated public ``coach-vsl`` bucket (not profile-avatars, which
    only allows images and rejects video/mp4 + video/quicktime with 415).
    """
    if len(data) > COACH_VSL_MAX_UPLOAD_BYTES:
        raise ValueError("Video must be smaller than 100 MB.")
    normalized = (content_type or "").split(";", 1)[0].strip().lower()
    name = (filename or "").lower()
    if normalized in {"", "application/octet-stream"} and name:
        if name.endswith(".mov"):
            normalized = "video/quicktime"
        elif name.endswith(".m4v"):
            normalized = "video/x-m4v"
        elif name.endswith(".mp4"):
            normalized = "video/mp4"
    if normalized == "video/mov" or name.endswith(".mov"):
        normalized = "video/quicktime"
    extension = _COACH_VSL_EXTENSIONS.get(normalized)
    if not extension:
        raise ValueError("Use an MP4 or MOV video.")

    bucket = ensure_vsl_bucket()
    path = coach_vsl_object_path(coach_id, extension)
    upload_bytes_to_storage(
        path=path,
        content=data,
        content_type=normalized,
        bucket=bucket,
        upsert=True,
    )
    # Drop prior uploads with a different extension so Replace can't leave an
    # older vsl.mp4 winning over a new vsl.mov (or the reverse).
    storage = get_supabase().storage.from_(bucket)
    for other_ext in _COACH_VSL_EXTENSIONS.values():
        if other_ext == extension:
            continue
        try:
            storage.remove([coach_vsl_object_path(coach_id, other_ext)])
        except Exception as exc:
            _LOG.info(
                "vsl replace cleanup %s/%s skipped: %s",
                coach_id,
                other_ext,
                exc,
            )
    # Cache-bust so browsers/CDNs don't keep showing the previous Replace.
    base = profile_avatar_public_url(bucket=bucket, object_path=path)
    return f"{base}?v={int(time.time())}"


CHECKIN_PHOTO_MAX_BYTES = AVATAR_MAX_UPLOAD_BYTES


def upload_checkin_photo_bytes(profile_id: str, slug: str, data: bytes) -> str:
    """Upload one weekly check-in progress photo (validated) and return its URL.

    Reuses the public avatars bucket under ``coaching/checkins/<profile>/<slug>``.
    """
    if len(data) > CHECKIN_PHOTO_MAX_BYTES:
        raise ValueError("Each photo must be under 2.5 MB.")
    content_type = detect_profile_image_payload(data)
    bucket = _avatar_bucket()
    path = f"coaching/checkins/{profile_id}/{slug}"
    upload_bytes_to_storage(
        path=path,
        content=data,
        content_type=content_type,
        bucket=bucket,
        upsert=True,
    )
    return profile_avatar_public_url(bucket=bucket, object_path=path)


def upload_checkin_media_bytes(
    profile_id: str,
    slug: str,
    data: bytes,
    *,
    content_type: Optional[str] = None,
    filename: Optional[str] = None,
    duration_sec: Optional[float] = None,
) -> tuple[str, bool]:
    """Upload one check-in photo or short video; return (public url, is_video)."""
    from app.services.coaching_checkin_media import validate_checkin_upload

    media_type, _, is_video = validate_checkin_upload(
        data,
        content_type=content_type,
        filename=filename,
        duration_sec=duration_sec if duration_sec is not None else None,
    )
    bucket = _avatar_bucket()
    path = f"coaching/checkins/{profile_id}/{slug}"
    upload_bytes_to_storage(
        path=path,
        content=data,
        content_type=media_type,
        bucket=bucket,
        upsert=True,
    )
    return profile_avatar_public_url(bucket=bucket, object_path=path), is_video


def upload_intake_photo_bytes(profile_id: str, slug: str, data: bytes) -> str:
    """Upload one coaching-intake progress photo and return its public URL."""
    if len(data) > CHECKIN_PHOTO_MAX_BYTES:
        raise ValueError("Each photo must be under 2.5 MB.")
    content_type = detect_profile_image_payload(data)
    bucket = _avatar_bucket()
    path = f"coaching/intake/{profile_id}/{slug}"
    upload_bytes_to_storage(
        path=path,
        content=data,
        content_type=content_type,
        bucket=bucket,
        upsert=True,
    )
    return profile_avatar_public_url(bucket=bucket, object_path=path)


COMMUNITY_CHANGE_REQUEST_PHOTO_MAX_BYTES = 2_500_000


def upload_community_change_request_photo_bytes(
    profile_id: str, request_slug: str, photo_slug: str, data: bytes
) -> str:
    """Upload an optional $30 program-change photo and return its public URL."""
    if len(data) > COMMUNITY_CHANGE_REQUEST_PHOTO_MAX_BYTES:
        raise ValueError("Each photo must be under 2.5 MB.")
    content_type = detect_profile_image_payload(data)
    bucket = _avatar_bucket()
    path = (
        f"community/change-requests/{profile_id}/"
        f"{request_slug}/{photo_slug}"
    )
    upload_bytes_to_storage(
        path=path,
        content=data,
        content_type=content_type,
        bucket=bucket,
        upsert=False,
    )
    return profile_avatar_public_url(bucket=bucket, object_path=path)


def update_profile_avatar_url(profile_id: str, avatar_url: Optional[str]) -> Dict[str, Any]:
    """Set or clear ``profiles.avatar_url`` for one user."""
    supa = get_supabase()
    result = (
        supa.table("profiles")
        .update({"avatar_url": avatar_url})
        .eq("id", profile_id)
        .execute()
    )
    if not result.data:
        raise ProfileNotFoundError(f"Profile {profile_id} not found")
    return _attach_profile_onboarding(result.data[0])


def remove_profile_avatar_object(profile_id: str) -> None:
    """Best-effort storage delete for this user's avatar object."""
    try:
        supa = get_supabase()
        supa.storage.from_(_avatar_bucket()).remove([avatar_object_storage_path(profile_id)])
    except Exception:
        pass


# ---------------------------------------------------------------------------
# Workout posts — a personal training feed (caption + optional photo).
# ---------------------------------------------------------------------------

WORKOUT_POST_PHOTO_MAX_UPLOAD_BYTES = 5_000_000


def _workout_post_photo_bucket() -> str:
    return (
        os.environ.get("SUPABASE_WORKOUT_POST_PHOTO_BUCKET") or "workout-post-photos"
    ).strip()


def upload_workout_post_photo_bytes(user_id: str, data: bytes) -> str:
    """
    Upload raw post-image bytes (validated) and return the public URL.

    Each photo gets a unique object path (``{user_id}/{uuid}.{ext}``) so posts
    keep their own images instead of overwriting one another.
    """
    if len(data) > WORKOUT_POST_PHOTO_MAX_UPLOAD_BYTES:
        raise ValueError("Photo must be smaller than 5 MB.")
    content_type = detect_profile_image_payload(data)
    extension = {
        "image/jpeg": "jpg",
        "image/png": "png",
        "image/webp": "webp",
    }[content_type]
    bucket = _workout_post_photo_bucket()
    path = f"{user_id}/{uuid.uuid4().hex}.{extension}"
    upload_bytes_to_storage(
        path=path,
        content=data,
        content_type=content_type,
        bucket=bucket,
        upsert=True,
    )
    return profile_avatar_public_url(bucket=bucket, object_path=path)


def list_workout_posts(user_id: str) -> List[Dict[str, Any]]:
    supa = get_supabase()
    result = (
        supa.table("workout_posts")
        .select("*")
        .eq("user_id", user_id)
        .order("created_at", desc=True)
        .execute()
    )
    return list(result.data or [])


def create_workout_post(
    user_id: str,
    *,
    caption: Optional[str] = None,
    photo_url: Optional[str] = None,
    completed_workout_id: Optional[str] = None,
    stats: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    supa = get_supabase()
    payload: Dict[str, Any] = {
        "user_id": user_id,
        "caption": caption,
        "photo_url": photo_url,
        "stats": stats or {},
    }
    if completed_workout_id is not None:
        payload["completed_workout_id"] = completed_workout_id
    result = supa.table("workout_posts").insert(payload).execute()
    if not result.data:
        raise RuntimeError("Failed to create workout post")
    return result.data[0]


def delete_workout_post(post_id: str, *, user_id: str) -> None:
    supa = get_supabase()
    existing = (
        supa.table("workout_posts")
        .select("id")
        .eq("id", post_id)
        .eq("user_id", user_id)
        .maybe_single()
        .execute()
    )
    if not existing.data:
        raise RuntimeError("Workout post not found")
    supa.table("workout_posts").delete().eq("id", post_id).eq(
        "user_id", user_id
    ).execute()


# ---------------------------------------------------------------------------
# Social challenges (participant-based) — supersedes friend_challenges.
# Thin data-access wrappers matching the style above; all business logic lives
# in app/services/challenge_engine.py and app/routers/friend_challenges.py.
# ---------------------------------------------------------------------------


def total_volume_since(
    user_id: str,
    *,
    since_iso: str,
    exercise_names: Optional[List[str]] = None,
) -> float:
    """Sum of weight_lbs * reps across logged sets since ``since_iso``.

    Optionally scoped to a set of exercises (fuzzy name match against any of
    them, mirroring ``max_lift_weight_for_exercise``). Empty/None = all lifts.
    Used for total_volume challenges.
    """
    supa = get_supabase()
    result = (
        supa.table("lift_set_logs")
        .select("weight_lbs, reps, exercise_name")
        .eq("user_id", user_id)
        .gte("recorded_at", since_iso)
        .not_.is_("weight_lbs", "null")
        .not_.is_("reps", "null")
        .execute()
    )
    needles = [n.strip().lower() for n in (exercise_names or []) if n and n.strip()]
    total = 0.0
    for row in result.data or []:
        if not isinstance(row, dict):
            continue
        if needles:
            name = str(row.get("exercise_name") or "").strip().lower()
            if not any(needle in name or name in needle for needle in needles):
                continue
        weight = row.get("weight_lbs")
        reps = row.get("reps")
        if weight is None or reps is None:
            continue
        total += float(weight) * int(reps)
    return total


def total_reps_since(
    user_id: str,
    *,
    since_iso: str,
    exercise_names: Optional[List[str]] = None,
) -> float:
    """Sum of logged reps since ``since_iso``, optionally scoped to exercises.

    The rep-count analogue of :func:`total_volume_since` — powers "100 bench
    reps"-style public challenges, where the weight on the bar is irrelevant.
    Bodyweight sets count, so unlike volume this does not require weight_lbs.
    """
    supa = get_supabase()
    result = (
        supa.table("lift_set_logs")
        .select("reps, exercise_name")
        .eq("user_id", user_id)
        .gte("recorded_at", since_iso)
        .not_.is_("reps", "null")
        .execute()
    )
    needles = [n.strip().lower() for n in (exercise_names or []) if n and n.strip()]
    total = 0.0
    for row in result.data or []:
        if not isinstance(row, dict):
            continue
        if needles:
            name = str(row.get("exercise_name") or "").strip().lower()
            if not any(needle in name or name in needle for needle in needles):
                continue
        reps = row.get("reps")
        if reps is None:
            continue
        total += float(reps)
    return total


def max_lift_weight_for_exercises(
    user_id: str, exercise_names: Optional[List[str]]
) -> Optional[float]:
    """Best logged weight across any of ``exercise_names``.

    Empty/None = best weight across ANY lift (for 'any exercise' PR challenges).
    Reuses the single-exercise helper for the scoped case.
    """
    names = [n.strip() for n in (exercise_names or []) if n and n.strip()]
    if not names:
        supa = get_supabase()
        result = (
            supa.table("lift_set_logs")
            .select("weight_lbs")
            .eq("user_id", user_id)
            .not_.is_("weight_lbs", "null")
            .order("weight_lbs", desc=True)
            .limit(1)
            .execute()
        )
        rows = list(result.data or [])
        if rows and rows[0].get("weight_lbs") is not None:
            return float(rows[0]["weight_lbs"])
        return None
    best: Optional[float] = None
    for name in names:
        value = max_lift_weight_for_exercise(user_id, name)
        if value is not None and (best is None or value > best):
            best = value
    return best


def create_challenge(payload: Dict[str, Any]) -> Dict[str, Any]:
    supa = get_supabase()
    result = supa.table("challenges").insert(payload).execute()
    if not result.data:
        raise RuntimeError("Supabase insert (challenges) returned no data")
    return result.data[0]


def get_challenge(challenge_id: str) -> Optional[Dict[str, Any]]:
    supa = get_supabase()
    result = (
        supa.table("challenges").select("*").eq("id", challenge_id).limit(1).execute()
    )
    rows = list(result.data or [])
    return rows[0] if rows else None


def update_challenge(challenge_id: str, patch: Dict[str, Any]) -> Dict[str, Any]:
    supa = get_supabase()
    result = (
        supa.table("challenges").update(patch).eq("id", challenge_id).execute()
    )
    rows = list(result.data or [])
    return rows[0] if rows else (get_challenge(challenge_id) or {})


def list_challenges_for_user(user_id: str) -> List[Dict[str, Any]]:
    """Every challenge the user participates in (any invite_status), newest first."""
    supa = get_supabase()
    membership = (
        supa.table("challenge_participants")
        .select("challenge_id")
        .eq("user_id", user_id)
        .execute()
    )
    ids = [str(r["challenge_id"]) for r in (membership.data or []) if r.get("challenge_id")]
    if not ids:
        return []
    result = (
        supa.table("challenges")
        .select("*")
        .in_("id", ids)
        .order("created_at", desc=True)
        .execute()
    )
    return list(result.data or [])


def add_challenge_participant(payload: Dict[str, Any]) -> Dict[str, Any]:
    supa = get_supabase()
    result = supa.table("challenge_participants").insert(payload).execute()
    if not result.data:
        raise RuntimeError("Supabase insert (challenge_participants) returned no data")
    return result.data[0]


def list_challenge_participants(challenge_id: str) -> List[Dict[str, Any]]:
    supa = get_supabase()
    result = (
        supa.table("challenge_participants")
        .select("*")
        .eq("challenge_id", challenge_id)
        .execute()
    )
    return list(result.data or [])


def get_challenge_participant(
    challenge_id: str, user_id: str
) -> Optional[Dict[str, Any]]:
    supa = get_supabase()
    result = (
        supa.table("challenge_participants")
        .select("*")
        .eq("challenge_id", challenge_id)
        .eq("user_id", user_id)
        .limit(1)
        .execute()
    )
    rows = list(result.data or [])
    return rows[0] if rows else None


def update_challenge_participant(
    participant_id: str, patch: Dict[str, Any]
) -> Optional[Dict[str, Any]]:
    supa = get_supabase()
    result = (
        supa.table("challenge_participants")
        .update(patch)
        .eq("id", participant_id)
        .execute()
    )
    rows = list(result.data or [])
    return rows[0] if rows else None


def count_challenges_hosted(user_id: str) -> int:
    """Challenges this user created — the freemium 'create/send' cap counter."""
    supa = get_supabase()
    result = (
        supa.table("challenges")
        .select("id", count="exact")
        .eq("host_id", user_id)
        .execute()
    )
    return int(result.count or 0)


def count_challenges_joined(user_id: str) -> int:
    """Private friend challenges this user accepted — the freemium 'join' cap.

    Open public challenges (scope='macro_public') are excluded on purpose: the
    cap bounds invite-based friend challenges, and metering the public discovery
    shelf would throttle the growth surface. See routers/challenges.py.
    """
    supa = get_supabase()
    joined = (
        supa.table("challenge_participants")
        .select("challenge_id")
        .eq("user_id", user_id)
        .eq("role", "member")
        .eq("invite_status", "accepted")
        .execute()
    )
    ids = [
        str(r["challenge_id"]) for r in (joined.data or []) if r.get("challenge_id")
    ]
    if not ids:
        return 0
    result = (
        supa.table("challenges")
        .select("id", count="exact")
        .in_("id", ids)
        .neq("scope", "macro_public")
        .execute()
    )
    return int(result.count or 0)


def create_verification_post(payload: Dict[str, Any]) -> Dict[str, Any]:
    supa = get_supabase()
    result = supa.table("challenge_verification_posts").insert(payload).execute()
    if not result.data:
        raise RuntimeError("Supabase insert (verification_posts) returned no data")
    return result.data[0]


def get_verification_post(post_id: str) -> Optional[Dict[str, Any]]:
    supa = get_supabase()
    result = (
        supa.table("challenge_verification_posts")
        .select("*")
        .eq("id", post_id)
        .limit(1)
        .execute()
    )
    rows = list(result.data or [])
    return rows[0] if rows else None


def list_verification_posts(challenge_id: str) -> List[Dict[str, Any]]:
    supa = get_supabase()
    result = (
        supa.table("challenge_verification_posts")
        .select("*")
        .eq("challenge_id", challenge_id)
        .order("created_at", desc=True)
        .execute()
    )
    return list(result.data or [])


def update_verification_post(post_id: str, patch: Dict[str, Any]) -> Dict[str, Any]:
    supa = get_supabase()
    result = (
        supa.table("challenge_verification_posts")
        .update(patch)
        .eq("id", post_id)
        .execute()
    )
    rows = list(result.data or [])
    return rows[0] if rows else (get_verification_post(post_id) or {})


def get_user_verification_vote(
    post_id: str, user_id: str
) -> Optional[Dict[str, Any]]:
    supa = get_supabase()
    result = (
        supa.table("challenge_verification_votes")
        .select("*")
        .eq("verification_post_id", post_id)
        .eq("voter_user_id", user_id)
        .limit(1)
        .execute()
    )
    rows = list(result.data or [])
    return rows[0] if rows else None


def create_verification_vote(payload: Dict[str, Any]) -> Dict[str, Any]:
    supa = get_supabase()
    result = supa.table("challenge_verification_votes").insert(payload).execute()
    if not result.data:
        raise RuntimeError("Supabase insert (verification_votes) returned no data")
    return result.data[0]


def create_challenge_message(payload: Dict[str, Any]) -> Dict[str, Any]:
    supa = get_supabase()
    result = supa.table("challenge_messages").insert(payload).execute()
    if not result.data:
        raise RuntimeError("Supabase insert (challenge_messages) returned no data")
    return result.data[0]


def list_challenge_messages(
    challenge_id: str, *, limit: int = 100
) -> List[Dict[str, Any]]:
    supa = get_supabase()
    result = (
        supa.table("challenge_messages")
        .select("*")
        .eq("challenge_id", challenge_id)
        .order("created_at", desc=True)
        .limit(limit)
        .execute()
    )
    return list(result.data or [])


def create_challenge_event(
    challenge_id: str,
    *,
    event_type: str,
    actor_user_id: Optional[str] = None,
    payload: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """Append an activity event. This is the seam the future social feed reads."""
    supa = get_supabase()
    row = {
        "challenge_id": challenge_id,
        "actor_user_id": actor_user_id,
        "event_type": event_type,
        "payload": payload or {},
    }
    result = supa.table("challenge_events").insert(row).execute()
    if not result.data:
        raise RuntimeError("Supabase insert (challenge_events) returned no data")
    return result.data[0]


def list_challenge_events(
    challenge_id: str, *, limit: int = 50
) -> List[Dict[str, Any]]:
    supa = get_supabase()
    result = (
        supa.table("challenge_events")
        .select("*")
        .eq("challenge_id", challenge_id)
        .order("created_at", desc=True)
        .limit(limit)
        .execute()
    )
    return list(result.data or [])


CHALLENGE_MEDIA_MAX_BYTES = 50 * 1024 * 1024  # 50 MB — proof clips are short.


def upload_challenge_media_bytes(
    profile_id: str,
    challenge_id: str,
    slug: str,
    data: bytes,
    *,
    content_type: str,
) -> str:
    """Upload one challenge proof asset (photo/video) and return its public URL.

    Reuses the public avatars bucket under challenges/proof/<challenge>/<user>/<slug>,
    mirroring the coaching check-in photo pattern.
    """
    if len(data) > CHALLENGE_MEDIA_MAX_BYTES:
        raise ValueError("Proof media must be under 50 MB.")
    bucket = _avatar_bucket()
    path = f"challenges/proof/{challenge_id}/{profile_id}/{slug}"
    upload_bytes_to_storage(
        path=path,
        content=data,
        content_type=content_type or "application/octet-stream",
        bucket=bucket,
        upsert=True,
    )
    return profile_avatar_public_url(bucket=bucket, object_path=path)


# ─── WHOOP integration ──────────────────────────────────────────────────────
# Connection tokens (encrypted) + synced recovery/sleep/cycle rows. See
# sql/169_whoop_integration.sql and app/services/whoop_*.py.

WHOOP_CONNECTION_SELECT_FIELDS = (
    "profile_id, whoop_user_id, access_token_enc, refresh_token_enc, "
    "token_expires_at, scopes, connected_at, updated_at, revoked_at"
)


def get_whoop_connection(profile_id: str) -> Optional[Dict[str, Any]]:
    supa = get_supabase()
    result = (
        supa.table("whoop_connections")
        .select(WHOOP_CONNECTION_SELECT_FIELDS)
        .eq("profile_id", profile_id)
        .limit(1)
        .execute()
    )
    rows = result.data or []
    return rows[0] if rows else None


def get_whoop_connection_by_whoop_user_id(whoop_user_id: int) -> Optional[Dict[str, Any]]:
    supa = get_supabase()
    result = (
        supa.table("whoop_connections")
        .select(WHOOP_CONNECTION_SELECT_FIELDS)
        .eq("whoop_user_id", whoop_user_id)
        .limit(1)
        .execute()
    )
    rows = result.data or []
    return rows[0] if rows else None


def upsert_whoop_connection(
    profile_id: str,
    *,
    whoop_user_id: Optional[int],
    access_token_enc: str,
    refresh_token_enc: Optional[str],
    token_expires_at: str,
    scopes: Optional[str],
) -> Dict[str, Any]:
    supa = get_supabase()
    payload = {
        "profile_id": profile_id,
        "whoop_user_id": whoop_user_id,
        "access_token_enc": access_token_enc,
        "refresh_token_enc": refresh_token_enc,
        "token_expires_at": token_expires_at,
        "scopes": scopes,
        "connected_at": _utc_now_iso(),
        "updated_at": _utc_now_iso(),
        "revoked_at": None,
    }
    result = (
        supa.table("whoop_connections")
        .upsert(payload, on_conflict="profile_id")
        .execute()
    )
    if not result.data:
        raise RuntimeError("Supabase upsert returned no data")
    return result.data[0]


def update_whoop_tokens(
    profile_id: str,
    *,
    access_token_enc: str,
    refresh_token_enc: Optional[str],
    token_expires_at: str,
) -> None:
    supa = get_supabase()
    patch = {
        "access_token_enc": access_token_enc,
        "refresh_token_enc": refresh_token_enc,
        "token_expires_at": token_expires_at,
    }
    supa.table("whoop_connections").update(patch).eq("profile_id", profile_id).execute()


def delete_whoop_connection(profile_id: str) -> None:
    supa = get_supabase()
    supa.table("whoop_connections").delete().eq("profile_id", profile_id).execute()


def delete_whoop_data(profile_id: str) -> None:
    """Remove all synced WHOOP records for a profile (used on disconnect)."""
    supa = get_supabase()
    for table in ("whoop_recovery", "whoop_sleep", "whoop_cycles"):
        supa.table(table).delete().eq("profile_id", profile_id).execute()


def upsert_whoop_recovery(profile_id: str, fields: Dict[str, Any]) -> None:
    supa = get_supabase()
    payload = {**fields, "profile_id": profile_id}
    supa.table("whoop_recovery").upsert(
        payload, on_conflict="profile_id,cycle_id"
    ).execute()


def upsert_whoop_sleep(profile_id: str, fields: Dict[str, Any]) -> None:
    supa = get_supabase()
    payload = {**fields, "profile_id": profile_id}
    supa.table("whoop_sleep").upsert(
        payload, on_conflict="profile_id,sleep_id"
    ).execute()


def upsert_whoop_cycle(profile_id: str, fields: Dict[str, Any]) -> None:
    supa = get_supabase()
    payload = {**fields, "profile_id": profile_id}
    supa.table("whoop_cycles").upsert(
        payload, on_conflict="profile_id,cycle_id"
    ).execute()


def delete_whoop_recovery(profile_id: str, cycle_id: int) -> None:
    supa = get_supabase()
    (
        supa.table("whoop_recovery")
        .delete()
        .eq("profile_id", profile_id)
        .eq("cycle_id", cycle_id)
        .execute()
    )


def delete_whoop_sleep(profile_id: str, sleep_id: str) -> None:
    supa = get_supabase()
    (
        supa.table("whoop_sleep")
        .delete()
        .eq("profile_id", profile_id)
        .eq("sleep_id", sleep_id)
        .execute()
    )


def delete_whoop_recovery_by_sleep_id(profile_id: str, sleep_id: str) -> None:
    """Delete a recovery row keyed by its sleep UUID (recovery.deleted webhook)."""
    supa = get_supabase()
    (
        supa.table("whoop_recovery")
        .delete()
        .eq("profile_id", profile_id)
        .eq("sleep_id", sleep_id)
        .execute()
    )


def get_latest_whoop_recovery(profile_id: str) -> Optional[Dict[str, Any]]:
    supa = get_supabase()
    result = (
        supa.table("whoop_recovery")
        .select(
            "cycle_id, recovery_score, resting_heart_rate, hrv_rmssd_milli, "
            "score_state, whoop_updated_at"
        )
        .eq("profile_id", profile_id)
        .order("cycle_id", desc=True)
        .limit(1)
        .execute()
    )
    rows = result.data or []
    return rows[0] if rows else None


def get_latest_whoop_sleep(profile_id: str) -> Optional[Dict[str, Any]]:
    supa = get_supabase()
    result = (
        supa.table("whoop_sleep")
        .select(
            "sleep_id, start_at, end_at, score_state, sleep_performance_pct, "
            "sleep_efficiency_pct, sleep_consistency_pct, respiratory_rate, "
            "total_in_bed_time_milli, total_rem_sleep_time_milli, "
            "total_slow_wave_sleep_time_milli, sleep_cycle_count, disturbance_count"
        )
        .eq("profile_id", profile_id)
        .eq("nap", False)
        .order("start_at", desc=True)
        .limit(1)
        .execute()
    )
    rows = result.data or []
    return rows[0] if rows else None


def get_latest_whoop_cycle(profile_id: str) -> Optional[Dict[str, Any]]:
    supa = get_supabase()
    result = (
        supa.table("whoop_cycles")
        .select(
            "cycle_id, start_at, end_at, score_state, strain, kilojoule, "
            "average_heart_rate, max_heart_rate"
        )
        .eq("profile_id", profile_id)
        .order("cycle_id", desc=True)
        .limit(1)
        .execute()
    )
    rows = result.data or []
    return rows[0] if rows else None
