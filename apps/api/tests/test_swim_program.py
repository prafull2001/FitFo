# apps/api/tests/test_swim_program.py
"""Swim vertical: schema, type guards, PRD progression, and lift isolation."""
from __future__ import annotations

import unittest

from app.services import swim_program as sp
from app.services import swim_programming_rules as rules


def _intake(**over):
    base = {
        "unit": "yd",
        "pool_length": 25,
        "ability": "intermediate",
        "sessions_per_week": 3,
        "session_minutes": 60,
        "goal": "Faster swim splits",
        "equipment": ["fins", "pull_buoy"],
        "environment": ["pool"],
    }
    base.update(over)
    return base


def _lift_program():
    """A lift program in the exact shape coaching_programs.weeks has today."""
    return {
        "id": "prog-lift",
        "name": "Foundation hypertrophy",
        "status": "active",
        "weeks": [
            {
                "week": 1,
                "label": "Foundation",
                "status": "generated",
                "workouts": [
                    {
                        "day": 1,
                        "name": "Lower body, squat focus",
                        "exercises": [
                            {"name": "Back Squat", "sets": "4", "reps": "6-8", "notes": "RPE 7"}
                        ],
                    }
                ],
            }
        ],
    }


class TestSportDiscriminator(unittest.TestCase):
    def test_missing_sport_is_lift(self):
        self.assertEqual(sp.normalize_sport(None), sp.SPORT_LIFT)
        self.assertEqual(sp.normalize_sport(""), sp.SPORT_LIFT)
        self.assertEqual(sp.normalize_sport("strength_recomp"), sp.SPORT_LIFT)

    def test_swim_is_recognised_case_insensitively(self):
        self.assertEqual(sp.normalize_sport("swim"), sp.SPORT_SWIM)
        self.assertEqual(sp.normalize_sport(" SWIM "), sp.SPORT_SWIM)

    def test_existing_lift_program_is_not_swim(self):
        self.assertFalse(sp.is_swim_program(_lift_program()))

    def test_program_type_goal_taxonomy_does_not_flip_the_vertical(self):
        # `program_type` holds goals ('fat_loss', …) and must never be read as
        # the vertical — that's what `sport` is for.
        program = {**_lift_program(), "program_type": "swim"}
        self.assertFalse(sp.is_swim_program(program))

    def test_swim_program_detected_by_column_or_metadata(self):
        self.assertTrue(sp.is_swim_program({"sport": "swim"}))
        self.assertTrue(sp.is_swim_program({"metadata": {"sport": "swim"}}))

    def test_lift_workout_is_not_a_swim_workout(self):
        workout = _lift_program()["weeks"][0]["workouts"][0]
        self.assertFalse(sp.is_swim_workout(workout))
        self.assertIsNone(sp.swim_payload(workout))


class TestSwimSessionSchema(unittest.TestCase):
    def test_swim_sessions_always_have_empty_exercises(self):
        """Lift parsers read `exercises` and must see a rest day, never a crash."""
        block = sp.build_swim_block(_intake())
        for workout in block["weeks"][0]["workouts"]:
            self.assertEqual(workout["exercises"], [])
            self.assertEqual(workout["kind"], "swim")
            self.assertIn("swim", workout)

    def test_normalize_coerces_unknown_block_kinds(self):
        session = sp.normalize_swim_session(
            {
                "day": 2,
                "name": "Threshold",
                "swim": {
                    "unit": "m",
                    "blocks": [
                        {"kind": "nonsense", "label": "Set", "text": "10 x 100"},
                        {"kind": "warmup", "label": "WU", "text": ""},  # dropped: no text
                    ],
                },
            }
        )
        self.assertEqual(len(session["swim"]["blocks"]), 1)
        self.assertEqual(session["swim"]["blocks"][0]["kind"], "main")
        self.assertEqual(session["swim"]["unit"], "m")

    def test_total_distance_falls_back_to_block_sum(self):
        session = sp.normalize_swim_session(
            {
                "name": "Aerobic",
                "swim": {
                    "blocks": [
                        {"kind": "warmup", "label": "WU", "text": "300 easy", "distance": 300},
                        {"kind": "main", "label": "Main", "text": "6 x 100", "distance": 600},
                    ]
                },
            }
        )
        self.assertEqual(session["swim"]["total_distance"], 900)

    def test_validate_rejects_a_lift_workout_in_a_swim_week(self):
        with self.assertRaises(sp.SwimWeekValidationError):
            sp.validate_swim_week(
                {
                    "week": 1,
                    "status": "generated",
                    "workouts": [{"day": 1, "name": "Squat", "exercises": [{"name": "Squat"}]}],
                }
            )

    def test_validate_rejects_generated_week_with_no_sessions(self):
        with self.assertRaises(sp.SwimWeekValidationError):
            sp.validate_swim_week({"week": 1, "status": "generated", "workouts": []})

    def test_validate_allows_locked_week_with_no_sessions(self):
        week = sp.validate_swim_week({"week": 3, "status": "locked", "workouts": []})
        self.assertEqual(week["status"], "locked")
        self.assertEqual(week["workouts"], [])

    def test_validate_requires_a_week_number(self):
        with self.assertRaises(sp.SwimWeekValidationError):
            sp.validate_swim_week({"status": "generated", "workouts": []})


