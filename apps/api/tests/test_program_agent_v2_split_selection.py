"""Program Agent V2 Step 6 — split selection tests."""

from __future__ import annotations

import unittest

from app.services.program_agent_v2_context import build_program_agent_v2_context
from app.services.program_agent_v2_split_selection import (
    SplitSelectionSource,
    initial_planning_blockers,
    select_initial_split,
)
from app.services.program_agent_v2_splits import DEFAULT_SPLIT_BY_DAYS
from app.services.program_agent_v2_taxonomy import SplitId


def _snapshot(**overrides) -> dict:
    base = {
        "intake": {
            "primary_goal": "build_muscle",
            "experience_level": "one_to_three_years",
            "training_days": ["mon", "wed", "fri"],
            "time_per_session": 60,
            "equipment": ["full_commercial_gym"],
            "extra": {"days_per_week": "3"},
        },
        "profile": {},
        "activity": {},
        "lifts": [],
        "client_constraints": {},
    }
    intake_override = overrides.get("intake", {})
    intake = {**base["intake"], **intake_override}
    if "extra" in intake_override:
        intake["extra"] = {
            **base["intake"].get("extra", {}),
            **intake_override["extra"],
        }
    base["intake"] = intake
    return base


def _ctx(**overrides):
    return build_program_agent_v2_context(_snapshot(**overrides))


def _days_snapshot(days: int) -> dict:
    day_map = {
        1: ["wed"],
        2: ["mon", "thu"],
        3: ["mon", "wed", "fri"],
        4: ["mon", "tue", "thu", "fri"],
        5: ["mon", "tue", "wed", "fri", "sat"],
        6: ["mon", "tue", "wed", "thu", "fri", "sat"],
    }
    return _snapshot(
        intake={
            "training_days": day_map[days],
            "extra": {"days_per_week": str(days)},
        }
    )


