from typing import List, Literal, Optional

from pydantic import BaseModel, Field, field_validator


AuthIntent = Literal["login", "signup"]
OnboardingGoal = Literal[
    "build_muscle",
    "lose_fat",
    "get_stronger",
    "improve_cardio",
    "stay_active",
    "athletic_performance",
]
TrainingSplit = Literal[
    "ppl",
    "upper_lower",
    "bro_split",
    "full_body",
    "five_three_one",
    "arnold_split",
    "custom",
]
ExperienceLevel = Literal["beginner", "intermediate", "advanced"]
OnboardingSex = Literal["male", "female", "prefer_not_to_say"]
MeasurementUnitSystem = Literal["imperial", "metric"]
InstagramProfileStatus = Literal["none", "valid", "invalid", "unavailable"]
ONBOARDING_MIN_AGE = 1
ONBOARDING_MAX_AGE = 100


class UserOnboardingResponse(BaseModel):
    goals: List[OnboardingGoal] = Field(default_factory=list)
    sex: Optional[OnboardingSex] = None
    training_split: TrainingSplit
    training_splits: List[TrainingSplit] = Field(default_factory=list)
    custom_split_notes: Optional[str] = Field(default=None, max_length=500)
    days_per_week: int = Field(..., ge=1, le=7)
    weight_lbs: float = Field(..., gt=0, le=1000)
    height_inches: int = Field(..., ge=36, le=96)
    experience_level: ExperienceLevel
    age: int = Field(..., ge=ONBOARDING_MIN_AGE, le=ONBOARDING_MAX_AGE)
    birth_date: Optional[str] = Field(
        default=None,
        description="ISO calendar date YYYY-MM-DD from onboarding birthday step.",
    )
    available_equipment: List[str] = Field(default_factory=list)
    measurement_unit: Optional[MeasurementUnitSystem] = Field(
        default=None,
        description="Preferred UI units: imperial (lb, ft/in) or metric (kg, cm).",
    )
    completed_at: Optional[str] = None
    created_at: Optional[str] = None
    updated_at: Optional[str] = None

    @field_validator("measurement_unit", mode="before")
    @classmethod
    def coerce_measurement_unit(cls, value: object) -> Optional[str]:
        # Never let a bad/legacy DB value break /me for older app builds.
        if value in ("imperial", "metric"):
            return value
        return None


class UserProfileResponse(BaseModel):
    id: str
    full_name: str
    username: Optional[str] = None
    instagram_handle: Optional[str] = None
    instagram_status: InstagramProfileStatus = "none"
    phone: Optional[str] = None
    email: Optional[str] = None
    apple_user_id: Optional[str] = None
    avatar_url: Optional[str] = None
    onboarding: Optional[UserOnboardingResponse] = None
    free_access_started_at: Optional[str] = None
    created_at: Optional[str] = None
    updated_at: Optional[str] = None
    #: When true, the API grants Fitfo Pro without RevenueCat (allowlisted account).
    fitfo_pro_bypass: bool = False
    #: When false, the athlete is hidden from the live workout leaderboard.
    show_on_live_leaderboard: bool = True


class AccountStatusRequest(BaseModel):
    phone: str = Field(..., min_length=7, max_length=32)
    country_code: Optional[str] = Field(default=None, min_length=2, max_length=2)


class AccountStatusResponse(BaseModel):
    ok: bool
    exists: bool
    normalized_phone: str
    message: str


class SendOtpRequest(BaseModel):
    phone: str = Field(..., min_length=7, max_length=32)
    country_code: Optional[str] = Field(default=None, min_length=2, max_length=2)
    intent: AuthIntent
    full_name: Optional[str] = Field(default=None, min_length=1, max_length=120)
    sms_marketing_consent: Optional[bool] = None


class SendOtpResponse(BaseModel):
    ok: bool
    status: str
    normalized_phone: str
    message: str


