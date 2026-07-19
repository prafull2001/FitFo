from __future__ import annotations

import unittest
from unittest.mock import MagicMock, patch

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


class SoloPresaleScarcityTests(unittest.TestCase):
    def test_display_in_rounds_to_50_or_100(self):
        from app.services.coaching_public import marketing_presale_in_display

        self.assertEqual(marketing_presale_in_display(0), 0)
        self.assertEqual(marketing_presale_in_display(1), 50)
        self.assertEqual(marketing_presale_in_display(49), 50)
        self.assertEqual(marketing_presale_in_display(74), 50)
        self.assertEqual(marketing_presale_in_display(75), 100)
        self.assertEqual(marketing_presale_in_display(140), 100)
        self.assertEqual(marketing_presale_in_display(160), 200)

    def test_spot_cap_fills_slowly(self):
        from app.services.coaching_public import effective_presale_spot_cap

        # Empty page fills toward 50; once we claim ~50 in, wave expands to 100.
        self.assertEqual(effective_presale_spot_cap(0), 50)
        self.assertEqual(effective_presale_spot_cap(1), 100)
        self.assertEqual(effective_presale_spot_cap(49), 100)
        self.assertEqual(effective_presale_spot_cap(74), 100)
        self.assertEqual(effective_presale_spot_cap(75), 200)
        self.assertEqual(effective_presale_spot_cap(160), 300)

    def test_presale_in_count_uses_all_waitlist_leads(self):
        from app.services.coaching_public import public_presale_in_count

        leads = [
            {
                "id": f"lead-{i}",
                "coach_id": "coach-jesse",
                "phone": f"+1555000{i:04d}",
            }
            for i in range(58)
        ] + [
            {
                "id": "lead-card-1",
                "coach_id": "coach-jesse",
                "phone": "+15559999001",
                "card_saved_at": "2026-07-01T00:00:00Z",
            },
            {
                "id": "lead-card-2",
                "coach_id": "coach-jesse",
                "phone": "+15559999002",
                "card_saved_at": "2026-07-02T00:00:00Z",
            },
        ]
        with patch(
            "app.services.coaching_public.fetch_community_presale_leads",
            return_value=leads,
        ):
            self.assertEqual(public_presale_in_count("coach-jesse"), 60)

    def test_presale_in_count_excludes_live_rsvp_sources(self):
        from app.services.coaching_public import public_presale_in_count

        leads = [
            {
                "id": "waitlist-1",
                "coach_id": "coach-jesse",
                "phone": "+15551110001",
                "source": "storefront_reserve",
            },
            {
                "id": "live-1",
                "coach_id": "coach-jesse",
                "phone": "+15551110002",
                "source": "live",
            },
            {
                "id": "webinar-1",
                "coach_id": "coach-jesse",
                "phone": "+15551110003",
                "source": "webinar",
            },
        ]
        with patch(
            "app.services.coaching_public.fetch_community_presale_leads",
            return_value=leads,
        ):
            self.assertEqual(public_presale_in_count("coach-jesse"), 1)

    def test_presale_stats_returns_none_for_unknown_handle(self):
        from app.services.coaching_public import get_presale_stats

        with _patch_db({"coaching_coaches": []}):
            stats = get_presale_stats("nobody")
        self.assertIsNone(stats)

    def test_capture_requires_card_for_any_2on1_source(self):
        from app.services import coaching_public

        for source in ("jacob-and-nuno", "other-source", None):
            with self.assertRaises(ValueError) as ctx:
                coaching_public.capture_2on1_presale_lead(
                    phone="+15551234567",
                    name="Test",
                    source=source,
                )
            self.assertEqual(str(ctx.exception), "card_required")


