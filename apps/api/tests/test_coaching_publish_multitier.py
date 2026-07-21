"""Multi-tier offer publish must not collapse onto a single legacy ``offer`` slug."""

from __future__ import annotations

import unittest
from unittest.mock import patch

from app.services import coaching_publish


class _Result:
    def __init__(self, data):
        self.data = data


class _OffersTable:
    def __init__(self, store):
        self.store = store
        self._filters = {}
        self._payload = None
        self._op = None

    def select(self, *_a, **_k):
        self._op = "select"
        self._filters = {}
        return self

    def insert(self, payload):
        self._op = "insert"
        self._filters = {}
        self._payload = dict(payload)
        return self

    def update(self, payload):
        self._op = "update"
        self._filters = {}
        self._payload = dict(payload)
        return self

    def eq(self, key, value):
        self._filters[key] = value
        return self

    def limit(self, *_a, **_k):
        return self

    def execute(self):
        rows = self.store["rows"]
        if self._op == "select":
            matched = [
                r
                for r in rows
                if all(str(r.get(k)) == str(v) for k, v in self._filters.items())
            ]
            return _Result(matched)
        if self._op == "insert":
            row = {**self._payload, "id": f"id-{len(rows)+1}"}
            rows.append(row)
            return _Result([row])
        if self._op == "update":
            updated = []
            for r in rows:
                if all(str(r.get(k)) == str(v) for k, v in self._filters.items()):
                    r.update(self._payload)
                    updated.append(r)
            return _Result(updated)
        return _Result([])


class _Supa:
    def __init__(self, store):
        self.store = store

    def table(self, name):
        assert name == "coaching_offers"
        return _OffersTable(self.store)


class MultiTierPublishTests(unittest.TestCase):
    def test_legacy_offer_ids_publish_as_distinct_slugs(self):
        store = {
            "rows": [
                {
                    "id": "legacy",
                    "coach_id": "c1",
                    "slug": "offer",
                    "active": True,
                    "amount_cents": 10000,
                    "name": "Old",
                }
            ]
        }
        drafts = {
            "offers": [
                {
                    "id": "offer",
                    "name": "8-Week Muscle Builder",
                    "price_cents": 10000,
                    "pricing_model": "monthly",
                    "publish_status": "published",
                },
                {
                    "id": "offer",
                    "name": "24-Week Muscle Builder",
                    "price_cents": 24900,
                    "pricing_model": "every_n_months",
                    "billing_interval_count": 3,
                    "publish_status": "published",
                },
                {
                    "id": "offer",
                    "name": "Programming and Nutrition",
                    "price_cents": 3000,
                    "pricing_model": "monthly",
                    "publish_status": "published",
                },
            ]
        }
        with patch.object(
            coaching_publish, "get_coaching_supabase", return_value=_Supa(store)
        ):
            published = coaching_publish.publish_coach_offers(
                coach_id="c1", onboarding=drafts
            )

        active = [r for r in store["rows"] if r.get("active")]
        slugs = {r["slug"] for r in active}
        self.assertEqual(len(published), 3)
        self.assertEqual(len(active), 3)
        self.assertNotIn("offer", slugs)
        amounts = sorted(r["amount_cents"] for r in active)
        self.assertEqual(amounts, [3000, 10000, 24900])


if __name__ == "__main__":
    unittest.main()
