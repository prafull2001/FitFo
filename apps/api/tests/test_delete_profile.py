import unittest
from unittest import mock

from app.services import supabase_db


class DeleteProfileTests(unittest.TestCase):
    def test_delete_profile_runs_full_cleanup_and_removes_profile(self) -> None:
        profile_id = "11111111-1111-1111-1111-111111111111"
        supa = mock.Mock()
        table = supa.table
        table.return_value.select.return_value.eq.return_value.limit.return_value.execute.return_value = mock.Mock(
            data=[{"id": profile_id, "email": "user@fitfo.app"}]
        )
        table.return_value.delete.return_value.eq.return_value.execute.return_value = mock.Mock(
            data=[]
        )
        table.return_value.update.return_value.eq.return_value.execute.return_value = mock.Mock(
            data=[]
        )
        table.return_value.delete.return_value.in_.return_value.execute.return_value = mock.Mock(
            data=[]
        )

        with mock.patch.object(supabase_db, "get_supabase", return_value=supa), mock.patch.object(
            supabase_db, "remove_profile_avatar_object"
        ), mock.patch.object(
            supabase_db, "_delete_user_rows"
        ) as delete_user_rows, mock.patch.object(
            supabase_db, "_delete_profile_id_rows"
        ) as delete_profile_rows, mock.patch.object(
            supabase_db, "_delete_referrals_for_profile"
        ) as delete_referrals, mock.patch.object(
            supabase_db, "_unlink_coaching_profile_references"
        ) as unlink_coaching, mock.patch(
            "app.services.coaching_client.release_clients_for_profile"
        ), mock.patch(
            "app.services.coaching_client.release_entitlements_for_profile"
        ), mock.patch(
            "app.services.coaching_2on1_launch.release_launch_redemption_for_profile"
        ), mock.patch(
            "app.services.coaching_community.release_community_members_for_profile"
        ):
            snapshot = supabase_db.delete_profile(profile_id)

        self.assertEqual(snapshot["id"], profile_id)
        unlink_coaching.assert_called_once_with(profile_id)
        delete_user_rows.assert_any_call("lift_set_logs", profile_id)
        delete_user_rows.assert_any_call("active_workout_sessions", profile_id)
        delete_profile_rows.assert_any_call("coaching_chat_message_likes", profile_id)
        delete_referrals.assert_called_once_with(profile_id)
        table.assert_any_call("profiles")
        table.return_value.delete.return_value.eq.assert_any_call("id", profile_id)


if __name__ == "__main__":
    unittest.main()
