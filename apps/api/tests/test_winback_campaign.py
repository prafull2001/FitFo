"""Tests for the V2 launch push campaigns."""

from __future__ import annotations

import unittest
from typing import Any, Dict, List, Optional, Tuple
from unittest.mock import patch

from app.services import expo_push, winback_campaign


class _Recorder:
    def __init__(self) -> None:
        self.tokens_by_user: Dict[str, List[str]] = {}
        self.has_log: Dict[Tuple[str, str, Optional[str]], bool] = {}
        self.log_inserts: List[Dict[str, Any]] = []
        self.push_sends: List[Dict[str, Any]] = []

    def list_tokens(self, user_id: str) -> List[str]:
        return list(self.tokens_by_user.get(user_id, []))

    def has_log_fn(self, *, user_id: str, kind: str, subscription_state_id: Optional[str]) -> bool:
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


class V2LaunchCampaignTests(unittest.TestCase):
    def setUp(self) -> None:
        self.recorder = _Recorder()
        self._patches = [
            patch.object(
                winback_campaign.subscription_state,
                "has_notification_log",
                self.recorder.has_log_fn,
            ),
            patch.object(
                winback_campaign.subscription_state,
                "insert_notification_log",
                self.recorder.insert_log_fn,
            ),
            patch.object(
                winback_campaign,
                "list_expo_push_tokens_for_user_delivery",
                self.recorder.list_tokens,
            ),
            patch.object(
                winback_campaign.expo_push,
                "send_push",
                self.recorder.send_push_fn,
            ),
        ]
        for p in self._patches:
            p.start()

    def tearDown(self) -> None:
        for p in self._patches:
            p.stop()

    def test_sends_jacob_copy_to_churned_users(self) -> None:
        self.recorder.tokens_by_user["churned-1"] = ["ExponentPushToken[abc]"]
        with patch.object(
            winback_campaign,
            "_list_churned_candidate_user_ids",
            return_value=["churned-1"],
        ):
            result = winback_campaign.send_v2_launch_winback_notifications()

        self.assertEqual(result.candidates, 1)
        self.assertEqual(result.sent, 1)
        self.assertEqual(len(self.recorder.push_sends), 1)
        msg = self.recorder.push_sends[0]
        self.assertEqual(msg["title"], "Jacob here")
        self.assertIn("Striker", msg["body"])

    def test_sends_jacob_copy_to_all_push_users(self) -> None:
        self.recorder.tokens_by_user["user-1"] = ["ExponentPushToken[abc]"]
        self.recorder.tokens_by_user["user-2"] = ["ExponentPushToken[def]"]
        with patch.object(
            winback_campaign,
            "list_user_ids_with_push_tokens",
            return_value=["user-1", "user-2"],
        ):
            result = winback_campaign.send_v2_launch_broadcast_notifications()

        self.assertEqual(result.candidates, 2)
        self.assertEqual(result.sent, 2)
        self.assertEqual(len(self.recorder.push_sends), 2)
        msg = self.recorder.push_sends[0]
        self.assertEqual(msg["title"], "Jacob here")
        self.assertIn("Striker", msg["body"])
        self.assertIn("launched V2", msg["body"])
        self.assertIn("new features", msg["body"])
        self.assertEqual(msg["data"]["kind"], expo_push.V2_LAUNCH_BROADCAST_KIND)
        self.assertEqual(msg["data"]["promoCode"], "Striker")
        self.assertEqual(msg["data"]["deepLink"], winback_campaign.DEEP_LINK_V2_LAUNCH)

    def test_idempotent_second_run(self) -> None:
        self.recorder.tokens_by_user["user-1"] = ["ExponentPushToken[abc]"]
        with patch.object(
            winback_campaign,
            "list_user_ids_with_push_tokens",
            return_value=["user-1"],
        ):
            winback_campaign.send_v2_launch_broadcast_notifications()
            result = winback_campaign.send_v2_launch_broadcast_notifications()

        self.assertEqual(result.sent, 0)
        self.assertEqual(result.skipped_already_sent, 1)
        self.assertEqual(len(self.recorder.push_sends), 1)

    def test_dry_run_does_not_send_or_log(self) -> None:
        self.recorder.tokens_by_user["user-1"] = ["ExponentPushToken[abc]"]
        with patch.object(
            winback_campaign,
            "list_user_ids_with_push_tokens",
            return_value=["user-1"],
        ):
            result = winback_campaign.send_v2_launch_broadcast_notifications(dry_run=True)

        self.assertEqual(result.sent, 1)
        self.assertTrue(result.dry_run)
        self.assertEqual(len(self.recorder.push_sends), 0)
        self.assertEqual(len(self.recorder.log_inserts), 0)


if __name__ == "__main__":
    unittest.main()
