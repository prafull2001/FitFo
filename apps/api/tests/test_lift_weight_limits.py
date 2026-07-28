import unittest

from app.services.lift_weight_limits import (
    get_max_allowed_lift_weight_lbs,
    get_world_record_weight_lbs,
    LIFT_WORLD_RECORD_BUFFER,
    validate_completed_workout_exercises,
    validate_lift_weight_lbs,
)


class LiftWeightLimitsTests(unittest.TestCase):
    def test_back_squat_cap_is_world_record_plus_two_percent(self):
        world = get_world_record_weight_lbs("Barbell Back Squat")
        cap = get_max_allowed_lift_weight_lbs("Barbell Back Squat")
        self.assertAlmostEqual(world, 595 * 2.2046226218, places=1)
        self.assertAlmostEqual(cap, world * LIFT_WORLD_RECORD_BUFFER, places=2)
        self.assertLess(cap, 1400)

    def test_rejects_typo_weight_on_back_squat(self):
        with self.assertRaises(ValueError) as ctx:
            validate_lift_weight_lbs("Back Squat", 10090)
        self.assertIn("world record", str(ctx.exception).lower())

    def test_allows_normal_working_weight(self):
        validate_lift_weight_lbs("Back Squat", 100)

    def test_machine_name_does_not_match_chin_up_cap(self):
        # Regression: "chin" is a substring of "machine" → ~230 lb false cap.
        smith_calf = get_max_allowed_lift_weight_lbs("Smith Machine Standing Calf Raise")
        self.assertGreater(smith_calf, 500)
        validate_lift_weight_lbs("Smith Machine Standing Calf Raise", 315)
        validate_lift_weight_lbs("Machine Leg Press", 800)

    def test_chin_up_still_capped(self):
        chin = get_max_allowed_lift_weight_lbs("Chin-Up")
        self.assertLess(chin, 250)
        with self.assertRaises(ValueError):
            validate_lift_weight_lbs("Chin-Up", 400)

    def test_validates_completed_workout_payload(self):
        validate_completed_workout_exercises(
            [
                {
                    "name": "Back Squat",
                    "sets": [
                        {
                            "completed": True,
                            "loggedWeight": "100",
                            "loggedReps": "5",
                            "weightUnit": "lb",
                        }
                    ],
                }
            ]
        )
        with self.assertRaises(ValueError):
            validate_completed_workout_exercises(
                [
                    {
                        "name": "Back Squat",
                        "sets": [
                            {
                                "completed": True,
                                "loggedWeight": "10090",
                                "loggedReps": "5",
                                "weightUnit": "lb",
                            }
                        ],
                    }
                ]
            )


if __name__ == "__main__":
    unittest.main()
