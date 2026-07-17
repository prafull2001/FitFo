"""Unit tests for cardio calorie estimate / modality normalize."""

from __future__ import annotations

import unittest

from app.services import cardio_logs


class ModalityTests(unittest.TestCase):
    def test_aliases(self):
        self.assertEqual(cardio_logs.normalize_modality("Running"), "run")
        self.assertEqual(cardio_logs.normalize_modality("jump-rope"), "jump_rope")

    def test_rejects_unknown(self):
        with self.assertRaises(ValueError):
            cardio_logs.normalize_modality("teleport")


class EstimateTests(unittest.TestCase):
    def test_estimate_positive(self):
        kcal = cardio_logs.estimate_calories(
            modality="run", duration_min=30, intensity="moderate", body_weight_lbs=180
        )
        self.assertGreater(kcal, 100)
        self.assertLess(kcal, 800)


if __name__ == "__main__":
    unittest.main()
