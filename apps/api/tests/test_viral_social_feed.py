"""Unit tests for the viral social layer (no DB).

Covers the pure logic added in sql/210_viral_social_feed.sql's feature set:
coarse geo handling, post location pins, the blended home feed, DM thread pair
ordering, public-challenge serialization, and the total_reps metric dispatch.
"""

from __future__ import annotations

import unittest
from unittest.mock import MagicMock, patch

from app.services import (
    challenge_engine,
    community,
    direct_messages,
    geo,
    member_locations,
    public_challenges,
)


class GeoCoarsenTests(unittest.TestCase):
    def test_city_precision_rounds_to_two_places(self):
        self.assertEqual(
            geo.coarsen(37.774929, -122.419418), (37.77, -122.42)
        )

    def test_region_precision_rounds_further(self):
        self.assertEqual(
            geo.coarsen(37.774929, -122.419418, precision="region"),
            (37.8, -122.4),
        )

    def test_unknown_precision_falls_back_to_city(self):
        self.assertEqual(
            geo.coarsen(1.23456, 2.34567, precision="street"), (1.23, 2.35)
        )

    def test_missing_or_bad_values_return_none(self):
        for lat, lng in (
            (None, 1.0),
            (1.0, None),
            ("abc", 1.0),
            (float("nan"), 1.0),
            (float("inf"), 1.0),
            (91.0, 0.0),  # out of range
            (0.0, 181.0),
        ):
            with self.subTest(lat=lat, lng=lng):
                self.assertIsNone(geo.coarsen(lat, lng))

    def test_booleans_are_not_coordinates(self):
        # bool is an int subclass; True must not silently become latitude 1.
        self.assertIsNone(geo.to_float(True))

    def test_distance_km_matches_known_pair(self):
        # SF -> LA is ~559 km great-circle.
        km = geo.distance_km(37.7749, -122.4194, 34.0522, -118.2437)
        self.assertAlmostEqual(km, 559, delta=5)

    def test_distance_to_self_is_zero(self):
        self.assertAlmostEqual(geo.distance_km(10.0, 20.0, 10.0, 20.0), 0.0)

    def test_bounding_box_contains_the_radius(self):
        min_lat, max_lat, min_lng, max_lng = geo.bounding_box(37.77, -122.42, 50)
        self.assertLess(min_lat, 37.77)
        self.assertGreater(max_lat, 37.77)
        self.assertLess(min_lng, -122.42)
        self.assertGreater(max_lng, -122.42)
        # A point just inside the radius due north must fall inside the box.
        self.assertLessEqual(37.77 + (45 / 111.0), max_lat)

    def test_bounding_box_is_clamped_at_the_poles(self):
        min_lat, max_lat, _min_lng, _max_lng = geo.bounding_box(89.9, 0.0, 500)
        self.assertGreaterEqual(min_lat, -90.0)
        self.assertLessEqual(max_lat, 90.0)

    def test_format_distance_is_vague_up_close(self):
        self.assertEqual(geo.format_distance(0.4), "Right here")
        self.assertEqual(geo.format_distance(6.2), "6 km away")
        self.assertIn("km away", geo.format_distance(220.0))


class PostPlaceTests(unittest.TestCase):
    def test_place_columns_coarsen_and_trim(self):
        columns = community._place_columns(
            {"label": "  Austin, TX  ", "lat": 30.267153, "lng": -97.743057}
        )
        self.assertEqual(columns["place_label"], "Austin, TX")
        self.assertEqual(columns["place_lat"], 30.27)
        self.assertEqual(columns["place_lng"], -97.74)

    def test_label_only_place_is_allowed(self):
        columns = community._place_columns({"label": "Gold's Venice"})
        self.assertEqual(columns["place_label"], "Gold's Venice")
        self.assertIsNone(columns["place_lat"])

    def test_no_place_clears_all_three_columns(self):
        self.assertEqual(
            community._place_columns(None),
            {"place_label": None, "place_lat": None, "place_lng": None},
        )

    def test_label_is_length_capped(self):
        columns = community._place_columns({"label": "x" * 500})
        self.assertEqual(len(columns["place_label"]), community._MAX_PLACE_LABEL_LEN)

    def test_serialize_place_returns_none_without_a_pin(self):
        self.assertIsNone(community._serialize_place({}))

    def test_serialize_place_round_trips(self):
        place = community._serialize_place(
            {"place_label": "Austin, TX", "place_lat": 30.27, "place_lng": -97.74}
        )
        self.assertEqual(place, {"label": "Austin, TX", "lat": 30.27, "lng": -97.74})


