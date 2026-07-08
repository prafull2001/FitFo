import unittest

from app.services import supabase_db


class ProfilePhoneLookupTests(unittest.TestCase):
    def test_lookup_keys_include_legacy_digit_variants(self) -> None:
        keys = supabase_db._profile_phone_lookup_keys("(555) 123-4567")
        self.assertIn("+15551234567", keys)
        self.assertIn("5551234567", keys)

    def test_lookup_keys_keep_canonical_e164(self) -> None:
        keys = supabase_db._profile_phone_lookup_keys("+15551234567")
        self.assertIn("+15551234567", keys)

    def test_australian_mobile_normalizes_to_e164(self) -> None:
        normalized = supabase_db.normalize_phone_number("0412345678")
        self.assertEqual(normalized, "+61412345678")

    def test_australian_lookup_keys_include_e164(self) -> None:
        keys = supabase_db._profile_phone_lookup_keys("0412345678")
        self.assertIn("+61412345678", keys)
        self.assertIn("0412345678", keys)

    def test_libyan_mobile_normalizes_to_e164(self) -> None:
        normalized = supabase_db.normalize_phone_number("0912345678")
        self.assertEqual(normalized, "+218912345678")

    def test_uk_mobile_normalizes_with_country_code(self) -> None:
        normalized = supabase_db.normalize_phone_number(
            "07911123456",
            country_code="GB",
        )
        self.assertEqual(normalized, "+447911123456")

    def test_philippines_mobile_normalizes_with_country_code(self) -> None:
        normalized = supabase_db.normalize_phone_number(
            "9171234567",
            country_code="PH",
        )
        self.assertEqual(normalized, "+639171234567")


class OnboardingSanitizeTests(unittest.TestCase):
    def test_sanitize_coerces_invalid_legacy_values(self) -> None:
        sanitized = supabase_db._sanitize_onboarding_row(
            {
                "user_id": "user-1",
                "goals": ["not_a_goal"],
                "sex": "unknown",
                "training_split": "legacy_split",
                "custom_split_notes": None,
                "days_per_week": 99,
                "weight_lbs": -5,
                "height_inches": 10,
                "experience_level": "expert",
                "age": 0,
                "birth_date": "not-a-date",
                "available_equipment": "barbell",
                "completed_at": "2025-01-01T00:00:00Z",
            }
        )
        assert sanitized is not None
        self.assertEqual(sanitized["goals"], ["stay_active"])
        self.assertEqual(sanitized["training_split"], "full_body")
        self.assertEqual(sanitized["experience_level"], "intermediate")
        self.assertIsNone(sanitized["birth_date"])
        self.assertEqual(sanitized["days_per_week"], 7)
        self.assertEqual(sanitized["height_inches"], 36)


if __name__ == "__main__":
    unittest.main()
