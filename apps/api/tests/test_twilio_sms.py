import os
import unittest
from unittest.mock import patch

from app.services import twilio_sms
from app.services.twilio_verify import TwilioNotConfiguredError


class TwilioSmsKillSwitchTests(unittest.TestCase):
    def test_sms_configured_false_when_disabled(self) -> None:
        with patch.dict(
            os.environ,
            {
                "TWILIO_SMS_ENABLED": "0",
                "TWILIO_ACCOUNT_SID": "ACxxxxxxxx",
                "TWILIO_AUTH_TOKEN": "token",
                "TWILIO_MESSAGING_SERVICE_SID": "MGxxxxxxxx",
            },
            clear=False,
        ):
            self.assertFalse(twilio_sms.sms_configured())

    def test_sms_configured_false_when_enabled_flag_missing(self) -> None:
        env = {
            "TWILIO_ACCOUNT_SID": "ACxxxxxxxx",
            "TWILIO_AUTH_TOKEN": "token",
            "TWILIO_MESSAGING_SERVICE_SID": "MGxxxxxxxx",
        }
        with patch.dict(os.environ, env, clear=False):
            os.environ.pop("TWILIO_SMS_ENABLED", None)
            self.assertFalse(twilio_sms.sms_configured())

    def test_send_sms_raises_when_disabled(self) -> None:
        with patch.dict(os.environ, {"TWILIO_SMS_ENABLED": ""}, clear=False):
            with self.assertRaises(TwilioNotConfiguredError) as ctx:
                twilio_sms.send_sms(to="+15551234567", body="hi")
            self.assertIn("disabled", str(ctx.exception).lower())


if __name__ == "__main__":
    unittest.main()