class TestWeekReveal(unittest.TestCase):
    def test_block_reveals_only_week_one(self):
        block = sp.build_swim_block(_intake())
        statuses = [w["status"] for w in block["weeks"]]
        self.assertEqual(statuses, ["generated", "locked", "locked", "locked"])
        self.assertTrue(block["weeks"][0]["workouts"])
        for week in block["weeks"][1:]:
            self.assertEqual(week["workouts"], [], "locked weeks must not leak content")

    def test_planned_weeks_recorded_for_the_shared_week_generator(self):
        block = sp.build_swim_block(_intake())
        gen = block["metadata"]["generation"]
        self.assertEqual(gen["planned_weeks"], 4)
        self.assertEqual(gen["generated_through"], 1)
        self.assertEqual(gen["mode"], "rolling")

    def test_week_in_block_cycles_every_four_weeks(self):
        self.assertEqual([sp.week_in_block_for(n) for n in range(1, 10)],
                         [1, 2, 3, 4, 1, 2, 3, 4, 1])


class TestProgressionRules(unittest.TestCase):
    def _weekly_volume(self, intake, week_number, week_in_block):
        week = sp.build_swim_week(
            intake, week_number=week_number, week_in_block=week_in_block, revealed=True
        )
        return sum(w["swim"]["total_distance"] for w in week["workouts"])

    def test_build_weeks_progress_within_the_prd_band(self):
        intake = _intake(times={"time_400": "6:40"})
        volumes = [self._weekly_volume(intake, n, n) for n in (1, 2, 3)]
        for previous, current in zip(volumes, volumes[1:]):
            growth = (current - previous) / previous
            self.assertGreaterEqual(growth, 0.10, f"{previous}->{current} under 10%")
            self.assertLessEqual(growth, 0.15, f"{previous}->{current} over 15%")

    def test_fourth_week_deloads(self):
        intake = _intake(times={"time_400": "6:40"})
        week3 = self._weekly_volume(intake, 3, 3)
        week4 = self._weekly_volume(intake, 4, 4)
        self.assertLess(week4, week3)
        self.assertAlmostEqual(week4 / week3, rules.DELOAD_FRACTION, delta=0.05)

    def test_race_week_tapers_harder_than_a_deload(self):
        intake = _intake(times={"time_400": "6:40"}, race_week=4)
        week = sp.build_swim_week(intake, week_number=4, week_in_block=4, revealed=True)
        self.assertEqual(week["label"], "Race week — taper")
        taper = sum(w["swim"]["total_distance"] for w in week["workouts"])
        deload = self._weekly_volume(_intake(times={"time_400": "6:40"}), 4, 4)
        self.assertLess(taper, deload)

    def test_session_count_follows_availability(self):
        for days in range(1, 7):
            block = sp.build_swim_block(_intake(sessions_per_week=days, times={"time_400": "6:40"}))
            self.assertEqual(len(block["weeks"][0]["workouts"]), days)

    def test_warmup_stays_between_200_and_500(self):
        for minutes in (20, 45, 120):
            for ability in ("beginner", "intermediate", "advanced"):
                block = sp.build_swim_block(
                    _intake(session_minutes=minutes, ability=ability, times={"time_400": "6:40"})
                )
                for workout in block["weeks"][0]["workouts"]:
                    warmup = workout["swim"]["blocks"][0]
                    self.assertEqual(warmup["kind"], "warmup")
                    self.assertGreaterEqual(warmup["distance"], rules.MIN_WARMUP)
                    self.assertLessEqual(warmup["distance"], rules.MAX_WARMUP)

    def test_optional_strength_session_is_opt_in(self):
        without = sp.build_swim_block(_intake(times={"time_400": "6:40"}))
        with_strength = sp.build_swim_block(
            _intake(times={"time_400": "6:40"}, strength_opt_in=True)
        )
        self.assertEqual(len(with_strength["weeks"][0]["workouts"]),
                         len(without["weeks"][0]["workouts"]) + 1)
        names = [w["name"] for w in with_strength["weeks"][0]["workouts"]]
        self.assertEqual(names.count("Dryland strength"), 1)


