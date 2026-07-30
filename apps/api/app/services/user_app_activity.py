"""Capture latest app version from authenticated client requests."""

from __future__ import annotations

import logging
import re
import threading
import time
from typing import Any, Dict, Optional

from app.services import app_version as app_version_service
from app.services import jwt_auth
from app.services.schema_migrations import is_missing_table_error
from app.services.supabase_db import get_supabase

logger = logging.getLogger(__name__)

HEADER_APP_VERSION = "x-app-version"
HEADER_APP_PLATFORM = "x-app-platform"

_VERSION_RE = re.compile(r"^v?\d{1,3}(?:\.\d{1,3}){0,3}(?:[-+][A-Za-z0-9._-]{0,20})?$")
_ALLOWED_PLATFORMS = frozenset({"ios", "android", "web", "unknown"})

# Avoid writing on every API call — bump at most every 15 minutes unless
# version/platform changed.
_TOUCH_INTERVAL_SEC = 15 * 60
_cache_lock = threading.Lock()
_last_touch: dict[str, tuple[str, str, float]] = {}


def normalize_app_version(raw: Optional[str]) -> Optional[str]:
    value = (raw or "").strip()
    if not value or len(value) > 40:
        return None
    if not _VERSION_RE.match(value):
        return None
    return value.lstrip("v")


def normalize_app_platform(raw: Optional[str]) -> Optional[str]:
    value = (raw or "").strip().lower()
    if not value:
        return None
    if value in _ALLOWED_PLATFORMS:
        return value
    if value in ("iphone", "ipad", "ios"):
        return "ios"
    if value in ("android",):
        return "android"
    return "unknown"


def _should_touch(user_id: str, version: str, platform: str) -> bool:
    now = time.monotonic()
    with _cache_lock:
        prev = _last_touch.get(user_id)
        if prev is None:
            _last_touch[user_id] = (version, platform, now)
            return True
        prev_version, prev_platform, prev_at = prev
        if prev_version != version or prev_platform != platform:
            _last_touch[user_id] = (version, platform, now)
            return True
        if now - prev_at < _TOUCH_INTERVAL_SEC:
            return False
        _last_touch[user_id] = (version, platform, now)
        return True


def upsert_user_app_activity(
    *,
    user_id: str,
    app_version: str,
    platform: Optional[str] = None,
) -> None:
    uid = (user_id or "").strip()
    version = normalize_app_version(app_version)
    if not uid or not version:
        return
    plat = normalize_app_platform(platform) or "unknown"
    if not _should_touch(uid, version, plat):
        return

    now_iso = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    payload = {
        "user_id": uid,
        "app_version": version,
        "platform": plat,
        "last_seen_at": now_iso,
        "updated_at": now_iso,
    }
    try:
        get_supabase().table("user_app_activity").upsert(
            payload, on_conflict="user_id"
        ).execute()
    except Exception:
        logger.debug("user_app_activity upsert failed", exc_info=True)

    _touch_daily_activity(uid, now_iso)


def _touch_daily_activity(uid: str, now_iso: str) -> None:
    """Record one row/day in user_daily_activity for DAU/MAU.

    Gated by the same ~15-minute throttle as the snapshot upsert above (this
    is only reached when `_should_touch` already said yes) so this never adds
    a second write on every request. UTC calendar date is used for bucketing
    — timezone-correct (per-user-local-day) DAU is a refinement for later;
    the DAU/MAU *ratio* is what matters for growth tracking, and that ratio
    is stable under a single consistent bucketing choice.

    first_seen_at is deliberately omitted from the payload: the column
    default (now()) sets it on insert, and because it is absent from the
    upsert body, PostgREST's ON CONFLICT DO UPDATE leaves it untouched on
    later throttled writes the same day.
    """
    activity_date = time.strftime("%Y-%m-%d", time.gmtime())
    daily_payload = {
        "user_id": uid,
        "activity_date": activity_date,
        "last_seen_at": now_iso,
    }
    try:
        get_supabase().table("user_daily_activity").upsert(
            daily_payload, on_conflict="user_id,activity_date"
        ).execute()
    except Exception as exc:
        # Migration 212 may not be applied yet — stay silent, not a 500.
        if not is_missing_table_error(exc, "user_daily_activity"):
            logger.debug("user_daily_activity upsert failed", exc_info=True)


