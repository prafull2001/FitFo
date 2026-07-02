import unittest

from app.schemas.auth import UserOnboardingResponse, UserProfileResponse


class OnboardingResponseSchemaTests(unittest.TestCase):
    def test_user_onboarding_response_includes_birth_date(self) -> None:
        onboarding = UserOnboardingResponse(
            goals=["build_muscle"],
            sex="male",
            training_split="ppl",
            days_per_week=4,
            weight_lbs=180,
            height_inches=70,
            experience_level="intermediate",
            age=28,
            birth_date="1997-06-15",
        )
        self.assertEqual(onboarding.birth_date, "1997-06-15")

    def test_profile_response_serializes_onboarding_birth_date(self) -> None:
        profile = UserProfileResponse(
            id="user-1",
            full_name="Alex",
            username="alexfit",
            onboarding=UserOnboardingResponse(
                goals=["build_muscle"],
                sex="male",
                training_split="ppl",
                days_per_week=4,
                weight_lbs=180,
                height_inches=70,
                experience_level="intermediate",
                age=28,
                birth_date="1997-06-15",
            ),
        )
        payload = profile.model_dump()
        self.assertEqual(
            payload["onboarding"]["birth_date"],
            "1997-06-15",
        )


if __name__ == "__main__":
    unittest.main()
