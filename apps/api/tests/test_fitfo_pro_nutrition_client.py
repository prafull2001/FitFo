"""FitFo Pro self-serve nutrition client provisioning."""

import unittest
from unittest.mock import MagicMock, patch

from app.services import coaching_client


class EnsureNutritionClientTests(unittest.TestCase):
    def test_pro_user_gets_platform_coach_client(self) -> None:
        pro_client = {
            "id": "client-pro",
            "coach_id": coaching_client._FITFO_PRO_NUTRITION_COACH_ID,
            "source": "fitfo_pro",
            "status": "active",
        }
        with (
            patch(
                "app.services.supabase_db.get_profile_by_id",
                return_value={"id": "prof-1"},
            ),
            patch(
                "app.services.fitfo_pro_access.profile_has_fitfo_pro_access",
                return_value=True,
            ),
            patch.object(
                coaching_client, "_profile_has_paid_coaching", return_value=False
            ),
            patch.object(
                coaching_client,
                "resolve_fitfo_pro_nutrition_coach_id",
                return_value=coaching_client._FITFO_PRO_NUTRITION_COACH_ID,
            ),
            patch.object(
                coaching_client, "get_client_by_profile", return_value=None
            ),
            patch.object(
                coaching_client, "ensure_client_for_coach", return_value=pro_client
            ) as ensure_coach,
        ):
            result = coaching_client.ensure_nutrition_client_for_profile("prof-1")

        self.assertEqual(result, pro_client)
        ensure_coach.assert_called_once_with(
            "prof-1", coaching_client._FITFO_PRO_NUTRITION_COACH_ID
        )

    def test_paid_coaching_keeps_coach_roster(self) -> None:
        coaching_row = {
            "id": "client-coach",
            "coach_id": "coach-1",
            "source": "stripe",
            "status": "active",
        }
        with (
            patch(
                "app.services.supabase_db.get_profile_by_id",
                return_value={"id": "prof-1"},
            ),
            patch(
                "app.services.fitfo_pro_access.profile_has_fitfo_pro_access",
                return_value=True,
            ),
            patch.object(
                coaching_client, "_profile_has_paid_coaching", return_value=True
            ),
            patch.object(
                coaching_client,
                "ensure_client_for_profile",
                return_value=coaching_row,
            ),
            patch.object(
                coaching_client, "ensure_client_for_coach"
            ) as ensure_coach,
        ):
            result = coaching_client.ensure_nutrition_client_for_profile("prof-1")

        self.assertEqual(result, coaching_row)
        ensure_coach.assert_not_called()

    def test_resolve_creates_platform_coach_when_missing(self) -> None:
        empty = MagicMock()
        empty.data = []
        upsert = MagicMock()
        table = MagicMock()
        table.select.return_value.eq.return_value.limit.return_value.execute.return_value = (
            empty
        )
        table.upsert.return_value.execute.return_value = upsert

        with patch.object(
            coaching_client, "get_coaching_supabase", return_value=MagicMock(table=lambda _n: table)
        ):
            coach_id = coaching_client.resolve_fitfo_pro_nutrition_coach_id()

        self.assertEqual(coach_id, coaching_client._FITFO_PRO_NUTRITION_COACH_ID)
        table.upsert.assert_called()


if __name__ == "__main__":
    unittest.main()
