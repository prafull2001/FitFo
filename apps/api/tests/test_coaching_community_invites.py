"""Unit tests for community invite helpers (no Stripe / DB)."""

from __future__ import annotations

import unittest

from app.services import coaching_community_invites as invites


class NormalizeInviteCodeTests(unittest.TestCase):
    def test_normalizes_and_strips(self):
        self.assertEqual(invites.normalize_invite_code(" ab-12cd "), "AB12CD")

    def test_rejects_short_or_empty(self):
        self.assertIsNone(invites.normalize_invite_code("ab"))
        self.assertIsNone(invites.normalize_invite_code(""))
        self.assertIsNone(invites.normalize_invite_code(None))


class InviteLinkTests(unittest.TestCase):
    def test_link_includes_handle_and_code(self):
        link = invites.invite_link("ABC12345", coach_handle="jesse")
        self.assertIn("/jesse?", link)
        self.assertIn("invite=ABC12345", link)


if __name__ == "__main__":
    unittest.main()
