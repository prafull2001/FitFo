"""Account merge: combine a secondary profile into the authenticated account."""

import unittest
from unittest.mock import patch

from fastapi import HTTPException, Request

from app.routers.auth import link_apple, merge_account, merge_phone_send
from app.schemas.auth import LinkAppleRequest, MergeAccountRequest, MergePhoneSendRequest
from app.services import otp_rate_limit


def _request() -> Request:
    return Request(
        {
            "type": "http",
            "headers": [],
            "client": ("127.0.0.1", 12345),
        }
    )

PROFILE = {
    "id": "prof-1",
    "phone": "+15551230000",
    "email": "me@example.com",
    "apple_user_id": None,
    "google_user_id": None,
    "full_name": "Test User",
}

OTHER_PROFILE = {
    **PROFILE,
    "id": "prof-2",
    "phone": None,
    "apple_user_id": "a-sub",
}


class LinkConflictDetailTests(unittest.TestCase):
    def test_apple_conflict_returns_structured_detail(self) -> None:
        with (
            patch(
                "app.services.apple_auth.verify_identity_token",
                return_value={"sub": "a-sub"},
            ),
            patch(
                "app.services.supabase_db.get_profile_by_id", return_value=PROFILE
            ),
            patch(
                "app.services.supabase_db.get_profile_by_apple_user_id",
                return_value=OTHER_PROFILE,
            ),
        ):
            with self.assertRaises(HTTPException) as raised:
                link_apple(
                    LinkAppleRequest(identity_token="tok"), profile_id="prof-1"
                )
        exc = raised.exception
        self.assertEqual(exc.status_code, 409)
        self.assertEqual(exc.detail["code"], "identity_conflict")
        self.assertEqual(exc.detail["method"], "apple")


class MergeAccountTests(unittest.TestCase):
    def test_merge_apple_account_into_caller(self) -> None:
        merged_profile = {**PROFILE, "apple_user_id": "a-sub"}
        with (
            patch(
                "app.services.apple_auth.verify_identity_token",
                return_value={"sub": "a-sub"},
            ),
            patch(
                "app.services.supabase_db.get_profile_by_id", return_value=PROFILE
            ),
            patch(
                "app.services.supabase_db.get_profile_by_apple_user_id",
                return_value=OTHER_PROFILE,
            ),
            patch(
                "app.services.account_merge.merge_profiles",
                return_value={
                    "profile": merged_profile,
                    "summary": {"completed_workouts": 3},
                },
            ) as merge,
        ):
            res = merge_account(
                MergeAccountRequest(method="apple", identity_token="tok"),
                profile_id="prof-1",
            )
        merge.assert_called_once_with("prof-1", "prof-2")
        self.assertTrue(res.ok)
        self.assertEqual(res.profile.id, "prof-1")
        self.assertEqual(res.summary.completed_workouts, 3)

    def test_merge_rejects_same_account(self) -> None:
        mine = {**PROFILE, "apple_user_id": "a-sub"}
        with (
            patch(
                "app.services.apple_auth.verify_identity_token",
                return_value={"sub": "a-sub"},
            ),
            patch("app.services.supabase_db.get_profile_by_id", return_value=mine),
            patch(
                "app.services.supabase_db.get_profile_by_apple_user_id",
                return_value=mine,
            ),
        ):
            with self.assertRaises(HTTPException) as raised:
                merge_account(
                    MergeAccountRequest(method="apple", identity_token="tok"),
                    profile_id="prof-1",
                )
        self.assertEqual(raised.exception.status_code, 400)


class MergePhoneSendTests(unittest.TestCase):
    def setUp(self) -> None:
        otp_rate_limit.link_phone_send_limiter.reset()
        otp_rate_limit.otp_send_limiter.reset()
        self._redis_patch = patch(
            "app.services.otp_rate_limit.redis_client.try_get_client",
            return_value=None,
        )
        self._redis_patch.start()

    def tearDown(self) -> None:
        self._redis_patch.stop()
        otp_rate_limit.link_phone_send_limiter.reset()
        otp_rate_limit.otp_send_limiter.reset()

    def test_sends_otp_for_phone_on_other_account(self) -> None:
        with (
            patch(
                "app.services.supabase_db.get_profile_by_id", return_value=PROFILE
            ),
            patch(
                "app.routers.auth._normalize_and_lookup",
                return_value=("+15559990000", OTHER_PROFILE),
            ),
            patch.dict("os.environ", {"OTP_PROVIDER": "twilio"}, clear=False),
            patch("app.services.twilio_verify.send_sms_otp") as send_otp,
        ):
            from app.services import otp_provider

            otp_provider.reset_otp_provider_cache()
            send_otp.return_value.status = "pending"
            res = merge_phone_send(
                MergePhoneSendRequest(phone="+15559990000"),
                _request(),
                profile_id="prof-1",
            )
            otp_provider.reset_otp_provider_cache()
        send_otp.assert_called_once_with("+15559990000")
        self.assertEqual(res.normalized_phone, "+15559990000")


if __name__ == "__main__":
    unittest.main()
