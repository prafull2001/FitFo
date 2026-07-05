import unittest

from app.services.client_training_profile import ClientTrainingProfile
from app.services import coaching_cardio_preference as cardio_pref


class CoachingCardioPreferenceTests(unittest.TestCase):
    def test_ten_k_steps_only_strips_structured_cardio(self):
        profile = ClientTrainingProfile(cardio_preference="ten_k_steps_only")
        rules = cardio_pref.apply_cardio_preference(
            {
                "steps_per_day": "7000-9000",
                "sessions": "2-4 zone-2 sessions/week",
                "incline_walk": "20 min after lifting",
            },
            profile,
        )
        self.assertEqual(rules["steps_per_day"], "10000")
        self.assertNotIn("sessions", rules)
        self.assertNotIn("incline_walk", rules)
        self.assertIn("10k steps", rules["note"].lower())

    def test_zone_2_cardio_keeps_sessions(self):
        profile = ClientTrainingProfile(cardio_preference="zone_2_cardio")
        rules = cardio_pref.apply_cardio_preference({"steps_per_day": "6000"}, profile)
        self.assertIn("zone-2", rules["sessions"].lower())

    def test_no_cardio_declines_structured_work(self):
        profile = ClientTrainingProfile(cardio_preference="no_cardio")
        rules = cardio_pref.apply_cardio_preference(
            {"sessions": "3x/week", "conditioning": "sprints"},
            profile,
        )
        self.assertNotIn("sessions", rules)
        self.assertNotIn("conditioning", rules)
        self.assertIn("declined", rules["note"].lower())


if __name__ == "__main__":
    unittest.main()
