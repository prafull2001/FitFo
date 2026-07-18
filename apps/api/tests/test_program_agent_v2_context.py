"""Program Agent V2 Step 2 — prompt-ready client context compiler."""

from __future__ import annotations

import json
import unittest
from pathlib import Path

from app.services import client_training_profile as ctp
from app.services.program_agent_v2_context import (
    build_program_agent_v2_context,
    jacob_coach_protocol,
)

_FIXTURES = (
    Path(__file__).resolve().parent / "fixtures" / "program_agent_v2_cases.json"
)

_DAY_NAME_TO_SLUG = {
    "monday": "mon",
    "tuesday": "tue",
    "wednesday": "wed",
    "thursday": "thu",
    "friday": "fri",
    "saturday": "sat",
    "sunday": "sun",
}

_EXPERIENCE_MAP = {
    "beginner": "three_to_twelve_months",
    "intermediate": "one_to_three_years",
    "advanced": "three_plus_years",
    "returning": "returning_after_layoff",
}

_EQUIPMENT_MAP = {
    "full_gym": "full_commercial_gym",
    "dumbbells": "dumbbells",
    "bench": "bench",
    "home": "dumbbells",
}


def _snapshot(*, intake_extra=None, intake=None, profile=None, activity=None, lifts=None):
    base_intake = {
        "primary_goal": "build_muscle",
        "goal_detail": "",
        "experience_level": "one_to_three_years",
        "training_days": ["mon", "tue", "thu", "fri"],
        "time_per_session": 60,
        "equipment": ["full_commercial_gym"],
        "extra": {},
    }
    if intake:
        base_intake.update(intake)
    if intake_extra is not None:
        base_intake["extra"] = dict(intake_extra)
    return {
        "intake": base_intake,
        "profile": profile or {},
        "activity": activity or {"completed_workouts_last_28_days": 12},
        "lifts": lifts or [],
        "client_constraints": {},
    }


def _fixture_to_snapshot(case: dict) -> dict:
    """Build a coaching snapshot from a Step 1 fixture client.context."""
    ctx = case["context"]
    days = [
        _DAY_NAME_TO_SLUG[d.lower()]
        for d in (ctx.get("available_days") or [])
        if d.lower() in _DAY_NAME_TO_SLUG
    ]
    equipment = [
        _EQUIPMENT_MAP.get(e, e) for e in (ctx.get("equipment") or [])
    ]
    experience = _EXPERIENCE_MAP.get(ctx.get("experience"), "one_to_three_years")
    injuries = ctx.get("injuries") or []
    extra = {
        "goal_detail": ctx.get("goal_detail") or "",
        "days_per_week": str(ctx.get("days_per_week") or len(days) or 3),
        "session_length": (
            "under_45"
            if int(ctx.get("session_minutes") or 60) <= 45
            else "sixty_to_75"
            if int(ctx.get("session_minutes") or 60) <= 75
            else "seventyfive_to_90"
        ),
        "weak_points": list(ctx.get("weak_points") or []),
        "avoid_exercises": list(ctx.get("avoid_exercises") or []),
        "preferred_exercises": list(ctx.get("preferred_exercises") or []),
        "pain_flags": list(injuries),
        "recovery": dict(ctx.get("recovery") or {}),
        "training_days": days,
    }
    if ctx.get("keep_current_split"):
        extra["keep_current_split"] = "yes"
        extra["split_change_preference"] = "keep_exactly"
    if ctx.get("current_split"):
        extra["current_split"] = ctx["current_split"]
        extra["current_splits"] = [ctx["current_split"]]
    return _snapshot(
        intake={
            "primary_goal": ctx.get("goal") or "build_muscle",
            "goal_detail": ctx.get("goal_detail") or "",
            "experience_level": experience,
            "training_days": days,
            "time_per_session": int(ctx.get("session_minutes") or 60),
            "equipment": equipment,
        },
        intake_extra=extra,
    )