def maybe_record_from_headers(
    *,
    app_version: Optional[str],
    platform: Optional[str],
    authorization: Optional[str],
) -> None:
    """Best-effort: decode Bearer JWT and upsert latest app version."""
    version = normalize_app_version(app_version)
    if not version:
        return

    auth = (authorization or "").strip()
    if not auth.lower().startswith("bearer "):
        return
    token = auth.split(" ", 1)[1].strip()
    if not token:
        return

    try:
        payload = jwt_auth.decode_access_token(token)
    except Exception:
        return

    user_id = str(payload.get("sub") or "").strip()
    if not user_id:
        return

    upsert_user_app_activity(
        user_id=user_id,
        app_version=version,
        platform=normalize_app_platform(platform),
    )


def maybe_record_from_request(request: Any) -> None:
    """Compatibility wrapper — prefer copying headers before background work."""
    try:
        headers = request.headers
    except Exception:
        return
    maybe_record_from_headers(
        app_version=headers.get(HEADER_APP_VERSION),
        platform=headers.get(HEADER_APP_PLATFORM),
        authorization=headers.get("authorization") or headers.get("Authorization"),
    )


def fetch_activity_by_user_ids(user_ids: list[str]) -> dict[str, dict[str, Any]]:
    ids = [str(uid).strip() for uid in user_ids if str(uid).strip()]
    if not ids:
        return {}
    out: dict[str, dict[str, Any]] = {}
    try:
        supa = get_supabase()
        for i in range(0, len(ids), 200):
            chunk = ids[i : i + 200]
            rows = (
                supa.table("user_app_activity")
                .select("user_id, app_version, platform, last_seen_at")
                .in_("user_id", chunk)
                .execute()
                .data
                or []
            )
            for row in rows:
                uid = str(row.get("user_id") or "")
                if uid:
                    out[uid] = row
    except Exception:
        logger.debug("user_app_activity fetch failed", exc_info=True)
    return out


def get_app_version_adoption(days: int = 30) -> Dict[str, Any]:
    """Newest-version adoption among users seen in the last `days` days."""
    window = max(1, min(int(days or 30), 365))
    empty = {
        "available": False,
        "days": window,
        "total_active_users": 0,
        "newest_version": None,
        "newest_version_users": 0,
        "newest_version_adoption": None,
        "versions": [],
        "source": "supabase",
    }
    try:
        result = (
            get_supabase()
            .rpc("admin_app_version_breakdown", {"p_days": window})
            .execute()
        )
    except Exception as exc:
        logger.warning("admin_app_version_breakdown RPC failed: %s", exc)
        return empty

    rows = result.data if isinstance(result.data, list) else []
    versions: list[dict[str, Any]] = []
    totals_by_version: dict[str, int] = {}
    for row in rows:
        if not isinstance(row, dict):
            continue
        ver = normalize_app_version(str(row.get("app_version") or ""))
        if not ver:
            continue
        users = int(row.get("users") or 0)
        plat = normalize_app_platform(str(row.get("platform") or "")) or "unknown"
        versions.append(
            {
                "app_version": ver,
                "platform": plat,
                "users": users,
            }
        )
        totals_by_version[ver] = totals_by_version.get(ver, 0) + users

    if not totals_by_version:
        return {**empty, "available": True}

    newest = max(totals_by_version.keys(), key=app_version_service.parse_version)
    newest_users = totals_by_version[newest]
    total_active = sum(totals_by_version.values())
    adoption = round((newest_users / total_active) * 100, 1) if total_active else None

    # Users desc, then newest semver first within the same count.
    versions.sort(
        key=lambda item: (
            -int(item["users"]),
            tuple(
                -part
                for part in app_version_service.parse_version(
                    str(item["app_version"])
                )
            ),
        )
    )

    return {
        "available": True,
        "days": window,
        "total_active_users": total_active,
        "newest_version": newest,
        "newest_version_users": newest_users,
        "newest_version_adoption": adoption,
        "versions": versions[:40],
        "source": "supabase",
    }
