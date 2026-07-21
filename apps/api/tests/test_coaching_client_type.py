"""Client type resolution: 1:1 coaching vs coaching community."""

from __future__ import annotations

import unittest

from app.services import coaching_client_migration as migration


class ResolveClientTypeTests(unittest.TestCase):
    def test_defaults_to_one_on_one(self):
        """1:1 is the default product — an unmarked client is a coaching client."""
        self.assertEqual(migration.resolve_client_type(None), "one_on_one")
        self.assertEqual(migration.resolve_client_type(""), "one_on_one")
        self.assertEqual(migration.resolve_client_type("   "), "one_on_one")

    def test_explicit_pick_is_honored(self):
        self.assertEqual(migration.resolve_client_type("community"), "community")
        self.assertEqual(migration.resolve_client_type("one_on_one"), "one_on_one")
        self.assertEqual(migration.resolve_client_type("COMMUNITY"), "community")

    def test_explicit_aliases(self):
        for alias in ("1:1", "1on1", "one-on-one", "private", "coaching"):
            self.assertEqual(migration.resolve_client_type(alias), "one_on_one", alias)
        for alias in ("coaching_community", "coaching-community"):
            self.assertEqual(migration.resolve_client_type(alias), "community", alias)

    def test_community_origin_is_inferred(self):
        """Anyone arriving through a community entry point is a member."""
        for origin in (
            "fitfo.app/community",
            "https://www.fitfo.app/community",
            "/community",
            "https://fitfo.app/community/jacob-and-nuno",
            "community",
            "web_community_signup",
        ):
            self.assertEqual(
                migration.resolve_client_type(None, origin=origin), "community", origin
            )

    def test_non_community_origin_stays_one_on_one(self):
        for origin in (
            "fitfo.app/jacob-and-nuno",
            "https://fitfo.app/",
            "coach_dashboard",
            "instagram",
            "",
        ):
            self.assertEqual(
                migration.resolve_client_type(None, origin=origin), "one_on_one", origin
            )

    def test_explicit_pick_beats_origin(self):
        """A coach correcting the type in the modal overrides where they came from."""
        self.assertEqual(
            migration.resolve_client_type("one_on_one", origin="fitfo.app/community"),
            "one_on_one",
        )
        self.assertEqual(
            migration.resolve_client_type("community", origin="fitfo.app/jacob"),
            "community",
        )

    def test_unrecognized_type_falls_back_to_origin(self):
        """Garbage in the type field must not silently become a 1:1 slot."""
        self.assertEqual(
            migration.resolve_client_type("bogus", origin="fitfo.app/community"),
            "community",
        )
        self.assertEqual(migration.resolve_client_type("bogus"), "one_on_one")


if __name__ == "__main__":
    unittest.main()