class ProgramAgentV2ContextTests(unittest.TestCase):
    def test_standard_full_gym_hypertrophy_client(self):
        snap = _snapshot(
            intake={
                "primary_goal": "build_muscle",
                "goal_detail": "prioritize shoulders and arms",
                "experience_level": "one_to_three_years",
                "training_days": ["mon", "tue", "wed", "fri", "sat"],
                "time_per_session": 60,
                "equipment": ["full_commercial_gym"],
            },
            intake_extra={
                "days_per_week": "5",
                "session_length": "sixty_to_75",
                "weak_points": ["shoulders", "arms"],
                "preferred_exercises": ["Cable Lateral Raise"],
                "disliked_exercises": ["Upright Row"],
                "avoid_exercises": ["behind_neck_press"],
                "body_focus_areas": ["shoulders", "arms"],
            },
        )
        ctx = build_program_agent_v2_context(snap)
        client = ctx.client
        self.assertEqual(client.goal, "build_muscle")
        self.assertEqual(client.goal_detail, "prioritize shoulders and arms")
        self.assertEqual(client.schedule.days_per_week, 5)
        self.assertEqual(len(client.schedule.available_day_indices), 5)
        self.assertIn("full_commercial_gym", client.equipment)
        self.assertEqual(client.priorities.weak_points, ["shoulders", "arms"])
        self.assertEqual(client.preferences.preferred_exercises, ["Cable Lateral Raise"])
        self.assertEqual(client.preferences.disliked_exercises, ["Upright Row"])
        self.assertEqual(client.preferences.avoid_exercises, ["behind_neck_press"])

    def test_jacob_protocol_always_present(self):
        ctx = build_program_agent_v2_context(_snapshot())
        protocol = ctx.coach_protocol
        self.assertEqual(protocol, jacob_coach_protocol())
        self.assertEqual(protocol.coach, "jacob")
        self.assertEqual(protocol.working_sets, 2)
        self.assertEqual(protocol.effort, "failure")
        self.assertEqual(protocol.compound_reps, "3-6")
        self.assertEqual(protocol.accessory_reps, "6-8")
        self.assertEqual(protocol.small_muscle_reps, "6-10")
        self.assertEqual(protocol.max_reps, 10)

    def test_updated_pain_questionnaire(self):
        snap = _snapshot(
            intake_extra={
                "pain_flags": ["knee", "shoulder"],
                "pain_severity_score": {"knee": 4, "shoulder": 8},
                "pain_triggers": {
                    "knee": ["squatting_deep_knee_bend", "lunging"],
                    "shoulder": ["overhead_pressing"],
                },
                "pain_trend": {"knee": "stable", "shoulder": "worsening"},
                "pain_notes": "left side only",
                "pain_severity": {"knee": "moderate", "shoulder": "severe"},
            }
        )
        ctx = build_program_agent_v2_context(snap)
        lim = ctx.client.limitations
        self.assertEqual(set(lim.pain_flags), {"knee", "shoulder"})
        self.assertEqual(lim.pain_severity_score["knee"], 4)
        self.assertEqual(lim.pain_severity_score["shoulder"], 8)
        self.assertEqual(
            lim.pain_triggers["knee"],
            ["squatting_deep_knee_bend", "lunging"],
        )
        self.assertEqual(lim.pain_trend["shoulder"], "worsening")
        self.assertEqual(lim.pain_notes, "left side only")
        self.assertTrue(ctx.data_quality.requires_coach_review)
        reasons = " ".join(ctx.data_quality.review_reasons)
        self.assertIn("knee", reasons)
        self.assertIn("shoulder", reasons)

    def test_exercise_preferences_remain_separate(self):
        snap = _snapshot(
            intake_extra={
                "preferred_exercises": ["Incline DB Press", "incline db press"],
                "disliked_exercises": ["Upright row"],
                "avoid_exercises": ["back_squat"],
            }
        )
        prefs = build_program_agent_v2_context(snap).client.preferences
        self.assertEqual(prefs.preferred_exercises, ["Incline DB Press"])
        self.assertEqual(prefs.disliked_exercises, ["Upright row"])
        self.assertEqual(prefs.avoid_exercises, ["back_squat"])
        self.assertNotEqual(prefs.disliked_exercises, prefs.avoid_exercises)

    def test_split_preferences_mapping(self):
        # keep_exactly
        snap = _snapshot(
            intake_extra={
                "split_change_preference": "keep_exactly",
                "current_split": "ppl",
                "current_splits": ["ppl"],
            }
        )
        prefs = build_program_agent_v2_context(snap).client.preferences
        self.assertEqual(prefs.split_change_preference, "keep_exactly")
        self.assertTrue(prefs.keep_current_split)
        self.assertEqual(prefs.current_split, "ppl")

        # improve_structure — keep split as context, not hard keep
        snap = _snapshot(
            intake_extra={
                "split_change_preference": "improve_structure",
                "current_split": "upper_lower",
                "current_splits": ["upper_lower"],
                "keep_current_split": "yes",  # overwritten by preference mapping
            }
        )
        prefs = build_program_agent_v2_context(snap).client.preferences
        self.assertEqual(prefs.split_change_preference, "improve_structure")
        self.assertFalse(prefs.keep_current_split)
        self.assertEqual(prefs.current_split, "upper_lower")

        # replace_completely
        snap = _snapshot(
            intake_extra={
                "split_change_preference": "replace_completely",
                "current_split": "bro_split",
            }
        )
        prefs = build_program_agent_v2_context(snap).client.preferences
        self.assertEqual(prefs.split_change_preference, "replace_completely")
        self.assertFalse(prefs.keep_current_split)

    def test_no_current_split_clears_profile_training_split_leak(self):
        snap = _snapshot(
            intake_extra={
                "split_change_preference": "no_current_split",
                "current_split": "ppl",
                "current_splits": ["ppl"],
            },
            profile={"training_split": "ppl", "training_splits": ["ppl"]},
        )
        prefs = build_program_agent_v2_context(snap).client.preferences
        self.assertEqual(prefs.split_change_preference, "no_current_split")
        self.assertIsNone(prefs.current_split)
        self.assertEqual(prefs.current_splits, [])
        self.assertFalse(prefs.keep_current_split)
        prompt = build_program_agent_v2_context(snap).to_prompt_dict()
        prefs_payload = prompt["client"]["preferences"]
        self.assertNotIn("current_split", prefs_payload)
        self.assertNotIn("current_splits", prefs_payload)
        self.assertFalse(prefs_payload.get("keep_current_split", False))

    def test_schedule_constraints(self):
        snap = _snapshot(
            intake={
                "training_days": ["mon", "wed", "fri"],
                "time_per_session": 60,
                "equipment": ["full_commercial_gym"],
            },
            intake_extra={
                "days_per_week": "3",
                "consecutive_days_ok": False,
                "day_time_limits": {"mon": 45, "tue": 30, "fri": 40},
                "most_reliable_days": ["mon", "tue", "fri"],
                "training_days": ["mon", "wed", "fri"],
            },
        )
        ctx = build_program_agent_v2_context(snap)
        sched = ctx.client.schedule
        self.assertIs(sched.consecutive_days_ok, False)
        self.assertEqual(sched.day_time_limits, {"mon": 45, "fri": 40})
        self.assertEqual(sched.most_reliable_days, ["mon", "fri"])
        conflict_text = " ".join(ctx.data_quality.conflicts)
        self.assertIn("tue", conflict_text)
        self.assertIn("day_time_limits", conflict_text)
        self.assertIn("most_reliable_days", conflict_text)

    def test_recent_working_sets_validation(self):
        snap = _snapshot(
            intake_extra={
                "recent_working_sets": [
                    {
                        "exercise_name": "Bench",
                        "weight": 185,
                        "unit": "lb",
                        "set_reps": [5, 5],
                    },
                    {
                        "exercise_name": "Squat",
                        "weight": -10,
                        "unit": "lb",
                        "set_reps": [5, 5],
                    },
                    {
                        "exercise_name": "RDL",
                        "weight": 135,
                        "unit": "kg",
                        "set_reps": [0, 6],
                    },
                    {
                        "exercise_id": "cable_lateral_raise",
                        "exercise_name": "Cable Lateral Raise",
                        "weight": 20,
                        "unit": "lb",
                        "set_reps": [10, 9],
                    },
                    {
                        "exercise_name": "Curl",
                        "weight": 30,
                        "unit": "lb",
                        "set_reps": [8, 8],
                    },
                    {
                        "exercise_name": "Pressdown",
                        "weight": 40,
                        "unit": "lb",
                        "set_reps": [8, 8],
                    },
                    {
                        "exercise_name": "Extra",
                        "weight": 50,
                        "unit": "lb",
                        "set_reps": [8, 8],
                    },
                    {
                        "exercise_name": "Sixth valid",
                        "weight": 55,
                        "unit": "lb",
                        "set_reps": [6, 6],
                    },
                ]
            }
        )
        history = build_program_agent_v2_context(snap).client.training_history
        names = [r.exercise_name for r in history.recent_working_sets]
        self.assertEqual(len(history.recent_working_sets), 5)
        self.assertIn("Bench", names)
        self.assertNotIn("Squat", names)  # negative weight
        self.assertNotIn("RDL", names)  # non-positive reps
        self.assertTrue(
            any("recent_working_sets" in c for c in build_program_agent_v2_context(snap).data_quality.conflicts)
        )

    def test_recent_working_sets_require_exactly_two_positive_reps(self):
        cases = [
            ([8, 7], True),
            ([0, 7], False),
            ([8], False),
            ([8, 7, 6], False),
        ]
        for reps, ok in cases:
            with self.subTest(reps=reps, ok=ok):
                row = {
                    "exercise_name": "Bench",
                    "weight": 185,
                    "unit": "lb",
                    "set_reps": reps,
                }
                persisted = ctp.normalize_recent_working_sets([row])
                snap = _snapshot(intake_extra={"recent_working_sets": [row]})
                ctx = build_program_agent_v2_context(snap)
                sets = ctx.client.training_history.recent_working_sets
                if ok:
                    self.assertEqual(len(persisted), 1)
                    self.assertEqual(len(sets), 1)
                    self.assertEqual(sets[0].set_reps, [8, 7])
                else:
                    self.assertEqual(persisted, [])
                    self.assertEqual(sets, [])
                    self.assertTrue(
                        any("set_reps" in c for c in ctx.data_quality.conflicts)
                    )

    def test_missing_available_days_not_inferred_from_reliable_days(self):
        snap = _snapshot(
            intake={
                "training_days": [],
                "time_per_session": 60,
                "equipment": ["full_commercial_gym"],
            },
            intake_extra={
                "most_reliable_days": ["mon", "wed", "fri"],
                "day_time_limits": {"mon": 45, "wed": 40},
                "days_per_week": "3",
            },
        )
        # Persistence must not invent available days from reliable days.
        normalized = ctp.normalize_intake_extra(
            snap["intake"]["extra"],
            available_days=[],
        )
        self.assertNotIn("most_reliable_days", normalized)
        self.assertNotIn("day_time_limits", normalized)

        ctx = build_program_agent_v2_context(snap)
        self.assertEqual(ctx.client.schedule.available_day_indices, [])
        self.assertEqual(ctx.client.schedule.most_reliable_days, [])
        self.assertEqual(ctx.client.schedule.day_time_limits, {})
        self.assertIn("available_days", ctx.data_quality.missing_fields)
        self.assertTrue(ctx.data_quality.requires_coach_review)
        self.assertTrue(
            any("available_days" in r for r in ctx.data_quality.review_reasons)
        )

    def test_data_origin_defaulted_vs_derived(self):
        # Goal defaulted even when secondary_goal is present.
        snap = _snapshot(
            intake={
                "primary_goal": "",
                "experience_level": "one_to_three_years",
                "training_days": ["mon", "wed", "fri"],
                "time_per_session": 60,
                "equipment": ["full_commercial_gym"],
            },
            intake_extra={"secondary_goal": "get_stronger"},
        )
        dq = build_program_agent_v2_context(snap).data_quality
        self.assertIn("goal", dq.defaulted_fields)
        self.assertNotIn("goal", dq.derived_fields)

        # Experience from profile is not defaulted.
        snap = _snapshot(
            intake={
                "primary_goal": "build_muscle",
                "experience_level": "",
                "training_days": ["mon", "wed"],
                "time_per_session": 60,
                "equipment": ["full_commercial_gym"],
            },
            profile={"experience_level": "one_to_three_years"},
            intake_extra={},
        )
        dq = build_program_agent_v2_context(snap).data_quality
        self.assertNotIn("experience_level", dq.defaulted_fields)

        # days_per_week derived from selected available days is not defaulted.
        snap = _snapshot(
            intake={
                "primary_goal": "build_muscle",
                "experience_level": "one_to_three_years",
                "training_days": ["mon", "tue", "thu", "fri"],
                "time_per_session": 60,
                "equipment": ["full_commercial_gym"],
            },
            intake_extra={},  # no explicit days_per_week
        )
        ctx = build_program_agent_v2_context(snap)
        self.assertEqual(ctx.client.schedule.days_per_week, 4)
        self.assertIn("days_per_week", ctx.data_quality.derived_fields)
        self.assertNotIn("days_per_week", ctx.data_quality.defaulted_fields)

        # Missing days + no selection → compatibility default.
        snap = _snapshot(
            intake={
                "primary_goal": "build_muscle",
                "experience_level": "one_to_three_years",
                "training_days": [],
                "time_per_session": 60,
                "equipment": ["full_commercial_gym"],
            },
            intake_extra={},
        )
        dq = build_program_agent_v2_context(snap).data_quality
        self.assertIn("days_per_week", dq.defaulted_fields)
        self.assertNotIn("days_per_week", dq.derived_fields)

    def test_missing_equipment_not_invented(self):
        snap = _snapshot(
            intake={"equipment": [], "training_days": ["mon", "wed"], "time_per_session": 60},
            intake_extra={"days_per_week": "2"},
        )
        ctx = build_program_agent_v2_context(snap)
        self.assertEqual(ctx.client.equipment, [])
        self.assertIn("equipment", ctx.data_quality.missing_fields)
        self.assertTrue(ctx.data_quality.requires_coach_review)
        self.assertTrue(
            any("equipment" in r for r in ctx.data_quality.review_reasons)
        )

    def test_conflicting_schedule_requires_review(self):
        snap = _snapshot(
            intake={
                "training_days": ["mon", "wed"],
                "time_per_session": 60,
                "equipment": ["full_commercial_gym"],
            },
            intake_extra={"days_per_week": "5", "training_days": ["mon", "wed"]},
        )
        ctx = build_program_agent_v2_context(snap)
        self.assertTrue(ctx.data_quality.requires_coach_review)
        self.assertTrue(
            any("days_per_week" in c for c in ctx.data_quality.conflicts)
        )

    def test_old_intake_compatibility(self):
        # Legacy: injuries text, no new questionnaire fields.
        snap = {
            "intake": {
                "primary_goal": "build_muscle",
                "experience_level": "beginner",
                "training_days": [0, 2, 4],
                "time_per_session": 60,
                "equipment": ["barbell", "dumbbells"],
                "injuries": "overhead pressing bothers my left shoulder",
                "extra": {},
            },
            "profile": {
                "age": 30,
                "height_inches": 70,
                "current_weight_lbs": 180,
                "days_per_week": 3,
                "experience_level": "beginner",
            },
            "activity": {"completed_workouts_last_28_days": 8},
            "lifts": [{"exercise_name": "Barbell Bench Press", "weight_lbs": 135}],
            "client_constraints": {},
        }
        # Existing profile builder still works.
        profile = ctp.build_client_training_profile(snap)
        self.assertIn("shoulder", profile.pain_flags)

        ctx = build_program_agent_v2_context(snap)
        self.assertEqual(ctx.client.goal, "build_muscle")
        self.assertIn("shoulder", ctx.client.limitations.pain_flags)
        self.assertTrue(ctx.data_quality.requires_coach_review)
        self.assertEqual(ctx.client.limitations.pain_severity_score, {})
        self.assertEqual(ctx.client.training_history.recent_working_sets, [])
        # Serialization still works.
        json.dumps(ctx.to_prompt_dict())

    def test_prompt_serialization_excludes_raw_snapshot(self):
        snap = _snapshot(
            intake_extra={
                "weak_points": ["arms"],
                "pain_flags": ["knee"],
                "pain_severity_score": {"knee": 3},
            }
        )
        payload = build_program_agent_v2_context(snap).to_prompt_dict()
        encoded = json.dumps(payload)
        self.assertIsInstance(encoded, str)
        self.assertNotIn("snapshot", payload)
        self.assertNotIn("intake_answers", payload)
        self.assertNotIn("onboarding_answers", payload)
        self.assertNotIn("client_constraints", json.dumps(payload))
        # Nested structure present.
        self.assertIn("coach_protocol", payload)
        self.assertIn("client", payload)
        self.assertIn("data_quality", payload)

    def test_step1_fixture_compatibility(self):
        data = json.loads(_FIXTURES.read_text(encoding="utf-8"))
        cases = {c["id"]: c for c in data["clients"]}
        for case_id in (
            "hypertrophy_5d_fullgym_shoulders_arms",
            "fullgym_knee_pain_4d",
            "keep_ppl_5d",
            "home_dumbbells_4d",
        ):
            case = cases[case_id]
            snap = _fixture_to_snapshot(case)
            ctx = build_program_agent_v2_context(snap)
            src = case["context"]
            self.assertEqual(ctx.client.goal, src["goal"], case_id)
            self.assertEqual(ctx.client.schedule.days_per_week, src["days_per_week"], case_id)
            self.assertEqual(
                ctx.client.schedule.session_minutes,
                int(src["session_minutes"]),
                case_id,
            )
            self.assertEqual(
                len(ctx.client.schedule.available_day_indices),
                len(src["available_days"]),
                case_id,
            )
            if src.get("weak_points"):
                self.assertEqual(ctx.client.priorities.weak_points, src["weak_points"], case_id)
            if src.get("injuries"):
                self.assertTrue(ctx.data_quality.requires_coach_review, case_id)
                for area in src["injuries"]:
                    self.assertIn(area, ctx.client.limitations.pain_flags, case_id)
            if src.get("keep_current_split"):
                self.assertTrue(ctx.client.preferences.keep_current_split, case_id)
            # Protocol always attached.
            self.assertEqual(ctx.coach_protocol.max_reps, 10, case_id)

    def test_keep_split_without_split_is_conflict(self):
        snap = _snapshot(
            intake_extra={
                "split_change_preference": "keep_exactly",
                # no current_split
            }
        )
        ctx = build_program_agent_v2_context(snap)
        self.assertTrue(ctx.data_quality.requires_coach_review)
        self.assertTrue(
            any("keep_current_split" in c for c in ctx.data_quality.conflicts)
        )


if __name__ == "__main__":
    unittest.main()