class TestCssTest(unittest.TestCase):
    def test_css_test_scheduled_in_week_one_without_times(self):
        block = sp.build_swim_block(_intake())
        self.assertEqual(block["weeks"][0]["workouts"][0]["name"], "CSS test")
        self.assertTrue(block["metadata"]["swim"]["css_test_scheduled"])

    def test_no_css_test_when_the_client_gave_times(self):
        block = sp.build_swim_block(_intake(times={"time_400": "6:40"}))
        names = [w["name"] for w in block["weeks"][0]["workouts"]]
        self.assertNotIn("CSS test", names)

    def test_learn_to_swim_never_gets_a_formal_css_test(self):
        block = sp.build_swim_block(_intake(ability="learn_to_swim"))
        names = [w["name"] for w in block["weeks"][0]["workouts"]]
        self.assertNotIn("CSS test", names)
        self.assertFalse(rules.needs_css_test({"ability": "learn_to_swim"}))

    def test_css_distances_scale_to_ability_and_session_length(self):
        self.assertEqual(rules.css_test_distances(_intake(ability="advanced")), (200, 400))
        self.assertEqual(rules.css_test_distances(_intake(ability="beginner")), (100, 200))
        self.assertEqual(
            rules.css_test_distances(_intake(ability="advanced", session_minutes=30)),
            (100, 200),
        )


class TestEquipmentGating(unittest.TestCase):
    def test_drills_never_require_gear_the_client_lacks(self):
        block = sp.build_swim_block(_intake(equipment=[], times={"time_400": "6:40"}))
        gated = {
            name for name, (requires, _) in rules.DRILL_LIBRARY.items() if requires is not None
        }
        for workout in block["weeks"][0]["workouts"]:
            for drill_block in workout["swim"]["blocks"]:
                if drill_block["kind"] != "drill":
                    continue
                for name in gated:
                    self.assertNotIn(name, drill_block["text"])

    def test_owning_gear_unlocks_its_drills(self):
        available = {name for name, _ in rules.available_drills(_intake(equipment=["fins"]))}
        self.assertIn("Fin speed kick", available)
        self.assertNotIn("Pull with buoy", available)

    def test_every_drill_and_session_carries_a_rationale(self):
        block = sp.build_swim_block(_intake(times={"time_400": "6:40"}))
        for workout in block["weeks"][0]["workouts"]:
            self.assertTrue(workout["swim"]["rationale"])
            for prescribed in workout["swim"]["blocks"]:
                self.assertTrue(
                    prescribed.get("rationale"),
                    f"{workout['name']} / {prescribed['label']} has no rationale",
                )


class TestPlainText(unittest.TestCase):
    def test_session_renders_as_training_peaks_text(self):
        block = sp.build_swim_block(_intake(times={"time_400": "6:40"}))
        text = sp.session_plain_text(block["weeks"][0]["workouts"][0])
        self.assertIn("WARM-UP", text)
        self.assertIn("MAIN SET", text)
        self.assertIn("TOTAL:", text)

    def test_lift_workout_renders_as_empty_text(self):
        workout = _lift_program()["weeks"][0]["workouts"][0]
        self.assertEqual(sp.session_plain_text(workout), "")


if __name__ == "__main__":  # pragma: no cover
    unittest.main()


class TestSessionLogStatus(unittest.TestCase):
    """Completion status added by 236_swim_session_log_status.sql."""

    def setUp(self):
        from app.services import swim_intake

        self.svc = swim_intake

    def test_missing_or_unknown_status_reads_completed(self):
        self.assertEqual(self.svc.normalize_session_status(None), "completed")
        self.assertEqual(self.svc.normalize_session_status(""), "completed")
        self.assertEqual(self.svc.normalize_session_status("nonsense"), "completed")

    def test_known_statuses_pass_through_case_insensitively(self):
        self.assertEqual(self.svc.normalize_session_status("skipped"), "skipped")
        self.assertEqual(self.svc.normalize_session_status(" PARTIAL "), "partial")
        self.assertEqual(self.svc.normalize_session_status("modified"), "modified")

    def test_every_mobile_status_is_accepted(self):
        # Mirrors STATUS_OPTIONS in mobile/src/lib/swimSessionLog.ts.
        for status in ("completed", "modified", "partial", "skipped"):
            self.assertEqual(self.svc.normalize_session_status(status), status)
            self.assertIn(status, self.svc.SESSION_STATUSES)
