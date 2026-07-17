"""Tests for the app update announcement push campaign."""

from __future__ import annotations

import unittest
from typing import Any, Dict, List, Optional, Tuple
from unittest.mock import patch

from app.services import app_update_campaign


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


class AppUpdateCampaignTests(unittest.TestCase):
    def setUp(self) -> None:
        self.recorder = _Recorder()
        self._patches = [
            patch.object(
                app_update_campaign.subscription_state,
                "has_notification_log",
                self.recorder.has_log_fn,
            ),
            patch.object(
                app_update_campaign.subscription_state,
                "insert_notification_log",
                self.recorder.insert_log_fn,
            ),
            patch.object(
                app_update_campaign,
                "list_expo_push_tokens_for_user_delivery",
                self.recorder.list_tokens,
            ),
            patch.object(
                app_update_campaign.expo_push,
                "send_push",
                self.recorder.send_push_fn,
            ),
        ]
        for p in self._patches:
            p.start()

    def tearDown(self) -> None:
        for p in self._patches:
            p.stop()

    def test_sends_to_all_push_token_users(self) -> None:
        self.recorder.tokens_by_user["user-1"] = ["ExponentPushToken[abc]"]
        self.recorder.tokens_by_user["user-2"] = ["ExponentPushToken[def]"]
        with patch.object(
            app_update_campaign,
            "list_user_ids_with_push_tokens",
            return_value=["user-1", "user-2"],
        ):
            result = app_update_campaign.send_app_update_notifications()

        self.assertEqual(result.candidates, 2)
        self.assertEqual(result.sent, 2)
        self.assertEqual(len(self.recorder.push_sends), 2)
        msg = self.recorder.push_sends[0]
        self.assertIn("FitFo", msg["title"])
        self.assertIn("features", msg["body"])
        self.assertEqual(msg["data"]["kind"], app_update_campaign.APP_UPDATE_KIND)
        self.assertEqual(msg["data"]["deepLink"], app_update_campaign.DEEP_LINK_WORKOUTS)

    def test_idempotent_second_run(self) -> None:
        self.recorder.tokens_by_user["user-1"] = ["ExponentPushToken[abc]"]
        with patch.object(
            app_update_campaign,
            "list_user_ids_with_push_tokens",
            return_value=["user-1"],
        ):
            app_update_campaign.send_app_update_notifications()
            result = app_update_campaign.send_app_update_notifications()

        self.assertEqual(result.sent, 0)
        self.assertEqual(result.skipped_already_sent, 1)
        self.assertEqual(len(self.recorder.push_sends), 1)

    def test_dry_run_does_not_send_or_log(self) -> None:
        self.recorder.tokens_by_user["user-1"] = ["ExponentPushToken[abc]"]
        with patch.object(
            app_update_campaign,
            "list_user_ids_with_push_tokens",
            return_value=["user-1"],
        ):
            result = app_update_campaign.send_app_update_notifications(dry_run=True)

        self.assertEqual(result.sent, 1)
        self.assertTrue(result.dry_run)
        self.assertEqual(len(self.recorder.push_sends), 0)
        self.assertEqual(len(self.recorder.log_inserts), 0)

    def test_skips_users_with_no_tokens(self) -> None:
        self.recorder.tokens_by_user["user-2"] = ["ExponentPushToken[abc]"]
        with patch.object(
            app_update_campaign,
            "list_user_ids_with_push_tokens",
            return_value=["user-1", "user-2"],
        ):
            result = app_update_campaign.send_app_update_notifications()

        self.assertEqual(result.candidates, 2)
        self.assertEqual(result.sent, 1)
        self.assertEqual(result.skipped_no_tokens, 1)
        self.assertEqual(len(self.recorder.push_sends), 1)

    def test_empty_user_list_returns_zero(self) -> None:
        with patch.object(
            app_update_campaign,
            "list_user_ids_with_push_tokens",
            return_value=[],
        ):
            result = app_update_campaign.send_app_update_notifications()

        self.assertEqual(result.candidates, 0)
        self.assertEqual(result.sent, 0)
        self.assertEqual(len(self.recorder.push_sends), 0)

    def test_limit_passed_through(self) -> None:
        with patch.object(
            app_update_campaign,
            "list_user_ids_with_push_tokens",
            return_value=[],
        ) as mock_fn:
            app_update_campaign.send_app_update_notifications(limit=100)

        mock_fn.assert_called_once_with(limit=100)


if __name__ == "__main__":
    unittest.main()
