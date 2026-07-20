import unittest
from unittest import mock

from app.services import coaching_nutrition_service as cns


class NutritionStatusTests(unittest.TestCase):
    def test_nutrition_status_none_when_empty(self):
        status = cns.nutrition_status_from_row(None)
        self.assertEqual(status["status"], "none")

    def test_nutrition_status_meal_plan_wins(self):
        status = cns.nutrition_status_from_row(
            {
                "calories": 2200,
                "nutrition_markdown": "# Plan",
                "meal_plan": {"days": [{}, {}, {}]},
            }
        )
        self.assertEqual(status["status"], "meal_plan")
        self.assertEqual(status["meal_plan_days"], 3)

    def test_nutrition_status_guidance_without_meal_plan(self):
        status = cns.nutrition_status_from_row(
            {"calories": 2000, "nutrition_markdown": "Eat protein first."}
        )
        self.assertEqual(status["status"], "guidance")
        self.assertTrue(status["has_guidance"])


class EnrichmentStatusTests(unittest.TestCase):
    def test_running_when_llm_generating(self):
        self.assertEqual(cns._enrichment_status({"source": "llm_generating"}), "running")

    def test_ready_for_draft_fallback(self):
        self.assertEqual(
            cns._enrichment_status(
                {"source": "draft_fallback", "nutrition_markdown": "# Draft"}
            ),
            "ready",
        )

    def test_completed_for_llm_source(self):
        self.assertEqual(
            cns._enrichment_status({"source": "llm", "nutrition_markdown": "# Plan"}),
            "completed",
        )


class EnrichmentClaimTests(unittest.TestCase):
    def test_finish_claim_is_conditional_on_still_generating(self):
        captured = {"filters": []}

        class _Result:
            data = [{"client_id": "client-1", "calories": 2500}]

        class _Query:
            def select(self, *_args, **_kwargs):
                return self

            def eq(self, key, value):
                captured["filters"].append((key, value))
                return self

            def execute(self):
                return _Result()

        class _Table:
            def update(self, payload):
                captured["payload"] = payload
                return _Query()

        class _Client:
            def table(self, name):
                captured["table"] = name
                return _Table()

        with mock.patch.object(cns, "get_coaching_supabase", return_value=_Client()):
            applied = cns._finish_nutrition_enrichment_claim(
                "client-1",
                {"calories": 2600, "nutrition_markdown": "# Generated"},
                source="llm",
            )

        self.assertTrue(applied)
        self.assertEqual(captured["table"], "coaching_nutrition_targets")
        self.assertEqual(
            captured["filters"],
            [("client_id", "client-1"), ("source", "llm_generating")],
        )
        self.assertEqual(captured["payload"]["calories"], 2600)
        self.assertEqual(captured["payload"]["source"], "llm")

    def test_superseded_enrichment_does_not_prefetch_or_overwrite_coach_edit(self):
        generated = (
            {"calories": 2600, "protein_g": 150, "carbs_g": 399, "fat_g": 45},
            "# Generated",
            {"version": 1},
        )
        with (
            mock.patch.object(
                cns, "_read_targets_row", return_value={"source": "llm_generating"}
            ),
            mock.patch.object(
                cns.coaching_plan_delivery,
                "build_snapshot_for_client",
                return_value={"client_id": "client-1"},
            ),
            mock.patch.object(
                cns.coaching_plan_delivery,
                "generate_nutrition_plan",
                return_value=generated,
            ),
            mock.patch.object(
                cns, "_finish_nutrition_enrichment_claim", return_value=False
            ) as finish,
            mock.patch.object(cns, "prefetch_client_meal_plan") as prefetch,
        ):
            cns.run_nutrition_llm_enrichment("client-1")

        finish.assert_called_once()
        self.assertEqual(finish.call_args.kwargs["source"], "llm")
        prefetch.assert_not_called()

    def test_current_enrichment_claim_commits_then_prefetches(self):
        generated = (
            {"calories": 2500, "protein_g": 150, "carbs_g": 374, "fat_g": 45},
            "# Generated",
            {"version": 1},
        )
        with (
            mock.patch.object(
                cns, "_read_targets_row", return_value={"source": "llm_generating"}
            ),
            mock.patch.object(
                cns.coaching_plan_delivery,
                "build_snapshot_for_client",
                return_value={"client_id": "client-1"},
            ),
            mock.patch.object(
                cns.coaching_plan_delivery,
                "generate_nutrition_plan",
                return_value=generated,
            ),
            mock.patch.object(
                cns, "_finish_nutrition_enrichment_claim", return_value=True
            ) as finish,
            mock.patch.object(cns, "prefetch_client_meal_plan") as prefetch,
        ):
            cns.run_nutrition_llm_enrichment("client-1")

        finish.assert_called_once()
        prefetch.assert_called_once_with("client-1")

    def test_enrichment_failure_only_releases_its_own_claim(self):
        with (
            mock.patch.object(
                cns, "_read_targets_row", return_value={"source": "llm_generating"}
            ),
            mock.patch.object(
                cns.coaching_plan_delivery,
                "build_snapshot_for_client",
                side_effect=RuntimeError("generation failed"),
            ),
            mock.patch.object(
                cns, "_finish_nutrition_enrichment_claim", return_value=False
            ) as finish,
        ):
            cns.run_nutrition_llm_enrichment("client-1")

        finish.assert_called_once_with(
            "client-1", {}, source="draft_fallback"
        )


