from __future__ import annotations

from enum import Enum
from typing import Any, Literal, Optional

from pydantic import BaseModel, Field, model_validator


class CommunityProgrammingError(RuntimeError):
    """Base error surfaced by the isolated community programming domain."""


class EntitlementMismatchError(CommunityProgrammingError):
    pass


class InvalidTrainingDaysError(CommunityProgrammingError):
    pass


class TemplateNotFoundError(CommunityProgrammingError):
    pass


class ProgramAlreadyAssignedError(CommunityProgrammingError):
    pass


class IncompleteWorkoutLogError(CommunityProgrammingError):
    pass


class CheckInTooEarlyError(CommunityProgrammingError):
    pass


class DuplicateCheckInError(CommunityProgrammingError):
    pass


class ChangeRequestTooSoonError(CommunityProgrammingError):
    pass


class SplitCode(str, Enum):
    FB_FB = "FB_FB"
    UL_FB = "UL_FB"
    ULUL = "ULUL"
    PPLUL = "PPLUL"
    PPLPPL = "PPLPPL"


class TemplateFamily(str, Enum):
    BEGINNER_FULL_GYM = "beginner_full_gym"
    STANDARD_FULL_GYM = "standard_full_gym"
    DUMBBELLS_BENCH = "dumbbells_bench"
    BODYWEIGHT_BANDS = "bodyweight_bands"


class Goal(str, Enum):
    BUILD_MUSCLE = "build_muscle"
    LOSE_FAT = "lose_fat"
    GET_STRONGER = "get_stronger"
    GENERAL_FITNESS = "general_fitness"


class ExperienceLevel(str, Enum):
    BEGINNER = "beginner"
    EXPERIENCED = "experienced"


class EquipmentLevel(str, Enum):
    FULL_GYM = "full_gym"
    DUMBBELLS_BENCH = "dumbbells_bench"
    BODYWEIGHT_BANDS = "bodyweight_bands"


class PerformanceTrend(str, Enum):
    IMPROVING = "improving"
    SAME = "same"
    DECLINING = "declining"


class RecoveryRating(str, Enum):
    GOOD = "good"
    AVERAGE = "average"
    POOR = "poor"


class ProgressionAction(str, Enum):
    INCREASE_WEIGHT = "increase_weight"
    PROGRESS_VARIATION = "progress_variation"
    INCREASE_REPS = "increase_reps"
    HOLD = "hold"
    WARNING = "warning"
    REDUCE_WEIGHT = "reduce_weight"
    DELOAD_HOLD = "deload_hold"


WEEKDAYS = (
    "monday",
    "tuesday",
    "wednesday",
    "thursday",
    "friday",
    "saturday",
    "sunday",
)
PAIN_REGIONS = (
    "shoulder",
    "elbow",
    "wrist",
    "lower_back",
    "hip",
    "knee",
    "ankle",
    "other",
)


class CommunityIntakeInput(BaseModel):
    training_days_per_week: int = Field(ge=2, le=6)
    preferred_training_days: list[str] = Field(min_length=2, max_length=6)
    goal: Goal
    experience_level: ExperienceLevel
    equipment_level: EquipmentLevel
    has_movement_restrictions: bool = False
    pain_regions: list[str] = Field(default_factory=list, max_length=8)
    restriction_notes: Optional[str] = Field(default=None, max_length=1000)

    @model_validator(mode="after")
    def validate_schedule_and_restrictions(self) -> "CommunityIntakeInput":
        normalized = [str(day).strip().lower() for day in self.preferred_training_days]
        if len(normalized) != self.training_days_per_week:
            raise ValueError(
                f"You selected a {self.training_days_per_week}-day program. "
                f"Choose {self.training_days_per_week} training days."
            )
        if len(set(normalized)) != len(normalized) or any(day not in WEEKDAYS for day in normalized):
            raise ValueError("invalid_training_day_selection")
        normalized.sort(key=WEEKDAYS.index)
        self.preferred_training_days = normalized

        regions = [str(region).strip().lower() for region in self.pain_regions]
        if any(region not in PAIN_REGIONS for region in regions):
            raise ValueError("invalid_pain_region")
        self.pain_regions = list(dict.fromkeys(regions))
        if not self.has_movement_restrictions:
            self.pain_regions = []
            self.restriction_notes = None
        return self


