"""Unit tests for cohort today's daily-log enrichment."""

from __future__ import annotations

import unittest
from typing import Any, Dict, List
from unittest.mock import MagicMock

from app.services import coaching_cohort as cohort


class _FakeResult:
    def __init__(self, data: List[Dict[str, Any]]):
        self.data = data


class _FakeQuery:
    def __init__(self, rows: List[Dict[str, Any]]):
        self._rows = rows

    def select(self, *_a: Any, **_k: Any) -> "_FakeQuery":
        return self

    def in_(self, *_a: Any, **_k: Any) -> "_FakeQuery":
        return self

    def eq(self, *_a: Any, **_k: Any) -> "_FakeQuery":
        return self

    def execute(self) -> _FakeResult:
        return _FakeResult(self._rows)


class DailyLogTodayTests(unittest.TestCase):
    def test_merges_checkin_and_cardio(self) -> None:
        checkins = [
            {
                "client_id": "c1",
                "date": "2026-07-20",
                "weight": 185.4,
                "daily_steps": 8200,
                "workout_completed": "yes",
                "nutrition_on_plan": "mostly",
                "submitted_at": "2026-07-20T12:00:00Z",
            }
        ]
        cardio = [
            {
                "client_id": "c1",
                "date": "2026-07-20",
                "duration_min": 20,
                "modality": "bike",
            },
            {
                "client_id": "c1",
                "date": "2026-07-20",
                "duration_min": 10,
                "modality": "walk",
            },
        ]
        tables = {
            "coaching_daily_checkins": checkins,
            "coaching_cardio_logs": cardio,
        }
        supa = MagicMock()
        supa.table.side_effect = lambda name: _FakeQuery(tables.get(name, []))

        by_client = cohort._daily_log_today_by_client(
            supa, ["c1"], today="2026-07-20"
        )
        self.assertIn("c1", by_client)
        row = by_client["c1"]
        self.assertEqual(row["weight"], 185.4)
        self.assertEqual(row["daily_steps"], 8200)
        self.assertEqual(row["workout_completed"], "yes")
        self.assertEqual(row["cardio_minutes"], 30)
        self.assertEqual(row["cardio_modality"], "bike")

    def test_canonicalizes_sibling_ids(self) -> None:
        checkins = [
            {
                "client_id": "alias-1",
                "date": "2026-07-20",
                "weight": 170,
                "daily_steps": None,
                "workout_completed": "rest_day",
                "nutrition_on_plan": None,
                "submitted_at": "2026-07-20T08:00:00Z",
            }
        ]
        supa = MagicMock()
        supa.table.side_effect = lambda name: _FakeQuery(
            checkins if name == "coaching_daily_checkins" else []
        )
        by_client = cohort._daily_log_today_by_client(
            supa,
            ["alias-1", "canon-1"],
            today="2026-07-20",
            canonical_by_alias={"alias-1": "canon-1"},
        )
        self.assertIn("canon-1", by_client)
        self.assertNotIn("alias-1", by_client)
        self.assertEqual(by_client["canon-1"]["workout_completed"], "rest_day")


if __name__ == "__main__":
    unittest.main()