class VerifyOtpRequest(BaseModel):
    phone: str = Field(..., min_length=7, max_length=32)
    country_code: Optional[str] = Field(default=None, min_length=2, max_length=2)
    # Telnyx Verify SMS OTPs are 5 digits (Twilio rollback historically used 6).
    code: str = Field(..., min_length=5, max_length=6, pattern=r"^\d{5,6}$")
    intent: AuthIntent
    full_name: Optional[str] = Field(default=None, min_length=1, max_length=120)
    sms_marketing_consent: Optional[bool] = None


class VerifyOtpResponse(BaseModel):
    ok: bool
    verified: bool
    access_token: str
    token_type: str
    profile: UserProfileResponse
    message: str


class SendEmailOtpRequest(BaseModel):
    email: str = Field(..., min_length=3, max_length=320)
    intent: AuthIntent
    full_name: Optional[str] = Field(default=None, min_length=1, max_length=120)


class SendEmailOtpResponse(BaseModel):
    ok: bool
    status: str
    email: str
    message: str


class VerifyEmailOtpRequest(BaseModel):
    email: str = Field(..., min_length=3, max_length=320)
    code: str = Field(..., min_length=6, max_length=6, pattern=r"^\d{6}$")
    intent: AuthIntent
    full_name: Optional[str] = Field(default=None, min_length=1, max_length=120)
    #: Signup only: when the client collected a password, the account is created
    #: with it so the user can also log in via email+password later.
    password: Optional[str] = Field(default=None, min_length=8, max_length=128)


class VerifyEmailOtpResponse(BaseModel):
    ok: bool
    verified: bool
    access_token: str
    token_type: str
    profile: UserProfileResponse
    message: str


class MeResponse(BaseModel):
    ok: bool
    profile: UserProfileResponse


class PatchProfileRequest(BaseModel):
    """Update mutable profile fields (display name today; extend as needed)."""

    full_name: str = Field(..., min_length=1, max_length=120)


class UsernameCheckResponse(BaseModel):
    ok: bool
    username: str
    available: bool
    message: str


class SaveEmailRequest(BaseModel):
    email: str = Field(..., min_length=3, max_length=320)


class SaveEmailResponse(BaseModel):
    ok: bool
    profile: UserProfileResponse
    message: str


class SaveUsernameRequest(BaseModel):
    username: str = Field(..., min_length=3, max_length=20)


class SaveUsernameResponse(BaseModel):
    ok: bool
    profile: UserProfileResponse
    message: str


class SaveInstagramHandleRequest(BaseModel):
    instagram_handle: str = Field(..., min_length=1, max_length=30)
    instagram_status: Optional[InstagramProfileStatus] = None


class SaveInstagramHandleResponse(BaseModel):
    ok: bool
    profile: UserProfileResponse
    message: str