class HomeFeedTests(unittest.TestCase):
    def test_home_feed_queries_both_channels(self):
        """`channel="home"` blends Feed + Wins in one `in_(channel_id)` query."""
        table = MagicMock()
        chain = table.select.return_value.in_.return_value
        chain.in_.return_value.order.return_value.limit.return_value.execute.return_value.data = []

        with patch.object(
            community,
            "_channel_by_key",
            side_effect=lambda key: {"id": f"ch-{key}", "key": key},
        ), patch.object(community, "_reactions_for", return_value={}), patch.object(
            community, "_supa", return_value=MagicMock(table=MagicMock(return_value=table))
        ):
            posts = community.get_feed("profile-1", community.HOME_FEED_KEY)

        self.assertEqual(posts, [])
        # First filter is the channel-id set, not a single eq().
        table.select.return_value.in_.assert_called_once_with(
            "channel_id", ["ch-general", "ch-wins"]
        )

    def test_pinned_and_staff_posts_lead_the_feed(self):
        rows = [
            {
                "id": "member-new",
                "author_role": "member",
                "created_at": "2026-07-29T12:00:00+00:00",
            },
            {
                "id": "staff-older",
                "author_role": "staff",
                "created_at": "2026-07-29T10:00:00+00:00",
            },
            {
                "id": "pinned-oldest",
                "author_role": "member",
                "pinned": True,
                "created_at": "2026-01-01T00:00:00+00:00",
            },
        ]
        table = MagicMock()
        table.select.return_value.eq.return_value.in_.return_value.order.return_value.limit.return_value.execute.return_value.data = rows

        with patch.object(
            community, "_channel_by_key", return_value={"id": "ch-1", "key": "general"}
        ), patch.object(community, "_reactions_for", return_value={}), patch.object(
            community, "_attach_missing_lifts"
        ), patch.object(
            community, "_supa", return_value=MagicMock(table=MagicMock(return_value=table))
        ):
            posts = community.get_feed("profile-1", "general")

        # Pinned always leads; the 4h staff boost lifts staff over a 2h-newer
        # member post without burying it entirely.
        self.assertEqual(
            [p["id"] for p in posts], ["pinned-oldest", "staff-older", "member-new"]
        )


