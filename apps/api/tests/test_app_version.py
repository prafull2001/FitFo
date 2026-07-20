"""Tests for minimum supported app version checks."""

import os
import unittest

from app.services import app_version


class AppVersionTests(unittest.TestCase):
    def tearDown(self) -> None:
        os.environ.pop("MINIMUM_SUPPORTED_VERSION", None)

    def test_default_minimum(self) -> None:
        self.assertEqual(
            app_version.get_minimum_supported_version(),
            "3.0.8",
        )

    def test_older_clients_require_update(self) -> None:
        self.assertTrue(app_version.is_version_below("1.1.3", "3.0.8"))
        self.assertTrue(app_version.is_version_below("2.0.0", "3.0.8"))
        self.assertTrue(app_version.is_version_below("3.0.7", "3.0.8"))
        self.assertFalse(app_version.is_version_below("3.0.8", "3.0.8"))
        self.assertFalse(app_version.is_version_below("3.0.9", "3.0.8"))
        self.assertFalse(app_version.is_version_below("3.1.0", "3.0.8"))

    def test_env_override(self) -> None:
        os.environ["MINIMUM_SUPPORTED_VERSION"] = "3.1.0"
        self.assertEqual(
            app_version.get_minimum_supported_version(),
            "3.1.0",
        )

    def test_is_version_below(self) -> None:
        self.assertTrue(app_version.is_version_below("1.1.9", "1.2.0"))
        self.assertTrue(app_version.is_version_below("1.0.6", "1.2.0"))
        self.assertFalse(app_version.is_version_below("1.2.0", "1.2.0"))
        self.assertFalse(app_version.is_version_below("1.2.1", "1.2.0"))
        self.assertFalse(app_version.is_version_below("2.0.0", "1.2.0"))

    def test_parse_version_with_v_prefix(self) -> None:
        self.assertEqual(app_version.parse_version("v1.2.3"), (1, 2, 3))
        self.assertEqual(app_version.parse_version("1.2"), (1, 2, 0))


if __name__ == "__main__":
    unittest.main()
