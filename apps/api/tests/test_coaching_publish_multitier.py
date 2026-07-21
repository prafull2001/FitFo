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


def _plan(plan_id, name, cents):
    return {
        "id": plan_id,
        "name": name,
        "price_cents": cents,
        "pricing_model": "monthly",
        "publish_status": "published",
    }


def _publish(store, drafts):
    with patch.object(coaching_publish, "get_coaching_supabase", return_value=_Supa(store)):
        return coaching_publish.publish_coach_offers(coach_id="c1", onboarding=drafts)


def _active(store):
    return [r for r in store["rows"] if r.get("active")]


class PublishIdempotencyTests(unittest.TestCase):
    """A plan's catalog row must survive republishing, whatever its siblings do."""

    def test_repeated_publish_reuses_the_same_row(self):
        store = {"rows": []}
        drafts = {"offers": [_plan("one_on_one", "8-Week Muscle Builder", 10000)]}

        _publish(store, drafts)
        first_id = _active(store)[0]["id"]
        for _ in range(3):
            _publish(store, drafts)

        self.assertEqual(len(store["rows"]), 1)
        self.assertEqual(_active(store)[0]["id"], first_id)

    def test_adding_a_second_plan_keeps_the_first_row(self):
        """The 1→2 transition used to rename plan one, orphaning its row."""
        store = {"rows": []}
        solo = _plan("one_on_one", "8-Week Muscle Builder", 10000)

        _publish(store, {"offers": [solo]})
        original_id = _active(store)[0]["id"]

        _publish(store, {"offers": [solo, _plan("mass", "24-Week Builder", 24900)]})

        active = _active(store)
        self.assertEqual(len(active), 2)
        # Same row as before — not a fresh insert with the old one deactivated.
        self.assertIn(original_id, {r["id"] for r in active})
        self.assertEqual(len(store["rows"]), 2)

    def test_removing_the_second_plan_keeps_the_first_row(self):
        """And the 2→1 transition back must not flip it to another row."""
        store = {"rows": []}
        solo = _plan("one_on_one", "8-Week Muscle Builder", 10000)

        _publish(store, {"offers": [solo, _plan("mass", "24-Week Builder", 24900)]})
        original_id = next(
            r["id"] for r in _active(store) if r["amount_cents"] == 10000
        )

        _publish(store, {"offers": [solo]})

        active = _active(store)
        self.assertEqual(len(active), 1)
        self.assertEqual(active[0]["id"], original_id)

    def test_price_edit_updates_in_place(self):
        store = {"rows": []}
        _publish(store, {"offers": [_plan("one_on_one", "8-Week Muscle Builder", 10000)]})
        original_id = _active(store)[0]["id"]

        _publish(store, {"offers": [_plan("one_on_one", "8-Week Muscle Builder", 15000)]})

        active = _active(store)
        self.assertEqual(len(active), 1)
        self.assertEqual(active[0]["id"], original_id)
        self.assertEqual(active[0]["amount_cents"], 15000)

    def test_adopts_a_row_left_under_the_old_name_based_slug(self):
        """Rows written by the previous count-dependent slug get reclaimed."""
        store = {
            "rows": [
                {
                    "id": "legacy-row",
                    "coach_id": "c1",
                    "slug": "8-week_muscle_builder",
                    "active": True,
                    "amount_cents": 10000,
                    "stripe_price_id": "price_keepme",
                }
            ]
        }

        _publish(store, {"offers": [_plan("one_on_one", "8-Week Muscle Builder", 12000)]})

        active = _active(store)
        self.assertEqual(len(active), 1)
        self.assertEqual(active[0]["id"], "legacy-row")
        self.assertEqual(active[0]["slug"], "one_on_one")
        self.assertEqual(active[0]["amount_cents"], 12000)

    def test_adopts_a_live_legacy_offer_row(self):
        """Rows still on the original ``offer`` slug must not be orphaned.

        Coaches published before multi-tier pricing have a single row slugged
        ``offer``; their next price save has to update it, not replace it.
        """
        store = {
            "rows": [
                {
                    "id": "live-offer-row",
                    "coach_id": "c1",
                    "slug": "offer",
                    "active": True,
                    "amount_cents": 10000,
                    "name": "8-Week Muscle Builder",
                }
            ]
        }

        _publish(store, {"offers": [_plan("offer", "8-Week Muscle Builder", 12000)]})

        active = _active(store)
        self.assertEqual(len(active), 1)
        self.assertEqual(active[0]["id"], "live-offer-row")
        self.assertEqual(active[0]["amount_cents"], 12000)
        self.assertEqual(len(store["rows"]), 1)

    def test_two_plans_never_adopt_the_same_row(self):
        store = {"rows": []}
        _publish(
            store,
            {
                "offers": [
                    _plan("one_on_one", "Same Name", 10000),
                    _plan("mass", "Same Name", 20000),
                ]
            },
        )
        active = _active(store)
        self.assertEqual(len(active), 2)
        self.assertEqual(len({r["id"] for r in active}), 2)
        self.assertEqual(len({r["slug"] for r in active}), 2)


if __name__ == "__main__":
    unittest.main()
