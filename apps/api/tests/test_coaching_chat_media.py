from __future__ import annotations

import unittest

from app.services import coaching_chat_media


class CoachingChatMediaTests(unittest.TestCase):
    def test_accepts_jpeg_photo(self):
        content_type, filename, is_video = coaching_chat_media.validate_chat_media(
            b"abc",
            content_type="image/jpeg",
            filename="progress.jpg",
        )
        self.assertEqual(content_type, "image/jpeg")
        self.assertEqual(filename, "progress.jpg")
        self.assertFalse(is_video)

    def test_accepts_mp4_video(self):
        _, _, is_video = coaching_chat_media.validate_chat_media(
            b"abc",
            content_type="video/mp4",
            filename="form.mp4",
        )
        self.assertTrue(is_video)

    def test_rejects_unknown_type(self):
        with self.assertRaises(ValueError):
            coaching_chat_media.validate_chat_media(
                b"abc",
                content_type="application/pdf",
                filename="notes.pdf",
            )

    def test_rejects_oversized_image(self):
        with self.assertRaises(ValueError):
            coaching_chat_media.validate_chat_media(
                b"x" * (coaching_chat_media.CHAT_MEDIA_MAX_IMAGE_BYTES + 1),
                content_type="image/jpeg",
            )


if __name__ == "__main__":
    unittest.main()
