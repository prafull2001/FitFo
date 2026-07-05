"""Unit tests for account_merge service."""

import unittest
from unittest.mock import patch

from app.services import account_merge

TARGET = {
    "id": "target-1",
    "phone": "+15551230000",
    "apple_user_id": None,
    "google_user_id": None,
    "email": "target@example.com",
    "password_set_at": None,
}

SOURCE = {
    "id": "source-2",
    "phone": None,
    "apple_user_id": "apple-sub",
    "google_user_id": None,
    "email": None,
    "password_set_at": None,
}


class AccountMergeServiceTests(unittest.TestCase):
    def test_merge_moves_data_deletes_source_and_transfers_auth(self) -> None:
        with (
            patch(
                "app.services.supabase_db.get_profile_by_id",
                side_effect=[TARGET, SOURCE, {**TARGET, "apple_user_id": "apple-sub"}],
            ),
            patch(
                "app.services.supabase_db.reassign_profile_owned_data",
                return_value={"completed_workouts": 2},
            ) as reassign,
            patch("app.services.supabase_db.delete_profile") as delete_profile,
            patch("app.services.supabase_db.apply_profile_auth_transfer") as apply_auth,
        ):
            result = account_merge.merge_profiles("target-1", "source-2")

        reassign.assert_called_once_with("source-2", "target-1")
        delete_profile.assert_called_once_with("source-2")
        apply_auth.assert_called_once_with(
            "target-1", {"apple_user_id": "apple-sub"}
        )
        self.assertEqual(result["summary"]["completed_workouts"], 2)
        self.assertEqual(result["profile"]["apple_user_id"], "apple-sub")

    def test_merge_rejects_same_account(self) -> None:
        with self.assertRaises(account_merge.AccountMergeSameAccountError):
            account_merge.merge_profiles("same-id", "same-id")


if __name__ == "__main__":
    unittest.main()
