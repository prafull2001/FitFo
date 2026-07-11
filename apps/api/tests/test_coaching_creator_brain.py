"""Creator Brain: handle parsing, section normalization, build lifecycle."""

from __future__ import annotations

import unittest
from unittest import mock

from app.services import coaching_creator_brain as brain


class DefaultHandleTests(unittest.TestCase):
    def test_from_tiktok_url(self):
        self.assertEqual(
            brain.default_handle({"tiktok_url": "https://www.tiktok.com/@nunoliftz"}),
            "nunoliftz",
        )
        self.assertEqual(
            brain.default_handle({"tiktok_url": "https://tiktok.com/@jacob.coach?lang=en"}),
            "jacob.coach",
        )

    def test_bare_handle_and_missing(self):
        self.assertEqual(brain.default_handle({"tiktok_url": "@nunoliftz"}), "nunoliftz")
        self.assertIsNone(brain.default_handle({"tiktok_url": ""}))
        self.assertIsNone(brain.default_handle({}))
        self.assertIsNone(brain.default_handle({"tiktok_url": "https://instagram.com/x"}))


class NormalizeSectionsTests(unittest.TestCase):
    def test_all_eight_sections_always_present(self):
        raw = {
            "programming_philosophy": {
                "summary": "High-frequency full body.",
                "points": ["Train each muscle 2-3x/week", ""],
                "evidence": ["hit it twice a week minimum"],
                "confidence": "high",
            },
            "never_recommends": "not-a-dict",
        }
        sections = brain._normalize_sections(raw)
        self.assertEqual(len(sections), len(brain.SECTION_ORDER))
        prog = sections["programming_philosophy"]
        self.assertEqual(prog["title"], "Programming philosophy")
        self.assertEqual(prog["points"], ["Train each muscle 2-3x/week"])
        self.assertEqual(prog["confidence"], "high")
        never = sections["never_recommends"]
        self.assertEqual(never["points"], [])
        self.assertEqual(never["confidence"], "low")

    def test_caps_and_invalid_confidence(self):
        raw = {
            "exercise_preferences": {
                "summary": "s",
                "points": [f"p{i}" for i in range(20)],
                "evidence": [f"q{i}" for i in range(9)],
                "confidence": "certain",
            }
        }
        section = brain._normalize_sections(raw)["exercise_preferences"]
        self.assertEqual(len(section["points"]), 8)
        self.assertEqual(len(section["evidence"]), 3)
        self.assertEqual(section["confidence"], "low")


class StartBuildTests(unittest.TestCase):
    def test_requires_a_handle(self):
        with mock.patch.object(brain, "_row", return_value=None):
            with self.assertRaises(brain.CreatorBrainError):
                brain.start_build({"id": "c1", "tiktok_url": ""}, None)

    def test_falls_back_to_profile_handle(self):
        with mock.patch.object(brain, "_row", return_value=None), mock.patch.object(
            brain, "_upsert", side_effect=lambda cid, patch: {"coach_id": cid, **patch}
        ) as upsert:
            result = brain.start_build(
                {"id": "c1", "tiktok_url": "https://tiktok.com/@nunoliftz"}, None
            )
        self.assertEqual(result["status"], "running")
        self.assertEqual(result["source_handle"], "nunoliftz")
        self.assertEqual(upsert.call_args.args[0], "c1")

    def test_explicit_handle_wins_and_is_cleaned(self):
        with mock.patch.object(brain, "_row", return_value=None), mock.patch.object(
            brain, "_upsert", side_effect=lambda cid, patch: {"coach_id": cid, **patch}
        ):
            result = brain.start_build({"id": "c1"}, "@JacobCoach")
        self.assertEqual(result["source_handle"], "JacobCoach")

    def test_rejects_double_start_while_running(self):
        from datetime import datetime, timezone

        running_row = {
            "status": "running",
            "started_at": datetime.now(timezone.utc).isoformat(),
        }
        with mock.patch.object(brain, "_row", return_value=running_row):
            with self.assertRaises(brain.CreatorBrainError):
                brain.start_build({"id": "c1"}, "jacob")

    def test_stale_running_row_can_restart(self):
        stale_row = {"status": "running", "started_at": "2026-01-01T00:00:00+00:00"}
        with mock.patch.object(brain, "_row", return_value=stale_row), mock.patch.object(
            brain, "_upsert", side_effect=lambda cid, patch: {"coach_id": cid, **patch}
        ):
            result = brain.start_build({"id": "c1"}, "jacob")
        self.assertEqual(result["status"], "running")