class EnsureNutritionDraftTests(unittest.TestCase):
    def test_ensure_draft_writes_fallback_when_missing_markdown(self):
        fake_client = {"id": "client-1", "name": "Noah"}
        with (
            mock.patch.object(cns, "_client_by_id", return_value=fake_client),
            mock.patch.object(cns, "ensure_targets", return_value={"client_id": "client-1"}),
            mock.patch.object(
                cns,
                "_read_targets_row",
                side_effect=[{"client_id": "client-1", "calories": 2000}, {"client_id": "client-1"}],
            ),
            mock.patch(
                "app.services.coaching_plan_delivery.build_snapshot_for_client",
                return_value={"goal": "fat_loss"},
            ),
            mock.patch(
                "app.services.coaching_plan_delivery._nutrition_fallback",
                return_value=(
                    {"calories": 2100, "protein_g": 180, "carbs_g": 180, "fat_g": 70},
                    "# Noah nutrition plan",
                    {"version": 1, "title": "Plan", "client_snapshot": [], "macro_table": {"title": "Daily Macro Targets (Starting Point)", "rows": []}, "sections": [], "disclaimer": "x"},
                ),
            ),
            mock.patch.object(cns, "update_targets", return_value={"client_id": "client-1", "nutrition_markdown": "# Noah nutrition plan"}) as update,
        ):
            row = cns.ensure_nutrition_draft("client-1")
        update.assert_called_once()
        patch = update.call_args.args[1]
        self.assertEqual(patch["nutrition_markdown"], "# Noah nutrition plan")
        self.assertEqual(row["nutrition_markdown"], "# Noah nutrition plan")


class GenerateClientNutritionPlanTests(unittest.TestCase):
    def test_generate_refreshes_draft_and_returns_plan(self):
        fake_plan = {
            "client_id": "client-1",
            "nutrition_markdown": "# Draft",
            "status": {"status": "guidance"},
            "enrichment_status": "ready",
        }
        with (
            mock.patch.object(cns, "ensure_nutrition_draft", return_value={"client_id": "client-1"}),
            mock.patch(
                "app.services.coaching_plan_delivery.build_snapshot_for_client",
                return_value={"goal": "fat_loss"},
            ),
            mock.patch(
                "app.services.coaching_plan_delivery._nutrition_fallback",
                return_value=(
                    {"calories": 2100, "protein_g": 180, "carbs_g": 180, "fat_g": 70},
                    "# Refreshed draft",
                    {"version": 1, "title": "Plan", "client_snapshot": [], "macro_table": {"title": "Daily Macro Targets (Starting Point)", "rows": []}, "sections": [], "disclaimer": "x"},
                ),
            ),
            mock.patch.object(cns, "update_targets", return_value={"client_id": "client-1"}) as update,
            mock.patch.object(cns, "get_client_nutrition_plan", return_value=fake_plan),
        ):
            result = cns.generate_client_nutrition_plan("client-1")
        update.assert_called_once()
        self.assertEqual(update.call_args.kwargs.get("source"), "draft_fallback")
        self.assertEqual(result["nutrition_markdown"], "# Draft")


if __name__ == "__main__":
    unittest.main()
