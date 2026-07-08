"""Tests for server-side Fitfo Pro bypass allowlist (env-driven only)."""

import os
import unittest
from unittest.mock import patch

from app.services import fitfo_pro_access
from tests.coaching_fakes import FakeSupabase


class FitfoProBypassTests(unittest.TestCase):
    def tearDown(self) -> None:
        for key in (
            "FITFO_PRO_BYPASS_USER_IDS",
            "FITFO_PRO_BYPASS_EMAILS",
            "FITFO_PRO_BYPASS_PHONES",
        ):
            os.environ.pop(key, None)

    def test_no_env_no_bypass(self) -> None:
        profile = {
            "id": "any-uuid",
            "email": "support@fitfo.app",
            "phone": "+19146597022",
        }
        self.assertFalse(fitfo_pro_access.profile_has_fitfo_pro_bypass(profile))

    def test_env_user_id(self) -> None:
        os.environ["FITFO_PRO_BYPASS_USER_IDS"] = "abc, def"
        profile = {"id": "def", "email": None, "phone": None}
        self.assertTrue(fitfo_pro_access.profile_has_fitfo_pro_bypass(profile))

    def test_env_email_case_insensitive(self) -> None:
        os.environ["FITFO_PRO_BYPASS_EMAILS"] = "Person@Example.com"
        profile = {"id": "x", "email": "person@example.com", "phone": None}
        self.assertTrue(fitfo_pro_access.profile_has_fitfo_pro_bypass(profile))

    def test_env_phone_normalized(self) -> None:
        os.environ["FITFO_PRO_BYPASS_PHONES"] = "(555) 000-1111"
        profile = {"id": "x", "email": None, "phone": "+15550001111"}
        self.assertTrue(fitfo_pro_access.profile_has_fitfo_pro_bypass(profile))

    def test_env_multiple_emails_newline_and_semicolon(self) -> None:
        os.environ["FITFO_PRO_BYPASS_EMAILS"] = "a@b.com\nc@d.com;e@f.com"
        for email in ("a@b.com", "c@d.com", "e@f.com"):
            profile = {"id": "x", "email": email, "phone": None}
            self.assertTrue(
                fitfo_pro_access.profile_has_fitfo_pro_bypass(profile),
                email,
            )

    def test_no_match(self) -> None:
        os.environ["FITFO_PRO_BYPASS_EMAILS"] = "allowed@x.com"
        profile = {"id": "other", "email": "a@b.com", "phone": "+1999"}
        self.assertFalse(fitfo_pro_access.profile_has_fitfo_pro_bypass(profile))

    def test_embed_adds_flag(self) -> None:
        os.environ["FITFO_PRO_BYPASS_EMAILS"] = "u@x.com"
        profile = {"id": "u", "email": "u@x.com"}
        out = fitfo_pro_access.embed_fitfo_pro_bypass(profile)
        self.assertTrue(out["fitfo_pro_bypass"])
        self.assertTrue(out["has_fitfo_pro_access"])
        self.assertNotIn("fitfo_pro_bypass", profile)

    def test_embed_adds_false_when_not_listed(self) -> None:
        profile = {"id": "u", "email": "u@x.com"}
        out = fitfo_pro_access.embed_fitfo_pro_bypass(profile)
        self.assertFalse(out["fitfo_pro_bypass"])
        self.assertFalse(out["has_fitfo_pro_access"])

    def test_active_subscription_grants_access_not_bypass(self) -> None:
        profile = {"id": "subscriber-1", "email": "sub@x.com"}
        with patch(
            "app.services.fitfo_pro_access.subscription_state.user_has_active_pro",
            return_value=True,
        ):
            self.assertFalse(fitfo_pro_access.profile_has_fitfo_pro_bypass(profile))
            self.assertTrue(fitfo_pro_access.profile_has_fitfo_pro_access(profile))
            out = fitfo_pro_access.embed_fitfo_pro_bypass(profile)
            self.assertFalse(out["fitfo_pro_bypass"])
            self.assertTrue(out["has_fitfo_pro_access"])

    def test_active_creator_code_trial_grants_bypass(self) -> None:
        profile = {
            "id": "u",
            "creator_code_trial_expires_at": "2999-01-01T00:00:00Z",
        }
        self.assertTrue(fitfo_pro_access.profile_has_fitfo_pro_bypass(profile))

    def test_expired_creator_code_trial_does_not_grant_bypass(self) -> None:
        profile = {
            "id": "u",
            "creator_code_trial_expires_at": "2020-01-01T00:00:00Z",
        }
        self.assertFalse(fitfo_pro_access.profile_has_fitfo_pro_bypass(profile))

    def test_active_coaching_entitlement_grants_bypass(self) -> None:
        db = FakeSupabase(
            {
                "coaching_entitlements": [
                    {
                        "id": "ent-1",
                        "profile_id": "client-1",
                        "access_active": True,
                    }
                ]
            }
        )
        with patch(
            "app.services.coaching_db.get_coaching_supabase", return_value=db
        ):
            profile = {"id": "client-1", "email": None, "phone": None}
            self.assertTrue(
                fitfo_pro_access.profile_has_active_coaching_entitlement(profile)
            )
            self.assertTrue(
                fitfo_pro_access.profile_has_fitfo_pro_bypass(profile)
            )
            self.assertTrue(
                fitfo_pro_access.embed_fitfo_pro_bypass(profile)["fitfo_pro_bypass"]
            )

    def test_inactive_coaching_entitlement_does_not_grant_bypass(self) -> None:
        db = FakeSupabase(
            {
                "coaching_entitlements": [
                    {
                        "id": "ent-1",
                        "profile_id": "client-1",
                        "access_active": False,
                    }
                ]
            }
        )
        with patch(
            "app.services.coaching_db.get_coaching_supabase", return_value=db
        ):
            profile = {"id": "client-1", "email": None, "phone": None}
            self.assertFalse(
                fitfo_pro_access.profile_has_active_coaching_entitlement(profile)
            )
            self.assertFalse(
                fitfo_pro_access.profile_has_fitfo_pro_bypass(profile)
            )

    def test_cancelled_member_keeps_pro_until_period_end(self) -> None:
        # Cancelled (access_active off) but the paid period hasn't ended yet:
        # Pro stays on through the month they already paid for.
        db = FakeSupabase(
            {
                "coaching_entitlements": [
                    {
                        "id": "ent-1",
                        "profile_id": "client-1",
                        "access_active": False,
                        "status": "cancelled",
                        "cancel_at_period_end": True,
                        "current_period_end": "2999-01-01T00:00:00Z",
                    }
                ]
            }
        )
        with patch(
            "app.services.coaching_db.get_coaching_supabase", return_value=db
        ):
            profile = {"id": "client-1", "email": None, "phone": None}
            self.assertTrue(
                fitfo_pro_access.profile_has_active_coaching_entitlement(profile)
            )
            self.assertTrue(
                fitfo_pro_access.profile_has_fitfo_pro_bypass(profile)
            )

    def test_cancelled_member_loses_pro_after_period_end(self) -> None:
        db = FakeSupabase(
            {
                "coaching_entitlements": [
                    {
                        "id": "ent-1",
                        "profile_id": "client-1",
                        "access_active": False,
                        "status": "cancelled",
                        "cancel_at_period_end": True,
                        "current_period_end": "2020-01-01T00:00:00Z",
                    }
                ]
            }
        )
        with patch(
            "app.services.coaching_db.get_coaching_supabase", return_value=db
        ):
            profile = {"id": "client-1", "email": None, "phone": None}
            self.assertFalse(
                fitfo_pro_access.profile_has_active_coaching_entitlement(profile)
            )

    def test_past_due_member_does_not_get_grace_window(self) -> None:
        # Failed payment: no cancel_at_period_end, so no "finish the month" grace
        # even if a stale period_end is still in the future.
        db = FakeSupabase(
            {
                "coaching_entitlements": [
                    {
                        "id": "ent-1",
                        "profile_id": "client-1",
                        "access_active": False,
                        "status": "past_due",
                        "cancel_at_period_end": False,
                        "current_period_end": "2999-01-01T00:00:00Z",
                    }
                ]
            }
        )
        with patch(
            "app.services.coaching_db.get_coaching_supabase", return_value=db
        ):
            profile = {"id": "client-1", "email": None, "phone": None}
            self.assertFalse(
                fitfo_pro_access.profile_has_active_coaching_entitlement(profile)
            )

    def test_coaching_lookup_failure_is_non_fatal(self) -> None:
        def _boom() -> None:
            raise RuntimeError("coaching store unavailable")

        with patch(
            "app.services.coaching_db.get_coaching_supabase", side_effect=_boom
        ):
            profile = {"id": "client-1", "email": None, "phone": None}
            self.assertFalse(
                fitfo_pro_access.profile_has_active_coaching_entitlement(profile)
            )
            self.assertFalse(
                fitfo_pro_access.profile_has_fitfo_pro_bypass(profile)
            )


if __name__ == "__main__":
    unittest.main()
