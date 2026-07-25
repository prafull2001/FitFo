from __future__ import annotations

import unittest
from datetime import datetime, timedelta, timezone

from app.community_programming.contracts import (
    ChangeRequestTooSoonError,
    CheckInTooEarlyError,
    CommunityIntakeInput,
    DuplicateCheckInError,
    ExerciseLogInput,
    ProgramAlreadyAssignedError,
    ScheduleChangeInput,
    WeeklyCheckInInput,
    WorkoutCompletionInput,
)
from app.community_programming.repository import (
    InMemoryCommunityProgrammingRepository,
)
from app.community_programming.service import CommunityProgrammingService


def make_intake(
    *,
    days: int = 4,
    preferred_days: list[str] | None = None,
    goal: str = "build_muscle",
    experience: str = "experienced",
    equipment: str = "full_gym",
    pain_regions: list[str] | None = None,
    restriction_notes: str | None = None,
) -> CommunityIntakeInput:
    defaults = {
        2: ["tuesday", "saturday"],
        3: ["monday", "wednesday", "friday"],
        4: ["monday", "tuesday", "thursday", "saturday"],
        5: ["monday", "tuesday", "wednesday", "friday", "saturday"],
        6: [
            "monday",
            "tuesday",
            "wednesday",
            "thursday",
            "friday",
            "saturday",
        ],
    }
    regions = pain_regions or []
    return CommunityIntakeInput(
        training_days_per_week=days,
        preferred_training_days=preferred_days or defaults[days],
        goal=goal,
        experience_level=experience,
        equipment_level=equipment,
        has_movement_restrictions=bool(regions),
        pain_regions=regions,
        restriction_notes=restriction_notes,
    )


