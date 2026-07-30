"""Program Agent V2 Step 8 — quality review output contracts.

Strict frozen findings, dimension scores, and reviewed-week wrappers.
Does not mutate proposals or call models.
"""

from __future__ import annotations

from enum import Enum
from typing import Any, Literal

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    field_validator,
    model_validator,
)

from app.services.program_agent_v2_assembly_contracts import AssembledInitialWeek
from app.services.program_agent_v2_taxonomy import ProgramRoleId

QUALITY_SCHEMA_VERSION = "program_agent_v2_quality_review_v1"
REVIEWED_SCHEMA_VERSION = "program_agent_v2_reviewed_week_v1"

CANONICAL_DIMENSION_ORDER: tuple[str, ...] = (
    "safety_and_constraints",
    "protocol_compliance",
    "split_and_role_coverage",
    "exercise_quality",
    "movement_balance",
    "fatigue_and_recovery",
    "personalization",
    "explainability",
)


class QualityReviewStatus(str, Enum):
    PASS = "pass"
    NEEDS_REVIEW = "needs_review"
    REJECTED = "rejected"


class QualityFindingSeverity(str, Enum):
    HARD_FAILURE = "hard_failure"
    REVIEW = "review"
    INFO = "info"


class QualityFindingCategory(str, Enum):
    SAFETY = "safety"
    PROTOCOL = "protocol"
    STRUCTURE = "structure"
    EXERCISE_SELECTION = "exercise_selection"
    MOVEMENT_BALANCE = "movement_balance"
    FATIGUE = "fatigue"
    SCHEDULE = "schedule"
    PERSONALIZATION = "personalization"
    EXPLAINABILITY = "explainability"


class QualityDimension(str, Enum):
    SAFETY_AND_CONSTRAINTS = "safety_and_constraints"
    PROTOCOL_COMPLIANCE = "protocol_compliance"
    SPLIT_AND_ROLE_COVERAGE = "split_and_role_coverage"
    EXERCISE_QUALITY = "exercise_quality"
    MOVEMENT_BALANCE = "movement_balance"
    FATIGUE_AND_RECOVERY = "fatigue_and_recovery"
    PERSONALIZATION = "personalization"
    EXPLAINABILITY = "explainability"


class QualityFindingCode(str, Enum):
    # Hard failures
    ASSEMBLED_CONTRACT_FAILURE = "assembled_contract_failure"
    PLANNER_BINDING_FAILURE = "planner_binding_failure"
    NON_V2_EXERCISE = "non_v2_exercise"
    CANDIDATE_MEMBERSHIP_FAILURE = "candidate_membership_failure"
    EQUIPMENT_UNAVAILABLE = "equipment_unavailable"
    EXPLICIT_AVOID_SELECTED = "explicit_avoid_selected"
    PAIN_TRIGGER_CONFLICT = "pain_trigger_conflict"
    PROTOCOL_SETS_MISMATCH = "protocol_sets_mismatch"
    PROTOCOL_REP_RANGE_MISMATCH = "protocol_rep_range_mismatch"
    PROTOCOL_EFFORT_MISMATCH = "protocol_effort_mismatch"
    SPLIT_STRUCTURE_MISMATCH = "split_structure_mismatch"
    TIME_INELIGIBLE_SLOT_SELECTED = "time_ineligible_slot_selected"
    REQUIRED_COACH_REVIEW_MISSING = "required_coach_review_missing"
    # Volume ledger — severity depends on the enforcement flag.
    WEEKLY_VOLUME_FLOOR_UNMET = "weekly_volume_floor_unmet"
    SKELETON_CANNOT_MEET_VOLUME_FLOOR = "skeleton_cannot_meet_volume_floor"
    # Review
    PAIN_REGION_OVERLAP = "pain_region_overlap"
    ACTIVE_PAIN_REQUIRES_REVIEW = "active_pain_requires_review"
    UNKNOWN_SESSION_DURATION = "unknown_session_duration"
    LIMITED_CANDIDATE_COVERAGE = "limited_candidate_coverage"
    LOWER_RANK_WITHOUT_CLIENT_SIGNAL = "lower_rank_without_client_signal"
    NICHE_CANDIDATE_WITHOUT_CLIENT_SIGNAL = "niche_candidate_without_client_signal"
    LOW_PROGRESSION_CANDIDATE = "low_progression_candidate"
    BEGINNER_HIGH_SKILL_SELECTION = "beginner_high_skill_selection"
    SHORT_SESSION_HIGH_FATIGUE = "short_session_high_fatigue"
    SHORT_SESSION_HIGH_SETUP = "short_session_high_setup"
    MOVEMENT_FAMILY_REDUNDANCY = "movement_family_redundancy"
    REPEATED_EXERCISE_ACROSS_WEEK = "repeated_exercise_across_week"
    PRESS_PULL_IMBALANCE = "press_pull_imbalance"
    KNEE_HIP_IMBALANCE = "knee_hip_imbalance"
    PRIORITY_NOT_COVERED = "priority_not_covered"
    OPTIONAL_ISOLATION_PRIORITY_CONFLICT = "optional_isolation_priority_conflict"
    CONSECUTIVE_DAY_MUSCLE_OVERLAP = "consecutive_day_muscle_overlap"
    GENERIC_SELECTION_REASON = "generic_selection_reason"
    QUALITY_SCORE_BELOW_THRESHOLD = "quality_score_below_threshold"
    UPSTREAM_REVIEW_REQUIRED = "upstream_review_required"
    FULL_BODY_CATEGORY_MISSING = "full_body_category_missing"
    DISLIKED_WITHOUT_JUSTIFICATION = "disliked_without_justification"
    UNSUPPORTED_REASON_CLAIM = "unsupported_reason_claim"
    REGISTRY_CATEGORY_MISSING = "registry_category_missing"

