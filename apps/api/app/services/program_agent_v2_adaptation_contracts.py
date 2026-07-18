"""Program Agent V2 Step 11 — Week 2 adaptation input/output contracts.

Strict, frozen, extra=forbid models for bounded weekly adaptation decisions
and assembled Week 2 proposals. Does not call models, persist programs, or
modify Week 1 artifacts.
"""

from __future__ import annotations

import re
from enum import Enum
from typing import Any, Literal

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    TypeAdapter,
    ValidationError,
    field_validator,
    model_validator,
)

from app.services.program_agent_v2_contracts import ProposedSplit, WeekdaySlug
from app.services.program_agent_v2_taxonomy import (
    JacobRepRange,
    ProgramRoleId,
    SplitId,
    role_rep_range,
)

_FINGERPRINT_RE = re.compile(r"^[0-9a-f]{64}$")
_SNAKE = re.compile(r"^[a-z][a-z0-9_]*$")
_CATALOG_ID = re.compile(r"^[a-z][a-z0-9_]*$")

DECISION_SCHEMA_VERSION = "program_agent_v2_week2_adaptation_decision_v1"
BLOCKED_SCHEMA_VERSION = "program_agent_v2_week2_adaptation_v1"
PROPOSAL_SCHEMA_VERSION = "program_agent_v2_week2_plan_v1"
ADAPTED_WEEK_SCHEMA_VERSION = "program_agent_v2_adapted_week_v1"
PROVENANCE_SCHEMA_VERSION = "program_agent_v2_adaptation_provenance_v1"
MODE = "weekly_adaptation"


# ---------------------------------------------------------------------------
# Enums
# ---------------------------------------------------------------------------


class WeeklyAdaptationStatus(str, Enum):
    READY = "ready"
    NEEDS_REVIEW = "needs_review"
    BLOCKED = "blocked"


class SlotAdaptationAction(str, Enum):
    KEEP = "keep"
    REPLACE = "replace"
    OMIT_OPTIONAL = "omit_optional"
    REMAIN_OMITTED = "remain_omitted"


class ProgressionDirective(str, Enum):
    INCREASE_LOAD_SMALLEST_INCREMENT = "increase_load_smallest_increment"
    KEEP_LOAD_BEAT_REPS = "keep_load_beat_reps"
    REPEAT_SAME_LOAD = "repeat_same_load"
    REDUCE_LOAD_SMALLEST_INCREMENT = "reduce_load_smallest_increment"
    REESTABLISH_BASELINE = "reestablish_baseline"
    PROGRESS_BODYWEIGHT_RESISTANCE = "progress_bodyweight_resistance"
    NO_PROGRESSION_DUE_TO_LOW_CONFIDENCE = "no_progression_due_to_low_confidence"
    COACH_REVIEW_BEFORE_PROGRESSION = "coach_review_before_progression"


class AdaptationEvidenceConfidence(str, Enum):
    HIGH = "high"
    MEDIUM = "medium"
    LOW = "low"
    NONE = "none"


class AdaptationFindingSeverity(str, Enum):
    BLOCKER = "blocker"
    REVIEW = "review"
    INFO = "info"


