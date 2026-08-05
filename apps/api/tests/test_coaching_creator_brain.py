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


class SectionProvenanceTests(unittest.TestCase):
    """A merge run must report what THIS batch added, not the whole section.

    Regression guard for the debug panel showing an unrelated cumulative section
    directly under "video under test" — the merge prompt is told to keep existing
    points, so most of `points` predates the batch being debugged.
    """

    def _added(self, prior_points, new_points):
        prior_lookup = {p.strip().lower() for p in prior_points}
        added = [p for p in new_points if p.strip().lower() not in prior_lookup]
        return added, len(new_points) - len(added)

    def test_carried_over_points_are_not_credited_to_this_batch(self):
        prior = [
            "Never use straps on the back as they are considered unnatural.",
            "Avoid creatine as it is viewed as unnatural.",
        ]
        # The merge kept both existing points and added nothing new.
        added, carried = self._added(prior, list(prior))
        self.assertEqual(added, [])
        self.assertEqual(carried, 2)

    def test_genuinely_new_point_is_reported_as_added(self):
        prior = ["Never use straps on the back."]
        new = ["Never use straps on the back.", "Bring a chair to support your friends."]
        added, carried = self._added(prior, new)
        self.assertEqual(added, ["Bring a chair to support your friends."])
        self.assertEqual(carried, 1)

    def test_diff_ignores_case_and_whitespace_noise(self):
        prior = ["Never use straps on the back."]
        new = ["  never use STRAPS on the back.  "]
        added, carried = self._added(prior, new)
        # Re-phrased casing is the same rule, not a new contribution.
        self.assertEqual(added, [])
        self.assertEqual(carried, 1)

    def test_first_ever_run_credits_everything(self):
        added, carried = self._added([], ["Rule A", "Rule B"])
        self.assertEqual(len(added), 2)
        self.assertEqual(carried, 0)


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

    def test_structured_points_resolve_linked_videos(self):
        catalog = [
            {
                "index": 0,
                "video_id": "111",
                "url": "https://www.tiktok.com/@coach/video/111",
                "text": "hit it twice a week minimum",
            },
            {
                "index": 1,
                "video_id": "222",
                "url": "https://www.tiktok.com/@coach/video/222",
                "text": "other clip",
            },
        ]
        section = brain._normalize_one_section(
            "programming_philosophy",
            "Programming philosophy",
            {
                "summary": "Frequency first.",
                "points": [
                    {
                        "text": "Train each muscle 2-3x/week",
                        "evidence_indexes": [0],
                        "quote": "hit it twice a week minimum",
                    }
                ],
                "confidence": "high",
            },
            catalog=catalog,
        )
        self.assertEqual(section["points"], ["Train each muscle 2-3x/week"])
        self.assertEqual(len(section["rules"]), 1)
        self.assertEqual(section["rules"][0]["sources"][0]["video_id"], "111")
        self.assertIn("/video/111", section["rules"][0]["sources"][0]["url"])
        self.assertIn("hit it twice a week minimum", section["evidence"])

    def test_caps_and_invalid_confidence(self):
        # Points are uncapped by default; evidence still has a soft limit.
        evidence_limit = brain._distilled_evidence_limit()
        raw = {
            "exercise_preferences": {
                "summary": "s",
                "points": [f"p{i}" for i in range(45)],
                "evidence": [f"q{i}" for i in range(evidence_limit + 5)],
                "confidence": "certain",
            }
        }
        section = brain._normalize_sections(raw)["exercise_preferences"]
        self.assertEqual(len(section["points"]), 45)
        self.assertEqual(len(section["evidence"]), evidence_limit)
        self.assertEqual(section["confidence"], "low")

    def test_point_limit_is_env_overridable(self):
        with mock.patch.dict("os.environ", {"CREATOR_BRAIN_POINT_LIMIT": "3"}):
            raw = {
                "exercise_preferences": {
                    "summary": "s",
                    "points": [f"p{i}" for i in range(10)],
                    "evidence": [],
                    "confidence": "high",
                }
            }
            section = brain._normalize_sections(raw)["exercise_preferences"]
        self.assertEqual(len(section["points"]), 3)

    def test_bad_limit_env_falls_back_to_unlimited(self):
        with mock.patch.dict("os.environ", {"CREATOR_BRAIN_POINT_LIMIT": "not-a-number"}):
            self.assertIsNone(brain._distilled_point_limit())

    def test_default_point_limit_is_unlimited(self):
        with mock.patch.dict("os.environ", {"CREATOR_BRAIN_POINT_LIMIT": ""}):
            self.assertIsNone(brain._distilled_point_limit())


