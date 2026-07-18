"""Roster activity rollups — mobile app + coaching session merge."""

import unittest
import unittest.mock
from datetime import date, datetime, timedelta, timezone

from app.services.coaching_cohort import (
    _activity_ts_at_or_after,
    _merge_mobile_app_activity,
    _sort_clients_by_last_activity,
)


class CoachingCohortActivityTests(unittest.TestCase):
    def test_activity_ts_at_or_after(self):
        cutoff = datetime(2026, 6, 25, tzinfo=timezone.utc)
        self.assertTrue(
            _activity_ts_at_or_after("2026-06-26T12:00:00+00:00", cutoff)
        )
        self.assertFalse(
            _activity_ts_at_or_after("2026-06-24T12:00:00+00:00", cutoff)
        )

    def test_merge_mobile_app_activity_counts_workouts_and_last_active(self):
        clients = [{"id": "client-1", "profile_id": "profile-1"}]
        workouts_by: dict[str, int] = {}
        last_activity_by: dict[str, str] = {}
        # Fixed window: the fixture timestamps below (2026-06-28/29) must fall
        # inside it, so derive nothing from date.today().
        week_ago = "2026-06-25"

        class _Result:
            def __init__(self, data):
                self.data = data

        class _Query:
            def __init__(self, table: str):
                self.table = table

            def select(self, *_cols, **_kw):
                return self

            def in_(self, *_args, **_kw):
                return self

            def order(self, *_args, **_kw):
                return self

            def limit(self, *_args, **_kw):
                return self

            def execute(self):
                if self.table == "completed_workouts":
                    return _Result(
                        [
                            {
                                "user_id": "profile-1",
                                "completed_at": "2026-06-28T10:00:00+00:00",
                                "created_at": "2026-06-28T10:00:00+00:00",
                            },
                            {
                                "user_id": "profile-1",
                                "completed_at": "2026-06-29T11:00:00+00:00",
                                "created_at": "2026-06-29T11:00:00+00:00",
                            },
                        ]
                    )
                return _Result(
                    [
                        {
                            "user_id": "profile-1",
                            "created_at": "2026-07-01T08:00:00+00:00",
                        }
                    ]
                )

        class _Supa:
            def table(self, name: str):
                return _Query(name)

        with unittest.mock.patch(
            "app.services.coaching_cohort.get_coaching_supabase",
            return_value=_Supa(),
        ):
            _merge_mobile_app_activity(
                clients,
                workouts_by=workouts_by,
                last_activity_by=last_activity_by,
                week_ago=week_ago,
            )

        self.assertEqual(workouts_by["client-1"], 2)
        self.assertEqual(
            last_activity_by["client-1"], "2026-07-01T08:00:00+00:00"
        )

    def test_sort_clients_by_last_activity_puts_most_recent_first(self):
        clients = [
            {"id": "quiet", "name": "Quiet"},
            {"id": "recent", "name": "Recent"},
            {"id": "older", "name": "Older"},
        ]
        last_activity_by = {
            "recent": "2026-07-03T12:00:00+00:00",
            "older": "2026-07-01T08:00:00+00:00",
        }
        _sort_clients_by_last_activity(clients, last_activity_by)
        self.assertEqual([c["id"] for c in clients], ["recent", "older", "quiet"])


if __name__ == "__main__":
    unittest.main()
