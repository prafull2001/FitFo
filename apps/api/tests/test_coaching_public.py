from __future__ import annotations

import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

from app.main import app


class _FakeResult:
    def __init__(self, data, count=None):
        self.data = data
        self.count = count


class _FakeNotFilter:
    def __init__(self, query: "_FakeQuery"):
        self._query = query

    def is_(self, col: str, val: str):
        if val == "null":
            self._query._not_null_cols.add(col)
        return self._query


class _FakeQuery:
    """Minimal fluent stand-in for a supabase-py table query."""

    def __init__(self, table: str, store: dict):
        self.table = table
        self.store = store
        self.filters: dict = {}
        self._not_null_cols: set[str] = set()
        self._limit = None
        self._cols = None
        self._count = None
        self._range: tuple[int, int] | None = None

    @property
    def not_(self):
        return _FakeNotFilter(self)

    def select(self, cols="*", count=None, **_k):
        if cols and cols != "*":
            self._cols = [c.strip() for c in cols.split(",")]
        self._count = count
        return self

    def eq(self, col, val):
        self.filters[col] = val
        return self

    def neq(self, *_a, **_k):
        return self

    def order(self, *_a, **_k):
        return self

    def limit(self, n):
        self._limit = n
        return self

    def range(self, start: int, end: int):
        self._range = (start, end)
        return self

    def execute(self):
        rows = self.store.get(self.table)
        if rows is None:
            # Simulate a missing relation (e.g. tier_* tables not migrated yet).
            raise RuntimeError(f"relation {self.table} does not exist")
        result = rows
        if "slug" in self.filters:
            result = [r for r in result if r.get("slug") == self.filters["slug"]]
        for col in self._not_null_cols:
            result = [r for r in result if r.get(col) is not None]
        total = len(result)
        if self._range is not None:
            start, end = self._range
            result = result[start : end + 1]
        elif self._limit is not None:
            result = result[: self._limit]
        if self._cols is not None:
            result = [{k: r.get(k) for k in self._cols} for r in result]
        if self._count == "exact":
            return _FakeResult(result, count=total)
        return _FakeResult(result)


class _FakeSupabase:
    def __init__(self, store: dict):
        self.store = store

    def table(self, name: str):
        return _FakeQuery(name, self.store)


def _patch_db(store: dict):
    return patch(
        "app.services.coaching_public.get_coaching_supabase",
        return_value=_FakeSupabase(store),
    )


_COACH = {
    "id": "coach-1",
    "name": "Jacob",
    "brand_name": "Coach Lab",
    "handle": "jacob",
    "stripe_group_checkout_url": "https://buy.stripe.com/group",
    "manychat_link": "https://m.me/jacob",
    "stripe_group_url": None,
    "stripe_app_url": None,
    "stripe_app_calls_url": None,
    "stripe_solo_url": None,
    "stripe_solo_calls_url": None,
}

_DOCS = [
    {
        "slug": "terms",
        "title": "Terms",
        "version": "1.0",
        "effective_date": "2026-01-01",
        "body": "Full terms body",
        "required_at_signup": True,
        "required_at_intake": False,
        "sort_order": 1,
    },
    {
        "slug": "parq",
        "title": "PAR-Q",
        "version": "2.0",
        "effective_date": "2026-01-01",
        "body": "Par-q body",
        "required_at_signup": False,
        "required_at_intake": True,
        "sort_order": 2,
    },
]


class CoachingPublicTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(app)

    def test_me_coach_public_returns_mapped_shopfront(self):
        with _patch_db({"coaching_coaches": [_COACH]}):
            resp = self.client.get("/coaching/me-coach-public")
        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertEqual(body["coach_id"], "coach-1")
        self.assertEqual(body["brand_name"], "Coach Lab")
        self.assertEqual(body["stripe_group_checkout_url"], "https://buy.stripe.com/group")
        # falls back to checkout url when stripe_group_url is null
        self.assertEqual(body["stripe_group_url"], "https://buy.stripe.com/group")
        self.assertIsNone(body["ig_handle"])
        self.assertTrue(body["multi_tier_enabled"])
        # tier_* tables absent -> graceful empty arrays (fresh-tenant fallback)
        self.assertEqual(body["tier_configs"], [])
        self.assertEqual(body["tier_feature_assignments"], [])

    def test_me_coach_public_empty_when_no_coach(self):
        with _patch_db({"coaching_coaches": []}):
            resp = self.client.get("/coaching/me-coach-public")
        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertIsNone(body["coach_id"])
        self.assertEqual(body["brand_name"], "Coach Lab")

    def test_legal_docs_list(self):
        with _patch_db({"coaching_legal_documents": _DOCS}):
            resp = self.client.get("/coaching/legal-docs")
        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertEqual(len(body["docs"]), 2)
        # list mode omits body
        self.assertNotIn("body", body["docs"][0])
        self.assertEqual(body["required_at_signup"], [{"slug": "terms", "version": "1.0"}])
        self.assertEqual(body["required_at_intake"], [{"slug": "parq", "version": "2.0"}])

    def test_legal_docs_single_with_body(self):
        with _patch_db({"coaching_legal_documents": _DOCS}):
            resp = self.client.get("/coaching/legal-docs?slug=terms")
        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertEqual(body["doc"]["slug"], "terms")
        self.assertIn("body", body["doc"])

    def test_legal_docs_not_found(self):
        with _patch_db({"coaching_legal_documents": _DOCS}):
            resp = self.client.get("/coaching/legal-docs?slug=missing")
        self.assertEqual(resp.status_code, 404)
        self.assertEqual(resp.json()["slug"], "missing")


class TwoOnOnePresaleCapacityTests(unittest.TestCase):
    def test_effective_max_starts_at_200(self):
        from app.services.coaching_public import effective_2on1_presale_max

        self.assertEqual(effective_2on1_presale_max(0), 200)
        self.assertEqual(effective_2on1_presale_max(199), 200)

    def test_effective_max_expands_by_20_when_tier_fills(self):
        from app.services.coaching_public import effective_2on1_presale_max

        self.assertEqual(effective_2on1_presale_max(200), 220)
        self.assertEqual(effective_2on1_presale_max(219), 220)
        self.assertEqual(effective_2on1_presale_max(220), 240)
        self.assertEqual(effective_2on1_presale_max(239), 240)

    def test_stats_never_block_at_200(self):
        from app.services import coaching_public

        leads = [
            {"id": f"lead-{i}", "card_saved_at": "2026-06-01T00:00:00+00:00"}
            for i in range(200)
        ]
        with _patch_db({"coaching_2on1_presale_leads": leads}):
            stats = coaching_public.get_2on1_presale_stats()
        self.assertEqual(stats["count"], 200)
        self.assertEqual(stats["max"], 220)
        self.assertFalse(stats["full"])

    def test_capture_requires_card_for_jacob_nuno(self):
        from app.services import coaching_public

        with self.assertRaises(ValueError) as ctx:
            coaching_public.capture_2on1_presale_lead(
                phone="+15551234567",
                name="Test",
                source="jacob-and-nuno",
            )
        self.assertEqual(str(ctx.exception), "card_required")


if __name__ == "__main__":
    unittest.main()