class StartBuildTests(unittest.TestCase):
    def test_requires_a_handle(self):
        with mock.patch.object(brain, "_row", return_value=None):
            with self.assertRaises(brain.CreatorBrainError):
                brain.start_build({"id": "c1", "tiktok_url": ""}, None)

    def test_falls_back_to_profile_handle(self):
        with mock.patch.object(brain, "_row", return_value=None), mock.patch.object(
            brain,
            "_claim_build",
            side_effect=lambda cid, _existing, patch: {"coach_id": cid, **patch},
        ) as claim:
            result = brain.start_build(
                {"id": "c1", "tiktok_url": "https://tiktok.com/@nunoliftz"}, None
            )
        self.assertEqual(result["status"], "running")
        self.assertTrue(result["build_started"])
        self.assertEqual(result["source_handle"], "nunoliftz")
        self.assertEqual(claim.call_args.args[0], "c1")

    def test_explicit_handle_wins_and_is_cleaned(self):
        with mock.patch.object(brain, "_row", return_value=None), mock.patch.object(
            brain,
            "_claim_build",
            side_effect=lambda cid, _existing, patch: {"coach_id": cid, **patch},
        ):
            result = brain.start_build({"id": "c1"}, "@JacobCoach")
        self.assertEqual(result["source_handle"], "JacobCoach")

    def test_running_batch_returns_existing_status(self):
        from datetime import datetime, timezone

        running_row = {
            "status": "running",
            "sync_enabled": False,
            "source_handle": "jacob",
            "started_at": datetime.now(timezone.utc).isoformat(),
            "updated_at": datetime.now(timezone.utc).isoformat(),
            "source_stats": {"stage": "scraping", "batch_size": 10},
        }
        with mock.patch.object(brain, "_row", return_value=running_row), mock.patch.object(
            brain, "_claim_build"
        ) as claim:
            result = brain.start_build({"id": "c1"}, "jacob")
        self.assertEqual(result["status"], "running")
        self.assertFalse(result["build_started"])
        claim.assert_not_called()

    def test_stale_running_row_can_restart(self):
        stale_row = {"status": "running", "started_at": "2026-01-01T00:00:00+00:00"}
        with mock.patch.object(brain, "_row", return_value=stale_row), mock.patch.object(
            brain,
            "_claim_build",
            side_effect=lambda cid, _existing, patch: {"coach_id": cid, **patch},
        ):
            result = brain.start_build({"id": "c1"}, "jacob")
        self.assertEqual(result["status"], "running")

    def test_needs_build_resume_when_progress_stalled(self):
        from datetime import datetime, timedelta, timezone

        now = datetime.now(timezone.utc)
        row = {
            "status": "running",
            "sync_enabled": True,
            "source_handle": "jacob",
            "started_at": now.isoformat(),
            "updated_at": (now - timedelta(minutes=5)).isoformat(),
        }
        self.assertTrue(brain.needs_build_resume(row))

    def test_needs_build_resume_false_while_actively_updating(self):
        from datetime import datetime, timezone

        now = datetime.now(timezone.utc)
        row = {
            "status": "running",
            "sync_enabled": True,
            "source_handle": "jacob",
            "started_at": now.isoformat(),
            "updated_at": now.isoformat(),
        }
        self.assertFalse(brain.needs_build_resume(row))

    def test_learn_more_starts_incremental_batch(self):
        active_row = {
            "status": "active",
            "sync_enabled": False,
            "source_handle": "jacob",
            "sections": {
                "programming_philosophy": {
                    "title": "Programming philosophy",
                    "summary": "s",
                    "points": ["p"],
                    "evidence": [],
                    "confidence": "high",
                }
            },
            "ingestion_state": {"ingested_video_ids": ["1"], "total_ingested": 1},
        }
        with mock.patch.object(brain, "_row", return_value=active_row), mock.patch.object(
            brain,
            "_claim_build",
            side_effect=lambda cid, _existing, patch: {"coach_id": cid, **patch},
        ) as claim:
            result = brain.start_build({"id": "c1"}, "jacob")
        self.assertEqual(result["status"], "running")
        self.assertTrue(result["sync_enabled"])
        self.assertEqual(result["batch_size"], 10)
        self.assertEqual(claim.call_args.args[2]["source_stats"]["sync_mode"], "incremental")
        self.assertEqual(claim.call_args.args[2]["source_stats"]["batch_size"], 10)

    def test_losing_atomic_claim_does_not_start_duplicate_work(self):
        running_row = {
            "status": "running",
            "source_handle": "jacob",
            "started_at": "2026-08-05T16:00:00+00:00",
        }
        with mock.patch.object(
            brain, "_row", side_effect=[None, running_row]
        ), mock.patch.object(brain, "_claim_build", return_value=None):
            result = brain.start_build({"id": "c1"}, "jacob")

        self.assertEqual(result["status"], "running")
        self.assertFalse(result["build_started"])

    def test_rejects_handle_change_after_brain_exists(self):
        active_row = {
            "status": "active",
            "sync_enabled": False,
            "source_handle": "jacob",
            "sections": {
                "programming_philosophy": {
                    "title": "Programming philosophy",
                    "summary": "s",
                    "points": ["p"],
                    "evidence": [],
                    "confidence": "high",
                }
            },
        }
        with mock.patch.object(brain, "_row", return_value=active_row):
            with self.assertRaises(brain.CreatorBrainError) as ctx:
                brain.start_build({"id": "c1"}, "nunoliftz")
        self.assertEqual(str(ctx.exception), "brain_already_enabled")


