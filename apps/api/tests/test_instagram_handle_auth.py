import unittest

from fastapi import HTTPException

from app.routers.auth import _clean_instagram_handle


class InstagramHandleAuthTests(unittest.TestCase):
    def test_clean_instagram_handle_strips_at_and_whitespace(self) -> None:
        self.assertEqual(_clean_instagram_handle("  @FitFo.App  "), "fitfo.app")

    def test_clean_instagram_handle_rejects_too_long(self) -> None:
        with self.assertRaises(HTTPException) as raised:
            _clean_instagram_handle("a" * 31)

        self.assertEqual(raised.exception.status_code, 400)

    def test_clean_instagram_handle_rejects_invalid_characters(self) -> None:
        with self.assertRaises(HTTPException):
            _clean_instagram_handle("fitfo king")

    def test_clean_instagram_handle_allows_underscore_edges(self) -> None:
        for value in ("_fitfo", "fitfo_", "_max.morgan_"):
            with self.subTest(value=value):
                self.assertEqual(_clean_instagram_handle(value), value)

    def test_clean_instagram_handle_rejects_edge_periods(self) -> None:
        for value in (".fitfo", "fitfo."):
            with self.subTest(value=value):
                with self.assertRaises(HTTPException):
                    _clean_instagram_handle(value)


if __name__ == "__main__":
    unittest.main()
