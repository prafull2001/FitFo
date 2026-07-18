"""Intake questionnaire enrichment — pain details, prefs, schedule, recent sets."""

from __future__ import annotations

import unittest

from app.services import client_training_profile as ctp
from app.services import coaching_client as cc


def _legacy_snapshot(**overrides):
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
        "lifts": [],
    }
    snap["intake"].update(overrides.get("intake", {}))
    return snap


class IntakeEnrichmentTests(unittest.TestCase):
    def test_existing_intake_still_parses_unchanged(self):
        p = ctp.build_client_training_profile(_legacy_snapshot())
        self.assertEqual(p.goal, "build_muscle")
        self.assertIn("shoulder", p.pain_flags)
        self.assertEqual(p.days_per_week, 3)

    def test_pain_details_persist_and_normalize(self):
        extra = ctp.normalize_intake_extra(
            {
                "pain_flags": ["knee", "shoulder"],
                "pain_severity_score": {"knee": 4, "shoulder": 8, "elbow": 99},
                "pain_triggers": {
                    "knee": ["squatting", "lunging", "lunging"],
                    "shoulder": ["overhead pressing", "bogus"],
                },
                "pain_trend": {"knee": "stable", "shoulder": "worsening", "hip": "improving"},
                "pain_notes": "  left side  ",
            }
        )
        self.assertEqual(extra["pain_severity_score"]["knee"], 4)
        self.assertEqual(extra["pain_severity_score"]["shoulder"], 8)
        self.assertNotIn("elbow", extra["pain_severity_score"])
        self.assertEqual(
            extra["pain_triggers"]["knee"],
            ["squatting_deep_knee_bend", "lunging"],
        )
        self.assertEqual(extra["pain_triggers"]["shoulder"], ["overhead_pressing"])
        self.assertEqual(extra["pain_trend"]["knee"], "stable")
        self.assertNotIn("hip", extra["pain_trend"])
        # Categorical severity derived for compatibility.
        self.assertEqual(extra["pain_severity"]["knee"], "moderate")
        self.assertEqual(extra["pain_severity"]["shoulder"], "severe")

    def test_multiple_pain_areas_keep_separate_details(self):
        snap = _legacy_snapshot()
        snap["intake"]["injuries"] = ""
        snap["intake"]["extra"] = {
            "pain_flags": ["knee", "lower_back"],
            "pain_severity_score": {"knee": 3, "lower_back": 7},
            "pain_triggers": {
                "knee": ["running_or_jumping"],
                "lower_back": ["hip_hinging"],
            },
            "pain_trend": {"knee": "improving", "lower_back": "stable"},
        }
        p = ctp.build_client_training_profile(snap)
        self.assertEqual(set(p.pain_flags), {"knee", "lower_back"})
        self.assertEqual(p.pain_severity["knee"], "mild")
        self.assertEqual(p.pain_severity["lower_back"], "severe")

    def test_preferred_disliked_avoid_remain_separate(self):
        extra = ctp.normalize_intake_extra(
            {
                "preferred_exercises": ["Incline DB Press", "incline db press", "Cable lateral raise"],
                "disliked_exercises": ["Upright row"],
                "avoid_exercises": ["back_squat", "Back_Squat"],
            }
        )
        self.assertEqual(
            extra["preferred_exercises"],
            ["Incline DB Press", "Cable lateral raise"],
        )
        self.assertEqual(extra["disliked_exercises"], ["Upright row"])
        self.assertEqual(extra["avoid_exercises"], ["back_squat"])
        self.assertNotEqual(extra["disliked_exercises"], extra["avoid_exercises"])

    def test_split_preference_maps_to_keep_current_split(self):
        cases = {
            "keep_exactly": True,
            "improve_structure": False,
            "replace_completely": False,
            "no_current_split": False,
        }
        for pref, keep in cases.items():
            extra = ctp.normalize_intake_extra(
                {
                    "split_change_preference": pref,
                    "current_split": "ppl",
                    "keep_current_split": "yes",  # should be overwritten by preference
                }
            )
            self.assertEqual(extra["split_change_preference"], pref)
            self.assertEqual(extra["keep_current_split"], "yes" if keep else "no")
            if pref == "no_current_split":
                self.assertNotIn("current_split", extra)
                self.assertEqual(extra.get("current_splits"), [])
            snap = _legacy_snapshot()
            snap["intake"]["extra"] = extra
            p = ctp.build_client_training_profile(snap)
            self.assertEqual(p.keep_current_split, keep, pref)

    def test_no_current_split_blocks_profile_training_split_leak(self):
        snap = _legacy_snapshot()
        snap["profile"]["training_split"] = "ppl"
        snap["profile"]["training_splits"] = ["ppl"]
        snap["intake"]["extra"] = ctp.normalize_intake_extra(
            {"split_change_preference": "no_current_split", "current_split": "ppl"}
        )
        p = ctp.build_client_training_profile(snap)
        self.assertIsNone(p.current_split)
        self.assertEqual(p.current_splits, ())
        self.assertFalse(p.keep_current_split)

    def test_legacy_keep_current_split_still_works(self):
        snap = _legacy_snapshot()
        snap["intake"]["extra"] = {"keep_current_split": "yes", "current_split": "ppl"}
        p = ctp.build_client_training_profile(snap)
        self.assertTrue(p.keep_current_split)

    def test_day_time_limits_only_accept_available_days(self):
        extra = ctp.normalize_intake_extra(
            {
                "day_time_limits": {"mon": 45, "tue": 30, "bogus": 40, "fri": 5},
                "most_reliable_days": ["mon", "friday", "sun"],
            },
            available_days=["mon", "wed", "fri"],
        )
        self.assertEqual(extra["day_time_limits"], {"mon": 45})
        self.assertEqual(extra["most_reliable_days"], ["mon", "fri"])

    def test_most_reliable_days_do_not_become_available_days(self):
        extra = ctp.normalize_intake_extra(
            {
                "most_reliable_days": ["mon", "wed", "fri"],
                "day_time_limits": {"mon": 45},
            },
            available_days=[],
        )
        self.assertNotIn("most_reliable_days", extra)
        self.assertNotIn("day_time_limits", extra)

    def test_recent_working_sets_validate_and_cap_at_five(self):
        rows = [
            {
                "exercise_name": f"Lift {i}",
                "weight": 100 + i,
                "unit": "lb",
                "set_reps": [6, 5],
            }
            for i in range(7)
        ]
        rows.append(
            {
                "exercise_name": "Bad",
                "weight": -10,
                "unit": "lb",
                "set_reps": [6, 5],
            }
        )
        rows.append(
            {
                "exercise_name": "Bad reps",
                "weight": 100,
                "unit": "kg",
                "set_reps": [6],
            }
        )
        rows.append(
            {
                "exercise_name": "Three reps",
                "weight": 100,
                "unit": "lb",
                "set_reps": [8, 7, 6],
            }
        )
        extra = ctp.normalize_intake_extra({"recent_working_sets": rows})
        self.assertEqual(len(extra["recent_working_sets"]), 5)
        self.assertEqual(extra["recent_working_sets"][0]["exercise_name"], "Lift 0")

    def test_recent_working_sets_require_exactly_two_reps(self):
        accepted = ctp.normalize_recent_working_sets(
            [{"exercise_name": "Bench", "weight": 185, "unit": "lb", "set_reps": [8, 7]}]
        )
        self.assertEqual(accepted[0]["set_reps"], [8, 7])
        for reps in ([0, 7], [8], [8, 7, 6]):
            with self.subTest(reps=reps):
                self.assertEqual(
                    ctp.normalize_recent_working_sets(
                        [
                            {
                                "exercise_name": "Bench",
                                "weight": 185,
                                "unit": "lb",
                                "set_reps": reps,
                            }
                        ]
                    ),
                    [],
                )

    def test_empty_optional_sections_do_not_block_normalize(self):
        extra = ctp.normalize_intake_extra(
            {
                "pain_flags": ["none"],
                "preferred_exercises": [],
                "disliked_exercises": [],
                "recent_working_sets": [],
                "consecutive_days_ok": None,
            }
        )
        self.assertNotIn("preferred_exercises", extra)
        self.assertNotIn("recent_working_sets", extra)
        self.assertNotIn("consecutive_days_ok", extra)

    def test_submit_payload_whitelists_new_fields(self):
        body = {
            "primary_goal": "build_muscle",
            "goal_detail": "get stronger arms",
            "goal_timeframe": "3_6_months",
            "experience_level": "one_to_three_years",
            "training_days": ["mon", "wed", "fri"],
            "time_per_session": 60,
            "equipment": ["full_commercial_gym"],
            "nutrition_support": "nutrition_plan",
            "extra": {
                "pain_flags": ["knee"],
                "pain_severity_score": {"knee": 5},
                "pain_triggers": {"knee": ["squatting_deep_knee_bend"]},
                "pain_trend": {"knee": "stable"},
                "preferred_exercises": ["Cable lateral raise"],
                "disliked_exercises": ["Upright row"],
                "avoid_exercises": ["back_squat"],
                "split_change_preference": "improve_structure",
                "current_split": "ppl",
                "consecutive_days_ok": False,
                "day_time_limits": {"mon": 45, "tue": 30},
                "most_reliable_days": ["mon", "fri"],
                "recent_working_sets": [
                    {
                        "exercise_name": "Bench",
                        "weight": 185,
                        "unit": "lb",
                        "set_reps": [5, 5],
                    }
                ],
                "not_a_real_key": "drop me",
            },
        }
        row = cc._build_intake_response("client-1", body)
        extra = row["extra"]
        self.assertEqual(extra["pain_severity_score"]["knee"], 5)
        self.assertEqual(extra["pain_triggers"]["knee"], ["squatting_deep_knee_bend"])
        self.assertEqual(extra["split_change_preference"], "improve_structure")
        self.assertEqual(extra["keep_current_split"], "no")
        self.assertIs(extra["consecutive_days_ok"], False)
        self.assertEqual(extra["day_time_limits"], {"mon": 45})
        self.assertEqual(extra["most_reliable_days"], ["mon", "fri"])
        self.assertEqual(len(extra["recent_working_sets"]), 1)
        self.assertNotIn("not_a_real_key", extra)
        # Legacy categorical severity still present.
        self.assertIn(extra["pain_severity"]["knee"], ("mild", "moderate", "severe"))

    def test_optional_fields_omitted_still_backward_compatible(self):
        body = {
            "primary_goal": "build_muscle",
            "goal_detail": "look better",
            "goal_timeframe": "no_deadline",
            "experience_level": "three_to_twelve_months",
            "training_days": ["tue", "thu"],
            "time_per_session": 55,
            "equipment": ["dumbbells"],
            "nutrition_support": "no_nutrition_guidance",
            "extra": {
                "days_per_week": "2",
                "session_length": "fortyfive_to_60",
                "keep_current_split": "no",
            },
        }
        row = cc._build_intake_response("client-2", body)
        self.assertEqual(row["primary_goal"], "build_muscle")
        self.assertNotIn("pain_severity_score", row["extra"])
        self.assertNotIn("recent_working_sets", row["extra"])
        self.assertEqual(row["extra"]["keep_current_split"], "no")


if __name__ == "__main__":
    unittest.main()
