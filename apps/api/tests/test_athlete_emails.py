"""Athlete signup confirmation emails."""

import unittest
from unittest.mock import patch

from app.services import athlete_emails


class SignupConfirmationTests(unittest.TestCase):
    def test_skips_without_email(self) -> None:
        with patch("app.services.email_send.send_email") as send:
            sent = athlete_emails.send_signup_confirmation(to_email=None)
        self.assertFalse(sent)
        send.assert_not_called()

    def test_skips_placeholder_email(self) -> None:
        with patch("app.services.email_send.send_email") as send:
            sent = athlete_emails.send_signup_confirmation(to_email="x@app.fitfo")
        self.assertFalse(sent)
        send.assert_not_called()

    @patch("app.services.email_send.email_configured", return_value=True)
    def test_sends_welcome_email(self, _configured) -> None:
        with patch("app.services.email_send.send_email") as send:
            sent = athlete_emails.send_signup_confirmation(
                to_email="Alex@Example.com",
                full_name="Alex Rivera",
                username="alexfit",
            )
        self.assertTrue(sent)
        send.assert_called_once()
        kwargs = send.call_args.kwargs
        self.assertEqual(kwargs["to"], "alex@example.com")
        self.assertEqual(kwargs["subject"], "Welcome to FitFo — your account is ready")
        self.assertIn("Alex", kwargs["html"])
        self.assertIn("@alexfit", kwargs["html"])
        self.assertIn("Open FitFo", kwargs["text"] or "")


if __name__ == "__main__":
    unittest.main()