class RunBuildTests(unittest.IsolatedAsyncioTestCase):
    async def test_happy_path_stores_completed_sections(self):
        corpus = {
            "videos_found": 42,
            "captions": ["cap one", "cap two"],
            "transcripts": ["I never program behind-the-neck presses"],
        }
        llm_out = {
            "never_recommends": {
                "summary": "Avoids risky shoulder positions.",
                "points": ["Never programs behind-the-neck presses"],
                "evidence": ["I never program behind-the-neck presses"],
                "confidence": "high",
            }
        }
        upserts: list = []
        with mock.patch.object(brain, "_gather_corpus", mock.AsyncMock(return_value=corpus)), \
            mock.patch.object(brain.llm_json, "chat_json", mock.AsyncMock(return_value=llm_out)), \
            mock.patch.object(brain, "_upsert", side_effect=lambda cid, patch: upserts.append(patch) or {}):
            await brain.run_build("c1", "jacob")

        final = upserts[-1]
        self.assertEqual(final["status"], "completed")
        self.assertEqual(len(final["sections"]), len(brain.SECTION_ORDER))
        self.assertEqual(
            final["sections"]["never_recommends"]["points"],
            ["Never programs behind-the-neck presses"],
        )
        self.assertEqual(final["source_stats"]["stage"], "done")

    async def test_scrape_failure_lands_on_row_not_raised(self):
        upserts: list = []
        with mock.patch.object(
            brain, "_gather_corpus", mock.AsyncMock(side_effect=brain.CreatorBrainError("no_videos_found"))
        ), mock.patch.object(brain, "_upsert", side_effect=lambda cid, patch: upserts.append(patch) or {}):
            await brain.run_build("c1", "jacob")
        self.assertEqual(upserts[-1]["status"], "failed")
        self.assertIn("no_videos_found", upserts[-1]["error"])

    async def test_empty_distillation_fails_build(self):
        corpus = {"videos_found": 3, "captions": ["x"], "transcripts": []}
        with mock.patch.object(brain, "_gather_corpus", mock.AsyncMock(return_value=corpus)), \
            mock.patch.object(brain.llm_json, "chat_json", mock.AsyncMock(return_value={})), \
            mock.patch.object(brain, "_upsert", side_effect=lambda cid, patch: patch) as upsert:
            await brain.run_build("c1", "jacob")
        self.assertEqual(upsert.call_args.args[1]["status"], "failed")


class RouterImportTests(unittest.TestCase):
    def test_coaching_coach_imports_creator_brain_service(self):
        from app.routers import coaching_coach

        self.assertTrue(hasattr(coaching_coach, "coaching_creator_brain"))


class IsEnabledForTests(unittest.TestCase):
    def test_handle_allowlist(self):
        self.assertTrue(brain.is_enabled_for({"id": "c1", "handle": "jacob"}))

    def test_email_allowlist_on_slim_coach_row(self):
        self.assertTrue(
            brain.is_enabled_for(
                {"id": "c1", "handle": "legacy", "email": "jacob@fitfo.app"}
            )
        )

    def test_loads_email_when_token_auth_returns_id_and_handle_only(self):
        mock_table = mock.MagicMock()
        mock_table.select.return_value.eq.return_value.limit.return_value.execute.return_value.data = [
            {"id": "c1", "handle": "legacy", "email": "jacob@fitfo.app"}
        ]
        with mock.patch.object(brain, "get_coaching_supabase") as mock_supa:
            mock_supa.return_value.table.return_value = mock_table
            self.assertTrue(brain.is_enabled_for({"id": "c1", "handle": "legacy"}))

    def test_unrelated_coach(self):
        with mock.patch(
            "app.services.coaching_cohort._jacob_nuno_coach_ids",
            return_value=frozenset(),
        ), mock.patch.object(brain, "get_coaching_supabase") as mock_supa:
            mock_table = mock.MagicMock()
            mock_table.select.return_value.eq.return_value.limit.return_value.execute.return_value.data = [
                {"id": "c1", "handle": "solo", "email": "solo@example.com"}
            ]
            mock_supa.return_value.table.return_value = mock_table
            self.assertFalse(brain.is_enabled_for({"id": "c1", "handle": "solo"}))


if __name__ == "__main__":
    unittest.main()
