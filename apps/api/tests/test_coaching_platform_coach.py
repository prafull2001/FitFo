from __future__ import annotations

import unittest

from app.services.coaching_platform_coach import (
    FITFO_PRO_NUTRITION_COACH_ID,
    is_platform_coach,
)


class CoachingPlatformCoachTests(unittest.TestCase):
    def test_detects_platform_coach_by_id(self) -> None:
        self.assertTrue(
            is_platform_coach({"coach_id": FITFO_PRO_NUTRITION_COACH_ID})
        )

    def test_detects_platform_coach_by_handle(self) -> None:
        self.assertTrue(is_platform_coach({"handle": "fitfo-pro"}))

    def test_creator_coach_is_not_platform(self) -> None:
        self.assertFalse(
            is_platform_coach(
                {
                    "coach_id": "coach-real-1",
                    "handle": "jacoboestreichercoaching",
                    "coach_name": "Jacob Oestreicher",
                }
            )
        )


if __name__ == "__main__":
    unittest.main()
