"""Push fan-out should buzz each FitFo profile once across coach aliases."""

import unittest
from unittest.mock import MagicMock, patch

from app.services import coaching_notifications, expo_push


class CoachProfilePushDedupeTests(unittest.TestCase):
    def test_should_push_once_per_profile(self) -> None:
        pushed: set[str] = set()
        with patch(
            "app.services.coaching_notifications._coach_profile_id",
            side_effect=lambda cid: {
                "coach-a": "profile-1",
                "coach-b": "profile-1",
                "coach-c": "profile-2",
            }.get(cid),
        ):
            self.assertTrue(
                coaching_notifications.should_push_to_coach_profile(
                    "coach-a", already_pushed=pushed
                )
            )
            self.assertFalse(
                coaching_notifications.should_push_to_coach_profile(
                    "coach-b", already_pushed=pushed
                )
            )
            self.assertTrue(
                coaching_notifications.should_push_to_coach_profile(
                    "coach-c", already_pushed=pushed
                )
            )
        self.assertEqual(pushed, {"profile-1", "profile-2"})

    def test_weekly_checkin_respects_push_flag(self) -> None:
        with (
            patch(
                "app.services.coaching_notifications.create_notification",
                return_value="n1",
            ),
            patch(
                "app.services.coaching_notifications._coach_profile_id",
                return_value="profile-1",
            ),
            patch(
                "app.services.coaching_notifications._push_to_profile"
            ) as push,
            patch("app.services.coaching_notifications._enqueue_reply_drafts"),
        ):
            coaching_notifications.notify_coach_weekly_checkin(
                coach_id="coach-1",
                client_id="client-1",
                client_name="Alex",
                weight=180,
                push=False,
            )
            push.assert_not_called()

            coaching_notifications.notify_coach_weekly_checkin(
                coach_id="coach-1",
                client_id="client-1",
                client_name="Alex",
                weight=180,
                push=True,
            )
            push.assert_called_once()


class ExpoPushHardeningTests(unittest.TestCase):
    def test_collapse_id_from_payload(self) -> None:
        self.assertEqual(
            expo_push._collapse_id_for_payload(
                {"type": "coaching_weekly_checkin", "client_id": "c1"}
            ),
            "coaching_weekly_checkin:c1",
        )

    def test_drops_device_not_registered_tokens(self) -> None:
        mock_resp = MagicMock()
        mock_resp.status_code = 200
        mock_resp.json.return_value = {
            "data": [
                {
                    "status": "error",
                    "message": "not registered",
                    "details": {"error": "DeviceNotRegistered"},
                }
            ]
        }
        with (
            patch("app.services.expo_push.httpx.post", return_value=mock_resp),
            patch(
                "app.services.supabase_db.delete_expo_push_token"
            ) as delete_token,
        ):
            expo_push.send_push(
                expo_push_tokens=["ExponentPushToken[dead]"],
                title="Hi",
                body="There",
                data={"type": "coaching_weekly_checkin", "client_id": "c1"},
            )
        delete_token.assert_called_once_with("ExponentPushToken[dead]")


if __name__ == "__main__":
    unittest.main()