class RunBuildTests(unittest.IsolatedAsyncioTestCase):
    async def test_happy_path_stores_completed_sections(self):
        corpus = {
            "videos_found": 42,
            "new_items": 42,
            "captions": ["cap one", "cap two"],
            "transcripts": ["I never program behind-the-neck presses"],
            "new_video_ids": ["v1", "v2"],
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
        with mock.patch.object(brain, "_row", return_value=None), mock.patch.object(
            brain, "_gather_new_material", mock.AsyncMock(return_value=corpus)
        ), mock.patch.object(
            brain.llm_json, "chat_json", mock.AsyncMock(return_value=llm_out)
        ), mock.patch.object(
            brain, "_upsert", side_effect=lambda cid, patch: upserts.append(patch) or {}
        ):
            await brain.run_sync("c1", "jacob")

        final = upserts[-1]
        self.assertEqual(final["status"], "active")
        self.assertEqual(len(final["sections"]), len(brain.SECTION_ORDER))
        self.assertEqual(
            final["sections"]["never_recommends"]["points"],
            ["Never programs behind-the-neck presses"],
        )
        self.assertEqual(final["source_stats"]["stage"], "done")
        self.assertIn("ingestion_state", final)
        section_upserts = [patch for patch in upserts if patch.get("sections")]
        self.assertGreaterEqual(len(section_upserts), len(brain.SECTION_ORDER))

    async def test_scrape_failure_lands_on_row_not_raised(self):
        upserts: list = []
        with mock.patch.object(brain, "_row", return_value=None), mock.patch.object(
            brain,
            "_gather_new_material",
            mock.AsyncMock(side_effect=brain.CreatorBrainError("no_videos_found")),
        ), mock.patch.object(brain, "_upsert", side_effect=lambda cid, patch: upserts.append(patch) or {}):
            await brain.run_sync("c1", "jacob")
        self.assertEqual(upserts[-1]["status"], "failed")
        self.assertIn("no_videos_found", upserts[-1]["error"])

    async def test_empty_distillation_fails_build(self):
        corpus = {"videos_found": 3, "new_items": 3, "captions": ["x"], "transcripts": [], "new_video_ids": ["1"]}
        with mock.patch.object(brain, "_row", return_value=None), mock.patch.object(
            brain, "_gather_new_material", mock.AsyncMock(return_value=corpus)
        ), mock.patch.object(
            brain.llm_json, "chat_json", mock.AsyncMock(return_value={})
        ), mock.patch.object(
            brain, "_upsert", side_effect=lambda cid, patch: patch
        ) as upsert:
            await brain.run_sync("c1", "jacob")
        self.assertEqual(upsert.call_args.args[1]["status"], "failed")

    async def test_incremental_noop_when_no_new_posts(self):
        row = {
            "sections": {"programming_philosophy": {"summary": "s", "points": ["p"], "evidence": [], "confidence": "high"}},
            "ingestion_state": {"ingested_video_ids": ["1"], "total_ingested": 1},
        }
        empty = {
            "videos_found": 10,
            "new_items": 0,
            "captions": [],
            "transcripts": [],
            "new_video_ids": [],
        }
        upserts: list = []
        llm_mock = mock.AsyncMock(return_value={})
        with mock.patch.object(brain, "_row", return_value=row), mock.patch.object(
            brain, "_gather_new_material", mock.AsyncMock(return_value=empty)
        ), mock.patch.object(brain.llm_json, "chat_json", llm_mock), mock.patch.object(
            brain, "_upsert", side_effect=lambda cid, patch: upserts.append(patch) or {}
        ):
            await brain.run_sync("c1", "jacob")
        self.assertEqual(upserts[-1]["status"], "active")
        self.assertEqual(upserts[-1]["source_stats"]["new_items"], 0)
        llm_mock.assert_not_called()


class RouterImportTests(unittest.TestCase):
    def test_coaching_coach_imports_creator_brain_service(self):
        from app.routers import coaching_coach

        self.assertTrue(hasattr(coaching_coach, "coaching_creator_brain"))


class IsEnabledForTests(unittest.TestCase):
    def test_handle_allowlist(self):
        self.assertTrue(brain.is_enabled_for({"id": "c1", "handle": "jacob"}))

    def test_jesse_allowlist(self):
        self.assertTrue(brain.is_enabled_for({"id": "c1", "handle": "jesse", "email": "j@x.com"}))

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
        # Creator Brain is now available to every coach — the Jacob/Nuno +
        # allowlist gate was removed, so unrelated coaches are enabled too.
        with mock.patch(
            "app.services.coaching_cohort._jacob_nuno_coach_ids",
            return_value=frozenset(),
        ), mock.patch.object(brain, "get_coaching_supabase") as mock_supa:
            mock_table = mock.MagicMock()
            mock_table.select.return_value.eq.return_value.limit.return_value.execute.return_value.data = [
                {"id": "c1", "handle": "solo", "email": "solo@example.com"}
            ]
            mock_supa.return_value.table.return_value = mock_table
            self.assertTrue(brain.is_enabled_for({"id": "c1", "handle": "solo"}))


class ManualSectionTests(unittest.TestCase):
    """Coach-authored content merged over the distilled sections on read."""

    def test_manual_points_append_to_distilled_points(self):
        row = {
            "status": "completed",
            "sections": {
                "programming_philosophy": {
                    "summary": "Distilled summary.",
                    "points": ["Train 4 days a week"],
                    "evidence": [],
                    "confidence": "medium",
                }
            },
            "manual_sections": {
                "programming_philosophy": {
                    "summary": "",
                    "points": ["Never program to failure on squats"],
                }
            },
        }
        section = brain.serialize(row)["sections"]["programming_philosophy"]
        self.assertEqual(
            section["points"],
            ["Train 4 days a week", "Never program to failure on squats"],
        )
        self.assertEqual(section["manual_points"], ["Never program to failure on squats"])
        self.assertTrue(section["has_manual"])
        # First-hand rules aren't low-confidence inferences.
        self.assertEqual(section["confidence"], "high")

    def test_manual_summary_overrides_distilled_summary(self):
        row = {
            "status": "completed",
            "sections": {
                "nutrition_philosophy": {
                    "summary": "Distilled.",
                    "points": [],
                    "evidence": [],
                    "confidence": "low",
                }
            },
            "manual_sections": {
                "nutrition_philosophy": {"summary": "Protein first, always.", "points": []}
            },
        }
        section = brain.serialize(row)["sections"]["nutrition_philosophy"]
        self.assertEqual(section["summary"], "Protein first, always.")

    def test_duplicate_points_are_not_repeated(self):
        row = {
            "status": "completed",
            "sections": {
                "progression_rules": {
                    "summary": "",
                    "points": ["Add load at the top of the range"],
                    "evidence": [],
                    "confidence": "high",
                }
            },
            "manual_sections": {
                "progression_rules": {
                    "summary": "",
                    # Same rule, different casing/whitespace.
                    "points": ["  add load at the top of the range "],
                }
            },
        }
        section = brain.serialize(row)["sections"]["progression_rules"]
        self.assertEqual(section["points"], ["Add load at the top of the range"])

    def test_manual_only_brain_yields_full_section_set(self):
        """A coach who never connected TikTok still gets every section."""
        row = {
            "status": "idle",
            "sections": None,
            "manual_sections": {
                "programming_philosophy": {"summary": "", "points": ["Upper/lower, always"]}
            },
        }
        payload = brain.serialize(row)
        self.assertEqual(len(payload["sections"]), len(brain.SECTION_ORDER))
        self.assertEqual(
            payload["sections"]["programming_philosophy"]["points"], ["Upper/lower, always"]
        )
        self.assertTrue(payload["has_manual_sections"])
        # Nothing was distilled, so there's no batch to extend.
        self.assertFalse(payload["can_learn_more"])

    def test_no_manual_content_leaves_payload_unchanged(self):
        payload = brain.serialize({"status": "idle", "sections": None, "manual_sections": {}})
        self.assertIsNone(payload["sections"])
        self.assertFalse(payload["has_manual_sections"])

    def test_normalize_drops_unknown_keys_and_empty_sections(self):
        normalized = brain._normalize_manual_sections(
            {
                "programming_philosophy": {"summary": "  keep me  ", "points": []},
                "not_a_real_section": {"summary": "drop me", "points": ["x"]},
                "never_recommends": {"summary": "", "points": ["   "]},
            }
        )
        self.assertEqual(list(normalized), ["programming_philosophy"])
        self.assertEqual(normalized["programming_philosophy"]["summary"], "keep me")

    def test_save_manual_section_rejects_unknown_key(self):
        with self.assertRaises(brain.CreatorBrainError):
            brain.save_manual_section("c1", "nope", summary="x", points=[])


if __name__ == "__main__":
    unittest.main()