class StorefrontRoutePersonalizationTests(unittest.TestCase):
    def test_reorder_duo_puts_url_coach_first(self):
        from app.services.coaching_public import _reorder_duo_for_coach

        duo = {
            "layout": "equal",
            "coaches": [
                {"coachId": "nuno-id", "name": "Nuno"},
                {"coachId": "jacob-id", "name": "Jacob"},
            ],
        }
        reordered = _reorder_duo_for_coach(duo, "jacob-id")
        self.assertEqual(reordered["coaches"][0]["name"], "Jacob")
        self.assertEqual(reordered["coaches"][1]["name"], "Nuno")

    def test_merge_route_profile_overlays_visiting_fields(self):
        from app.services.coaching_public import _merge_route_profile

        base = {
            "display_name": "Nuno & Jacob",
            "one_line_promise": "Let's get jacked",
            "social_links": {"instagram_url": "https://instagram.com/nunoliftz"},
        }
        visiting = {
            "display_name": "Jacob",
            "one_line_promise": "Train with Jacob",
            "profile_photo_url": "https://cdn.example/jacob.jpg",
            "social_links": {"instagram_url": "https://instagram.com/jacob"},
        }
        merged = _merge_route_profile(base, visiting)
        self.assertEqual(merged["display_name"], "Jacob")
        self.assertEqual(merged["one_line_promise"], "Train with Jacob")
        self.assertEqual(merged["profile_photo_url"], "https://cdn.example/jacob.jpg")
        self.assertEqual(
            merged["social_links"]["instagram_url"],
            "https://instagram.com/jacob",
        )

    def test_finalize_storefront_for_route(self):
        from app.services.coaching_public import _finalize_storefront_for_route

        payload = {
            "coach_id": "nuno-id",
            "handle": "nunoliftz",
            "coaching_duo": {
                "layout": "equal",
                "coaches": [
                    {"coachId": "nuno-id", "name": "Nuno"},
                    {"coachId": "jacob-id", "name": "Jacob"},
                ],
            },
            "public_profile": {
                "display_name": "Nuno",
                "one_line_promise": "Nuno promise",
            },
            "share_photo_url": "https://cdn.example/nuno.jpg",
        }
        visiting = {
            "display_name": "Jacob",
            "one_line_promise": "Jacob promise",
            "profile_photo_url": "https://cdn.example/jacob.jpg",
        }
        out = _finalize_storefront_for_route(
            payload,
            coach_id="jacob-id",
            handle="jacoboestreichercoaching",
            route_profile=visiting,
        )
        self.assertEqual(out["coach_id"], "jacob-id")
        self.assertEqual(out["handle"], "jacoboestreichercoaching")
        self.assertEqual(out["coaching_duo"]["coaches"][0]["name"], "Jacob")
        self.assertEqual(out["public_profile"]["one_line_promise"], "Jacob promise")
        self.assertEqual(out["share_photo_url"], "https://cdn.example/jacob.jpg")


class PublicMemberCountJacobNunoTests(unittest.TestCase):
    def test_jacob_nuno_uses_card_down_2on1_total(self) -> None:
        from app.services import coaching_public as cp

        with (
            patch.object(cp, "get_coaching_supabase", return_value=object()),
            patch.object(cp, "_count_2on1_presale_card_spots", return_value=120) as count,
        ):
            total = cp.public_member_count("coach-jacob", handle="jacob")
        self.assertEqual(total, 120)
        count.assert_called_once()

    def test_other_coaches_keep_clients_plus_presale(self) -> None:
        from app.services import coaching_public as cp

        with (
            patch.object(cp, "community_member_coach_ids", return_value=["c1"]),
            patch.object(cp, "fetch_community_presale_leads", return_value=[{}, {}]),
            patch.object(cp, "get_coaching_supabase") as get_supa,
        ):
            table = get_supa.return_value.table.return_value
            table.select.return_value.in_.return_value.eq.return_value.execute.return_value = (
                _FakeResult([{"id": "a"}, {"id": "b"}, {"id": "c"}])
            )
            total = cp.public_member_count("c1", handle="jesse")
        self.assertEqual(total, 5)


class PublicMemberAvatarUrlsTests(unittest.TestCase):
    def test_prefers_profiles_with_avatar_urls(self) -> None:
        from app.services import coaching_public as cp

        profiles_table = MagicMock()
        profiles_table.select.return_value.in_.return_value.execute.return_value = (
            _FakeResult(
                [
                    {"avatar_url": "https://cdn.example/a.jpg"},
                    {"avatar_url": ""},
                    {"avatar_url": "https://cdn.example/b.jpg"},
                    {"avatar_url": "https://cdn.example/a.jpg"},
                ]
            )
        )

        clients_table = MagicMock()
        clients_table.select.return_value.in_.return_value.eq.return_value.execute.return_value = (
            _FakeResult([{"profile_id": "p1"}, {"profile_id": "p2"}])
        )

        members_table = MagicMock()
        members_table.select.return_value.in_.return_value.eq.return_value.execute.return_value = (
            _FakeResult([])
        )

        supa = MagicMock()

        def table(name: str):
            if name == "coaching_clients":
                return clients_table
            if name == "coaching_community_members":
                return members_table
            if name == "profiles":
                return profiles_table
            return MagicMock()

        supa.table.side_effect = table

        with (
            patch.object(cp, "community_member_coach_ids", return_value=["c1"]),
            patch.object(cp, "get_coaching_supabase", return_value=supa),
            patch(
                "app.services.coaching_community.get_default_community",
                return_value=None,
            ),
        ):
            urls = cp.public_member_avatar_urls("c1", limit=4)

        self.assertEqual(
            urls,
            ["https://cdn.example/a.jpg", "https://cdn.example/b.jpg"],
        )


if __name__ == "__main__":
    unittest.main()
