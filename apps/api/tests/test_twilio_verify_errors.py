import unittest
from unittest.mock import MagicMock

from app.services import twilio_verify


def _exc(*, code=None, msg=""):
    exc = MagicMock()
    exc.code = code
    exc.msg = msg
    return exc


class TwilioVerifyErrorTests(unittest.TestCase):
    def test_geo_permission_detected_by_code(self) -> None:
        exc = _exc(code=60605, msg="Unable to create record")
        self.assertTrue(twilio_verify.is_verify_geo_permission_error(exc))

    def test_geo_permission_detected_by_message(self) -> None:
        exc = _exc(
            msg=(
                "The destination phone number has been blocked by Verify "
                "Geo-Permissions. ID is blocked for sms channel for all services"
            ),
        )
        self.assertTrue(twilio_verify.is_verify_geo_permission_error(exc))

    def test_blocked_country_extracted(self) -> None:
        exc = _exc(
            code=60605,
            msg="ID is blocked for sms channel for all services",
        )
        self.assertEqual(twilio_verify.blocked_country_from_verify_error(exc), "ID")

    def test_user_facing_error_includes_country_and_alternatives(self) -> None:
        exc = _exc(
            code=60605,
            msg="ID is blocked for sms channel for all services",
        )
        message = twilio_verify.user_facing_error(exc)
        assert message is not None
        self.assertIn("ID", message)
        self.assertIn("Apple or Google", message)
        self.assertIn("support@fitfo.app", message)

    def test_non_geo_error_returns_none(self) -> None:
        exc = _exc(code=20404, msg="The requested resource was not found")
        self.assertFalse(twilio_verify.is_verify_geo_permission_error(exc))
        self.assertIsNone(twilio_verify.user_facing_error(exc))


if __name__ == "__main__":
    unittest.main()
