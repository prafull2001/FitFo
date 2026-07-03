import unittest
from unittest.mock import MagicMock, patch

from app.services import supabase_db


class ProfileExistsByPhoneTests(unittest.TestCase):
    def setUp(self) -> None:
        supabase_db._PHONE_EXISTS_CACHE.clear()

    def test_returns_true_when_profile_matches_any_lookup_key(self) -> None:
        mock_supa = MagicMock()
        mock_query = MagicMock()
        mock_supa.table.return_value = mock_query
        mock_query.select.return_value = mock_query
        mock_query.in_.return_value = mock_query
        mock_query.limit.return_value = mock_query
        mock_query.execute.return_value = MagicMock(data=[{"id": "profile-1"}])

        with patch.object(supabase_db, "get_supabase", return_value=mock_supa):
            self.assertTrue(supabase_db.profile_exists_by_phone("+15551234567"))

        mock_query.select.assert_called_once_with("id")
        mock_query.in_.assert_called_once()
        in_call = mock_query.in_.call_args[0]
        self.assertEqual(in_call[0], "phone")
        self.assertIn("+15551234567", in_call[1])

    def test_returns_false_when_no_profile_matches(self) -> None:
        mock_supa = MagicMock()
        mock_query = MagicMock()
        mock_supa.table.return_value = mock_query
        mock_query.select.return_value = mock_query
        mock_query.in_.return_value = mock_query
        mock_query.limit.return_value = mock_query
        mock_query.execute.return_value = MagicMock(data=[])

        with patch.object(supabase_db, "get_supabase", return_value=mock_supa):
            self.assertFalse(supabase_db.profile_exists_by_phone("+15559876543"))

    def test_uses_cache_on_repeat_lookup(self) -> None:
        mock_supa = MagicMock()
        mock_query = MagicMock()
        mock_supa.table.return_value = mock_query
        mock_query.select.return_value = mock_query
        mock_query.in_.return_value = mock_query
        mock_query.limit.return_value = mock_query
        mock_query.execute.return_value = MagicMock(data=[{"id": "profile-1"}])

        with patch.object(supabase_db, "get_supabase", return_value=mock_supa):
            self.assertTrue(supabase_db.profile_exists_by_phone("+15551234567"))
            self.assertTrue(supabase_db.profile_exists_by_phone("+15551234567"))

        mock_supa.table.assert_called_once()


class GetProfileByPhoneTests(unittest.TestCase):
    def test_uses_single_in_query_instead_of_per_key_loop(self) -> None:
        mock_supa = MagicMock()
        mock_query = MagicMock()
        mock_supa.table.return_value = mock_query
        mock_query.select.return_value = mock_query
        mock_query.in_.return_value = mock_query
        mock_query.limit.return_value = mock_query
        mock_query.execute.return_value = MagicMock(
            data=[{"id": "profile-1", "phone": "+15551234567", "full_name": "Test"}]
        )

        with patch.object(supabase_db, "get_supabase", return_value=mock_supa), patch.object(
            supabase_db, "_attach_profile_onboarding", side_effect=lambda row: row
        ):
            profile = supabase_db.get_profile_by_phone("+15551234567")

        self.assertEqual(profile["id"], "profile-1")
        mock_query.in_.assert_called_once()
        mock_supa.table.assert_called_once()


if __name__ == "__main__":
    unittest.main()
