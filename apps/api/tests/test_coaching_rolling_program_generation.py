"""Tests for rolling week-by-week coaching program generation."""

from __future__ import annotations

import unittest
from unittest.mock import patch

from app.services import coaching_goal_anchors as ga
from app.services import coaching_template_adapter as adapter
from app.services import coaching_template_library as lib
from app.services import coaching_week_generator as wg
from app.services.client_training_profile import ClientTrainingProfile as P
from app.services.coaching_plan_delivery import build_ten_week_program, build_template_first_program


def _snapshot(**intake_extra):
    return {
        "intake": {
            "primary_goal": "get_stronger",
            "goal_detail": "I want to squat 300 lbs but my lower back gets tight",
            "experience_level": "intermediate",
            "training_days": ["mon", "wed", "fri"],
            "time_per_session": 60,
            "equipment": ["barbell", "dumbbells", "machines"],
            "injuries": "Lower back is injury-prone",
            "extra": {"pain_flags": ["lower_back"], **intake_extra},
        },
        "profile": {"days_per_week": 3, "experience_level": "intermediate"},
        "activity": {"completed_workouts_last_28_days": 6},
        "lifts": [],
    }


class RollingIntakeTests(unittest.TestCase):
    def test_intake_creates_only_one_generated_week_legacy(self):
        program = build_ten_week_program(_snapshot())
        generated = [w for w in program["weeks"] if w.get("status") == "generated"]
        locked = [w for w in program["weeks"] if w.get("status") == "locked"]
        self.assertEqual(len(generated), 1)
        self.assertEqual(len(locked), 9)
        self.assertEqual(len(program["scheduled_workouts"]), 3)

    def test_template_first_intake_one_generated_week(self):
        payload, _ = build_template_first_program(_snapshot())
        generated = [w for w in payload["weeks"] if w.get("status") == "generated"]
        locked = [w for w in payload["weeks"] if w.get("status") == "locked"]
        self.assertEqual(len(generated), 1)
        self.assertTrue(len(locked) >= 1)
        self.assertEqual(payload["metadata"]["generation"]["generated_through"], 1)


class GoalAnchorTests(unittest.TestCase):
    def test_squat_goal_extracts_squat_anchor(self):
        anchors = ga.extract_goal_anchors(goal_detail="squat 300 at meet", primary_goal="get_stronger")
        patterns = [a.pattern for a in anchors]
        self.assertIn("squat", patterns)

    def test_injury_regresses_squat_not_leg_press(self):
        anchors = ga.extract_goal_anchors(goal_detail="squat 300", primary_goal="get_stronger")
        entry, reason = ga.choose_injury_aware_exercise(
            substitution_group="squat",
            current_id="back_squat",
            current_name="Barbell Back Squat",
            pain_flags=("lower_back",),
            anchors=anchors,
            experience_level="one_to_three_years",
            equipment_tokens={"barbell", "dumbbell", "machine"},
        )
        self.assertIsNotNone(entry)
        self.assertNotEqual(entry.id, "leg_press")
        self.assertIn(entry.id, ga.REGRESSION_CHAINS["squat"])
        self.assertIn("Regressed", reason or "")

    def test_detailed_notes_stay_short(self):
        note = ga.build_detailed_exercise_note(
            exercise_name="Goblet Squat",
            substitution_group="squat",
            sets=3,
            reps="8-10",
            intensity_note="Controlled tempo.",
            anchors=ga.extract_goal_anchors(goal_detail="squat 300"),
            pain_flags=("lower_back",),
            experience_level="three_to_twelve_months",
            injuries_text="lower back tightness",
            is_anchor_slot=True,
        )
        self.assertLessEqual(len(note), 160)
        self.assertIn("main squat", note.lower())
        self.assertIn("rep", note.lower())
        # Pain guidance should reference the relevant flag without dropping the movement.
        self.assertIn("lower back", note.lower())


class NextWeekGenerationTests(unittest.TestCase):
    def test_generate_next_week_uses_checkin_questionnaire(self):
        template = lib.get_template("foundation_hypertrophy")
        profile = P(
            goal="get_stronger",
            pain_flags=("lower_back",),
            equipment=("barbell", "dumbbell", "machine", "cable"),
            available_days=(0, 2, 4),
        )
        draft1 = adapter.adapt_template_to_client(
            template,
            profile,
            rolling=True,
            through_week=1,
            goal_detail="squat 300",
        )
        program = {
            "id": "prog-1",
            "weeks": draft1.weeks,
            "metadata": draft1.metadata,
            "name": draft1.name,
        }
        checkin = {
            "questionnaire": {
                "workout_completion": "completed_all",
                "pain_this_week": ["lower_back"],
                "fatigue_level": 2,
                "next_week_focus": "Progress squat pattern",
            }
        }
        with patch.object(wg.coaching_programs, "_active_program", return_value=program), patch.object(
            wg.coaching_programs, "update_program", side_effect=lambda _id, patch: {**program, **patch}
        ), patch.object(wg, "schedule_program_week"):
            updated = wg.generate_next_week(
                client_id="client-1",
                profile_id="profile-1",
                checkin=checkin,
                input_snapshot=_snapshot(),
            )
        self.assertIsNotNone(updated)
        week2 = next(w for w in updated["weeks"] if w.get("week") == 2)
        self.assertEqual(week2.get("status"), "generated")
        self.assertTrue(week2.get("workouts"))

    def test_weeks_vary_instead_of_copy_paste(self):
        template = lib.get_template("foundation_hypertrophy")
        profile = P(equipment=("barbell", "dumbbell", "machine", "cable"), available_days=(0, 2, 4))
        draft = adapter.adapt_template_to_client(template, profile, rolling=False, through_week=3)
        w1 = draft.weeks[0]["workouts"][0]["exercises"][0]["notes"]
        w3 = draft.weeks[2]["workouts"][0]["exercises"][0]["notes"]
        self.assertNotEqual(w1, w3)


class CoachProgramLookupTests(unittest.TestCase):
    def test_deep_dive_uses_active_coaching_program(self):
        from unittest.mock import MagicMock, patch

        from app.services.coaching_cohort import _current_program

        active = {"id": "prog-active", "name": "Upper / Lower", "status": "active", "weeks": []}
        with patch("app.services.coaching_programs._active_program", return_value=active):
            result = _current_program(MagicMock(), [], "client-1")
        self.assertEqual(result["id"], "prog-active")


if __name__ == "__main__":
    unittest.main()