class RegisterExpoPushTokenRequest(BaseModel):
    """Expo device push token from Notifications.getExpoPushTokenAsync."""

    expo_push_token: str = Field(..., min_length=16, max_length=512)
    timezone: Optional[str] = Field(
        default=None,
        max_length=64,
        description="IANA timezone from the device, e.g. Europe/Vilnius.",
    )

    @field_validator("timezone")
    @classmethod
    def validate_timezone(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        raw = value.strip()
        if not raw:
            return None
        from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

        try:
            ZoneInfo(raw)
        except (ZoneInfoNotFoundError, KeyError) as exc:
            raise ValueError("Invalid IANA timezone") from exc
        return raw


class RegisterExpoPushTokenResponse(BaseModel):
    ok: bool


class UpdateTimezoneRequest(BaseModel):
    """Device IANA timezone, synced independently of push permission so
    server-side day bucketing (streaks, quiet hours) matches the device."""

    timezone: str = Field(
        ...,
        min_length=1,
        max_length=64,
        description="IANA timezone from the device, e.g. Europe/Vilnius.",
    )

    @field_validator("timezone")
    @classmethod
    def validate_timezone(cls, value: str) -> str:
        raw = (value or "").strip()
        if not raw:
            raise ValueError("Timezone is required")
        from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

        try:
            ZoneInfo(raw)
        except (ZoneInfoNotFoundError, KeyError) as exc:
            raise ValueError("Invalid IANA timezone") from exc
        return raw


class UpdateTimezoneResponse(BaseModel):
    ok: bool


class UpdateMeasurementUnitRequest(BaseModel):
    measurement_unit: MeasurementUnitSystem


class UpdateMeasurementUnitResponse(BaseModel):
    ok: bool
    measurement_unit: MeasurementUnitSystem


class AppleSignInRequest(BaseModel):
    identity_token: str = Field(..., min_length=1)
    raw_nonce: Optional[str] = None
    full_name: Optional[str] = Field(default=None, min_length=1, max_length=120)
    email: Optional[str] = Field(default=None, max_length=320)


class AppleSignInResponse(BaseModel):
    ok: bool
    verified: bool
    access_token: str
    token_type: str
    profile: UserProfileResponse
    message: str


class GoogleSignInRequest(BaseModel):
    # The Google ID token already carries the verified email and name, so the
    # client only needs to send the token itself.
    id_token: str = Field(..., min_length=1)


class GoogleSignInResponse(BaseModel):
    ok: bool
    verified: bool
    access_token: str
    token_type: str
    profile: UserProfileResponse
    message: str


class PasswordSignupRequest(BaseModel):
    full_name: str = Field(..., min_length=1, max_length=120)
    username: str = Field(..., min_length=3, max_length=20)
    password: str = Field(..., min_length=8, max_length=128)


class PasswordLoginRequest(BaseModel):
    username: str = Field(..., min_length=3, max_length=20)
    password: str = Field(..., min_length=1, max_length=128)


class EmailSignupRequest(BaseModel):
    full_name: str = Field(..., min_length=1, max_length=120)
    email: str = Field(..., min_length=3, max_length=320)
    password: str = Field(..., min_length=8, max_length=128)


class EmailLoginRequest(BaseModel):
    email: str = Field(..., min_length=3, max_length=320)
    password: str = Field(..., min_length=1, max_length=128)


class RequestPasswordResetRequest(BaseModel):
    """Email and/or username — either is enough to locate an account with mail."""

    email: Optional[str] = Field(default=None, max_length=320)
    username: Optional[str] = Field(default=None, max_length=64)


class RequestPasswordResetResponse(BaseModel):
    ok: bool
    message: str


class FindAccountRequest(BaseModel):
    """Look up an account by whatever the user still remembers."""

    query: str = Field(..., min_length=2, max_length=320)
    channel: Optional[str] = Field(
        default="auto",
        pattern=r"^(auto|email|username|phone|name)$",
    )
    country_code: Optional[str] = Field(default=None, max_length=8)


class FindAccountPath(BaseModel):
    method: str
    action: str
    label: str
    detail: Optional[str] = None


class FindAccountMatch(BaseModel):
    matched_via: str
    username: Optional[str] = None
    username_exact: Optional[str] = None
    name_hint: Optional[str] = None
    avatar_url: Optional[str] = None
    paths: List[FindAccountPath]


class FindAccountResponse(BaseModel):
    ok: bool
    found: bool
    matched_via: Optional[str] = None
    matches: List[FindAccountMatch]
    message: str


class ResetPasswordRequest(BaseModel):
    token: str = Field(..., min_length=16, max_length=4096)
    password: str = Field(..., min_length=8, max_length=128)


class PasswordAuthResponse(BaseModel):
    ok: bool
    verified: bool
    access_token: str
    token_type: str
    profile: UserProfileResponse
    message: str


class LoginCredentialMethod(BaseModel):
    id: str
    email: str
    one_time: bool = False
    consumed: bool = False
    created_by_admin: bool = False
    created_at: Optional[str] = None


class AuthMethodsResponse(BaseModel):
    """Which sign-in methods are attached to the calling account."""

    ok: bool
    phone: Optional[str] = None
    email: Optional[str] = None
    apple_linked: bool = False
    google_linked: bool = False
    google_email: Optional[str] = None
    password_linked: bool = False
    login_credentials: list[LoginCredentialMethod] = Field(default_factory=list)
    credentials_limit: int = 5


class LinkGoogleRequest(BaseModel):
    id_token: str = Field(..., min_length=1)


class LinkAppleRequest(BaseModel):
    identity_token: str = Field(..., min_length=1)
    raw_nonce: Optional[str] = None


class LinkPhoneSendRequest(BaseModel):
    phone: str = Field(..., min_length=4, max_length=32)
    country_code: Optional[str] = Field(default=None, min_length=2, max_length=2)
    sms_marketing_consent: Optional[bool] = None


class LinkPhoneSendResponse(BaseModel):
    ok: bool
    status: str
    normalized_phone: str
    message: str


class LinkPhoneVerifyRequest(BaseModel):
    phone: str = Field(..., min_length=4, max_length=32)
    country_code: Optional[str] = Field(default=None, min_length=2, max_length=2)
    code: str = Field(..., min_length=4, max_length=10)
    sms_marketing_consent: Optional[bool] = None


class LinkEmailRequest(BaseModel):
    email: str = Field(..., min_length=3, max_length=320)
    password: str = Field(..., min_length=8, max_length=128)


class LinkMethodResponse(BaseModel):
    ok: bool
    profile: UserProfileResponse
    message: str


class MergeAccountRequest(BaseModel):
    """Verify ownership of the secondary account, then merge it into the caller."""

    method: str = Field(..., pattern=r"^(apple|google|phone)$")
    identity_token: Optional[str] = None
    raw_nonce: Optional[str] = None
    id_token: Optional[str] = None
    phone: Optional[str] = Field(default=None, min_length=4, max_length=32)
    country_code: Optional[str] = Field(default=None, min_length=2, max_length=2)
    code: Optional[str] = Field(default=None, min_length=4, max_length=10)


class MergePhoneSendRequest(BaseModel):
    phone: str = Field(..., min_length=4, max_length=32)
    country_code: Optional[str] = Field(default=None, min_length=2, max_length=2)


class MergePhoneSendResponse(BaseModel):
    ok: bool
    status: str
    normalized_phone: str
    message: str


class MergeAccountSummary(BaseModel):
    completed_workouts: int = 0
    saved_workouts: int = 0
    scheduled_workouts: int = 0
    body_weight_entries: int = 0
    lift_set_logs: int = 0
    workout_posts: int = 0
    user_custom_exercises: int = 0
    workouts: int = 0
    ingestion_jobs: int = 0


class MergeAccountResponse(BaseModel):
    ok: bool
    profile: UserProfileResponse
    message: str
    summary: MergeAccountSummary


class SaveOnboardingRequest(BaseModel):
    goals: List[OnboardingGoal] = Field(..., min_length=1, max_length=6)
    sex: OnboardingSex
    training_split: TrainingSplit
    training_splits: List[TrainingSplit] = Field(default_factory=list)
    custom_split_notes: Optional[str] = Field(default=None, max_length=500)
    days_per_week: int = Field(..., ge=1, le=7)
    weight_lbs: float = Field(..., gt=0, le=1000)
    height_inches: int = Field(..., ge=36, le=96)
    experience_level: ExperienceLevel
    age: int = Field(..., ge=ONBOARDING_MIN_AGE, le=ONBOARDING_MAX_AGE)
    available_equipment: List[str] = Field(default_factory=list)
    birth_date: Optional[str] = Field(
        default=None,
        description="ISO calendar date YYYY-MM-DD from onboarding birthday step.",
        pattern=r"^\d{4}-\d{2}-\d{2}$",
    )
    measurement_unit: Optional[MeasurementUnitSystem] = Field(
        default=None,
        description="Preferred UI units from the height/weight onboarding step.",
    )


class SaveOnboardingResponse(BaseModel):
    ok: bool
    profile: UserProfileResponse
    message: str


class StartFreeAccessResponse(BaseModel):
    ok: bool
    profile: UserProfileResponse
    message: str


class DeleteAccountResponse(BaseModel):
    ok: bool
    message: str
    apple_revoked: bool