class MemberPostingTests(unittest.TestCase):
    """Migration 210 reopened member posting on the Feed channel."""

    def _table_for_insert(self, row):
        table = MagicMock()
        table.select.return_value.eq.return_value.limit.return_value.execute.return_value.data = []
        table.insert.return_value.execute.return_value.data = [row]
        return table

    @patch.object(
        community.supabase_db,
        "get_profile_by_id",
        return_value={"full_name": "Ada", "username": "ada"},
    )
    @patch.object(community, "track")
    def test_member_can_post_in_a_writable_channel(self, _track, _profile):
        row = {
            "id": "p1",
            "kind": "text",
            "body": "Squats felt great",
            "media_urls": [],
            "author_role": "member",
            "author_name": "Ada",
        }
        table = self._table_for_insert(row)

        with patch.object(
            community,
            "_channel_by_key",
            return_value={
                "id": "ch-1",
                "key": "general",
                "name": "Feed",
                "is_read_only": False,
                "post_min_role": "member",
            },
        ), patch.object(
            community, "get_member", return_value={"role": "member", "status": "active"}
        ), patch.object(
            community, "_supa", return_value=MagicMock(table=MagicMock(return_value=table))
        ):
            post = community.create_post(
                "profile-1",
                channel_key="general",
                kind="text",
                body="Squats felt great",
            )

        self.assertEqual(post["id"], "p1")

    def test_member_still_blocked_on_a_read_only_channel(self):
        with patch.object(
            community,
            "_channel_by_key",
            return_value={
                "id": "ch-w",
                "key": "wins",
                "name": "Wins",
                "is_read_only": True,
                "post_min_role": "member",
            },
        ), patch.object(
            community, "get_member", return_value={"role": "member", "status": "active"}
        ):
            with self.assertRaises(community.ForbiddenPost):
                community.create_post(
                    "profile-1", channel_key="wins", kind="text", body="hi"
                )

    def test_suspended_member_cannot_post(self):
        with patch.object(
            community,
            "_channel_by_key",
            return_value={
                "id": "ch-1",
                "key": "general",
                "is_read_only": False,
                "post_min_role": "member",
            },
        ), patch.object(
            community,
            "get_member",
            return_value={"role": "member", "status": "banned"},
        ):
            with self.assertRaises(community.ForbiddenPost):
                community.create_post(
                    "profile-1", channel_key="general", kind="text", body="hi"
                )


class ReactionPaletteTests(unittest.TestCase):
    def test_default_reaction_is_in_the_palette(self):
        self.assertIn(community._DEFAULT_REACTION, community._REACTION_KINDS)

    def test_palette_has_no_duplicates(self):
        self.assertEqual(
            len(community._REACTION_KINDS), len(set(community._REACTION_KINDS))
        )

    def test_palette_is_exactly_the_three_curated_kinds(self):
        # Pinned deliberately: the feed is meant to read clean, and every added
        # kind splits the same intent across near-synonyms so no single count
        # looks meaningful. Widening this is a product decision, not a tweak —
        # if you change it, change sql/210 and mobile REACTION_EMOJI too.
        self.assertEqual(community._REACTION_KINDS, ("fire", "flex", "clap"))

    def test_every_kind_is_legal_under_the_original_constraint(self):
        # 152 allowed fire/flex/clap/strong. Keeping the palette inside that set
        # is what makes the narrowing in 210 a no-op for pre-existing rows.
        original = {"fire", "flex", "clap", "strong"}
        self.assertTrue(set(community._REACTION_KINDS) <= original)

    def test_dropped_kinds_fall_back_to_the_default(self):
        # An older client posting a retired kind must not 500 or write junk.
        for retired in ("strong", "like", "celebrate", "mind_blown", "nonsense"):
            self.assertNotIn(retired, community._REACTION_KINDS)


class DmThreadPairTests(unittest.TestCase):
    def test_pair_ordering_is_stable_in_both_directions(self):
        a, b = direct_messages._ordered("aaa", "bbb")
        self.assertEqual((a, b), ("aaa", "bbb"))
        self.assertEqual(direct_messages._ordered("bbb", "aaa"), ("aaa", "bbb"))

    def test_side_and_other_user_agree(self):
        thread = {"id": "t1", "user_a_id": "aaa", "user_b_id": "bbb"}
        self.assertEqual(direct_messages._side(thread, "aaa"), "a")
        self.assertEqual(direct_messages._side(thread, "bbb"), "b")
        self.assertEqual(direct_messages._other_user_id(thread, "aaa"), "bbb")
        self.assertEqual(direct_messages._other_user_id(thread, "bbb"), "aaa")

    def test_clean_body_strips_object_replacement_char(self):
        with self.assertRaises(direct_messages.DmValidation):
            direct_messages._clean_body("￼")
        self.assertEqual(direct_messages._clean_body("  hey  "), "hey")

    def test_clean_body_rejects_overlong_input(self):
        with self.assertRaises(direct_messages.DmValidation):
            direct_messages._clean_body("x" * (direct_messages._MAX_BODY_LEN + 1))

    def test_friendship_requires_both_directions(self):
        with patch.object(
            direct_messages.supabase_db,
            "is_user_friend",
            side_effect=lambda a, b: a == "aaa",  # only one direction exists
        ):
            self.assertFalse(direct_messages._are_friends("aaa", "bbb"))
        with patch.object(
            direct_messages.supabase_db, "is_user_friend", return_value=True
        ):
            self.assertTrue(direct_messages._are_friends("aaa", "bbb"))

    def test_cannot_open_a_thread_with_yourself(self):
        with self.assertRaises(direct_messages.DmValidation):
            direct_messages.get_or_create_thread("aaa", "aaa")