class AdaptationFindingCode(str, Enum):
    PREVIOUS_WEEK_NOT_ADAPTABLE = "previous_week_not_adaptable"
    COMPILED_RESULTS_SOURCE_MISMATCH = "compiled_results_source_mismatch"
    SOURCE_FINGERPRINT_MISMATCH = "source_fingerprint_mismatch"
    COMPLETED_WEEK_NUMBER_MISMATCH = "completed_week_number_mismatch"
    SPLIT_MISMATCH = "split_mismatch"
    WORKOUT_STRUCTURE_MISMATCH = "workout_structure_mismatch"
    SCHEDULE_MISMATCH = "schedule_mismatch"
    CANDIDATE_BUNDLE_MISMATCH = "candidate_bundle_mismatch"
    COMPILED_RESULTS_BLOCKED = "compiled_results_blocked"
    INSUFFICIENT_ADAPTATION_EVIDENCE = "insufficient_adaptation_evidence"
    AMBIGUOUS_EXECUTION_EVIDENCE = "ambiguous_execution_evidence"
    MISSING_REQUIRED_EXERCISE_EVIDENCE = "missing_required_exercise_evidence"
    NO_SAFE_REPLACEMENT_CANDIDATE = "no_safe_replacement_candidate"
    MODEL_DECISION_INVALID_AFTER_REPAIR = "model_decision_invalid_after_repair"
    ACTIVE_PAIN_REQUIRES_REVIEW = "active_pain_requires_review"
    PAIN_TRIGGER_REQUIRES_REPLACEMENT = "pain_trigger_requires_replacement"
    PAIN_REGION_REQUIRES_REVIEW = "pain_region_requires_review"
    REPLACEMENT_REQUESTED = "replacement_requested"
    DISLIKED_EXERCISE_RETAINED = "disliked_exercise_retained"
    PERFORMED_SUBSTITUTION_REQUIRES_REVIEW = "performed_substitution_requires_review"
    EXPLICIT_AVOID_SELECTED = "explicit_avoid_selected"
    EQUIPMENT_UNAVAILABLE = "equipment_unavailable"
    CANDIDATE_PAIN_CONFLICT = "candidate_pain_conflict"
    REQUIRED_SLOT_OMITTED = "required_slot_omitted"
    OPTIONAL_SLOT_REINTRODUCED = "optional_slot_reintroduced"
    ROLE_CHANGED = "role_changed"
    EXERCISE_OUTSIDE_CANDIDATE_SET = "exercise_outside_candidate_set"
    NON_V2_EXERCISE = "non_v2_exercise"
    SETS_MISMATCH = "sets_mismatch"
    REP_RANGE_MISMATCH = "rep_range_mismatch"
    EFFORT_MISMATCH = "effort_mismatch"
    FUTURE_WEEK_GENERATED = "future_week_generated"
    PROGRESSION_WITH_LOW_CONFIDENCE = "progression_with_low_confidence"
    PROGRESSION_DESPITE_PAIN = "progression_despite_pain"
    PROGRESSION_DESPITE_POOR_RECOVERY = "progression_despite_poor_recovery"
    UNSUPPORTED_LOAD_INCREASE = "unsupported_load_increase"
    UNSUPPORTED_LOAD_DECREASE = "unsupported_load_decrease"
    BODYWEIGHT_PROGRESSION_REQUIRES_REVIEW = "bodyweight_progression_requires_review"
    NO_LOAD_EVIDENCE = "no_load_evidence"
    MIXED_UNIT_PROGRESSION_BLOCKED = "mixed_unit_progression_blocked"
    UNSUPPORTED_ADAPTATION_REASON = "unsupported_adaptation_reason"
    GENERIC_REPLACEMENT_REASON = "generic_replacement_reason"
    MODEL_IGNORED_POLICY_RECOMMENDATION = "model_ignored_policy_recommendation"
    LOWER_RANK_REPLACEMENT_WITHOUT_SIGNAL = "lower_rank_replacement_without_signal"
    SOURCE_WEEK_REQUIRES_REVIEW = "source_week_requires_review"
    WEEKLY_RESULTS_REQUIRE_REVIEW = "weekly_results_require_review"
    QUALITY_REVIEW_REQUIRED = "quality_review_required"


_REPLACE_PROGRESSION_DIRECTIVES = frozenset(
    {
        ProgressionDirective.REESTABLISH_BASELINE,
        ProgressionDirective.NO_PROGRESSION_DUE_TO_LOW_CONFIDENCE,
        ProgressionDirective.COACH_REVIEW_BEFORE_PROGRESSION,
    }
)


# ---------------------------------------------------------------------------
# Validators
# ---------------------------------------------------------------------------


def _require_nonempty_str(
    value: object,
    *,
    field_name: str,
    max_len: int | None = None,
) -> str:
    if not isinstance(value, str):
        raise ValueError(f"{field_name} must be a string")
    text = value.strip()
    if not text:
        raise ValueError(f"{field_name} must be non-empty")
    if max_len is not None and len(text) > max_len:
        raise ValueError(f"{field_name} exceeds {max_len} characters")
    return text


def _require_snake(value: object, *, field_name: str) -> str:
    text = _require_nonempty_str(value, field_name=field_name)
    if not _SNAKE.fullmatch(text):
        raise ValueError(f"{field_name} must be non-empty snake_case")
    return text


def _require_catalog_id(value: object, *, field_name: str) -> str:
    text = _require_nonempty_str(value, field_name=field_name)
    if not _CATALOG_ID.fullmatch(text):
        raise ValueError(f"{field_name} must be a catalog-style id")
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


def _strict_bool(value: object, *, field_name: str) -> bool:
    if not isinstance(value, bool):
        raise ValueError(f"{field_name} must be a strict bool")
    return value


def _strict_int(value: object, *, field_name: str, lo: int, hi: int) -> int:
    if isinstance(value, bool) or not isinstance(value, int):
        raise ValueError(f"{field_name} must be a strict integer from {lo} through {hi}")
    if value < lo or value > hi:
        raise ValueError(f"{field_name} must be a strict integer from {lo} through {hi}")
    return value


def _require_fingerprint(value: object, *, field_name: str, allow_null: bool = False) -> str | None:
    if value is None:
        if allow_null:
            return None
        raise ValueError(f"{field_name} must match ^[0-9a-f]{{64}}$")
    if not isinstance(value, str) or not _FINGERPRINT_RE.fullmatch(value):
        raise ValueError(f"{field_name} must match ^[0-9a-f]{{64}}$")
    return value


# ---------------------------------------------------------------------------
# Policy and findings
# ---------------------------------------------------------------------------


