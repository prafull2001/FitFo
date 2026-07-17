"""Tests for the V2 active/paying users push campaign."""

from __future__ import annotations

import unittest
from typing import Any, Dict, List, Optional, Tuple
from unittest.mock import patch

from app.services import v2_active_campaign


class _Recorder:
    def __init__(self) -> None:
        self.tokens_by_user: Dict[str, List[str]] = {}
        self.has_log: Dict[Tuple[str, str, Optional[str]], bool] = {}
        self.log_inserts: List[Dict[str, Any]] = []
        self.push_sends: List[Dict[str, Any]] = []

    def list_tokens(self, user_id: str) -> List[str]:
        return list(self.tokens_by_user.get(user_id, []))

    def has_log_fn(
        self, *, user_id: str, kind: str, subscription_state_id: Optional[str]
    ) -> bool:
        return self.has_log.get((user_id, kind, subscription_state_id), False)

    def insert_log_fn(
        self,
        *,
        user_id: str,
        kind: str,
        subscription_state_id: Optional[str],
        sent_payload: Any,
        expo_response: Any,
    ) -> Dict[str, Any]:
        entry = {
            "user_id": user_id,
            "kind": kind,
            "subscription_state_id": subscription_state_id,
            "sent_payload": dict(sent_payload),
            "expo_response": expo_response,
        }
        self.log_inserts.append(entry)
        self.has_log[(user_id, kind, subscription_state_id)] = True
        return entry

    def send_push_fn(
        self,
        *,
        expo_push_tokens: List[str],
        title: str,
        body: str,
        data: Any = None,
        log_label: str = "push",
    ) -> Dict[str, Any]:
        self.push_sends.append(
            {
                "tokens": list(expo_push_tokens),
                "title": title,
                "body": body,
                "data": dict(data or {}),
                "label": log_label,
            }
        )
        return {"data": [{"status": "ok"}]}


class V2ActiveCampaignTests(unittest.TestCase):
    def setUp(self) -> None:
        self.recorder = _Recorder()
        self._patches = [
            patch.object(
                v2_active_campaign.subscription_state,
                "has_notification_log",
                self.recorder.has_log_fn,
            ),
            patch.object(
                v2_active_campaign.subscription_state,
                "insert_notification_log",
                self.recorder.insert_log_fn,
            ),
            patch.object(
                v2_active_campaign,
                "list_expo_push_tokens_for_user_delivery",
                self.recorder.list_tokens,
            ),
            patch.object(
                v2_active_campaign.expo_push,
                "send_push",
                self.recorder.send_push_fn,
            ),
        ]
        for p in self._patches:
            p.start()

    def tearDown(self) -> None:
        for p in self._patches:
            p.stop()

    def test_sends_to_active_paying_users(self) -> None:
        self.recorder.tokens_by_user["paying-1"] = ["ExponentPushToken[abc]"]
        self.recorder.tokens_by_user["paying-2"] = ["ExponentPushToken[def]"]
        with patch.object(
            v2_active_campaign,
            "list_active_paying_user_ids",
            return_value=["paying-1", "paying-2"],
        ):
            result = v2_active_campaign.send_v2_active_notifications()

        self.assertEqual(result.candidates, 2)
        self.assertEqual(result.sent, 2)
        self.assertEqual(len(self.recorder.push_sends), 2)
        msg = self.recorder.push_sends[0]
        self.assertIn("FitFo", msg["title"])
        # Copy must differ from the all-users broadcast ("New features in FitFo 🎉")
        self.assertNotEqual(msg["title"], "New features in FitFo 🎉")
        self.assertEqual(msg["data"]["kind"], v2_active_campaign.V2_ACTIVE_KIND)
        self.assertEqual(msg["data"]["deepLink"], v2_active_campaign.DEEP_LINK_WORKOUTS)

    def test_idempotent_second_run(self) -> None:
        self.recorder.tokens_by_user["user-1"] = ["ExponentPushToken[abc]"]
        with patch.object(
            v2_active_campaign,
            "list_active_paying_user_ids",
            return_value=["user-1"],
        ):
            v2_active_campaign.send_v2_active_notifications()
            result = v2_active_campaign.send_v2_active_notifications()

        self.assertEqual(result.sent, 0)
        self.assertEqual(result.skipped_already_sent, 1)
        self.assertEqual(len(self.recorder.push_sends), 1)

    def test_dry_run_does_not_send_or_log(self) -> None:
        self.recorder.tokens_by_user["user-1"] = ["ExponentPushToken[abc]"]
        with patch.object(
            v2_active_campaign,
            "list_active_paying_user_ids",
            return_value=["user-1"],
        ):
            result = v2_active_campaign.send_v2_active_notifications(dry_run=True)

        self.assertEqual(result.sent, 1)
        self.assertTrue(result.dry_run)
        self.assertEqual(len(self.recorder.push_sends), 0)
        self.assertEqual(len(self.recorder.log_inserts), 0)

    def test_skips_users_with_no_tokens(self) -> None:
        self.recorder.tokens_by_user["user-2"] = ["ExponentPushToken[def]"]
        with patch.object(
            v2_active_campaign,
            "list_active_paying_user_ids",
            return_value=["user-1", "user-2"],
        ):
            result = v2_active_campaign.send_v2_active_notifications()

        self.assertEqual(result.candidates, 2)
        self.assertEqual(result.sent, 1)
        self.assertEqual(result.skipped_no_tokens, 1)

    def test_kind_differs_from_all_users_broadcast(self) -> None:
        from app.services.app_update_campaign import APP_UPDATE_KIND
        self.assertNotEqual(v2_active_campaign.V2_ACTIVE_KIND, APP_UPDATE_KIND)

    def test_limit_passed_through(self) -> None:
        with patch.object(
            v2_active_campaign,
            "list_active_paying_user_ids",
            return_value=[],
        ) as mock_fn:
            v2_active_campaign.send_v2_active_notifications(limit=50)

        mock_fn.assert_called_once_with(limit=50)


if __name__ == "__main__":
    unittest.main()
