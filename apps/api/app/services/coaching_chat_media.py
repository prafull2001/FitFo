"""Validation helpers for coaching chat media uploads."""

from __future__ import annotations

from typing import Optional, Tuple

CHAT_MEDIA_MAX_IMAGE_BYTES = 10 * 1024 * 1024
CHAT_MEDIA_MAX_VIDEO_BYTES = 50 * 1024 * 1024

_ALLOWED_IMAGE_TYPES = frozenset(
    {"image/jpeg", "image/jpg", "image/png", "image/webp", "image/heic", "image/heif"}
)
_ALLOWED_VIDEO_TYPES = frozenset(
    {"video/mp4", "video/quicktime", "video/mov", "video/x-m4v"}
)
_ALLOWED_CHAT_MEDIA_TYPES = _ALLOWED_IMAGE_TYPES | _ALLOWED_VIDEO_TYPES


def normalize_chat_media_content_type(content_type: Optional[str]) -> str:
    clean = (content_type or "").split(";", 1)[0].strip().lower()
    if clean == "image/jpg":
        return "image/jpeg"
    if clean == "video/mov":
        return "video/quicktime"
    return clean


def validate_chat_media(
    data: bytes, *, content_type: Optional[str], filename: Optional[str] = None
) -> Tuple[str, str, bool]:
    """Return normalized content type, filename, and whether the asset is a video."""
    if not data:
        raise ValueError("empty_media")

    normalized = normalize_chat_media_content_type(content_type)
    if not normalized and filename:
        lower = filename.lower()
        if lower.endswith(".png"):
            normalized = "image/png"
        elif lower.endswith(".webp"):
            normalized = "image/webp"
        elif lower.endswith((".jpg", ".jpeg")):
            normalized = "image/jpeg"
        elif lower.endswith(".heic"):
            normalized = "image/heic"
        elif lower.endswith((".mp4", ".m4v")):
            normalized = "video/mp4"
        elif lower.endswith(".mov"):
            normalized = "video/quicktime"

    if normalized not in _ALLOWED_CHAT_MEDIA_TYPES:
        raise ValueError("unsupported_media_type")

    is_video = normalized in _ALLOWED_VIDEO_TYPES
    max_bytes = CHAT_MEDIA_MAX_VIDEO_BYTES if is_video else CHAT_MEDIA_MAX_IMAGE_BYTES
    if len(data) > max_bytes:
        raise ValueError("media_too_large")

    safe_name = (filename or "").strip()
    if not safe_name:
        safe_name = "video.mp4" if is_video else "photo.jpg"
    return normalized, safe_name, is_video
