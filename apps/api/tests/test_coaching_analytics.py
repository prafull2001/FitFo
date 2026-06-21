from __future__ import annotations

import unittest
from datetime import datetime, timedelta, timezone
from unittest.mock import patch

from app.services.coaching_analytics import build_coach_analytics


class _Result:
    def __init__(self, data):
        self.data = data


class _Query:
    def __init__(self, table, store):
        self.table = table
        self.store = store
        self._limit = None
        self._eq: list[tuple[str, object]] = []
        self._in: list[tuple[str, list[object]]] = []
        self._gte: list[tuple[str, object]] = []

    def select(self, *_a, **_k):
        return self

    def eq(self, col, val):
        self._eq.append((col, val))
        return self

    def in_(self, col, vals):
        self._in.append((col, vals))
        return self

    def gte(self, col, val):
        self._gte.append((col, val))
        return self

    def not_(self):
        return self

    def is_(self, *_a, **_k):
        return self

    def order(self, *_a, **_k):
        return self

    def limit(self, n):
        self._limit = n
        return self

    def execute(self):
        rows = list(self.store.get(self.table, []))
        for col, val in self._eq:
            rows = [r for r in rows if r.get(col) == val]
        for col, vals in self._in:
            rows = [r for r in rows if r.get(col) in vals]
        for col, val in self._gte:
            rows = [r for r in rows if str(r.get(col) or "") >= str(val)]
        if self._limit is not None:
            rows = rows[: self._limit]
        return _Result(rows)


class _Supabase:
    def __init__(self, store):
        self.store = store

    def table(self, name):
        return _Query(name, self.store)


COACH = {
    "id": "coach-1",
    "handle": "jacob",
    "steady_price_cents": 9700,
    "one_on_one_price_cents": 50000,
}


class CoachingAnalyticsTests(unittest.TestCase):
    def test_money_rollups(self) -> None:
        now = datetime.now(timezone.utc)
        clients = [
            {
                "id": "c1",
                "name": "Alex",
                "preferred_name": "Alex",
                "status": "active",
                "tier": "group",
                "created_at": now.isoformat(),
            },
            {
                "id": "c2",
                "name": "Sam",
                "preferred_name": "Sam",
                "status": "cancelled",
                "tier": "group",
                "tier_changed_at": (now - timedelta(days=3)).isoformat(),
                "created_at": (now - timedelta(days=40)).isoformat(),
            },
            {
                "id": "c3",
                "name": "Jamie",
                "preferred_name": "Jamie",
                "status": "active",
                "tier": "free",
                "created_at": now.isoformat(),
            },
        ]
        enriched = [
            {
                **clients[0],
                "workouts_this_week": 4,
                "hit_yesterday": True,
                "last_activity_at": now.isoformat(),
                "review_flags": [],
                "adherence": {"workout_adherence_pct": 90},
            },
            {
                **clients[2],
                "workouts_this_week": 0,
                "hit_yesterday": False,
                "last_activity_at": None,
                "review_flags": [],
                "adherence": None,
            },
        ]
        store = {
            "coaching_tier_configs": [
                {"tier_slug": "group", "price_monthly_cents": 9700},
            ],
            "coaching_leads": [
                {
                    "id": "lead-1",
                    "status": "closed_won",
                    "updated_at": now.isoformat(),
                    "created_at": now.isoformat(),
                }
            ],
            "coaching_programs": [
                {
                    "id": "p1",
                    "coach_id": "coach-1",
                    "name": "Lean bulk",
                    "client_id": "c1",
                    "status": "active",
                    "is_template": False,
                }
            ],
            "coaching_messages": [],
            "coaching_weekly_check_ins": [],
            "coaching_progress_photos": [],
            "coaching_workout_sessions": [],
            "coaching_workout_logs": [],
        }
        fake = _Supabase(store)
        with patch(
            "app.services.coaching_analytics.get_coaching_supabase",
            return_value=fake,
        ):
            analytics = build_coach_analytics(COACH, clients, enriched)

        self.assertEqual(analytics["money"]["subscribers"], 1)
        self.assertEqual(analytics["money"]["mrr_cents"], 9700)
        self.assertEqual(analytics["money"]["trial_conversions_30d"], 1)
        self.assertEqual(analytics["money"]["top_programs"][0]["name"], "Lean bulk")
        self.assertEqual(len(analytics["people"]["active_users"]), 1)
        self.assertEqual(len(analytics["people"]["crushing_it"]), 1)

    def test_message_topic_bucketing(self) -> None:
        clients = [
            {
                "id": "c1",
                "name": "Alex",
                "preferred_name": "Alex",
                "status": "active",
                "tier": "group",
                "created_at": datetime.now(timezone.utc).isoformat(),
            }
        ]
        enriched = [
            {
                **clients[0],
                "workouts_this_week": 1,
                "hit_yesterday": True,
                "last_activity_at": datetime.now(timezone.utc).isoformat(),
                "review_flags": [],
                "adherence": {"workout_adherence_pct": 80},
            }
        ]
        store = {
            "coaching_tier_configs": [],
            "coaching_leads": [],
            "coaching_programs": [],
            "coaching_messages": [
                {
                    "body": "Can you help with my protein macros?",
                    "to_coach_id": "coach-1",
                    "created_at": datetime.now(timezone.utc).isoformat(),
                },
                {
                    "body": "My knee hurts on squats — form check?",
                    "to_coach_id": "coach-1",
                    "created_at": datetime.now(timezone.utc).isoformat(),
                },
            ],
            "coaching_weekly_check_ins": [],
            "coaching_progress_photos": [],
            "coaching_workout_sessions": [],
            "coaching_workout_logs": [],
        }
        fake = _Supabase(store)
        with patch(
            "app.services.coaching_analytics.get_coaching_supabase",
            return_value=fake,
        ):
            analytics = build_coach_analytics(COACH, clients, enriched)

        topics = {row["topic"]: row["count"] for row in analytics["content"]["top_topics"]}
        self.assertEqual(topics.get("Nutrition & macros"), 1)
        self.assertEqual(topics.get("Form & recovery"), 1)


if __name__ == "__main__":
    unittest.main()
