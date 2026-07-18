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
            msg="PH is blocked for sms channel for all services",
        )
        message = twilio_verify.user_facing_error(exc)
        assert message is not None
        self.assertIn("Philippines", message)
        self.assertIn("Apple, Google, or email", message)
        self.assertIn("support@fitfo.app", message)

    def test_fraud_guard_detected_by_code(self) -> None:
        exc = _exc(code=60410, msg="Verification delivery attempt blocked")
        self.assertTrue(twilio_verify.is_fraud_guard_error(exc))

    def test_fraud_guard_user_message_not_accusatory(self) -> None:
        exc = _exc(
            code=60410,
            msg="blocked due to fraudulent activities",
        )
        message = twilio_verify.user_facing_error(exc)
        assert message is not None
        self.assertNotIn("fraudulent", message.lower())
        self.assertIn("isn't because of anything you did", message)
        self.assertIn("Apple, Google, or email", message)

    def test_non_geo_error_returns_support_message(self) -> None:
        exc = _exc(code=20404, msg="The requested resource was not found")
        self.assertFalse(twilio_verify.is_verify_geo_permission_error(exc))
        message = twilio_verify.user_facing_error(exc)
        assert message is not None
        self.assertIn("support@fitfo.app", message)


if __name__ == "__main__":
    unittest.main()