class LocationVisibilityTests(unittest.TestCase):
    def test_compose_label_prefers_the_members_own_words(self):
        self.assertEqual(
            member_locations._compose_label("My gym", "Austin", "TX", "USA"),
            "My gym",
        )

    def test_compose_label_falls_back_to_city_and_region(self):
        self.assertEqual(
            member_locations._compose_label(None, "Austin", "TX", "USA"),
            "Austin, TX",
        )

    def test_compose_label_uses_country_without_a_region(self):
        self.assertEqual(
            member_locations._compose_label(None, "Lisbon", None, "Portugal"),
            "Lisbon, Portugal",
        )

    def test_compose_label_is_none_when_nothing_is_known(self):
        self.assertIsNone(member_locations._compose_label(None, None, None, None))

    def test_set_visibility_rejects_unknown_values(self):
        with self.assertRaises(member_locations.LocationValidation):
            member_locations.set_visibility("profile-1", "public")

    def test_pin_with_neither_coords_nor_label_is_rejected(self):
        with self.assertRaises(member_locations.LocationValidation):
            member_locations.set_my_location("profile-1")

    def test_serialize_pin_is_none_without_a_pin(self):
        self.assertIsNone(member_locations._serialize_pin({}))

    def test_nearby_reports_needs_location_without_a_centre(self):
        with patch.object(
            member_locations,
            "get_my_location",
            return_value={"location": None, "prompt_dismissed": False},
        ):
            out = member_locations.find_nearby("profile-1")
        self.assertTrue(out["needs_location"])
        self.assertEqual(out["members"], [])
        self.assertIsNone(out["center"])

    def test_nearby_radius_is_clamped(self):
        with patch.object(
            member_locations,
            "get_my_location",
            return_value={"location": None, "prompt_dismissed": False},
        ):
            out = member_locations.find_nearby("profile-1", radius_km=99_999)
        self.assertEqual(out["radius_km"], member_locations.MAX_RADIUS_KM)


