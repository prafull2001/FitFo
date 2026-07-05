import unittest
import unittest.mock

from app.services import vc_outreach as vo

_LOGO_URL = vo._LOGO_URL


class VcOutreachTests(unittest.TestCase):
    def test_sanitize_email_fixes_doubled_local(self):
        self.assertEqual(
            vo._sanitize_email("danielledanielle@1517fund.com"),
            "danielle@1517fund.com",
        )

    def test_build_subject_is_meeting_focused(self):
        subject = vo.build_subject(vo.OutreachMetrics(arr_usd=100_000))
        self.assertIn("$100K", subject)
        self.assertIn("0 CAC", subject)
        self.assertIn("20 min", subject)

    def test_email_html_has_no_schedule_button(self):
        html = vo.build_investor_email_html(
            first_name="Alex",
            fund_name="Accel",
            metrics=vo.OutreachMetrics(),
        )
        self.assertNotIn("Schedule 20 minutes", html)
        self.assertNotIn("Schedule here", html)
        self.assertIn("Just reply to this email", html)
        self.assertIn(_LOGO_URL, html)

    def test_email_text_matches_meeting_copy(self):
        text = vo.build_investor_email_text(
            first_name="Alex",
            fund_name="Accel",
            metrics=vo.OutreachMetrics(),
        )
        self.assertIn("Hey Alex,", text)
        self.assertIn("cofounder/CTO of FitFo", text)
        self.assertIn("$0 CAC", text)
        self.assertIn("$0 marketing spend", text)
        self.assertIn("We did it in 6 weeks", text)
        self.assertIn("opening a raise", text)
        self.assertNotIn("pre-seed", text.lower())
        self.assertNotIn("Schedule here", text)
        self.assertIn("Just reply to this email", text)
        self.assertIn("I thought Accel could be a strong fit", text)
        self.assertIn("20-minute call this week", text)

    def test_subject_has_no_em_dash_or_preseed(self):
        subject = vo.build_subject(vo.OutreachMetrics())
        self.assertNotIn("\u2014", subject)
        self.assertNotIn("pre-seed", subject.lower())
        self.assertIn("FitFo:", subject)

    def test_send_outreach_email_uses_arjun_from_and_nirv_cc(self):
        with unittest.mock.patch("app.services.vc_outreach.email_send.send_email") as send:
            vo._send_outreach_email(
                to="investor@example.com",
                subject="FitFo intro",
                html="<p>Hi</p>",
                text="Hi",
                reply_to="arjun@fitfo.app",
            )
        send.assert_called_once_with(
            to="investor@example.com",
            subject="FitFo intro",
            html="<p>Hi</p>",
            text="Hi",
            from_email="Arjun Kulkarni <arjun@fitfo.app>",
            reply_to="arjun@fitfo.app",
            cc="nirv@fitfo.app",
        )

    def test_load_contacts_from_json(self):
        contacts = vo.load_contacts()
        self.assertGreater(len(contacts), 100)
        self.assertTrue(all("@" in c["email"] for c in contacts))
        alex = next(c for c in contacts if c["email"] == "alex.zubillaga@wmg.com")
        self.assertEqual(alex["first_name"], "Alex")


if __name__ == "__main__":
    unittest.main()
