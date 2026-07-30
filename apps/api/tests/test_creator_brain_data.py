"""Creator Brain Data tab storage helpers."""

from __future__ import annotations

import unittest
from unittest import mock

from app.services import creator_brain_data as data


class NormalizeUrlTests(unittest.TestCase):
    def test_strips_query_and_fragment(self):
        self.assertEqual(
            data._normalize_url("https://www.tiktok.com/@x/video/1?lang=en#t"),
            "https://www.tiktok.com/@x/video/1",
        )


class DailyProgressTests(unittest.TestCase):
    def test_reconciles_phantom_counter_to_history(self):
        blob = data._empty_blob()
        blob["daily"] = {"date": data._today_key(), "scraped_today": 100}
        blob["urls"] = {}
        with mock.patch.object(data, "_load_blob", return_value=blob), mock.patch.object(
            data, "_persist_blob"
        ) as persist:
            progress = data.daily_progress(coach_id="c1", handle="jacob")
        self.assertEqual(progress["scraped_today"], 0)
        self.assertEqual(progress["remaining_today"], progress["daily_cap"])
        persist.assert_called()

    def test_brain_seeded_urls_do_not_consume_daily_quota(self):
        blob = data._empty_blob()
        today = data._today_key()
        blob["daily"] = {"date": today, "scraped_today": 5}
        blob["urls"] = {
            "https://www.tiktok.com/@x/video/1": {
                "handle": "x",
                "source": "brain",
                "first_scraped_at": f"{today}T12:00:00+00:00",
            },
            "https://www.tiktok.com/@x/video/2": {
                "handle": "x",
                "source": "manual",
                "first_scraped_at": f"{today}T12:00:00+00:00",
            },
        }
        with mock.patch.object(data, "_load_blob", return_value=blob), mock.patch.object(
            data, "_persist_blob"
        ):
            progress = data.daily_progress(coach_id="c1", handle="x")
        self.assertEqual(progress["scraped_today"], 1)


class SeedFromBrainTests(unittest.TestCase):
    def test_builds_tiktok_urls_from_ingestion_ids(self):
        with mock.patch.object(
            data.coaching_creator_brain,
            "_row",
            return_value={
                "source_handle": "jacoboestreichercoaching",
                "ingestion_state": {"ingested_video_ids": ["111", "222"]},
            },
        ):
            urls = data._seed_urls_from_brain("c1", handle="jacoboestreichercoaching")
        self.assertEqual(len(urls), 2)
        self.assertIn(
            "https://www.tiktok.com/@jacoboestreichercoaching/video/111",
            urls,
        )
        self.assertEqual(urls[next(iter(urls))]["source"], "brain")


class AutoCronTests(unittest.TestCase):
    def test_empty_blob_defaults_cron_on(self):
        self.assertTrue(data._empty_blob()["autopilot"]["enabled"])

    def test_enabled_cron_coaches_includes_disabled_with_handle(self):
        rows = [
            {
                "coach_id": "jesse",
                "source_handle": "jesse_wilson7",
                "data_scrape": {
                    "autopilot": {"enabled": False, "finished_reason": "stopped"}
                },
            }
        ]
        with mock.patch.object(data, "get_coaching_supabase") as supa, mock.patch.object(
            data, "ensure_data_cron_enabled"
        ) as ensure:
            table = mock.Mock()
            supa.return_value.table.return_value = table
            table.select.return_value.execute.return_value = mock.Mock(data=rows)
            out = data._enabled_cron_coaches()
        self.assertEqual(out, [{"coach_id": "jesse", "handle": "jesse_wilson7"}])
        ensure.assert_called_once_with(coach_id="jesse", handle="jesse_wilson7")


if __name__ == "__main__":
    unittest.main()
