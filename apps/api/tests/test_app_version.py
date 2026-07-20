"""Tests for minimum supported app version checks."""

import os
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

from app.main import app
from app.services import app_version


class AppVersionTests(unittest.TestCase):
    def tearDown(self) -> None:
        app_version.clear_app_store_version_cache()
        for key in (
            "MINIMUM_SUPPORTED_VERSION",
            "MINIMUM_SUPPORTED_VERSION_IOS",
            "MINIMUM_SUPPORTED_VERSION_ANDROID",
        ):
            os.environ.pop(key, None)

    def test_default_minimum(self) -> None:
        self.assertEqual(
            app_version.get_minimum_supported_version(),
            "3.0.8",
        )

    def test_android_default_ignores_global_ios_floor(self) -> None:
        os.environ["MINIMUM_SUPPORTED_VERSION"] = "3.0.9"
        self.assertEqual(
            app_version.get_minimum_supported_version("android"),
            "3.0.8",
        )
        self.assertEqual(
            app_version.get_minimum_supported_version("ios"),
            "3.0.9",
        )

    def test_android_explicit_override(self) -> None:
        os.environ["MINIMUM_SUPPORTED_VERSION"] = "3.0.9"
        os.environ["MINIMUM_SUPPORTED_VERSION_ANDROID"] = "3.0.9"
        self.assertEqual(
            app_version.get_minimum_supported_version("android"),
            "3.0.9",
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


class AppVersionEndpointTests(unittest.TestCase):
    def setUp(self) -> None:
        self.client = TestClient(app)

    def tearDown(self) -> None:
        app_version.clear_app_store_version_cache()
        for key in (
            "MINIMUM_SUPPORTED_VERSION",
            "MINIMUM_SUPPORTED_VERSION_IOS",
            "MINIMUM_SUPPORTED_VERSION_ANDROID",
        ):
            os.environ.pop(key, None)

    def test_android_keeps_lower_floor_when_ios_minimum_is_raised(self) -> None:
        os.environ["MINIMUM_SUPPORTED_VERSION"] = "3.0.9"
        resp = self.client.get(
            "/app/version",
            params={"app_version": "3.0.8", "platform": "android"},
        )
        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertEqual(body["minimum_supported_version"], "3.0.8")
        self.assertFalse(body["update_required"])

    def test_ios_uses_global_minimum(self) -> None:
        os.environ["MINIMUM_SUPPORTED_VERSION"] = "3.0.9"
        with patch.object(
            app_version, "get_latest_ios_app_store_version", return_value=None
        ):
            resp = self.client.get(
                "/app/version",
                params={"app_version": "3.0.8", "platform": "ios"},
            )
        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertEqual(body["minimum_supported_version"], "3.0.9")
        self.assertTrue(body["update_required"])

    def test_ios_requires_latest_published_app_store_version(self) -> None:
        with patch.object(
            app_version, "get_latest_ios_app_store_version", return_value="3.0.10"
        ):
            resp = self.client.get(
                "/app/version",
                params={"app_version": "3.0.9", "platform": "ios"},
            )
        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertEqual(body["minimum_supported_version"], "3.0.10")
        self.assertTrue(body["update_required"])

    def test_ios_store_version_never_lowers_configured_floor(self) -> None:
        os.environ["MINIMUM_SUPPORTED_VERSION_IOS"] = "3.1.0"
        with patch.object(
            app_version, "get_latest_ios_app_store_version", return_value="3.0.10"
        ):
            self.assertEqual(
                app_version.get_effective_minimum_supported_version("ios"),
                "3.1.0",
            )


if __name__ == "__main__":
    unittest.main()