class ProgramAgentV2SplitSelectionTests(unittest.TestCase):
    def test_default_split_for_each_day_count(self):
        for days in range(1, 7):
            with self.subTest(days=days):
                ctx = build_program_agent_v2_context(_days_snapshot(days))
                selection = select_initial_split(ctx)
                self.assertEqual(selection.split_id, DEFAULT_SPLIT_BY_DAYS[days])
                self.assertEqual(selection.source, SplitSelectionSource.DEFAULT_FOR_DAYS)

    def test_missing_day_count_blocks(self):
        ctx = _ctx(intake={"training_days": [], "extra": {}})
        # Context may default days_per_week; treat defaulted/missing as blocked.
        ctx = ctx.model_copy(
            update={
                "data_quality": ctx.data_quality.model_copy(
                    update={
                        "defaulted_fields": list(
                            dict.fromkeys(
                                list(ctx.data_quality.defaulted_fields or [])
                                + ["days_per_week"]
                            )
                        )
                    }
                )
            }
        )
        blockers = initial_planning_blockers(ctx)
        self.assertTrue(any("days_per_week" in b for b in blockers))
        with self.assertRaises(ValueError):
            select_initial_split(ctx)

    def test_unsupported_day_count_blocks(self):
        ctx = _ctx()
        ctx = ctx.model_copy(
            update={
                "client": ctx.client.model_copy(
                    update={
                        "schedule": ctx.client.schedule.model_copy(
                            update={"days_per_week": 7}
                        )
                    }
                )
            }
        )
        blockers = initial_planning_blockers(ctx)
        self.assertTrue(any("unsupported" in b for b in blockers))
        with self.assertRaises(ValueError):
            select_initial_split(ctx)

    def test_no_current_split_uses_default(self):
        ctx = _ctx(
            intake={
                "extra": {
                    "days_per_week": "3",
                    "current_split": "ppl",
                    "split_change_preference": "no_current_split",
                }
            }
        )
        selection = select_initial_split(ctx)
        self.assertEqual(selection.split_id, SplitId.UPPER_LOWER_FULL_3)
        self.assertEqual(selection.source, SplitSelectionSource.DEFAULT_FOR_DAYS)

    def test_replace_completely_uses_default(self):
        ctx = build_program_agent_v2_context(
            _snapshot(
                intake={
                    "training_days": ["mon", "tue", "wed", "thu", "fri", "sat"],
                    "extra": {
                        "days_per_week": "6",
                        "current_split": "arnold",
                        "split_change_preference": "replace_completely",
                    },
                }
            )
        )
        selection = select_initial_split(ctx)
        self.assertEqual(selection.split_id, SplitId.PPL_6)
        self.assertEqual(selection.source, SplitSelectionSource.DEFAULT_FOR_DAYS)

    def test_valid_keep_exactly_preserved(self):
        ctx = build_program_agent_v2_context(
            _snapshot(
                intake={
                    "training_days": ["mon", "tue", "wed", "fri", "sat"],
                    "extra": {
                        "days_per_week": "5",
                        "current_split": "ppl_upper_lower_5",
                        "split_change_preference": "keep_exactly",
                    },
                }
            )
        )
        selection = select_initial_split(ctx)
        self.assertEqual(selection.split_id, SplitId.PPL_UPPER_LOWER_5)
        self.assertEqual(selection.source, SplitSelectionSource.CURRENT_SPLIT_EXACT)

    def test_unknown_keep_exactly_falls_back_with_review(self):
        ctx = _ctx(
            intake={
                "extra": {
                    "days_per_week": "3",
                    "current_split": "totally_unknown_split_xyz",
                    "split_change_preference": "keep_exactly",
                }
            }
        )
        selection = select_initial_split(ctx)
        self.assertEqual(selection.split_id, SplitId.UPPER_LOWER_FULL_3)
        self.assertTrue(selection.requires_coach_review)
        self.assertTrue(selection.review_reasons)

    def test_wrong_day_count_keep_exactly_falls_back_with_review(self):
        ctx = _ctx(
            intake={
                "extra": {
                    "days_per_week": "3",
                    "current_split": "ppl_6",
                    "split_change_preference": "keep_exactly",
                }
            }
        )
        selection = select_initial_split(ctx)
        self.assertEqual(selection.split_id, SplitId.UPPER_LOWER_FULL_3)
        self.assertTrue(selection.requires_coach_review)

    def test_improve_structure_preserves_valid_split(self):
        ctx = build_program_agent_v2_context(
            _snapshot(
                intake={
                    "training_days": ["mon", "tue", "thu", "fri"],
                    "extra": {
                        "days_per_week": "4",
                        "current_split": "upper_lower",
                        "split_change_preference": "improve_structure",
                    },
                }
            )
        )
        selection = select_initial_split(ctx)
        self.assertEqual(selection.split_id, SplitId.UPPER_LOWER_4)
        self.assertEqual(selection.source, SplitSelectionSource.CURRENT_SPLIT_IMPROVED)

    def test_explicit_arnold_preference_selects_arnold_6(self):
        ctx = build_program_agent_v2_context(
            _snapshot(
                intake={
                    "training_days": ["mon", "tue", "wed", "thu", "fri", "sat"],
                    "extra": {
                        "days_per_week": "6",
                        "current_split": "arnold",
                        "split_change_preference": "keep_exactly",
                    },
                }
            )
        )
        selection = select_initial_split(ctx)
        self.assertEqual(selection.split_id, SplitId.ARNOLD_6)

    def test_arm_priority_alone_does_not_select_arnold(self):
        ctx = build_program_agent_v2_context(
            _snapshot(
                intake={
                    "training_days": ["mon", "tue", "wed", "thu", "fri", "sat"],
                    "extra": {
                        "days_per_week": "6",
                        "weak_points": ["arms", "shoulders"],
                        "body_focus_areas": ["arms", "shoulders"],
                    },
                }
            )
        )
        selection = select_initial_split(ctx)
        self.assertEqual(selection.split_id, SplitId.PPL_6)
        self.assertNotEqual(selection.split_id, SplitId.ARNOLD_6)

    def test_split_selection_deterministic(self):
        ctx = _ctx()
        first = select_initial_split(ctx)
        second = select_initial_split(ctx)
        self.assertEqual(first.model_dump(), second.model_dump())

    def test_improve_structure_unresolved_current_splits_only_requires_review(self):
        ctx = _ctx(
            intake={
                "extra": {
                    "days_per_week": "3",
                    "current_splits": ["not_a_real_split_xyz"],
                    "split_change_preference": "improve_structure",
                }
            }
        )
        # Clear current_split if context still set it from elsewhere.
        prefs = ctx.client.preferences.model_copy(
            update={"current_split": None, "current_splits": ["not_a_real_split_xyz"]}
        )
        ctx = ctx.model_copy(
            update={"client": ctx.client.model_copy(update={"preferences": prefs})}
        )
        selection = select_initial_split(ctx)
        self.assertEqual(selection.split_id, SplitId.UPPER_LOWER_FULL_3)
        self.assertTrue(selection.requires_coach_review)
        self.assertTrue(selection.review_reasons)

    def test_improve_structure_conflicting_canonical_splits_requires_review(self):
        ctx = _ctx(
            intake={
                "training_days": ["mon", "wed", "fri"],
                "extra": {
                    "days_per_week": "3",
                    "current_split": "full_body_1",
                    "current_splits": ["ppl_6"],
                    "split_change_preference": "improve_structure",
                },
            }
        )
        selection = select_initial_split(ctx)
        self.assertEqual(selection.split_id, SplitId.UPPER_LOWER_FULL_3)
        self.assertTrue(selection.requires_coach_review)

    def test_improve_structure_one_valid_matching_current_split(self):
        ctx = build_program_agent_v2_context(
            _snapshot(
                intake={
                    "training_days": ["mon", "tue", "thu", "fri"],
                    "extra": {
                        "days_per_week": "4",
                        "split_change_preference": "improve_structure",
                    },
                }
            )
        )
        # Inject canonical current_splits after context compile: intake only keeps
        # a small legacy split-token allowlist, while Step 6 resolves via aliases.
        prefs = ctx.client.preferences.model_copy(
            update={
                "current_split": None,
                "current_splits": ["upper_lower_4"],
            }
        )
        ctx = ctx.model_copy(
            update={"client": ctx.client.model_copy(update={"preferences": prefs})}
        )
        selection = select_initial_split(ctx)
        self.assertEqual(selection.split_id, SplitId.UPPER_LOWER_4)
        self.assertEqual(selection.source, SplitSelectionSource.CURRENT_SPLIT_IMPROVED)
        self.assertFalse(selection.requires_coach_review)

    def test_improve_structure_no_split_info_no_review(self):
        ctx = _ctx(
            intake={
                "extra": {
                    "days_per_week": "3",
                    "split_change_preference": "improve_structure",
                }
            }
        )
        prefs = ctx.client.preferences.model_copy(
            update={"current_split": None, "current_splits": []}
        )
        ctx = ctx.model_copy(
            update={"client": ctx.client.model_copy(update={"preferences": prefs})}
        )
        selection = select_initial_split(ctx)
        self.assertEqual(selection.split_id, SplitId.UPPER_LOWER_FULL_3)
        self.assertFalse(selection.requires_coach_review)
        self.assertEqual(selection.review_reasons, ())

    def test_review_flag_requires_reasons(self):
        from pydantic import ValidationError
        from app.services.program_agent_v2_split_selection import SplitSelection

        with self.assertRaises(ValidationError):
            SplitSelection(
                split_id=SplitId.FULL_BODY_1,
                source=SplitSelectionSource.DEFAULT_FOR_DAYS,
                reason="x",
                requires_coach_review=True,
                review_reasons=(),
            )


if __name__ == "__main__":
    unittest.main()