class CommunityProgrammingServiceTests(unittest.TestCase):
    def setUp(self):
        self.repo = InMemoryCommunityProgrammingRepository()
        self.service = CommunityProgrammingService(self.repo)
        self.user_id = "profile-community"

    def assign(self, intake: CommunityIntakeInput | None = None):
        self.service.save_intake(self.user_id, intake or make_intake())
        return self.service.assign_program(self.user_id)

    def complete_next(
        self,
        *,
        top_assignment_id: str | None = None,
        pain_assignment_id: str | None = None,
        pain_region: str = "shoulder",
    ):
        next_workout = self.service.next_workout(self.user_id)
        logs = []
        for exercise in next_workout["workout"]["exercises"]:
            if exercise["disabled"]:
                continue
            at_top = exercise["id"] == top_assignment_id
            reps = exercise["max_reps"] if at_top else exercise["min_reps"]
            logs.append(
                ExerciseLogInput(
                    exercise_assignment_id=exercise["id"],
                    completed_weight=100,
                    set_1_reps=reps,
                    set_2_reps=reps,
                    pain_reported=exercise["id"] == pain_assignment_id,
                    pain_region=(
                        pain_region if exercise["id"] == pain_assignment_id else None
                    ),
                )
            )
        return self.service.complete_workout(
            self.user_id,
            WorkoutCompletionInput(
                program_id=next_workout["program_id"],
                day_index=next_workout["workout"]["day_index"],
                exercises=logs,
            ),
        )

    def make_checkin_due(self, now: datetime) -> None:
        program = self.repo.get_current_program(self.user_id)
        self.repo.programs[program["id"]]["created_at"] = (
            now - timedelta(days=8)
        ).isoformat()

    def test_complete_intake_assignment_and_next_workout(self):
        program = self.assign(
            make_intake(
                days=2,
                experience="beginner",
                preferred_days=["tuesday", "saturday"],
            )
        )
        self.assertEqual(program["split_code"], "FB_FB")
        self.assertEqual(
            program["template_id"],
            "community30_fb_fb_beginner_full_gym",
        )
        self.assertEqual(program["source_type"], "community_30_template")
        self.assertEqual(program["days"][0]["scheduled_weekday"], "tuesday")
        self.assertEqual(program["days"][1]["scheduled_weekday"], "saturday")
        self.assertTrue(
            all(
                exercise["exercise"]["set_count"] == 2
                for day in program["days"]
                for exercise in day["exercises"]
            )
        )

        first = self.service.next_workout(self.user_id)
        second_read = self.service.next_workout(self.user_id)
        self.assertEqual(first["workout_id"], second_read["workout_id"])
        self.assertEqual(first["workout"]["day_name"], "Full Body A")
        self.assertFalse(program["check_in_due"])

        with self.assertRaises(CheckInTooEarlyError):
            self.service.submit_checkin(
                self.user_id,
                WeeklyCheckInInput(
                    workouts_completed=0,
                    performance_trend="same",
                    recovery_rating="average",
                ),
            )

        with self.assertRaises(ProgramAlreadyAssignedError):
            self.service.save_intake(self.user_id, make_intake(days=3))

    def test_change_request_includes_program_and_has_24_hour_cooldown(self):
        self.assign(make_intake(days=3))
        submitted_at = datetime(2026, 7, 25, 12, tzinfo=timezone.utc)

        first = self.service.request_change(
            self.user_id,
            message=(
                "Please replace bench press and add more upper-back work."
            ),
            photo_urls=["https://example.com/form-photo.jpg"],
            now=submitted_at,
        )

        saved = first["request"]
        self.assertEqual(saved["email_status"], "pending")
        self.assertEqual(
            saved["photo_urls"], ["https://example.com/form-photo.jpg"]
        )
        self.assertEqual(saved["program_snapshot"]["split_code"], "UL_FB")
        self.assertEqual(len(saved["program_snapshot"]["days"]), 3)
        self.assertFalse(
            self.service.change_request_status(
                self.user_id, now=submitted_at + timedelta(hours=23)
            )["can_request"]
        )
        with self.assertRaises(ChangeRequestTooSoonError):
            self.service.request_change(
                self.user_id,
                message="Please also change my lower-body workout.",
                now=submitted_at + timedelta(hours=23),
            )
        self.assertTrue(
            self.service.change_request_status(
                self.user_id, now=submitted_at + timedelta(hours=24)
            )["can_request"]
        )

    def test_workout_log_computes_independent_next_prescriptions(self):
        self.assign(make_intake(days=3))
        next_workout = self.service.next_workout(self.user_id)
        first = next_workout["workout"]["exercises"][0]
        second = next_workout["workout"]["exercises"][1]

        result = self.complete_next(top_assignment_id=first["id"])
        by_id = {
            row["exercise_assignment_id"]: row
            for row in result["progression_results"]
        }
        self.assertEqual(by_id[first["id"]]["action"], "increase_weight")
        self.assertEqual(by_id[first["id"]]["next_weight"], 105)
        self.assertEqual(by_id[second["id"]]["action"], "increase_reps")
        self.assertEqual(
            by_id[second["id"]]["next_target_reps"],
            second["min_reps"] + 1,
        )
        self.assertEqual(result["program"]["completed_sessions"], 1)
        self.assertEqual(result["program"]["next_workout"]["day_name"], "Lower")

    def test_workout_pain_changes_only_affected_exercise(self):
        self.assign(make_intake(days=3))
        before = self.repo.list_assignments(
            self.repo.get_current_program(self.user_id)["id"]
        )
        bench = next(
            row for row in before if row["active_exercise_id"] == "bb_bench_press"
        )
        unaffected = next(
            row
            for row in before
            if row["day_index"] == bench["day_index"] and row["id"] != bench["id"]
        )
        result = self.complete_next(
            pain_assignment_id=bench["id"], pain_region="shoulder"
        )
        self.assertEqual(len(result["pain_adjustments"]), 1)
        after = {
            row["id"]: row
            for row in self.repo.list_assignments(
                self.repo.get_current_program(self.user_id)["id"]
            )
        }
        self.assertEqual(
            after[bench["id"]]["active_exercise_id"],
            "neutral_grip_dumbbell_press",
        )
        self.assertEqual(
            after[unaffected["id"]]["active_exercise_id"],
            unaffected["active_exercise_id"],
        )

    def test_one_then_two_poor_recovery_checkins(self):
        self.assign(make_intake(days=2))
        first_time = datetime(2026, 7, 1, 12, tzinfo=timezone.utc)
        self.make_checkin_due(first_time)
        first = self.service.submit_checkin(
            self.user_id,
            WeeklyCheckInInput(
                workouts_completed=1,
                performance_trend="declining",
                recovery_rating="poor",
            ),
            now=first_time,
        )
        self.assertFalse(first["program"]["deload_active"])
        self.assertEqual(first["actions"][0]["action"], "monitor")

        second = self.service.submit_checkin(
            self.user_id,
            WeeklyCheckInInput(
                workouts_completed=1,
                performance_trend="same",
                recovery_rating="poor",
            ),
            now=first_time + timedelta(days=8),
        )
        self.assertTrue(second["program"]["deload_active"])
        self.assertEqual(second["program"]["deload_remaining_sessions"], 2)
        self.assertEqual(second["actions"][0]["action"], "schedule_deload")

    def test_checkin_rejects_duplicate_and_early_submission(self):
        self.assign(make_intake(days=2))
        initial = datetime(2026, 7, 1, 12, tzinfo=timezone.utc)
        self.make_checkin_due(initial)
        checkin = WeeklyCheckInInput(
            workouts_completed=1,
            performance_trend="same",
            recovery_rating="average",
        )
        self.service.submit_checkin(self.user_id, checkin, now=initial)
        with self.assertRaises(DuplicateCheckInError):
            self.service.submit_checkin(
                self.user_id, checkin, now=initial + timedelta(minutes=15)
            )
        with self.assertRaises(CheckInTooEarlyError):
            self.service.submit_checkin(
                self.user_id, checkin, now=initial + timedelta(days=3)
            )

    def test_checkin_schedule_change_is_persisted_and_keeps_deload(self):
        self.assign(make_intake(days=2))
        initial = datetime(2026, 7, 1, 12, tzinfo=timezone.utc)
        self.make_checkin_due(initial)
        self.service.submit_checkin(
            self.user_id,
            WeeklyCheckInInput(
                workouts_completed=1,
                performance_trend="declining",
                recovery_rating="poor",
            ),
            now=initial,
        )

        result = self.service.submit_checkin(
            self.user_id,
            WeeklyCheckInInput(
                workouts_completed=1,
                performance_trend="same",
                recovery_rating="poor",
                can_train_same_days=False,
                requested_training_days=3,
                preferred_training_days=["monday", "wednesday", "friday"],
            ),
            now=initial + timedelta(days=8),
        )

        self.assertEqual(result["program"]["split_code"], "UL_FB")
        self.assertTrue(result["program"]["deload_active"])
        self.assertEqual(result["program"]["deload_remaining_sessions"], 3)
        persisted = self.repo.latest_checkin(self.user_id)
        self.assertEqual(
            [action["action"] for action in persisted["resulting_actions"]],
            ["schedule_deload", "split_change"],
        )
        self.assertNotIn("program", persisted["resulting_actions"][1])

    def test_deload_completion_restores_normal_weight_without_progressing(self):
        self.assign(make_intake(days=2))
        self.complete_next()
        current = self.repo.get_current_program(self.user_id)
        tracked = self.repo.list_assignments(current["id"])[0]
        normal_weight = tracked["current_weight"]
        normal_target = tracked["current_target_reps"]

        initial = datetime(2026, 7, 1, 12, tzinfo=timezone.utc)
        self.make_checkin_due(initial)
        for offset in (0, 8):
            self.service.submit_checkin(
                self.user_id,
                WeeklyCheckInInput(
                    workouts_completed=1,
                    performance_trend="same",
                    recovery_rating="poor",
                ),
                now=initial + timedelta(days=offset),
            )
        self.assertTrue(self.repo.get_current_program(self.user_id)["deload_active"])

        self.complete_next()
        self.complete_next()
        completed = self.repo.get_current_program(self.user_id)
        self.assertFalse(completed["deload_active"])
        after = self.repo.assignments[tracked["id"]]
        self.assertEqual(after["current_weight"], normal_weight)
        self.assertEqual(after["current_target_reps"], normal_target)

    def test_day_count_change_assigns_split_and_preserves_exact_history(self):
        self.assign(make_intake(days=4))
        self.complete_next()
        old_program = self.repo.get_current_program(self.user_id)
        old_bench = next(
            row
            for row in self.repo.list_assignments(old_program["id"])
            if row["active_exercise_id"] == "bb_bench_press"
        )
        self.assertEqual(old_bench["current_weight"], 100)

        changed = self.service.change_schedule(
            self.user_id,
            ScheduleChangeInput(
                training_days_per_week=3,
                preferred_training_days=["monday", "wednesday", "friday"],
            ),
        )
        self.assertEqual(changed["action"], "split_change")
        self.assertEqual(changed["program"]["split_code"], "UL_FB")
        new_program = self.repo.get_current_program(self.user_id)
        new_bench = next(
            row
            for row in self.repo.list_assignments(new_program["id"])
            if row["active_exercise_id"] == "bb_bench_press"
        )
        self.assertEqual(new_bench["current_weight"], 100)
        self.assertEqual(self.repo.programs[old_program["id"]]["status"], "replaced")
        self.assertEqual(len(self.repo.transitions), 1)

    def test_schedule_change_keeps_pain_substitution_and_its_history(self):
        self.assign(make_intake(days=4))
        old_program = self.repo.get_current_program(self.user_id)
        bench = next(
            row
            for row in self.repo.list_assignments(old_program["id"])
            if row["active_exercise_id"] == "bb_bench_press"
        )
        self.complete_next(
            pain_assignment_id=bench["id"], pain_region="shoulder"
        )
        substituted = self.repo.assignments[bench["id"]]
        self.assertEqual(
            substituted["active_exercise_id"],
            "neutral_grip_dumbbell_press",
        )

        changed = self.service.change_schedule(
            self.user_id,
            ScheduleChangeInput(
                training_days_per_week=3,
                preferred_training_days=["monday", "wednesday", "friday"],
            ),
        )
        preserved = [
            exercise
            for day in changed["program"]["days"]
            for exercise in day["exercises"]
            if exercise["original_exercise_id"] == "bb_bench_press"
        ]
        self.assertTrue(preserved)
        self.assertTrue(
            all(
                exercise["active_exercise_id"]
                == "neutral_grip_dumbbell_press"
                for exercise in preserved
            )
        )

    def test_initial_restriction_substitutes_named_movement_only(self):
        program = self.assign(
            make_intake(
                days=6,
                pain_regions=["shoulder"],
                restriction_notes="Barbell bench press hurts my right shoulder.",
            )
        )
        assignments = self.repo.list_assignments(program["id"])
        benches = [
            row
            for row in assignments
            if row["original_exercise_id"] == "bb_bench_press"
        ]
        self.assertTrue(benches)
        self.assertTrue(
            all(
                row["active_exercise_id"] == "neutral_grip_dumbbell_press"
                for row in benches
            )
        )
        unrelated_press = next(
            row
            for row in assignments
            if row["original_exercise_id"] == "incline_machine_chest_press"
        )
        self.assertEqual(
            unrelated_press["active_exercise_id"],
            "incline_machine_chest_press",
        )
        unrelated = next(
            row
            for row in assignments
            if row["original_exercise_id"] == "hack_squat"
        )
        self.assertEqual(unrelated["active_exercise_id"], "hack_squat")


if __name__ == "__main__":
    unittest.main()
