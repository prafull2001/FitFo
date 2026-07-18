import unittest
from datetime import datetime, timezone

from app.services import coaching_nightly_outreach as nightly


class NightlyOutreachKindTests(unittest.TestCase):
    def test_kind_buckets_use_eastern_date(self) -> None:
        # 2026-07-19 02:30 UTC = still 2026-07-18 in US Eastern
        ts = datetime(2026, 7, 19, 2, 30, tzinfo=timezone.utc)
        night = nightly.nightly_date_et(now=ts)
        self.assertEqual(night, "2026-07-18")
        self.assertEqual(
            nightly.live_join_kind("coach-1", night=night),
            "coach-live-join-coach-1-2026-07-18",
        )
        self.assertEqual(
            nightly.thankyou_kind("coach-1", night=night),
            "coach-live-thankyou-coach-1-2026-07-18",
        )

    def test_live_join_and_thankyou_are_distinct(self) -> None:
        night = "2026-07-18"
        self.assertNotEqual(
            nightly.live_join_kind("c1", night=night),
            nightly.thankyou_kind("c1", night=night),
        )


if __name__ == "__main__":
    unittest.main()