class ProgressionPolicyResult(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    recommended_directive: ProgressionDirective
    allowed_directives: tuple[ProgressionDirective, ...] = Field(min_length=1)
    confidence: AdaptationEvidenceConfidence
    requires_coach_review: bool
    reasons: tuple[str, ...] = ()

    @field_validator("allowed_directives", mode="before")
    @classmethod
    def _allowed(cls, v: object) -> tuple[ProgressionDirective, ...]:
        if not isinstance(v, (list, tuple)) or not v:
            raise ValueError("allowed_directives must be a non-empty list")
        return tuple(v)

    @field_validator("reasons", mode="before")
    @classmethod
    def _reasons(cls, v: object) -> tuple[str, ...]:
        return _require_string_tuple(v, field_name="reasons")

    @field_validator("requires_coach_review", mode="before")
    @classmethod
    def _review(cls, v: object) -> bool:
        return _strict_bool(v, field_name="requires_coach_review")

    @model_validator(mode="after")
    def _consistency(self) -> ProgressionPolicyResult:
        if self.recommended_directive not in self.allowed_directives:
            raise ValueError("recommended_directive must belong to allowed_directives")
        return self


class AdaptationFinding(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    code: AdaptationFindingCode
    severity: AdaptationFindingSeverity
    message: str = Field(min_length=1)
    workout_id: str | None = None
    slot_id: str | None = None
    previous_exercise_id: str | None = None
    selected_exercise_id: str | None = None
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
    def _severity_consistency(self) -> AdaptationFinding:
        if self.severity == AdaptationFindingSeverity.BLOCKER:
            if not self.blocks_adaptation or not self.requires_coach_review:
                raise ValueError("blocker requires blocks_adaptation and review")
        elif self.severity == AdaptationFindingSeverity.REVIEW:
            if self.blocks_adaptation or not self.requires_coach_review:
                raise ValueError("review forbids blocks_adaptation and requires review")
        elif self.severity == AdaptationFindingSeverity.INFO:
            if self.blocks_adaptation or self.requires_coach_review:
                raise ValueError("info forbids blocks_adaptation and coach review")
        return self


# ---------------------------------------------------------------------------
# Model decision contract
# ---------------------------------------------------------------------------


class WeekTwoSlotDecision(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    slot_id: str
    action: SlotAdaptationAction
    role_id: ProgramRoleId
    previous_exercise_id: str | None = None
    selected_exercise_id: str | None = None
    progression_directive: ProgressionDirective | None = None
    adaptation_reason: str = Field(min_length=1)
    evidence_refs: tuple[str, ...] = ()

    @field_validator("slot_id")
    @classmethod
    def _slot_id(cls, v: object) -> str:
        return _require_snake(v, field_name="slot_id")

    @field_validator("adaptation_reason")
    @classmethod
    def _reason(cls, v: object) -> str:
        return _require_nonempty_str(v, field_name="adaptation_reason")

    @field_validator("evidence_refs", mode="before")
    @classmethod
    def _evidence_refs(cls, v: object) -> tuple[str, ...]:
        return _require_string_tuple(v, field_name="evidence_refs")

    @field_validator("previous_exercise_id", "selected_exercise_id", mode="before")
    @classmethod
    def _exercise_ids(cls, v: object, info) -> str | None:
        if v is None:
            return None
        return _require_catalog_id(v, field_name=info.field_name)

    @model_validator(mode="after")
    def _action_consistency(self) -> WeekTwoSlotDecision:
        action = self.action
        if action == SlotAdaptationAction.KEEP:
            if not self.previous_exercise_id:
                raise ValueError("keep requires previous_exercise_id")
            if self.selected_exercise_id != self.previous_exercise_id:
                raise ValueError("keep requires selected_exercise_id equal to previous")
            if self.progression_directive is None:
                raise ValueError("keep requires progression_directive")
        elif action == SlotAdaptationAction.REPLACE:
            if not self.previous_exercise_id:
                raise ValueError("replace requires previous_exercise_id")
            if not self.selected_exercise_id:
                raise ValueError("replace requires selected_exercise_id")
            if self.selected_exercise_id == self.previous_exercise_id:
                raise ValueError("replace requires a different selected_exercise_id")
            if self.progression_directive is None:
                raise ValueError("replace requires progression_directive")
            if self.progression_directive not in _REPLACE_PROGRESSION_DIRECTIVES:
                raise ValueError(
                    "replace progression_directive must be baseline, "
                    "no_progression_due_to_low_confidence, or coach_review_before_progression"
                )
        elif action == SlotAdaptationAction.OMIT_OPTIONAL:
            if not self.previous_exercise_id:
                raise ValueError("omit_optional requires previous_exercise_id")
            if self.selected_exercise_id is not None:
                raise ValueError("omit_optional forbids selected_exercise_id")
            if self.progression_directive is not None:
                raise ValueError("omit_optional forbids progression_directive")
        elif action == SlotAdaptationAction.REMAIN_OMITTED:
            if self.previous_exercise_id is not None:
                raise ValueError("remain_omitted forbids previous_exercise_id")
            if self.selected_exercise_id is not None:
                raise ValueError("remain_omitted forbids selected_exercise_id")
            if self.progression_directive is not None:
                raise ValueError("remain_omitted forbids progression_directive")
        return self


class WeekTwoWorkoutDecision(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    workout_id: str
    day_index: int = Field(ge=1, le=7)
    preferred_weekday: WeekdaySlug
    slots: tuple[WeekTwoSlotDecision, ...] = Field(min_length=1)

    @field_validator("workout_id")
    @classmethod
    def _workout_id(cls, v: object) -> str:
        return _require_snake(v, field_name="workout_id")

    @field_validator("day_index", mode="before")
    @classmethod
    def _day_index(cls, v: object) -> int:
        return _strict_int(v, field_name="day_index", lo=1, hi=7)

    @model_validator(mode="after")
    def _slot_structure(self) -> WeekTwoWorkoutDecision:
        slot_ids = [s.slot_id for s in self.slots]
        if len(slot_ids) != len(set(slot_ids)):
            raise ValueError("slot_id values must be unique inside a workout")
        return self


class WeekTwoAdaptationDecision(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    schema_version: Literal["program_agent_v2_week2_adaptation_decision_v1"] = (
        DECISION_SCHEMA_VERSION
    )
    mode: Literal["weekly_adaptation"] = MODE
    status: Literal["adapted"] = "adapted"
    source_week_number: Literal[1] = 1
    target_week_number: Literal[2] = 2
    source_program_fingerprint: str
    split_id: SplitId
    program_name: str = Field(min_length=1, max_length=120)
    adaptation_summary: str = Field(min_length=1, max_length=1000)
    workouts: tuple[WeekTwoWorkoutDecision, ...] = Field(min_length=1)
    assumptions: tuple[str, ...] = ()
    warnings: tuple[str, ...] = ()

    @field_validator("source_week_number", "target_week_number", mode="before")
    @classmethod
    def _week_numbers(cls, v: object, info) -> int:
        expected = 1 if info.field_name == "source_week_number" else 2
        if isinstance(v, bool) or not isinstance(v, int) or v != expected:
            raise ValueError(f"{info.field_name} must be literal {expected}")
        return v

    @field_validator("source_program_fingerprint")
    @classmethod
    def _fingerprint(cls, v: object) -> str:
        fp = _require_fingerprint(v, field_name="source_program_fingerprint")
        assert fp is not None
        return fp

    @field_validator("program_name", "adaptation_summary")
    @classmethod
    def _text(cls, v: object, info) -> str:
        max_len = 120 if info.field_name == "program_name" else 1000
        return _require_nonempty_str(v, field_name=info.field_name, max_len=max_len)

    @field_validator("assumptions", "warnings", mode="before")
    @classmethod
    def _lists(cls, v: object, info) -> tuple[str, ...]:
        return _require_string_tuple(v, field_name=info.field_name)

    @model_validator(mode="after")
    def _workout_structure(self) -> WeekTwoAdaptationDecision:
        workout_ids = [w.workout_id for w in self.workouts]
        days = [w.day_index for w in self.workouts]
        if len(workout_ids) != len(set(workout_ids)):
            raise ValueError("workout_id values must be unique")
        if len(days) != len(set(days)):
            raise ValueError("day_index values must be unique")
        return self


class WeeklyAdaptationBlocked(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    schema_version: Literal["program_agent_v2_week2_adaptation_v1"] = BLOCKED_SCHEMA_VERSION
    mode: Literal["weekly_adaptation"] = MODE
    status: Literal["blocked"] = "blocked"
    source_week_number: Literal[1] = 1
    target_week_number: Literal[2] = 2
    source_program_fingerprint: str | None = None
    block_reasons: tuple[str, ...] = Field(min_length=1)
    missing_evidence: tuple[str, ...] = ()
    conflicts: tuple[str, ...] = ()
    requires_coach_review: Literal[True] = True

    @field_validator("source_week_number", "target_week_number", mode="before")
    @classmethod
    def _week_numbers(cls, v: object, info) -> int:
        expected = 1 if info.field_name == "source_week_number" else 2
        if isinstance(v, bool) or not isinstance(v, int) or v != expected:
            raise ValueError(f"{info.field_name} must be literal {expected}")
        return v

    @field_validator("source_program_fingerprint", mode="before")
    @classmethod
    def _fingerprint(cls, v: object) -> str | None:
        return _require_fingerprint(
            v,
            field_name="source_program_fingerprint",
            allow_null=True,
        )

    @field_validator("block_reasons", "missing_evidence", "conflicts", mode="before")
    @classmethod
    def _lists(cls, v: object, info) -> tuple[str, ...]:
        items = _require_string_tuple(v, field_name=info.field_name)
        if info.field_name == "block_reasons" and not items:
            raise ValueError("block_reasons must be non-empty")
        return items


# ---------------------------------------------------------------------------
# Adapted Week 2 proposal
# ---------------------------------------------------------------------------


class AdaptedExercisePrescription(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    slot_id: str
    order: int = Field(ge=1)
    role_id: ProgramRoleId
    exercise_id: str
    exercise_name: str = Field(min_length=1)
    previous_exercise_id: str
    action: SlotAdaptationAction
    sets: Literal[2] = 2
    rep_range: JacobRepRange
    effort: Literal["failure"] = "failure"
    progression_directive: ProgressionDirective
    adaptation_reason: str = Field(min_length=1)
    evidence_refs: tuple[str, ...] = ()
    candidate_rank: int = Field(ge=1)
    candidate_score: int
    requires_coach_review: bool
    review_reasons: tuple[str, ...] = ()

    @field_validator("slot_id")
    @classmethod
    def _slot_id(cls, v: object) -> str:
        return _require_snake(v, field_name="slot_id")

    @field_validator("exercise_id", "previous_exercise_id")
    @classmethod
    def _exercise_ids(cls, v: object, info) -> str:
        return _require_catalog_id(v, field_name=info.field_name)

    @field_validator("exercise_name", "adaptation_reason")
    @classmethod
    def _text(cls, v: object, info) -> str:
        return _require_nonempty_str(v, field_name=info.field_name)

    @field_validator("order", "candidate_rank", mode="before")
    @classmethod
    def _positive_ints(cls, v: object, info) -> int:
        return _strict_int(v, field_name=info.field_name, lo=1, hi=1000)

    @field_validator("candidate_score", mode="before")
    @classmethod
    def _score(cls, v: object) -> int:
        if isinstance(v, bool) or not isinstance(v, int):
            raise ValueError("candidate_score must be a strict integer")
        return v

    @field_validator("evidence_refs", "review_reasons", mode="before")
    @classmethod
    def _tuples(cls, v: object, info) -> tuple[str, ...]:
        return _require_string_tuple(v, field_name=info.field_name)

    @field_validator("requires_coach_review", mode="before")
    @classmethod
    def _review(cls, v: object) -> bool:
        return _strict_bool(v, field_name="requires_coach_review")

    @model_validator(mode="after")
    def _consistency(self) -> AdaptedExercisePrescription:
        if self.sets != 2:
            raise ValueError("sets must be 2")
        if self.effort != "failure":
            raise ValueError("effort must be failure")
        expected = role_rep_range(self.role_id)
        if self.rep_range != expected:
            raise ValueError(
                f"rep_range for role {self.role_id.value} must be {expected.value}"
            )
        if self.action not in {
            SlotAdaptationAction.KEEP,
            SlotAdaptationAction.REPLACE,
        }:
            raise ValueError("prescription action must be keep or replace")
        if self.action == SlotAdaptationAction.KEEP:
            if self.exercise_id != self.previous_exercise_id:
                raise ValueError("keep requires exercise_id equal to previous_exercise_id")
        elif self.action == SlotAdaptationAction.REPLACE:
            if self.exercise_id == self.previous_exercise_id:
                raise ValueError("replace requires exercise_id different from previous_exercise_id")
            if self.progression_directive not in _REPLACE_PROGRESSION_DIRECTIVES:
                raise ValueError(
                    "replace progression_directive must be baseline, "
                    "no_progression_due_to_low_confidence, or coach_review_before_progression"
                )
        if self.requires_coach_review and not self.review_reasons:
            raise ValueError("requires_coach_review=true requires review_reasons")
        if not self.requires_coach_review and self.review_reasons:
            raise ValueError("requires_coach_review=false forbids review_reasons")
        return self


class AdaptedWorkout(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    workout_id: str
    day_index: int = Field(ge=1, le=7)
    preferred_weekday: WeekdaySlug
    name: str = Field(min_length=1, max_length=80)
    focus: tuple[str, ...] = Field(min_length=1, max_length=8)
    estimated_minutes: int | None = None
    rationale: str = Field(min_length=1, max_length=500)
    exercises: tuple[AdaptedExercisePrescription, ...] = ()
    omitted_optional_slot_ids: tuple[str, ...] = ()
    requires_coach_review: bool
    review_reasons: tuple[str, ...] = ()

    @field_validator("workout_id")
    @classmethod
    def _workout_id(cls, v: object) -> str:
        return _require_snake(v, field_name="workout_id")

    @field_validator("day_index", mode="before")
    @classmethod
    def _day_index(cls, v: object) -> int:
        return _strict_int(v, field_name="day_index", lo=1, hi=7)

    @field_validator("name", "rationale")
    @classmethod
    def _text(cls, v: object, info) -> str:
        return _require_nonempty_str(v, field_name=info.field_name, max_len=500)

    @field_validator("estimated_minutes", mode="before")
    @classmethod
    def _duration(cls, v: object) -> int | None:
        if v is None:
            return None
        return _strict_int(v, field_name="estimated_minutes", lo=15, hi=150)

    @field_validator("focus", mode="before")
    @classmethod
    def _focus(cls, v: object) -> tuple[str, ...]:
        items = _require_string_tuple(v, field_name="focus")
        if not items:
            raise ValueError("focus must contain between 1 and 8 strings")
        if len(items) > 8:
            raise ValueError("focus must contain at most 8 strings")
        return items

    @field_validator("omitted_optional_slot_ids", "review_reasons", mode="before")
    @classmethod
    def _tuples(cls, v: object, info) -> tuple[str, ...]:
        return _require_string_tuple(v, field_name=info.field_name)

    @field_validator("requires_coach_review", mode="before")
    @classmethod
    def _review(cls, v: object) -> bool:
        return _strict_bool(v, field_name="requires_coach_review")

    @model_validator(mode="after")
    def _consistency(self) -> AdaptedWorkout:
        slot_ids = [e.slot_id for e in self.exercises]
        if len(slot_ids) != len(set(slot_ids)):
            raise ValueError("slot_id values must be unique inside a workout")
        exercise_ids = [e.exercise_id for e in self.exercises]
        if len(exercise_ids) != len(set(exercise_ids)):
            raise ValueError("exercise_id values must not repeat inside a workout")
        overlap = set(slot_ids) & set(self.omitted_optional_slot_ids)
        if overlap:
            raise ValueError("omitted_optional_slot_ids must not overlap active slots")
        if self.requires_coach_review and not self.review_reasons:
            raise ValueError("requires_coach_review=true requires review_reasons")
        if not self.requires_coach_review and self.review_reasons:
            raise ValueError("requires_coach_review=false forbids review_reasons")
        return self


class AdaptedWeekTwoProposal(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    schema_version: Literal["program_agent_v2_week2_plan_v1"] = PROPOSAL_SCHEMA_VERSION
    mode: Literal["weekly_adaptation"] = MODE
    status: WeeklyAdaptationStatus
    source_week_number: Literal[1] = 1
    target_week_number: Literal[2] = 2
    source_program_fingerprint: str
    program_name: str = Field(min_length=1, max_length=120)
    adaptation_summary: str = Field(min_length=1, max_length=1000)
    split: ProposedSplit
    week_number: Literal[2] = 2
    label: Literal["Week 2"] = "Week 2"
    workouts: tuple[AdaptedWorkout, ...] = Field(min_length=1)
    assumptions: tuple[str, ...] = ()
    warnings: tuple[str, ...] = ()
    requires_coach_review: bool
    review_reasons: tuple[str, ...] = ()

    @field_validator("source_week_number", "target_week_number", "week_number", mode="before")
    @classmethod
    def _week_numbers(cls, v: object, info) -> int:
        expected = 2 if info.field_name in {"target_week_number", "week_number"} else 1
        if isinstance(v, bool) or not isinstance(v, int) or v != expected:
            raise ValueError(f"{info.field_name} must be literal {expected}")
        return v

    @field_validator("source_program_fingerprint")
    @classmethod
    def _fingerprint(cls, v: object) -> str:
        fp = _require_fingerprint(v, field_name="source_program_fingerprint")
        assert fp is not None
        return fp

    @field_validator("program_name", "adaptation_summary")
    @classmethod
    def _text(cls, v: object, info) -> str:
        max_len = 120 if info.field_name == "program_name" else 1000
        return _require_nonempty_str(v, field_name=info.field_name, max_len=max_len)

    @field_validator("assumptions", "warnings", "review_reasons", mode="before")
    @classmethod
    def _lists(cls, v: object, info) -> tuple[str, ...]:
        return _require_string_tuple(v, field_name=info.field_name)

    @field_validator("requires_coach_review", mode="before")
    @classmethod
    def _review(cls, v: object) -> bool:
        return _strict_bool(v, field_name="requires_coach_review")

    @model_validator(mode="after")
    def _status_consistency(self) -> AdaptedWeekTwoProposal:
        if self.status == WeeklyAdaptationStatus.BLOCKED:
            raise ValueError("proposal status must be ready or needs_review")
        if self.status == WeeklyAdaptationStatus.READY:
            if self.requires_coach_review:
                raise ValueError("ready forbids requires_coach_review")
            if self.review_reasons:
                raise ValueError("ready forbids review_reasons")
        elif self.status == WeeklyAdaptationStatus.NEEDS_REVIEW:
            if not self.requires_coach_review:
                raise ValueError("needs_review requires requires_coach_review")
            if not self.review_reasons:
                raise ValueError("needs_review requires review_reasons")
        workout_ids = [w.workout_id for w in self.workouts]
        days = [w.day_index for w in self.workouts]
        if len(workout_ids) != len(set(workout_ids)):
            raise ValueError("workout_id values must be unique")
        if len(days) != len(set(days)):
            raise ValueError("day_index values must be unique")
        return self


# ---------------------------------------------------------------------------
# Provenance
# ---------------------------------------------------------------------------


class AdaptationReplacementRecord(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    workout_id: str
    slot_id: str
    role_id: ProgramRoleId
    previous_exercise_id: str
    selected_exercise_id: str
    candidate_rank: int = Field(ge=1)
    candidate_score: int
    adaptation_reason: str = Field(min_length=1)

    @field_validator("workout_id", "slot_id")
    @classmethod
    def _snake(cls, v: object, info) -> str:
        return _require_snake(v, field_name=info.field_name)

    @field_validator("previous_exercise_id", "selected_exercise_id")
    @classmethod
    def _exercise_ids(cls, v: object, info) -> str:
        return _require_catalog_id(v, field_name=info.field_name)

    @field_validator("adaptation_reason")
    @classmethod
    def _reason(cls, v: object) -> str:
        return _require_nonempty_str(v, field_name="adaptation_reason")

    @field_validator("candidate_rank", mode="before")
    @classmethod
    def _rank(cls, v: object) -> int:
        return _strict_int(v, field_name="candidate_rank", lo=1, hi=1000)

    @field_validator("candidate_score", mode="before")
    @classmethod
    def _score(cls, v: object) -> int:
        if isinstance(v, bool) or not isinstance(v, int):
            raise ValueError("candidate_score must be a strict integer")
        return v


class AdaptationRetainedExerciseRecord(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    workout_id: str
    slot_id: str
    role_id: ProgramRoleId
    exercise_id: str
    progression_directive: ProgressionDirective

    @field_validator("workout_id", "slot_id")
    @classmethod
    def _snake(cls, v: object, info) -> str:
        return _require_snake(v, field_name=info.field_name)

    @field_validator("exercise_id")
    @classmethod
    def _exercise_id(cls, v: object) -> str:
        return _require_catalog_id(v, field_name="exercise_id")


class AdaptationOmittedSlotRecord(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    workout_id: str
    slot_id: str

    @field_validator("workout_id", "slot_id")
    @classmethod
    def _snake(cls, v: object, info) -> str:
        return _require_snake(v, field_name=info.field_name)


class OptionalSlotPolicyResult(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    omission_allowed: bool
    recommended_action: SlotAdaptationAction
    reasons: tuple[str, ...] = ()
    requires_coach_review: bool

    @field_validator("reasons", mode="before")
    @classmethod
    def _reasons(cls, v: object) -> tuple[str, ...]:
        return _require_string_tuple(v, field_name="reasons")

    @field_validator("omission_allowed", "requires_coach_review", mode="before")
    @classmethod
    def _bools(cls, v: object, info) -> bool:
        return _strict_bool(v, field_name=info.field_name)


class ProgressionPolicyRecord(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    workout_id: str
    slot_id: str
    source_exercise_id: str
    selected_exercise_id: str
    action: SlotAdaptationAction
    policy: ProgressionPolicyResult

    @field_validator("workout_id", "slot_id")
    @classmethod
    def _snake(cls, v: object, info) -> str:
        return _require_snake(v, field_name=info.field_name)

    @field_validator("source_exercise_id", "selected_exercise_id")
    @classmethod
    def _exercise_ids(cls, v: object, info) -> str:
        return _require_catalog_id(v, field_name=info.field_name)

    @model_validator(mode="after")
    def _action_ids(self) -> ProgressionPolicyRecord:
        if self.action == SlotAdaptationAction.KEEP:
            if self.source_exercise_id != self.selected_exercise_id:
                raise ValueError("keep requires matching source and selected exercise ids")
        elif self.action == SlotAdaptationAction.REPLACE:
            if self.source_exercise_id == self.selected_exercise_id:
                raise ValueError("replace requires different source and selected exercise ids")
        return self


class AdaptationProvenance(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    schema_version: Literal["program_agent_v2_adaptation_provenance_v1"] = (
        PROVENANCE_SCHEMA_VERSION
    )
    source_program_fingerprint: str
    source_compiled_results_fingerprint: str
    adaptation_prompt_version: str = Field(min_length=1)
    selected_replacements: tuple[AdaptationReplacementRecord, ...] = ()
    retained_exercises: tuple[AdaptationRetainedExerciseRecord, ...] = ()
    omitted_optional_slots: tuple[AdaptationOmittedSlotRecord, ...] = ()
    progression_policy_records: tuple[ProgressionPolicyRecord, ...] = ()
    model_warnings: tuple[str, ...] = ()
    deterministic_findings: tuple[AdaptationFinding, ...] = ()

    @field_validator("source_program_fingerprint", "source_compiled_results_fingerprint")
    @classmethod
    def _fingerprints(cls, v: object, info) -> str:
        fp = _require_fingerprint(v, field_name=info.field_name)
        assert fp is not None
        return fp

    @field_validator("adaptation_prompt_version")
    @classmethod
    def _prompt(cls, v: object) -> str:
        return _require_nonempty_str(v, field_name="adaptation_prompt_version")

    @field_validator("model_warnings", mode="before")
    @classmethod
    def _warnings(cls, v: object) -> tuple[str, ...]:
        return _require_string_tuple(v, field_name="model_warnings")


class AdaptedWeekTwo(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    schema_version: Literal["program_agent_v2_adapted_week_v1"] = ADAPTED_WEEK_SCHEMA_VERSION
    status: WeeklyAdaptationStatus
    decision: WeekTwoAdaptationDecision
    proposal: AdaptedWeekTwoProposal
    provenance: AdaptationProvenance
    findings: tuple[AdaptationFinding, ...] = ()
    requires_coach_review: bool
    review_reasons: tuple[str, ...] = ()

    @field_validator("review_reasons", mode="before")
    @classmethod
    def _reasons(cls, v: object) -> tuple[str, ...]:
        return _require_string_tuple(v, field_name="review_reasons")

    @field_validator("requires_coach_review", mode="before")
    @classmethod
    def _review(cls, v: object) -> bool:
        return _strict_bool(v, field_name="requires_coach_review")

    @model_validator(mode="after")
    def _consistency(self) -> AdaptedWeekTwo:
        if self.status == WeeklyAdaptationStatus.BLOCKED:
            raise ValueError("adapted week status must be ready or needs_review")
        blockers = [
            f for f in self.findings if f.severity == AdaptationFindingSeverity.BLOCKER
        ]
        if blockers:
            raise ValueError("adapted week forbids blocker findings")
        reviews = [
            f for f in self.findings if f.severity == AdaptationFindingSeverity.REVIEW
        ]
        if self.status == WeeklyAdaptationStatus.READY:
            if self.requires_coach_review:
                raise ValueError("ready forbids requires_coach_review")
            if self.review_reasons:
                raise ValueError("ready forbids review_reasons")
            if reviews:
                raise ValueError("ready forbids review findings")
            if self.proposal.status != WeeklyAdaptationStatus.READY:
                raise ValueError("ready requires proposal.status ready")
        elif self.status == WeeklyAdaptationStatus.NEEDS_REVIEW:
            if not self.requires_coach_review:
                raise ValueError("needs_review requires requires_coach_review")
            if not self.review_reasons and not reviews:
                raise ValueError("needs_review requires review_reasons or review findings")
            if self.proposal.status != WeeklyAdaptationStatus.NEEDS_REVIEW:
                raise ValueError("needs_review requires proposal.status needs_review")
        fp = self.decision.source_program_fingerprint
        if self.proposal.source_program_fingerprint != fp:
            raise ValueError("proposal fingerprint must match decision fingerprint")
        if self.provenance.source_program_fingerprint != fp:
            raise ValueError("provenance fingerprint must match decision fingerprint")
        return self


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

_DECISION_ADAPTER: TypeAdapter[WeekTwoAdaptationDecision] = TypeAdapter(
    WeekTwoAdaptationDecision
)


def week_two_adaptation_decision_json_schema() -> dict[str, Any]:
    """JSON schema for the model-facing WeekTwoAdaptationDecision only."""
    return _DECISION_ADAPTER.json_schema()


def parse_week_two_adaptation_decision(payload: Any) -> WeekTwoAdaptationDecision:
    """Parse model-facing adapted output only (status must be adapted)."""
    return _DECISION_ADAPTER.validate_python(payload)


def adapted_week_two_to_dict(adapted: AdaptedWeekTwo) -> dict[str, Any]:
    return adapted.model_dump(mode="json")


def weekly_adaptation_blocked_to_dict(blocked: WeeklyAdaptationBlocked) -> dict[str, Any]:
    return blocked.model_dump(mode="json")


def format_pydantic_validation_issues(exc: ValidationError) -> list[str]:
    """Convert Pydantic ValidationError details into concise repair issues."""
    issues: list[str] = []
    for err in exc.errors():
        loc_parts = [str(part) for part in err.get("loc", ())]
        field = loc_parts[-1] if loc_parts else "root"
        typ = str(err.get("type") or "")
        msg = str(err.get("msg") or "").strip()
        if msg.startswith("Value error, "):
            msg = msg[len("Value error, ") :].strip()

        if typ == "missing":
            issues.append(f"missing field: {field}")
        elif typ == "extra_forbidden":
            issues.append(f"extra field: {field}")
        elif typ in {"enum", "literal_error"} or "enum" in typ:
            issues.append(f"invalid enum: {field}")
        elif msg:
            issues.append(msg)
        else:
            issues.append(f"invalid field: {field}")
    return list(dict.fromkeys(issues))


__all__ = [
    "ADAPTED_WEEK_SCHEMA_VERSION",
    "BLOCKED_SCHEMA_VERSION",
    "DECISION_SCHEMA_VERSION",
    "MODE",
    "PROPOSAL_SCHEMA_VERSION",
    "PROVENANCE_SCHEMA_VERSION",
    "AdaptationEvidenceConfidence",
    "AdaptationFinding",
    "AdaptationFindingCode",
    "AdaptationFindingSeverity",
    "AdaptationOmittedSlotRecord",
    "AdaptationProvenance",
    "AdaptationReplacementRecord",
    "AdaptationRetainedExerciseRecord",
    "AdaptedExercisePrescription",
    "AdaptedWeekTwo",
    "AdaptedWeekTwoProposal",
    "AdaptedWorkout",
    "OptionalSlotPolicyResult",
    "ProgressionDirective",
    "ProgressionPolicyRecord",
    "ProgressionPolicyResult",
    "SlotAdaptationAction",
    "WeeklyAdaptationBlocked",
    "WeeklyAdaptationStatus",
    "WeekTwoAdaptationDecision",
    "WeekTwoSlotDecision",
    "WeekTwoWorkoutDecision",
    "adapted_week_two_to_dict",
    "format_pydantic_validation_issues",
    "parse_week_two_adaptation_decision",
    "week_two_adaptation_decision_json_schema",
    "weekly_adaptation_blocked_to_dict",
]
