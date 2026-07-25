import pytest

from app.services.coaching_checkin_media import (
    CHECKIN_VIDEO_MAX_DURATION_SEC,
    validate_checkin_upload,
)


def test_validate_photo_upload():
    ct, name, is_video = validate_checkin_upload(
        b"\xff\xd8\xff",
        content_type="image/jpeg",
        filename="front.jpg",
    )
    assert is_video is False
    assert "image" in ct
    assert name.endswith(".jpg")


def test_validate_video_requires_duration():
    with pytest.raises(ValueError, match="video_duration_required"):
        validate_checkin_upload(
            b"\x00\x00\x00\x18ftypmp42",
            content_type="video/mp4",
            filename="clip.mp4",
        )


def test_validate_video_rejects_too_long():
    with pytest.raises(ValueError, match="video_too_long"):
        validate_checkin_upload(
            b"\x00\x00\x00\x18ftypmp42",
            content_type="video/mp4",
            filename="clip.mp4",
            duration_sec=CHECKIN_VIDEO_MAX_DURATION_SEC + 1,
        )


def test_validate_video_accepts_within_limit():
    _, _, is_video = validate_checkin_upload(
        b"\x00\x00\x00\x18ftypmp42",
        content_type="video/mp4",
        filename="clip.mp4",
        duration_sec=8.5,
    )
    assert is_video is True
