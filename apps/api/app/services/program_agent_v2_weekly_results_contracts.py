"""Program Agent V2 Step 10 — weekly execution input/output contracts.

Strict, frozen, extra=forbid models for compiling completed-week evidence.
Does not adapt programs, call models, or persist results.
"""

from __future__ import annotations

import math
import re
from enum import Enum
from typing import Any, Literal, Mapping

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    field_serializer,
    field_validator,
    model_validator,
)

from app.services.program_agent_v2_contracts import WeekdaySlug
from app.services.program_agent_v2_quality_contracts import QualityReviewStatus
from app.services.program_agent_v2_taxonomy import ProgramRoleId, SplitId

_FINGERPRINT_RE = re.compile(r"^[0-9a-f]{64}$")

WEEKLY_EXECUTION_SCHEMA_VERSION = "program_agent_v2_weekly_execution_v1"
COMPILED_RESULTS_SCHEMA_VERSION = "program_agent_v2_compiled_weekly_results_v1"


# ---------------------------------------------------------------------------
# Enums
# ---------------------------------------------------------------------------


class LoadUnit(str, Enum):
    LB = "lb"
    KG = "kg"
    BODYWEIGHT = "bodyweight"
    ASSISTED_BODYWEIGHT = "assisted_bodyweight"
    UNKNOWN = "unknown"


class WorkoutExecutionStatus(str, Enum):
    COMPLETED = "completed"
    PARTIAL = "partial"
    SKIPPED = "skipped"
    NOT_STARTED = "not_started"


class ExerciseExecutionStatus(str, Enum):
    COMPLETED = "completed"
    PARTIAL = "partial"
    SKIPPED = "skipped"
    SUBSTITUTED = "substituted"
    NOT_LOGGED = "not_logged"


class FailureEffortConfirmation(str, Enum):
    CONFIRMED = "confirmed"
    NOT_TO_FAILURE = "not_to_failure"
    UNKNOWN = "unknown"


class ExerciseSentiment(str, Enum):
    LIKED = "liked"
    NEUTRAL = "neutral"
    DISLIKED = "disliked"


class RequestedExerciseAction(str, Enum):
    KEEP = "keep"
    REPLACE = "replace"
    NO_PREFERENCE = "no_preference"


class WeeklyResultsStatus(str, Enum):
    READY_FOR_ADAPTATION = "ready_for_adaptation"
    NEEDS_REVIEW = "needs_review"
    BLOCKED = "blocked"


class WeeklyResultsFindingSeverity(str, Enum):
    BLOCKER = "blocker"
    REVIEW = "review"
    INFO = "info"


class ExercisePerformanceBand(str, Enum):
    ABOVE_TARGET_ALL_SETS = "above_target_all_sets"
    AT_UPPER_BOUND_ALL_SETS = "at_upper_bound_all_sets"
    WITHIN_TARGET_ALL_SETS = "within_target_all_sets"
    BELOW_TARGET_ANY_SET = "below_target_any_set"
    MIXED = "mixed"
    INCOMPLETE = "incomplete"
    SKIPPED = "skipped"
    SUBSTITUTED = "substituted"
    NO_DATA = "no_data"


class ExecutionConfidence(str, Enum):
    HIGH = "high"
    MEDIUM = "medium"
    LOW = "low"
    NONE = "none"


class WorkoutAdherenceStatus(str, Enum):
    COMPLETE = "complete"
    PARTIAL = "partial"
    SKIPPED = "skipped"
    MISSING = "missing"