META_FINDING_CODES = frozenset(
    {
        QualityFindingCode.UPSTREAM_REVIEW_REQUIRED,
        QualityFindingCode.QUALITY_SCORE_BELOW_THRESHOLD,
    }
)


def _require_nonempty_str(value: object, *, field_name: str) -> str:
    if not isinstance(value, str):
        raise ValueError(f"{field_name} must be a string")
    text = value.strip()
    if not text:
        raise ValueError(f"{field_name} must be non-empty")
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


class QualityFinding(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    code: QualityFindingCode
    severity: QualityFindingSeverity
    category: QualityFindingCategory
    message: str = Field(min_length=1)
    workout_id: str | None = None
    slot_id: str | None = None
    exercise_id: str | None = None
    role_id: ProgramRoleId | None = None
    evidence: tuple[str, ...] = ()
    requires_coach_review: bool
    auto_reject: bool

    @field_validator("message")
    @classmethod
    def _message(cls, v: object) -> str:
        return _require_nonempty_str(v, field_name="message")

    @field_validator("evidence", mode="before")
    @classmethod
    def _evidence(cls, v: object) -> tuple[str, ...]:
        return _require_string_tuple(v, field_name="evidence")

    @model_validator(mode="after")
    def _consistency(self) -> QualityFinding:
        if self.severity == QualityFindingSeverity.HARD_FAILURE:
            if not self.auto_reject or not self.requires_coach_review:
                raise ValueError(
                    "hard_failure requires requires_coach_review=true and auto_reject=true"
                )
        elif self.severity == QualityFindingSeverity.REVIEW:
            if not self.requires_coach_review or self.auto_reject:
                raise ValueError(
                    "review requires requires_coach_review=true and auto_reject=false"
                )
        elif self.severity == QualityFindingSeverity.INFO:
            if self.requires_coach_review or self.auto_reject:
                raise ValueError(
                    "info requires requires_coach_review=false and auto_reject=false"
                )
        return self


class QualityDimensionScore(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    dimension: QualityDimension
    score: int = Field(ge=0, le=2)
    maximum_score: Literal[2] = 2
    rationale: str = Field(min_length=1)
    finding_codes: tuple[QualityFindingCode, ...] = ()

    @field_validator("rationale")
    @classmethod
    def _rationale(cls, v: object) -> str:
        return _require_nonempty_str(v, field_name="rationale")

    @field_validator("score", mode="before")
    @classmethod
    def _score(cls, v: object) -> int:
        if isinstance(v, bool) or not isinstance(v, int):
            raise ValueError("score must be an integer from 0 through 2")
        return v


class ProgramQualityReview(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    schema_version: Literal["program_agent_v2_quality_review_v1"] = (
        QUALITY_SCHEMA_VERSION
    )
    status: QualityReviewStatus
    total_score: int = Field(ge=0, le=16)
    maximum_score: Literal[16] = 16
    dimensions: tuple[QualityDimensionScore, ...]
    findings: tuple[QualityFinding, ...] = ()
    hard_failure_count: int = Field(ge=0)
    review_finding_count: int = Field(ge=0)
    final_requires_coach_review: bool
    final_review_reasons: tuple[str, ...] = ()

    @field_validator("final_review_reasons", mode="before")
    @classmethod
    def _reasons(cls, v: object) -> tuple[str, ...]:
        return _require_string_tuple(v, field_name="final_review_reasons")

    @field_validator("total_score", "hard_failure_count", "review_finding_count", mode="before")
    @classmethod
    def _ints(cls, v: object) -> int:
        if isinstance(v, bool) or not isinstance(v, int):
            raise ValueError("must be an integer")
        return v

    @model_validator(mode="after")
    def _consistency(self) -> ProgramQualityReview:
        if len(self.dimensions) != 8:
            raise ValueError("dimensions must contain exactly eight entries")
        got = tuple(d.dimension.value for d in self.dimensions)
        if got != CANONICAL_DIMENSION_ORDER:
            raise ValueError("dimensions must use the canonical order exactly once")
        if len(set(got)) != 8:
            raise ValueError("dimensions must be unique")
        if self.total_score != sum(d.score for d in self.dimensions):
            raise ValueError("total_score must equal the sum of dimension scores")

        hard = sum(
            1
            for f in self.findings
            if f.severity == QualityFindingSeverity.HARD_FAILURE
        )
        review = sum(
            1 for f in self.findings if f.severity == QualityFindingSeverity.REVIEW
        )
        if self.hard_failure_count != hard:
            raise ValueError("hard_failure_count mismatch")
        if self.review_finding_count != review:
            raise ValueError("review_finding_count mismatch")

        identities = [
            (f.code, f.workout_id, f.slot_id, f.exercise_id, f.role_id)
            for f in self.findings
        ]
        if len(identities) != len(set(identities)):
            raise ValueError("duplicate finding identity")

        substantive_review = sum(
            1
            for f in self.findings
            if f.severity == QualityFindingSeverity.REVIEW
            and f.code not in META_FINDING_CODES
        )

        if self.status == QualityReviewStatus.REJECTED:
            if self.hard_failure_count < 1:
                raise ValueError("rejected requires hard_failure_count >= 1")
            if not self.final_requires_coach_review:
                raise ValueError("rejected always requires coach review")
            if not self.final_review_reasons:
                raise ValueError("rejected requires final review reasons")
        elif self.status == QualityReviewStatus.NEEDS_REVIEW:
            if self.hard_failure_count != 0:
                raise ValueError("needs_review requires hard_failure_count == 0")
            if not self.final_requires_coach_review:
                raise ValueError("needs_review always requires coach review")
            if not self.final_review_reasons:
                raise ValueError("needs_review requires final review reasons")
            if self.review_finding_count < 1 and self.total_score >= 12:
                raise ValueError(
                    "needs_review requires review findings or total_score < 12"
                )
        elif self.status == QualityReviewStatus.PASS:
            if self.hard_failure_count != 0:
                raise ValueError("pass requires hard_failure_count == 0")
            if self.review_finding_count != 0:
                raise ValueError("pass requires review_finding_count == 0")
            if self.total_score < 12:
                raise ValueError("pass requires total_score >= 12")
            if self.final_requires_coach_review:
                raise ValueError("pass forbids coach review")
            if self.final_review_reasons:
                raise ValueError("pass forbids final review reasons")
            if hard or review:
                raise ValueError("pass forbids hard or review findings")
        _ = substantive_review
        return self


class MuscleExposureSummary(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    muscle: str = Field(min_length=1)
    primary_sets: int = Field(ge=0)
    secondary_exposures: int = Field(ge=0)
    workout_ids: tuple[str, ...] = ()

    @field_validator("muscle")
    @classmethod
    def _muscle(cls, v: object) -> str:
        return _require_nonempty_str(v, field_name="muscle")

    @field_validator("workout_ids", mode="before")
    @classmethod
    def _wids(cls, v: object) -> tuple[str, ...]:
        return _require_string_tuple(v, field_name="workout_ids")


class RoleGroupSummary(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    group: str = Field(min_length=1)
    exercise_count: int = Field(ge=0)
    working_sets: int = Field(ge=0)
    workout_ids: tuple[str, ...] = ()

    @field_validator("group")
    @classmethod
    def _group(cls, v: object) -> str:
        return _require_nonempty_str(v, field_name="group")

    @field_validator("workout_ids", mode="before")
    @classmethod
    def _wids(cls, v: object) -> tuple[str, ...]:
        return _require_string_tuple(v, field_name="workout_ids")


class ReviewedInitialWeek(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    schema_version: Literal["program_agent_v2_reviewed_week_v1"] = (
        REVIEWED_SCHEMA_VERSION
    )
    status: QualityReviewStatus
    assembled: AssembledInitialWeek
    quality_review: ProgramQualityReview
    final_requires_coach_review: bool
    final_review_reasons: tuple[str, ...] = ()

    @field_validator("final_review_reasons", mode="before")
    @classmethod
    def _reasons(cls, v: object) -> tuple[str, ...]:
        return _require_string_tuple(v, field_name="final_review_reasons")

    @model_validator(mode="after")
    def _consistency(self) -> ReviewedInitialWeek:
        if self.status != self.quality_review.status:
            raise ValueError("ReviewedInitialWeek.status must equal quality_review.status")
        if self.final_requires_coach_review != self.quality_review.final_requires_coach_review:
            raise ValueError("final_requires_coach_review mismatch")
        if self.final_review_reasons != self.quality_review.final_review_reasons:
            raise ValueError("final_review_reasons mismatch")
        return self


def program_quality_review_to_dict(review: ProgramQualityReview) -> dict[str, Any]:
    return review.model_dump(mode="json")


def reviewed_initial_week_to_dict(reviewed: ReviewedInitialWeek) -> dict[str, Any]:
    return reviewed.model_dump(mode="json")
