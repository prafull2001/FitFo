"""Validation for check-in progress photos and short videos."""

from __future__ import annotations

from typing import Optional, Tuple

from app.services import coaching_chat_media

CHECKIN_VIDEO_MAX_DURATION_SEC = 10.0
CHECKIN_VIDEO_MAX_BYTES = 20 * 1024 * 1024


def validate_checkin_upload(
    data: bytes,
    *,
    content_type: Optional[str],
    filename: Optional[str] = None,
    duration_sec: Optional[float] = None,
) -> Tuple[str, str, bool]:
    """Return (content_type, filename, is_video). Raises ValueError on bad input."""
    media_type, safe_name, is_video = coaching_chat_media.validate_chat_media(
        data, content_type=content_type, filename=filename
    )
    if is_video:
        if duration_sec is None:
            raise ValueError("video_duration_required")
        try:
            duration = float(duration_sec)
        except (TypeError, ValueError) as exc:
            raise ValueError("invalid_video_duration") from exc
        if duration <= 0 or duration > CHECKIN_VIDEO_MAX_DURATION_SEC + 0.35:
            raise ValueError("video_too_long")
        if len(data) > CHECKIN_VIDEO_MAX_BYTES:
            raise ValueError("media_too_large")
    return media_type, safe_name, is_video
