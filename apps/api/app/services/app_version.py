from __future__ import annotations

import os
import re

# Hard floor: clients below this cannot use the app (GET /app/version).
# Override in prod with MINIMUM_SUPPORTED_VERSION only AFTER that build is live
# on both App Store and Google Play (Android often lags iOS).
DEFAULT_MINIMUM_SUPPORTED_VERSION = "3.0.8"
_VERSION_PATTERN = re.compile(r"^v?(?P<major>\d+)(?:\.(?P<minor>\d+))?(?:\.(?P<patch>\d+))?")


def get_minimum_supported_version() -> str:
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
