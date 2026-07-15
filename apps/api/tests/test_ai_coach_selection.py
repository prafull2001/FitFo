from __future__ import annotations

import unittest
from datetime import datetime, timedelta, timezone
from unittest.mock import patch

from app.services import ai_coach_selection


def _eligible_row(creator_id: str = "creator-1") -> dict:
    return {
        "coach_id": "coach-1",
        "creator_id": creator_id,
        "coach_name": "Jacob",
        "handle": "jacob",
        "display_name": "Jacob",
        "avatar_url": None,
        "tagline": "Lift heavy",
        "approved_chunks": 12,
    }


class AiCoachSelectionTests(unittest.TestCase):
    def test_list_eligible_coaches_filters_by_approved_chunks(self) -> None:
        creators = [
            {"id": "creator-1", "display_name": "Jacob", "corpus_counts": {"approved_chunks": 5}},
            {"id": "creator-2", "display_name": "Nuno", "corpus_counts": {"approved_chunks": 0}},
        ]
        coaches = {"creator-1": {"id": "coach-1", "name": "Jacob", "handle": "jacob"}}

        with (
            patch(
                "app.services.ai_coach_selection.creator_library_db.list_creators_with_counts",
                return_value=creators,
            ),
            patch(
                "app.services.ai_coach_selection.corpus_db.coaches_by_creator_ids",
                return_value=coaches,
            ),
        ):
            rows = ai_coach_selection.list_eligible_coaches()

        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["creator_id"], "creator-1")

    def test_set_selection_rejects_unknown_creator(self) -> None:
        with patch(
            "app.services.ai_coach_selection.list_eligible_coaches",
            return_value=[_eligible_row()],
        ):
            with self.assertRaises(ai_coach_selection.AiCoachSelectionError):
                ai_coach_selection.set_selection("profile-1", creator_id="missing")

    def test_set_selection_blocks_switch_while_locked(self) -> None:
        locked_until = (datetime.now(timezone.utc) + timedelta(days=10)).isoformat()
        existing = {
            "profile_id": "profile-1",
            "coach_id": "coach-1",
            "creator_id": "creator-1",
            "locked_until": locked_until,
            "can_switch": False,
        }
        eligible = [
            _eligible_row("creator-1"),
            _eligible_row("creator-2"),
        ]
        eligible[1]["coach_id"] = "coach-2"
        eligible[1]["coach_name"] = "Nuno"
        eligible[1]["handle"] = "nuno"

        with (
            patch(
                "app.services.ai_coach_selection.get_selection",
                return_value=existing,
            ),
            patch(
                "app.services.ai_coach_selection.list_eligible_coaches",
                return_value=eligible,
            ),
        ):
            with self.assertRaises(ai_coach_selection.AiCoachSelectionError) as exc:
                ai_coach_selection.set_selection("profile-1", creator_id="creator-2")

        self.assertIn("locked", str(exc.exception).lower())

    def test_resolve_creator_for_chat_requires_selection(self) -> None:
        with patch(
            "app.services.ai_coach_selection.get_selection",
            return_value=None,
        ):
            with self.assertRaises(ai_coach_selection.AiCoachSelectionError):
                ai_coach_selection.resolve_creator_for_chat("profile-1")

    def test_resolve_creator_for_chat_rejects_mismatched_request(self) -> None:
        selection = {
            "creator_id": "creator-1",
            "coach_name": "Jacob",
            "can_switch": False,
            "locked_until": (datetime.now(timezone.utc) + timedelta(days=5)).isoformat(),
        }
        with patch(
            "app.services.ai_coach_selection.get_selection",
            return_value=selection,
        ):
            with self.assertRaises(ai_coach_selection.AiCoachSelectionError) as exc:
                ai_coach_selection.resolve_creator_for_chat(
                    "profile-1",
                    requested_creator_id="creator-2",
                )

        self.assertIn("locked", str(exc.exception).lower())


if __name__ == "__main__":
    unittest.main()