class WeeklyResultsFindingCode(str, Enum):
    REVIEWED_WEEK_NOT_EXECUTABLE = "reviewed_week_not_executable"
    WEEK_NUMBER_MISMATCH = "week_number_mismatch"
    DUPLICATE_WORKOUT_RESULT = "duplicate_workout_result"
    UNKNOWN_WORKOUT = "unknown_workout"
    MISSING_WORKOUT_RESULT = "missing_workout_result"
    DUPLICATE_EXERCISE_RESULT = "duplicate_exercise_result"
    UNKNOWN_SLOT = "unknown_slot"
    PRESCRIBED_EXERCISE_MISMATCH = "prescribed_exercise_mismatch"
    PERFORMED_EXERCISE_NON_V2 = "performed_exercise_non_v2"
    PERFORMED_EXERCISE_ROLE_MISMATCH = "performed_exercise_role_mismatch"
    MISSING_EXERCISE_RESULT = "missing_exercise_result"
    FEWER_THAN_TWO_WORKING_SETS = "fewer_than_two_working_sets"
    MORE_THAN_TWO_WORKING_SETS = "more_than_two_working_sets"
    DUPLICATE_SET_NUMBER = "duplicate_set_number"
    NONCONTIGUOUS_SET_NUMBERS = "noncontiguous_set_numbers"
    INCOMPLETE_SET = "incomplete_set"
    FAILURE_EFFORT_NOT_CONFIRMED = "failure_effort_not_confirmed"
    LOAD_UNIT_UNKNOWN = "load_unit_unknown"
    INCONSISTENT_LOAD_UNIT = "inconsistent_load_unit"
    WORKOUT_SKIPPED = "workout_skipped"
    WORKOUT_PARTIAL = "workout_partial"
    LOW_WORKOUT_ADHERENCE = "low_workout_adherence"
    LOW_EXERCISE_ADHERENCE = "low_exercise_adherence"
    LOW_SET_ADHERENCE = "low_set_adherence"
    EXERCISE_SUBSTITUTED = "exercise_substituted"
    SUBSTITUTION_REASON_MISSING = "substitution_reason_missing"
    EXERCISE_DISLIKED = "exercise_disliked"
    EXERCISE_REPLACE_REQUESTED = "exercise_replace_requested"
    PAIN_REPORTED = "pain_reported"
    PAIN_TRIGGER_REPORTED = "pain_trigger_reported"
    ACTIVE_PAIN_REQUIRES_REVIEW = "active_pain_requires_review"
    POOR_RECOVERY = "poor_recovery"
    POOR_SLEEP = "poor_sleep"
    HIGH_SORENESS = "high_soreness"
    LOW_MOTIVATION = "low_motivation"
    CHECK_IN_MISSING = "check_in_missing"
    CHECK_IN_INCOMPLETE = "check_in_incomplete"
    WORKOUT_DURATION_OVER_SCHEDULE = "workout_duration_over_schedule"
    WORKOUT_DURATION_UNKNOWN = "workout_duration_unknown"
    INSUFFICIENT_TRAINING_SIGNAL = "insufficient_training_signal"
    AMBIGUOUS_EXECUTION_DATA = "ambiguous_execution_data"
    SOURCE_WEEK_REQUIRES_REVIEW = "source_week_requires_review"
    FEEDBACK_EXERCISE_UNKNOWN = "feedback_exercise_unknown"
    FREE_TEXT_FEEDBACK_PRESENT = "free_text_feedback_present"


# ---------------------------------------------------------------------------
# Validators
# ---------------------------------------------------------------------------


def _require_nonempty_str(value: object, *, field_name: str, max_len: int | None = None) -> str:
    if not isinstance(value, str):
        raise ValueError(f"{field_name} must be a string")
    text = value.strip()
    if not text:
        raise ValueError(f"{field_name} must be non-empty")
    if max_len is not None and len(text) > max_len:
        raise ValueError(f"{field_name} exceeds {max_len} characters")
    return text


def _require_string_tuple(value: object, *, field_name: str) -> tuple[str, ...]:
    if value is None:
        return ()
    if not isinstance(value, (list, tuple)):
        raise ValueError(f"{field_name} must be a list of strings")
    out: list[str] = []
    for item in value:
        if not isinstance(item, str):
            raise ValueError(f"{field_name} must contain only strings")
        text = item.strip()
        if text:
            out.append(text)
    return tuple(out)


def _strict_int(value: object, *, field_name: str, lo: int, hi: int) -> int:
    if isinstance(value, bool) or not isinstance(value, int):
        raise ValueError(f"{field_name} must be a strict integer from {lo} through {hi}")
    if value < lo or value > hi:
        raise ValueError(f"{field_name} must be a strict integer from {lo} through {hi}")
    return value


def _strict_bool(value: object, *, field_name: str) -> bool:
    if not isinstance(value, bool):
        raise ValueError(f"{field_name} must be a strict bool")
    return value


def _strict_finite_number(
    value: object,
    *,
    field_name: str,
    lo: float,
    hi: float,
    allow_null: bool = False,
) -> float | None:
    if value is None:
        if allow_null:
            return None
        raise ValueError(f"{field_name} must be a finite number")
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValueError(f"{field_name} must be a finite number")
    num = float(value)
    if not math.isfinite(num):
        raise ValueError(f"{field_name} must be a finite number")
    if num < lo or num > hi:
        raise ValueError(f"{field_name} must be between {lo} and {hi}")
    return num


def _optional_notes(value: object, *, max_len: int) -> str | None:
    if value is None:
        return None
    if not isinstance(value, str):
        raise ValueError("notes must be a string or null")
    text = value.strip()
    if not text:
        return None
    if len(text) > max_len:
        raise ValueError(f"notes exceeds {max_len} characters")
    return text