class ExerciseLogInput(BaseModel):
    exercise_assignment_id: str = Field(min_length=1)
    completed_weight: float = Field(ge=0, le=15000)
    set_1_reps: int = Field(ge=0, le=100)
    set_2_reps: int = Field(ge=0, le=100)
    pain_reported: bool = False
    pain_region: Optional[str] = None
    note: Optional[str] = Field(default=None, max_length=500)

    @model_validator(mode="after")
    def validate_pain_region(self) -> "ExerciseLogInput":
        if self.pain_region:
            self.pain_region = self.pain_region.strip().lower()
            if self.pain_region not in PAIN_REGIONS:
                raise ValueError("invalid_pain_region")
        if self.pain_reported and not self.pain_region:
            raise ValueError("pain_region_required")
        return self


class WorkoutCompletionInput(BaseModel):
    program_id: str = Field(min_length=1)
    day_index: int = Field(ge=0, le=5)
    exercises: list[ExerciseLogInput] = Field(min_length=1, max_length=16)


class WeeklyCheckInInput(BaseModel):
    workouts_completed: int = Field(ge=0, le=6)
    performance_trend: PerformanceTrend
    recovery_rating: RecoveryRating
    joint_pain_reported: bool = False
    pain_regions: list[str] = Field(default_factory=list, max_length=8)
    painful_exercise_ids: list[str] = Field(default_factory=list, max_length=8)
    pain_note: Optional[str] = Field(default=None, max_length=500)
    can_train_same_days: bool = True
    requested_training_days: Optional[int] = Field(default=None, ge=2, le=6)
    preferred_training_days: Optional[list[str]] = Field(default=None, min_length=2, max_length=6)

    @model_validator(mode="after")
    def validate_answers(self) -> "WeeklyCheckInInput":
        self.pain_regions = list(
            dict.fromkeys(str(region).strip().lower() for region in self.pain_regions)
        )
        if any(region not in PAIN_REGIONS for region in self.pain_regions):
            raise ValueError("invalid_pain_region")
        if self.joint_pain_reported and (
            not self.pain_regions or not self.painful_exercise_ids
        ):
            raise ValueError("pain_region_and_exercise_required")
        if not self.can_train_same_days:
            if self.requested_training_days is None:
                raise ValueError("requested_training_days_required")
            if (
                self.preferred_training_days is None
                or len(self.preferred_training_days) != self.requested_training_days
            ):
                raise ValueError(
                    f"You selected a {self.requested_training_days}-day program. "
                    f"Choose {self.requested_training_days} training days."
                )
            normalized = [
                str(day).strip().lower() for day in self.preferred_training_days
            ]
            if len(set(normalized)) != len(normalized) or any(
                day not in WEEKDAYS for day in normalized
            ):
                raise ValueError("invalid_training_day_selection")
            normalized.sort(key=WEEKDAYS.index)
            self.preferred_training_days = normalized
        return self


class ScheduleChangeInput(BaseModel):
    training_days_per_week: int = Field(ge=2, le=6)
    preferred_training_days: list[str] = Field(min_length=2, max_length=6)

    @model_validator(mode="after")
    def validate_days(self) -> "ScheduleChangeInput":
        if len(self.preferred_training_days) != self.training_days_per_week:
            raise ValueError(
                f"You selected a {self.training_days_per_week}-day program. "
                f"Choose {self.training_days_per_week} training days."
            )
        normalized = [
            str(day).strip().lower() for day in self.preferred_training_days
        ]
        if len(set(normalized)) != len(normalized) or any(
            day not in WEEKDAYS for day in normalized
        ):
            raise ValueError("invalid_training_day_selection")
        normalized.sort(key=WEEKDAYS.index)
        self.preferred_training_days = normalized
        return self


class ProgressionResult(BaseModel):
    next_weight: float
    next_target_reps: int
    consecutive_full_misses: int
    action: ProgressionAction
    explanation: str
    next_exercise_id: Optional[str] = None


class CheckInDecision(BaseModel):
    action: Literal["continue", "monitor", "schedule_deload"]
    explanation: str
    poor_recovery_streak: int
    declining_performance_streak: int


JsonDict = dict[str, Any]
