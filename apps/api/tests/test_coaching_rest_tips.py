import unittest
from unittest.mock import patch

from app.services import coaching_rest_tips


class CoachingRestTipsTests(unittest.TestCase):
    @patch("app.services.coaching_rest_tips.coaching_public.list_public_coaches")
    @patch("app.services.coaching_rest_tips.coaching_creator_brain.get_brain")
    def test_returns_tip_from_brain(self, mock_brain, mock_coaches) -> None:
        mock_coaches.return_value = [
            {
                "id": "c1",
                "handle": "jesse",
                "name": "Jesse Wilson",
                "community_name": "Jesse's Community",
                "avatar_url": "https://example.com/jesse.jpg",
            }
        ]
        mock_brain.return_value = {
            "sections": {
                "progression_rules": {
                    "points": ["Add weight when you hit the top of your rep range."],
                    "evidence": [],
                }
            }
        }
        out = coaching_rest_tips.get_rest_tip(profile_id="user-1", rest_seed="rest-1")
        self.assertIsNotNone(out)
        assert out is not None
        self.assertIn("Add weight", out["tip"])
        self.assertEqual(out["coach"]["handle"], "jesse")
        self.assertIn("/jesse/checkout", out["checkout_url"])
        self.assertEqual(out["cta_label"], "Join now")

    @patch("app.services.coaching_rest_tips.coaching_public.list_public_coaches")
    @patch("app.services.coaching_rest_tips.coaching_creator_brain.get_brain")
    def test_falls_back_when_brain_empty(self, mock_brain, mock_coaches) -> None:
        mock_coaches.return_value = [
            {
                "id": "c2",
                "handle": "jesse",
                "name": "Jesse Wilson",
                "community_name": "Jesse's Community",
            }
        ]
        mock_brain.return_value = {"sections": None}
        out = coaching_rest_tips.get_rest_tip(profile_id="user-2")
        self.assertIsNotNone(out)
        assert out is not None
        self.assertTrue(len(out["tip"]) > 10)

    @patch("app.services.coaching_rest_tips.coaching_public.list_public_coaches")
    def test_different_rest_seeds_can_change_tip(self, mock_coaches) -> None:
        mock_coaches.return_value = [
            {
                "id": "c1",
                "handle": "jesse",
                "name": "Jesse Wilson",
                "community_name": "Jesse's Community",
            }
        ]
        with patch(
            "app.services.coaching_rest_tips.coaching_creator_brain.get_brain",
            return_value={"sections": None},
        ):
            a = coaching_rest_tips.get_rest_tip(profile_id="u1", rest_seed="1")
            b = coaching_rest_tips.get_rest_tip(profile_id="u1", rest_seed="2")
        self.assertIsNotNone(a)
        self.assertIsNotNone(b)
        # Same pool but seed can pick different fallback tips.
        self.assertIsInstance(a["tip"], str)
        self.assertIsInstance(b["tip"], str)


if __name__ == "__main__":
    unittest.main()
