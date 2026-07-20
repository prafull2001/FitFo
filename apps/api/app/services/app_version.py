from __future__ import annotations

import os
import re

# Hard floor: clients below this cannot use the app (GET /app/version).
# iOS: override with MINIMUM_SUPPORTED_VERSION (or MINIMUM_SUPPORTED_VERSION_IOS)
# only AFTER that build is live on the App Store.
# Android: Play Store often lags iOS — use MINIMUM_SUPPORTED_VERSION_ANDROID when
# raising the floor; otherwise Android keeps DEFAULT_MINIMUM_SUPPORTED_VERSION_ANDROID
# so a global iOS bump does not brick Play Store users on the latest available build.
DEFAULT_MINIMUM_SUPPORTED_VERSION = "3.0.8"
DEFAULT_MINIMUM_SUPPORTED_VERSION_ANDROID = "3.0.8"
_VERSION_PATTERN = re.compile(r"^v?(?P<major>\d+)(?:\.(?P<minor>\d+))?(?:\.(?P<patch>\d+))?")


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