def _immutable_soreness_pairs(value: object) -> tuple[tuple[str, int], ...]:
    """Normalize soreness maps to sorted immutable (muscle, score) pairs."""
    if value is None:
        return ()
    if isinstance(value, tuple) and all(
        isinstance(item, tuple) and len(item) == 2 for item in value
    ):
        mapping: Mapping[str, object] = {str(k): v for k, v in value}
    elif isinstance(value, Mapping):
        mapping = value
    else:
        raise ValueError("soreness_by_muscle must be a mapping")
    out: dict[str, int] = {}
    for key, score in mapping.items():
        if not isinstance(key, str) or not key.strip():
            raise ValueError("soreness_by_muscle keys must be non-empty strings")
        canon = key.strip().lower().replace("-", "_").replace(" ", "_")
        while "__" in canon:
            canon = canon.replace("__", "_")
        out[canon] = _strict_int(score, field_name="soreness score", lo=0, hi=5)
    return tuple(sorted(out.items(), key=lambda item: item[0]))


# ---------------------------------------------------------------------------
# Input models
# ---------------------------------------------------------------------------


class CompletedWorkingSet(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    set_number: int
    reps: int
    load: float | None = None
    load_unit: LoadUnit
    completed: bool
    failure_confirmation: FailureEffortConfirmation
    pain_reported: bool
    notes: str | None = None

    @field_validator("set_number", mode="before")
    @classmethod
    def _set_number(cls, v: object) -> int:
        return _strict_int(v, field_name="set_number", lo=1, hi=10)

    @field_validator("reps", mode="before")
    @classmethod
    def _reps(cls, v: object) -> int:
        return _strict_int(v, field_name="reps", lo=0, hi=100)

    @field_validator("load", mode="before")
    @classmethod
    def _load(cls, v: object) -> float | None:
        return _strict_finite_number(v, field_name="load", lo=0, hi=2000, allow_null=True)

    @field_validator("completed", "pain_reported", mode="before")
    @classmethod
    def _bools(cls, v: object, info) -> bool:
        return _strict_bool(v, field_name=info.field_name)

    @field_validator("notes", mode="before")
    @classmethod
    def _notes(cls, v: object) -> str | None:
        return _optional_notes(v, max_len=500)


class ExerciseExecutionRecord(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    slot_id: str = Field(min_length=1)
    prescribed_exercise_id: str = Field(min_length=1)
    performed_exercise_id: str | None = None
    status: ExerciseExecutionStatus
    working_sets: tuple[CompletedWorkingSet, ...] = ()
    substitution_reason: str | None = None
    pain_regions: tuple[str, ...] = ()
    pain_triggers: tuple[str, ...] = ()
    client_difficulty: int | None = None
    notes: str | None = None

    @field_validator("slot_id", "prescribed_exercise_id")
    @classmethod
    def _ids(cls, v: object, info) -> str:
        return _require_nonempty_str(v, field_name=info.field_name)

    @field_validator("performed_exercise_id", mode="before")
    @classmethod
    def _performed(cls, v: object) -> str | None:
        if v is None:
            return None
        return _require_nonempty_str(v, field_name="performed_exercise_id")

    @field_validator("substitution_reason", mode="before")
    @classmethod
    def _sub_reason(cls, v: object) -> str | None:
        if v is None:
            return None
        return _require_nonempty_str(v, field_name="substitution_reason", max_len=500)

    @field_validator("pain_regions", "pain_triggers", mode="before")
    @classmethod
    def _pain_tuples(cls, v: object, info) -> tuple[str, ...]:
        return _require_string_tuple(v, field_name=info.field_name)

    @field_validator("client_difficulty", mode="before")
    @classmethod
    def _difficulty(cls, v: object) -> int | None:
        if v is None:
            return None
        return _strict_int(v, field_name="client_difficulty", lo=1, hi=5)

    @field_validator("notes", mode="before")
    @classmethod
    def _notes(cls, v: object) -> str | None:
        return _optional_notes(v, max_len=500)

    @model_validator(mode="after")
    def _consistency(self) -> ExerciseExecutionRecord:
        status = self.status
        if status == ExerciseExecutionStatus.COMPLETED:
            if not self.performed_exercise_id:
                raise ValueError("completed exercise requires performed_exercise_id")
            if not any(s.completed for s in self.working_sets):
                raise ValueError("completed exercise requires at least one completed set")
        elif status == ExerciseExecutionStatus.PARTIAL:
            if not self.performed_exercise_id:
                raise ValueError("partial exercise requires performed_exercise_id")
        elif status == ExerciseExecutionStatus.SKIPPED:
            if self.working_sets:
                raise ValueError("skipped exercise forbids working_sets")
            if self.performed_exercise_id is not None:
                raise ValueError("skipped exercise requires performed_exercise_id=null")
        elif status == ExerciseExecutionStatus.SUBSTITUTED:
            if not self.performed_exercise_id:
                raise ValueError("substituted exercise requires performed_exercise_id")
            if self.performed_exercise_id == self.prescribed_exercise_id:
                raise ValueError(
                    "substituted exercise requires a different performed_exercise_id"
                )
            if not self.substitution_reason:
                raise ValueError("substituted exercise requires substitution_reason")
        elif status == ExerciseExecutionStatus.NOT_LOGGED:
            if self.working_sets:
                raise ValueError("not_logged exercise forbids working_sets")
        return self


class WorkoutExecutionRecord(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    workout_id: str = Field(min_length=1)
    status: WorkoutExecutionStatus
    duration_minutes: int | None = None
    exercises: tuple[ExerciseExecutionRecord, ...] = ()
    session_difficulty: int | None = None
    session_enjoyment: int | None = None
    pain_regions: tuple[str, ...] = ()
    pain_triggers: tuple[str, ...] = ()
    notes: str | None = None

    @field_validator("workout_id")
    @classmethod
    def _wid(cls, v: object) -> str:
        return _require_nonempty_str(v, field_name="workout_id")

    @field_validator("duration_minutes", mode="before")
    @classmethod
    def _duration(cls, v: object) -> int | None:
        if v is None:
            return None
        return _strict_int(v, field_name="duration_minutes", lo=1, hi=300)

    @field_validator("session_difficulty", "session_enjoyment", mode="before")
    @classmethod
    def _session_scores(cls, v: object, info) -> int | None:
        if v is None:
            return None
        return _strict_int(v, field_name=info.field_name, lo=1, hi=5)

    @field_validator("pain_regions", "pain_triggers", mode="before")
    @classmethod
    def _pain_tuples(cls, v: object, info) -> tuple[str, ...]:
        return _require_string_tuple(v, field_name=info.field_name)

    @field_validator("notes", mode="before")
    @classmethod
    def _notes(cls, v: object) -> str | None:
        return _optional_notes(v, max_len=500)

    @model_validator(mode="after")
    def _consistency(self) -> WorkoutExecutionRecord:
        if self.status == WorkoutExecutionStatus.COMPLETED and not self.exercises:
            raise ValueError("completed workout requires exercise records")
        if self.status in {
            WorkoutExecutionStatus.SKIPPED,
            WorkoutExecutionStatus.NOT_STARTED,
        } and self.exercises:
            raise ValueError(f"{self.status.value} workout forbids exercise records")
        # Duplicate slot IDs are preserved so the compiler can emit
        # duplicate_exercise_result blockers (do not reject here).
        return self


class ExerciseFeedbackRecord(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    exercise_id: str = Field(min_length=1)
    sentiment: ExerciseSentiment
    requested_action: RequestedExerciseAction
    reason: str | None = None

    @field_validator("exercise_id")
    @classmethod
    def _eid(cls, v: object) -> str:
        return _require_nonempty_str(v, field_name="exercise_id")

    @field_validator("reason", mode="before")
    @classmethod
    def _reason(cls, v: object) -> str | None:
        if v is None:
            return None
        return _require_nonempty_str(v, field_name="reason", max_len=500)

    @model_validator(mode="after")
    def _consistency(self) -> ExerciseFeedbackRecord:
        if (
            self.requested_action == RequestedExerciseAction.REPLACE
            and not self.reason
        ):
            raise ValueError("replace request requires a non-empty reason")
        return self


class WeeklyClientCheckIn(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    submitted: bool
    recovery: int | None = None
    sleep_quality: int | None = None
    motivation: int | None = None
    overall_soreness: int | None = None
    # Immutable sorted (muscle, score) pairs; JSON serializes as an object.
    soreness_by_muscle: tuple[tuple[str, int], ...] = ()
    pain_regions: tuple[str, ...] = ()
    pain_triggers: tuple[str, ...] = ()
    schedule_fit: int | None = None
    exercise_feedback: tuple[ExerciseFeedbackRecord, ...] = ()
    free_text: str | None = None
    bodyweight: float | None = None
    bodyweight_unit: Literal["lb", "kg"] | None = None

    @field_validator("submitted", mode="before")
    @classmethod
    def _submitted(cls, v: object) -> bool:
        return _strict_bool(v, field_name="submitted")

    @field_validator("recovery", "sleep_quality", "motivation", "schedule_fit", mode="before")
    @classmethod
    def _rating_1_5(cls, v: object, info) -> int | None:
        if v is None:
            return None
        return _strict_int(v, field_name=info.field_name, lo=1, hi=5)

    @field_validator("overall_soreness", mode="before")
    @classmethod
    def _soreness(cls, v: object) -> int | None:
        if v is None:
            return None
        return _strict_int(v, field_name="overall_soreness", lo=0, hi=5)

    @field_validator("soreness_by_muscle", mode="before")
    @classmethod
    def _soreness_map(cls, v: object) -> tuple[tuple[str, int], ...]:
        return _immutable_soreness_pairs(v)

    @field_serializer("soreness_by_muscle")
    def _serialize_soreness(self, value: tuple[tuple[str, int], ...]) -> dict[str, int]:
        return dict(value)

    @field_validator("pain_regions", "pain_triggers", mode="before")
    @classmethod
    def _pain_tuples(cls, v: object, info) -> tuple[str, ...]:
        return _require_string_tuple(v, field_name=info.field_name)

    @field_validator("free_text", mode="before")
    @classmethod
    def _free_text(cls, v: object) -> str | None:
        if v is None:
            return None
        if not isinstance(v, str):
            raise ValueError("free_text must be a string or null")
        text = v.strip()
        if not text:
            return None
        if len(text) > 2000:
            raise ValueError("free_text exceeds 2000 characters")
        return text

    @field_validator("bodyweight", mode="before")
    @classmethod
    def _bw(cls, v: object) -> float | None:
        if v is None:
            return None
        num = _strict_finite_number(v, field_name="bodyweight", lo=0.0001, hi=1000)
        return num


class WeeklyExecutionInput(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    schema_version: Literal["program_agent_v2_weekly_execution_v1"] = (
        WEEKLY_EXECUTION_SCHEMA_VERSION
    )
    completed_week_number: int = 1
    workouts: tuple[WorkoutExecutionRecord, ...] = ()
    check_in: WeeklyClientCheckIn
    source: Literal["fitfo_weekly_execution"] = "fitfo_weekly_execution"

    @field_validator("completed_week_number", mode="before")
    @classmethod
    def _week(cls, v: object) -> int:
        if isinstance(v, bool) or not isinstance(v, int) or v < 1:
            raise ValueError("completed_week_number must be a strict integer >= 1")
        return v

    @model_validator(mode="after")
    def _unique_workouts(self) -> WeeklyExecutionInput:
        ids = [w.workout_id for w in self.workouts]
        if len(ids) != len(set(ids)):
            raise ValueError("duplicate workout IDs rejected")
        return self


# ---------------------------------------------------------------------------
# Output models
# ---------------------------------------------------------------------------


class WeeklyResultsFinding(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    code: WeeklyResultsFindingCode
    severity: WeeklyResultsFindingSeverity
    message: str = Field(min_length=1)
    workout_id: str | None = None
    slot_id: str | None = None
    prescribed_exercise_id: str | None = None
    performed_exercise_id: str | None = None
    evidence: tuple[str, ...] = ()
    requires_coach_review: bool
    blocks_adaptation: bool

    @field_validator("message")
    @classmethod
    def _message(cls, v: object) -> str:
        return _require_nonempty_str(v, field_name="message")

    @field_validator("evidence", mode="before")
    @classmethod
    def _evidence(cls, v: object) -> tuple[str, ...]:
        return _require_string_tuple(v, field_name="evidence")

    @field_validator("requires_coach_review", "blocks_adaptation", mode="before")
    @classmethod
    def _bools(cls, v: object, info) -> bool:
        return _strict_bool(v, field_name=info.field_name)

    @model_validator(mode="after")
    def _severity_consistency(self) -> WeeklyResultsFinding:
        if self.severity == WeeklyResultsFindingSeverity.BLOCKER:
            if not self.blocks_adaptation or not self.requires_coach_review:
                raise ValueError("blocker requires blocks_adaptation and review")
        elif self.severity == WeeklyResultsFindingSeverity.REVIEW:
            if self.blocks_adaptation or not self.requires_coach_review:
                raise ValueError("review forbids blocks_adaptation and requires review")
        elif self.severity == WeeklyResultsFindingSeverity.INFO:
            if self.blocks_adaptation or self.requires_coach_review:
                raise ValueError("info forbids blocks_adaptation and coach review")
        return self


class CompiledExerciseResult(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    workout_id: str
    day_index: int
    preferred_weekday: WeekdaySlug | None = None
    slot_id: str
    slot_order: int
    role_id: ProgramRoleId
    prescribed_exercise_id: str
    prescribed_exercise_name: str
    performed_exercise_id: str | None = None
    performed_exercise_name: str | None = None
    execution_status: ExerciseExecutionStatus
    prescribed_sets: Literal[2] = 2
    completed_set_count: int
    recorded_set_count: int
    reps_by_set: tuple[int, ...] = ()
    loads_by_set: tuple[float | None, ...] = ()
    load_units_by_set: tuple[LoadUnit, ...] = ()
    failure_confirmations: tuple[FailureEffortConfirmation, ...] = ()
    prescribed_rep_min: int
    prescribed_rep_max: int
    performance_band: ExercisePerformanceBand
    all_completed_sets_at_or_above_lower_bound: bool
    all_completed_sets_at_or_above_upper_bound: bool
    any_completed_set_below_lower_bound: bool
    same_load_across_completed_sets: bool | None = None
    pain_reported: bool
    pain_regions: tuple[str, ...] = ()
    pain_triggers: tuple[str, ...] = ()
    substituted: bool
    substitution_reason: str | None = None
    client_difficulty: int | None = None
    confidence: ExecutionConfidence
    evidence: tuple[str, ...] = ()

    @field_validator(
        "day_index",
        "slot_order",
        "completed_set_count",
        "recorded_set_count",
        "prescribed_rep_min",
        "prescribed_rep_max",
        mode="before",
    )
    @classmethod
    def _strict_counts(cls, v: object, info) -> int:
        if isinstance(v, bool) or not isinstance(v, int):
            raise ValueError(f"{info.field_name} must be a strict integer")
        if info.field_name in {"completed_set_count", "recorded_set_count"} and v < 0:
            raise ValueError(f"{info.field_name} must be nonnegative")
        return v

    @field_validator(
        "all_completed_sets_at_or_above_lower_bound",
        "all_completed_sets_at_or_above_upper_bound",
        "any_completed_set_below_lower_bound",
        "pain_reported",
        "substituted",
        mode="before",
    )
    @classmethod
    def _strict_bools(cls, v: object, info) -> bool:
        return _strict_bool(v, field_name=info.field_name)

    @field_validator("same_load_across_completed_sets", mode="before")
    @classmethod
    def _same_load(cls, v: object) -> bool | None:
        if v is None:
            return None
        return _strict_bool(v, field_name="same_load_across_completed_sets")

    @field_validator("evidence", "pain_regions", "pain_triggers", mode="before")
    @classmethod
    def _tuples(cls, v: object, info) -> tuple[str, ...]:
        return _require_string_tuple(v, field_name=info.field_name)

    @model_validator(mode="after")
    def _aligned(self) -> CompiledExerciseResult:
        if self.prescribed_sets != 2:
            raise ValueError("prescribed_sets must be 2")
        if self.prescribed_rep_min > self.prescribed_rep_max:
            raise ValueError("prescribed_rep_min must be <= prescribed_rep_max")
        if self.completed_set_count != len(self.reps_by_set):
            raise ValueError("completed_set_count must equal len(reps_by_set)")
        if self.recorded_set_count < self.completed_set_count:
            raise ValueError("recorded_set_count must be >= completed_set_count")
        n = self.completed_set_count
        if not (
            len(self.loads_by_set) == n
            and len(self.load_units_by_set) == n
            and len(self.failure_confirmations) == n
        ):
            raise ValueError(
                "reps/loads/units/failure tuples must describe the same completed-set sequence"
            )
        return self


class CompiledWorkoutResult(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    workout_id: str
    day_index: int
    preferred_weekday: WeekdaySlug | None = None
    planned_exercise_count: int
    completed_exercise_count: int
    partial_exercise_count: int
    skipped_exercise_count: int
    missing_exercise_count: int
    completed_set_count: int
    prescribed_set_count: int
    execution_status: WorkoutAdherenceStatus
    scheduled_minutes: int | None = None
    actual_duration_minutes: int | None = None
    duration_difference_minutes: int | None = None
    pain_reported: bool
    exercise_results: tuple[CompiledExerciseResult, ...] = ()
    evidence: tuple[str, ...] = ()

    @field_validator(
        "day_index",
        "planned_exercise_count",
        "completed_exercise_count",
        "partial_exercise_count",
        "skipped_exercise_count",
        "missing_exercise_count",
        "completed_set_count",
        "prescribed_set_count",
        mode="before",
    )
    @classmethod
    def _strict_counts(cls, v: object, info) -> int:
        if isinstance(v, bool) or not isinstance(v, int):
            raise ValueError(f"{info.field_name} must be a strict integer")
        if info.field_name != "day_index" and v < 0:
            raise ValueError(f"{info.field_name} must be nonnegative")
        return v

    @field_validator(
        "scheduled_minutes",
        "actual_duration_minutes",
        "duration_difference_minutes",
        mode="before",
    )
    @classmethod
    def _duration_fields(cls, v: object, info) -> int | None:
        if v is None:
            return None
        if isinstance(v, bool) or not isinstance(v, int):
            raise ValueError(f"{info.field_name} must be a strict integer or null")
        return v

    @field_validator("pain_reported", mode="before")
    @classmethod
    def _pain(cls, v: object) -> bool:
        return _strict_bool(v, field_name="pain_reported")

    @field_validator("evidence", mode="before")
    @classmethod
    def _evidence(cls, v: object) -> tuple[str, ...]:
        return _require_string_tuple(v, field_name="evidence")


class WeeklyAdherenceSummary(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    planned_workout_count: int
    completed_workout_count: int
    partial_workout_count: int
    skipped_workout_count: int
    missing_workout_count: int
    workout_completion_percent: int
    planned_exercise_count: int
    completed_exercise_count: int
    exercise_completion_percent: int
    prescribed_working_set_count: int
    completed_working_set_count: int
    working_set_completion_percent: int

    @field_validator(
        "planned_workout_count",
        "completed_workout_count",
        "partial_workout_count",
        "skipped_workout_count",
        "missing_workout_count",
        "planned_exercise_count",
        "completed_exercise_count",
        "prescribed_working_set_count",
        "completed_working_set_count",
        "workout_completion_percent",
        "exercise_completion_percent",
        "working_set_completion_percent",
        mode="before",
    )
    @classmethod
    def _strict_counts(cls, v: object, info) -> int:
        if isinstance(v, bool) or not isinstance(v, int):
            raise ValueError(f"{info.field_name} must be a strict integer")
        if v < 0:
            raise ValueError(f"{info.field_name} must be nonnegative")
        if info.field_name.endswith("_percent") and v > 100:
            raise ValueError(f"{info.field_name} must be <= 100")
        return v


class WeeklyRecoverySummary(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    check_in_submitted: bool
    recovery: int | None = None
    sleep_quality: int | None = None
    motivation: int | None = None
    overall_soreness: int | None = None
    soreness_by_muscle: tuple[tuple[str, int], ...] = ()
    pain_regions: tuple[str, ...] = ()
    pain_triggers: tuple[str, ...] = ()
    schedule_fit: int | None = None
    bodyweight: float | None = None
    bodyweight_unit: Literal["lb", "kg"] | None = None
    requires_coach_review: bool
    review_reasons: tuple[str, ...] = ()

    @field_validator("check_in_submitted", "requires_coach_review", mode="before")
    @classmethod
    def _bools(cls, v: object, info) -> bool:
        return _strict_bool(v, field_name=info.field_name)

    @field_validator("soreness_by_muscle", mode="before")
    @classmethod
    def _soreness_map(cls, v: object) -> tuple[tuple[str, int], ...]:
        return _immutable_soreness_pairs(v)

    @field_serializer("soreness_by_muscle")
    def _serialize_soreness(self, value: tuple[tuple[str, int], ...]) -> dict[str, int]:
        return dict(value)

    @field_validator("pain_regions", "pain_triggers", "review_reasons", mode="before")
    @classmethod
    def _tuples(cls, v: object, info) -> tuple[str, ...]:
        return _require_string_tuple(v, field_name=info.field_name)


class WeeklyClientFeedbackSummary(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    liked_exercise_ids: tuple[str, ...] = ()
    disliked_exercise_ids: tuple[str, ...] = ()
    keep_requested_exercise_ids: tuple[str, ...] = ()
    replacement_requested_exercise_ids: tuple[str, ...] = ()
    feedback_records: tuple[ExerciseFeedbackRecord, ...] = ()
    free_text_present: bool
    free_text: str | None = None
    requires_coach_review: bool
    review_reasons: tuple[str, ...] = ()

    @field_validator(
        "liked_exercise_ids",
        "disliked_exercise_ids",
        "keep_requested_exercise_ids",
        "replacement_requested_exercise_ids",
        "review_reasons",
        mode="before",
    )
    @classmethod
    def _tuples(cls, v: object, info) -> tuple[str, ...]:
        return _require_string_tuple(v, field_name=info.field_name)


class CompiledWeeklyResults(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    schema_version: Literal["program_agent_v2_compiled_weekly_results_v1"] = (
        COMPILED_RESULTS_SCHEMA_VERSION
    )
    status: WeeklyResultsStatus
    completed_week_number: int
    # Nullable for blocked invalid-source cases (do not invent values).
    source_review_status: QualityReviewStatus | None = None
    source_split_id: SplitId | None = None
    source_program_name: str | None = None
    source_program_fingerprint: str | None = None
    workout_results: tuple[CompiledWorkoutResult, ...] = ()
    adherence: WeeklyAdherenceSummary
    recovery: WeeklyRecoverySummary
    client_feedback: WeeklyClientFeedbackSummary
    findings: tuple[WeeklyResultsFinding, ...] = ()
    blocker_count: int
    review_finding_count: int
    usable_completed_exercise_count: int
    ready_for_adaptation: bool
    requires_coach_review: bool
    review_reasons: tuple[str, ...] = ()
    block_reasons: tuple[str, ...] = ()

    @field_validator("completed_week_number", mode="before")
    @classmethod
    def _week(cls, v: object) -> int:
        if isinstance(v, bool) or not isinstance(v, int):
            raise ValueError("completed_week_number must be a strict integer")
        if v < 1:
            raise ValueError("completed_week_number must be >= 1")
        return v

    @field_validator(
        "blocker_count",
        "review_finding_count",
        "usable_completed_exercise_count",
        mode="before",
    )
    @classmethod
    def _counts(cls, v: object, info) -> int:
        if isinstance(v, bool) or not isinstance(v, int):
            raise ValueError(f"{info.field_name} must be a strict integer")
        if v < 0:
            raise ValueError(f"{info.field_name} must be nonnegative")
        return v

    @field_validator("source_program_name", mode="before")
    @classmethod
    def _name(cls, v: object) -> str | None:
        if v is None:
            return None
        return _require_nonempty_str(v, field_name="source_program_name")

    @field_validator("source_program_fingerprint", mode="before")
    @classmethod
    def _fp(cls, v: object) -> str | None:
        if v is None:
            return None
        if not isinstance(v, str) or not _FINGERPRINT_RE.fullmatch(v):
            raise ValueError("source_program_fingerprint must match ^[0-9a-f]{64}$")
        return v

    @field_validator("review_reasons", "block_reasons", mode="before")
    @classmethod
    def _reasons(cls, v: object, info) -> tuple[str, ...]:
        return _require_string_tuple(v, field_name=info.field_name)

    @field_validator("ready_for_adaptation", "requires_coach_review", mode="before")
    @classmethod
    def _bools(cls, v: object, info) -> bool:
        return _strict_bool(v, field_name=info.field_name)

    @model_validator(mode="after")
    def _consistency(self) -> CompiledWeeklyResults:
        blockers = sum(
            1 for f in self.findings if f.severity == WeeklyResultsFindingSeverity.BLOCKER
        )
        reviews = sum(
            1 for f in self.findings if f.severity == WeeklyResultsFindingSeverity.REVIEW
        )
        if self.blocker_count != blockers:
            raise ValueError("blocker_count must match blocker findings")
        if self.review_finding_count != reviews:
            raise ValueError("review_finding_count must match review findings")

        if self.status == WeeklyResultsStatus.BLOCKED:
            if self.blocker_count < 1:
                raise ValueError("blocked requires blocker_count >= 1")
            if self.ready_for_adaptation:
                raise ValueError("blocked forbids ready_for_adaptation")
            if not self.block_reasons:
                raise ValueError("blocked requires block_reasons")
            if not self.requires_coach_review:
                raise ValueError("blocked requires coach review")
        elif self.status == WeeklyResultsStatus.NEEDS_REVIEW:
            if self.blocker_count != 0:
                raise ValueError("needs_review forbids blockers")
            if self.block_reasons:
                raise ValueError("needs_review forbids block_reasons")
            if not self.ready_for_adaptation:
                raise ValueError("needs_review requires ready_for_adaptation")
            if self.review_finding_count < 1:
                raise ValueError("needs_review requires review findings")
            if not self.requires_coach_review:
                raise ValueError("needs_review requires coach review")
            if not self.review_reasons:
                raise ValueError("needs_review requires review_reasons")
            if self.source_program_fingerprint is None or self.source_program_name is None:
                raise ValueError("needs_review requires source metadata")
            if self.completed_week_number < 1:
                raise ValueError("needs_review requires completed_week_number >= 1")
        elif self.status == WeeklyResultsStatus.READY_FOR_ADAPTATION:
            if self.blocker_count != 0:
                raise ValueError("ready forbids blockers")
            if not self.ready_for_adaptation:
                raise ValueError("ready requires ready_for_adaptation")
            if self.review_finding_count != 0:
                raise ValueError("ready forbids review findings")
            if self.requires_coach_review:
                raise ValueError("ready forbids coach review")
            if self.review_reasons or self.block_reasons:
                raise ValueError("ready forbids review/block reasons")
            if self.source_program_fingerprint is None or self.source_program_name is None:
                raise ValueError("ready requires source metadata")
            if self.completed_week_number < 1:
                raise ValueError("ready requires completed_week_number >= 1")
        return self


def weekly_execution_input_to_dict(execution: WeeklyExecutionInput) -> dict[str, Any]:
    return execution.model_dump(mode="json")


def compiled_weekly_results_to_dict(compiled: CompiledWeeklyResults) -> dict[str, Any]:
    return compiled.model_dump(mode="json")


__all__ = [
    "COMPILED_RESULTS_SCHEMA_VERSION",
    "WEEKLY_EXECUTION_SCHEMA_VERSION",
    "CompiledExerciseResult",
    "CompiledWeeklyResults",
    "CompiledWorkoutResult",
    "CompletedWorkingSet",
    "ExerciseExecutionRecord",
    "ExerciseExecutionStatus",
    "ExerciseFeedbackRecord",
    "ExercisePerformanceBand",
    "ExerciseSentiment",
    "ExecutionConfidence",
    "FailureEffortConfirmation",
    "LoadUnit",
    "RequestedExerciseAction",
    "WeeklyAdherenceSummary",
    "WeeklyClientCheckIn",
    "WeeklyClientFeedbackSummary",
    "WeeklyExecutionInput",
    "WeeklyRecoverySummary",
    "WeeklyResultsFinding",
    "WeeklyResultsFindingCode",
    "WeeklyResultsFindingSeverity",
    "WeeklyResultsStatus",
    "WorkoutAdherenceStatus",
    "WorkoutExecutionRecord",
    "WorkoutExecutionStatus",
    "compiled_weekly_results_to_dict",
    "weekly_execution_input_to_dict",
]