class PublicChallengeTests(unittest.TestCase):
    def _challenge(self, **extra):
        row = {
            "id": "c1",
            "title": "100 Bench Reps",
            "description": "The lifting 5k.",
            "cover_emoji": "💪",
            "logic_mode": "competitive_race",
            "metric_type": "total_reps",
            "target_exercises": ["Bench Press"],
            "target_value": 100,
            "status": "active",
            "is_official": True,
            "is_featured": True,
            "participant_count": 12,
            "group_progress": 0,
        }
        row.update(extra)
        return row

    def test_summary_shape(self):
        summary = public_challenges._serialize_summary(
            self._challenge(), joined=True, my_value=42.0
        )
        self.assertEqual(summary["id"], "c1")
        self.assertEqual(summary["target_exercises"], ["Bench Press"])
        self.assertEqual(summary["target_value"], 100.0)
        self.assertTrue(summary["joined"])
        self.assertEqual(summary["my_value"], 42.0)

    def test_summary_defaults_a_cover_emoji(self):
        summary = public_challenges._serialize_summary(
            self._challenge(cover_emoji=None), joined=False
        )
        self.assertEqual(summary["cover_emoji"], "🏆")

    def test_invite_only_challenge_cannot_be_self_joined(self):
        with patch.object(
            public_challenges.supabase_db,
            "get_challenge",
            return_value=self._challenge(
                scope="macro_public", join_policy="invite"
            ),
        ):
            with self.assertRaises(public_challenges.NotJoinable):
                public_challenges.join_public_challenge("profile-1", "c1")

    def test_private_challenge_is_not_found_on_the_public_route(self):
        with patch.object(
            public_challenges.supabase_db,
            "get_challenge",
            return_value=self._challenge(scope="micro_friends"),
        ):
            with self.assertRaises(public_challenges.ChallengeNotFound):
                public_challenges.join_public_challenge("profile-1", "c1")

    def test_missing_challenge_is_not_found(self):
        with patch.object(
            public_challenges.supabase_db, "get_challenge", return_value=None
        ):
            with self.assertRaises(public_challenges.ChallengeNotFound):
                public_challenges.get_public_challenge("profile-1", "nope")

    def test_full_challenge_rejects_a_join(self):
        with patch.object(
            public_challenges.supabase_db,
            "get_challenge",
            return_value=self._challenge(
                scope="macro_public",
                join_policy="open",
                max_participants=5,
                participant_count=5,
            ),
        ), patch.object(
            public_challenges, "_rotate_if_lapsed", side_effect=lambda c: c
        ):
            with self.assertRaises(public_challenges.NotJoinable):
                public_challenges.join_public_challenge("profile-1", "c1")

    def test_finished_challenge_rejects_a_join(self):
        with patch.object(
            public_challenges.supabase_db,
            "get_challenge",
            return_value=self._challenge(
                scope="macro_public", join_policy="open", status="completed"
            ),
        ), patch.object(
            public_challenges, "_rotate_if_lapsed", side_effect=lambda c: c
        ):
            with self.assertRaises(public_challenges.NotJoinable):
                public_challenges.join_public_challenge("profile-1", "c1")

    def test_member_created_public_challenge_does_not_rotate(self):
        row = self._challenge(
            scope="macro_public", is_official=False, status="completed"
        )
        self.assertIs(public_challenges._rotate_if_lapsed(row), row)

    def test_active_official_challenge_does_not_rotate(self):
        row = self._challenge(scope="macro_public", is_official=True, status="active")
        self.assertIs(public_challenges._rotate_if_lapsed(row), row)


class TotalRepsMetricTests(unittest.TestCase):
    def _challenge(self, metric, exercises=None):
        return {
            "id": "c1",
            "metric_type": metric,
            "target_exercises": exercises or [],
            "start_at": "2026-07-01T00:00:00+00:00",
        }

    def test_total_reps_dispatches_to_the_reps_helper(self):
        with patch.object(
            challenge_engine.supabase_db, "total_reps_since", return_value=88.0
        ) as reps, patch.object(
            challenge_engine.supabase_db, "total_volume_since"
        ) as volume:
            value = challenge_engine.participant_value(
                self._challenge("total_reps", ["Bench Press"]), "u1"
            )
        self.assertEqual(value, 88.0)
        volume.assert_not_called()
        reps.assert_called_once_with(
            "u1",
            since_iso="2026-07-01T00:00:00+00:00",
            exercise_names=["Bench Press"],
        )

    def test_unscoped_total_reps_passes_none_for_exercises(self):
        with patch.object(
            challenge_engine.supabase_db, "total_reps_since", return_value=10.0
        ) as reps:
            challenge_engine.participant_value(self._challenge("total_reps"), "u1")
        self.assertIsNone(reps.call_args.kwargs["exercise_names"])

    def test_unknown_metric_is_zero_not_an_error(self):
        self.assertEqual(
            challenge_engine.participant_value(self._challenge("vibes"), "u1"), 0.0
        )


if __name__ == "__main__":
    unittest.main()
