from __future__ import annotations

import os
import re
import threading
import time

import httpx

# Hard floor: clients below this cannot use the app (GET /app/version).
# iOS: override with MINIMUM_SUPPORTED_VERSION (or MINIMUM_SUPPORTED_VERSION_IOS)
# only AFTER that build is live on the App Store.
# Android: Play Store often lags iOS — use MINIMUM_SUPPORTED_VERSION_ANDROID when
# raising the floor; otherwise Android keeps DEFAULT_MINIMUM_SUPPORTED_VERSION_ANDROID
# so a global iOS bump does not brick Play Store users on the latest available build.
DEFAULT_MINIMUM_SUPPORTED_VERSION = "3.0.8"
DEFAULT_MINIMUM_SUPPORTED_VERSION_ANDROID = "3.0.8"
_VERSION_PATTERN = re.compile(r"^v?(?P<major>\d+)(?:\.(?P<minor>\d+))?(?:\.(?P<patch>\d+))?")
_APP_STORE_ID = "6762418380"
_APP_STORE_LOOKUP_URL = "https://itunes.apple.com/lookup"
_APP_STORE_CACHE_TTL_SEC = 300.0
_app_store_cache_lock = threading.Lock()
_app_store_cached_version: str | None = None
_app_store_checked_at = 0.0


def get_minimum_supported_version(platform: str | None = None) -> str:
    normalized = (platform or "").strip().lower()
    if normalized == "android":
        android = (os.environ.get("MINIMUM_SUPPORTED_VERSION_ANDROID") or "").strip()
        if android:
            return android
        return DEFAULT_MINIMUM_SUPPORTED_VERSION_ANDROID
    if normalized == "ios":
        ios = (os.environ.get("MINIMUM_SUPPORTED_VERSION_IOS") or "").strip()
        if ios:
            return ios
    raw = (os.environ.get("MINIMUM_SUPPORTED_VERSION") or "").strip()
    return raw or DEFAULT_MINIMUM_SUPPORTED_VERSION


def parse_version(version: str) -> tuple[int, int, int]:
    cleaned = (version or "").strip()
    match = _VERSION_PATTERN.match(cleaned)
    if not match:
        return (0, 0, 0)
    major = int(match.group("major"))
    minor = int(match.group("minor") or 0)
    patch = int(match.group("patch") or 0)
    return (major, minor, patch)


def is_version_below(current: str, minimum: str) -> bool:
    return parse_version(current) < parse_version(minimum)


def _stricter_version(left: str, right: str) -> str:
    return right if is_version_below(left, right) else left


def get_latest_ios_app_store_version() -> str | None:
    """Latest iOS version published by Apple, cached to avoid lookup fan-out.

    A stale successful value remains usable if Apple's lookup endpoint is
    temporarily unavailable. With no successful lookup, callers fall back to
    the configured minimum rather than locking every user out.
    """
    global _app_store_cached_version, _app_store_checked_at

    now = time.monotonic()
    with _app_store_cache_lock:
        if (
            _app_store_cached_version
            and now - _app_store_checked_at < _APP_STORE_CACHE_TTL_SEC
        ):
            return _app_store_cached_version
        try:
            response = httpx.get(
                _APP_STORE_LOOKUP_URL,
                params={
                    "id": os.environ.get("IOS_APP_STORE_ID", _APP_STORE_ID),
                    "country": "us",
                },
                timeout=3.0,
            )
            response.raise_for_status()
            payload = response.json()
            results = payload.get("results") if isinstance(payload, dict) else None
            version = (
                str(results[0].get("version") or "").strip()
                if isinstance(results, list) and results and isinstance(results[0], dict)
                else ""
            )
            if version and parse_version(version) != (0, 0, 0):
                _app_store_cached_version = version
        except Exception:
            pass
        _app_store_checked_at = now
        return _app_store_cached_version


def get_effective_minimum_supported_version(platform: str | None = None) -> str:
    """Configured floor, raised to Apple's latest published iOS version."""
    configured = get_minimum_supported_version(platform)
    if (platform or "").strip().lower() != "ios":
        return configured
    latest = get_latest_ios_app_store_version()
    return _stricter_version(configured, latest) if latest else configured


def clear_app_store_version_cache() -> None:
    """Test/operations hook for forcing a fresh Apple lookup."""
    global _app_store_cached_version, _app_store_checked_at
    with _app_store_cache_lock:
        _app_store_cached_version = None
        _app_store_checked_at = 0.0
