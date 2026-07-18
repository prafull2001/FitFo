"""Program Agent V2 Step 12 — lifecycle contracts, commands, and fingerprints."""

from __future__ import annotations

import hashlib
import json
import re
from datetime import datetime
from enum import Enum
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator, model_validator

from app.services.program_agent_v2_adaptation_contracts import (
    ADAPTED_WEEK_SCHEMA_VERSION,
    AdaptedWeekTwo,
    adapted_week_two_to_dict,
)
from app.services.program_agent_v2_context import ProgramAgentV2Context
from app.services.program_agent_v2_quality_contracts import (
    REVIEWED_SCHEMA_VERSION,
    QualityReviewStatus,
    ReviewedInitialWeek,
    reviewed_initial_week_to_dict,
)
from app.services.program_agent_v2_weekly_results import fingerprint_reviewed_week

_FINGERPRINT_RE = re.compile(r"^[0-9a-f]{64}$")
_ID_RE = re.compile(r"^[a-zA-Z0-9_-]{8,128}$")
_IDEMPOTENCY_MAX = 128
_REASON_MAX = 500
_NOTE_MAX = 2000

PAIN_SAFETY_REVIEW_PREFIXES: tuple[str, ...] = (
    "pain",
    "safety",
    "coach_review",
    "required_coach_review",
)


class ProgramLifecycleStatus(str, Enum):
    DRAFT = "draft"
    ACTIVE = "active"
    COMPLETED = "completed"
    ARCHIVED = "archived"


class ProgramWeekLifecycleStatus(str, Enum):
    PENDING_APPROVAL = "pending_approval"
    APPROVED_LOCKED = "approved_locked"
    ACTIVE = "active"
    COMPLETED = "completed"
    REJECTED = "rejected"
    SUPERSEDED = "superseded"


class ProgramWeekOrigin(str, Enum):
    INITIAL_GENERATION = "initial_generation"
    WEEKLY_ADAPTATION = "weekly_adaptation"


class GenerationRunStatus(str, Enum):
    STARTED = "started"
    COMPLETED = "completed"
    FAILED = "failed"
    SUPERSEDED = "superseded"


class LifecycleEventType(str, Enum):
    PROGRAM_CREATED = "program_created"
    WEEK_STAGED = "week_staged"
    WEEK_APPROVED = "week_approved"
    WEEK_REJECTED = "week_rejected"
    WEEK_ACTIVATED = "week_activated"
    WEEK_COMPLETED = "week_completed"
    WEEK_SUPERSEDED = "week_superseded"
    GENERATION_STARTED = "generation_started"
    GENERATION_COMPLETED = "generation_completed"
    GENERATION_FAILED = "generation_failed"
    CONCURRENCY_CONFLICT = "concurrency_conflict"
    REVIEW_ACKNOWLEDGED = "review_acknowledged"


class LifecycleActorType(str, Enum):
    COACH = "coach"
    CLIENT = "client"
    SYSTEM = "system"


class LifecycleOperation(str, Enum):
    CREATE_PROGRAM = "create_program"
    APPROVE_WEEK = "approve_week"
    REJECT_WEEK = "reject_week"
    ACTIVATE_WEEK = "activate_week"
    COMPLETE_WEEK = "complete_week"
    GENERATE_NEXT_WEEK = "generate_next_week"
    STAGE_ADAPTED_WEEK = "stage_adapted_week"


def _require_id(value: object, *, field_name: str) -> str:
    token = str(value or "").strip()
    if not token or not _ID_RE.fullmatch(token):
        raise ValueError(f"{field_name} must be a non-empty canonical id")
    return token


def _require_idempotency_key(value: object) -> str:
    token = str(value or "").strip()
    if not token or len(token) > _IDEMPOTENCY_MAX:
        raise ValueError("idempotency_key must be non-empty and bounded")
    return token


def _require_lock_version(value: object) -> int:
    if isinstance(value, bool) or not isinstance(value, int):
        raise ValueError("expected_program_lock_version must be an integer")
    if value < 1:
        raise ValueError("expected_program_lock_version must be positive")
    return value


def _require_week_number(value: object) -> int:
    if isinstance(value, bool) or not isinstance(value, int):
        raise ValueError("week_number must be an integer")
    if value < 1:
        raise ValueError("week_number must be positive")
    return value


def _require_fingerprint(value: object, *, field_name: str) -> str:
    token = str(value or "").strip().lower()
    if not _FINGERPRINT_RE.fullmatch(token):
        raise ValueError(f"{field_name} must be 64 lowercase hex characters")
    return token


def _canonical_json(payload: Any) -> str:
    return json.dumps(payload, sort_keys=True, separators=(",", ":"))


def fingerprint_program_agent_v2_context(context: ProgramAgentV2Context) -> str:
    """SHA-256 of canonical ProgramAgentV2Context JSON."""
    encoded = _canonical_json(context.model_dump(mode="json"))
    return hashlib.sha256(encoded.encode("utf-8")).hexdigest()


def fingerprint_reviewed_initial_week(reviewed: ReviewedInitialWeek) -> str:
    """Alias for the canonical Step 10 reviewed-week fingerprint."""
    return fingerprint_reviewed_week(reviewed)


def fingerprint_adapted_week(adapted: AdaptedWeekTwo) -> str:
    """SHA-256 of canonical adapted Week 2 artifact JSON."""
    encoded = _canonical_json(adapted_week_two_to_dict(adapted))
    return hashlib.sha256(encoded.encode("utf-8")).hexdigest()


def _review_reason_requires_note(reason: str) -> bool:
    lower = reason.strip().lower()
    return any(lower.startswith(prefix) for prefix in PAIN_SAFETY_REVIEW_PREFIXES) or any(
        token in lower for token in ("pain", "safety")
    )


class ProgramAgentV2LifecycleError(Exception):
    code: str = "lifecycle_error"
    retryable: bool = False

    def __init__(self, message: str, *, issues: tuple[str, ...] = ()) -> None:
        super().__init__(message)
        self.message = message
        self.issues = issues


class ProgramAgentV2LifecycleNotFoundError(ProgramAgentV2LifecycleError):
    code = "not_found"


class ProgramAgentV2LifecycleAuthorizationError(ProgramAgentV2LifecycleError):
    code = "authorization_error"


class ProgramAgentV2LifecycleValidationError(ProgramAgentV2LifecycleError):
    code = "validation_error"


class ProgramAgentV2LifecycleStateTransitionError(ProgramAgentV2LifecycleError):
    code = "state_transition_error"


class ProgramAgentV2LifecycleConcurrencyError(ProgramAgentV2LifecycleError):
    code = "concurrency_conflict"
    retryable = True


class ProgramAgentV2LifecycleIdempotencyConflictError(ProgramAgentV2LifecycleError):
    code = "idempotency_conflict"


class ProgramAgentV2LifecycleArtifactMismatchError(ProgramAgentV2LifecycleError):
    code = "artifact_mismatch"


class ProgramAgentV2LifecycleGenerationInProgressError(ProgramAgentV2LifecycleError):
    code = "generation_in_progress"
    retryable = True


class ProgramAgentV2LifecycleFeatureDisabledError(ProgramAgentV2LifecycleError):
    code = "feature_disabled"


class ProgramWeekRevisionSummary(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    week_revision_id: str
    program_id: str
    week_number: int = Field(ge=1)
    revision_number: int = Field(ge=1)
    lifecycle_status: ProgramWeekLifecycleStatus
    origin: ProgramWeekOrigin
    artifact_schema_version: str
    artifact_fingerprint: str
    source_week_revision_id: str | None = None
    source_program_fingerprint: str
    source_compiled_results_fingerprint: str | None = None
    requires_coach_review: bool
    review_reasons: tuple[str, ...] = ()
    approved_by: str | None = None
    approved_at: datetime | None = None
    rejected_by: str | None = None
    rejected_at: datetime | None = None
    rejection_reason: str | None = None
    activated_at: datetime | None = None
    completed_at: datetime | None = None
    created_by: str
    created_at: datetime
    updated_at: datetime

    @field_validator("artifact_fingerprint", "source_program_fingerprint", mode="before")
    @classmethod
    def _fingerprints(cls, v: object, info) -> str:  # noqa: ANN001
        return _require_fingerprint(v, field_name=str(info.field_name))

    @field_validator("source_compiled_results_fingerprint", mode="before")
    @classmethod
    def _compiled_fp(cls, v: object) -> str | None:
        if v is None:
            return None
        return _require_fingerprint(v, field_name="source_compiled_results_fingerprint")


class ProgramLifecycleRecord(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    program_id: str
    client_id: str
    coach_id: str
    coaching_relationship_id: str
    lifecycle_status: ProgramLifecycleStatus
    current_active_week_number: int | None = None
    latest_staged_week_number: int
    lock_version: int = Field(ge=1)
    weeks: tuple[ProgramWeekRevisionSummary, ...] = ()
    created_at: datetime
    updated_at: datetime

    @field_validator("lock_version", mode="before")
    @classmethod
    def _lock(cls, v: object) -> int:
        return _require_lock_version(v)


class ProgramWeekArtifactRecord(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    week_revision_id: str
    program_id: str
    week_number: int = Field(ge=1)
    revision_number: int = Field(ge=1)
    lifecycle_status: ProgramWeekLifecycleStatus
    origin: ProgramWeekOrigin
    artifact_schema_version: str
    artifact_json: dict[str, Any]
    artifact_fingerprint: str
    source_week_revision_id: str | None = None
    source_program_fingerprint: str
    source_compiled_results_fingerprint: str | None = None
    requires_coach_review: bool
    review_reasons: tuple[str, ...] = ()
    completed_at: datetime | None = None


class CoachWeekArtifactResponse(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    week_revision_id: str
    week_number: int = Field(ge=1)
    revision_number: int = Field(ge=1)
    lifecycle_status: ProgramWeekLifecycleStatus
    origin: ProgramWeekOrigin
    artifact_schema_version: str
    artifact_fingerprint: str
    artifact: dict[str, Any]
    requires_coach_review: bool
    review_reasons: tuple[str, ...] = ()


class ClientWeekArtifactResponse(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    week_number: int = Field(ge=1)
    lifecycle_status: ProgramWeekLifecycleStatus
    proposal: dict[str, Any]


class CreateInitialProgramCommand(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    context: ProgramAgentV2Context
    reviewed_week: ReviewedInitialWeek
    client_id: str
    coach_id: str
    coaching_relationship_id: str
    idempotency_key: str
    actor_id: str

    @field_validator(
        "client_id",
        "coach_id",
        "coaching_relationship_id",
        "actor_id",
        mode="before",
    )
    @classmethod
    def _ids(cls, v: object, info) -> str:  # noqa: ANN001
        return _require_id(v, field_name=str(info.field_name))

    @field_validator("idempotency_key", mode="before")
    @classmethod
    def _idempotency(cls, v: object) -> str:
        return _require_idempotency_key(v)

    @model_validator(mode="after")
    def _validate_reviewed(self) -> CreateInitialProgramCommand:
        if self.reviewed_week.status == QualityReviewStatus.REJECTED:
            raise ValueError("reviewed week cannot be rejected")
        if self.reviewed_week.quality_review.hard_failure_count > 0:
            raise ValueError("reviewed week cannot contain hard failures")
        if self.reviewed_week.assembled.proposal.week.week_number != 1:
            raise ValueError("reviewed week must be Week 1")
        return self


class StageAdaptedWeekCommand(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    program_id: str
    expected_program_lock_version: int
    source_week_revision_id: str
    adapted_week: AdaptedWeekTwo
    idempotency_key: str
    actor_id: str

    @field_validator("program_id", "source_week_revision_id", "actor_id", mode="before")
    @classmethod
    def _ids(cls, v: object, info) -> str:  # noqa: ANN001
        return _require_id(v, field_name=str(info.field_name))

    @field_validator("expected_program_lock_version", mode="before")
    @classmethod
    def _lock(cls, v: object) -> int:
        return _require_lock_version(v)

    @field_validator("idempotency_key", mode="before")
    @classmethod
    def _idempotency(cls, v: object) -> str:
        return _require_idempotency_key(v)

    @model_validator(mode="after")
    def _validate_adapted(self) -> StageAdaptedWeekCommand:
        if self.adapted_week.proposal.week_number != 2:
            raise ValueError("target week must be 2")
        if self.adapted_week.status.value == "blocked":
            raise ValueError("adapted week cannot be blocked")
        return self


class ApproveWeekCommand(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    program_id: str
    week_revision_id: str
    expected_program_lock_version: int
    acknowledged_review_codes: tuple[str, ...] = ()
    acknowledgement_note: str | None = None
    idempotency_key: str
    actor_id: str

    @field_validator("program_id", "week_revision_id", "actor_id", mode="before")
    @classmethod
    def _ids(cls, v: object, info) -> str:  # noqa: ANN001
        return _require_id(v, field_name=str(info.field_name))

    @field_validator("expected_program_lock_version", mode="before")
    @classmethod
    def _lock(cls, v: object) -> int:
        return _require_lock_version(v)

    @field_validator("idempotency_key", mode="before")
    @classmethod
    def _idempotency(cls, v: object) -> str:
        return _require_idempotency_key(v)

    @field_validator("acknowledged_review_codes", mode="before")
    @classmethod
    def _codes(cls, v: object) -> tuple[str, ...]:
        if v is None:
            return ()
        if not isinstance(v, (list, tuple)):
            raise ValueError("acknowledged_review_codes must be a sequence of strings")
        out: list[str] = []
        for item in v:
            if not isinstance(item, str) or not item.strip():
                raise ValueError("acknowledged_review_codes must contain non-empty strings")
            out.append(item.strip())
        return tuple(out)

    @field_validator("acknowledgement_note", mode="before")
    @classmethod
    def _note(cls, v: object) -> str | None:
        if v is None:
            return None
        token = str(v).strip()
        if not token or len(token) > _NOTE_MAX:
            raise ValueError("acknowledgement_note must be non-empty and bounded")
        return token


class RejectWeekCommand(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    program_id: str
    week_revision_id: str
    expected_program_lock_version: int
    reason: str
    idempotency_key: str
    actor_id: str

    @field_validator("program_id", "week_revision_id", "actor_id", mode="before")
    @classmethod
    def _ids(cls, v: object, info) -> str:  # noqa: ANN001
        return _require_id(v, field_name=str(info.field_name))

    @field_validator("expected_program_lock_version", mode="before")
    @classmethod
    def _lock(cls, v: object) -> int:
        return _require_lock_version(v)

    @field_validator("idempotency_key", mode="before")
    @classmethod
    def _idempotency(cls, v: object) -> str:
        return _require_idempotency_key(v)

    @field_validator("reason", mode="before")
    @classmethod
    def _reason(cls, v: object) -> str:
        token = str(v or "").strip()
        if not token or len(token) > _REASON_MAX:
            raise ValueError("reason must be non-empty and bounded")
        return token


class ActivateWeekCommand(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    program_id: str
    week_revision_id: str
    expected_program_lock_version: int
    idempotency_key: str
    actor_id: str

    @field_validator("program_id", "week_revision_id", "actor_id", mode="before")
    @classmethod
    def _ids(cls, v: object, info) -> str:  # noqa: ANN001
        return _require_id(v, field_name=str(info.field_name))

    @field_validator("expected_program_lock_version", mode="before")
    @classmethod
    def _lock(cls, v: object) -> int:
        return _require_lock_version(v)

    @field_validator("idempotency_key", mode="before")
    @classmethod
    def _idempotency(cls, v: object) -> str:
        return _require_idempotency_key(v)


class CompleteWeekCommand(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    program_id: str
    week_revision_id: str
    expected_program_lock_version: int
    idempotency_key: str
    actor_id: str

    @field_validator("program_id", "week_revision_id", "actor_id", mode="before")
    @classmethod
    def _ids(cls, v: object, info) -> str:  # noqa: ANN001
        return _require_id(v, field_name=str(info.field_name))

    @field_validator("expected_program_lock_version", mode="before")
    @classmethod
    def _lock(cls, v: object) -> int:
        return _require_lock_version(v)

    @field_validator("idempotency_key", mode="before")
    @classmethod
    def _idempotency(cls, v: object) -> str:
        return _require_idempotency_key(v)


class GenerateNextWeekCommand(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    expected_program_lock_version: int

    @field_validator("expected_program_lock_version", mode="before")
    @classmethod
    def _lock(cls, v: object) -> int:
        return _require_lock_version(v)


def coach_week_artifact_response_from_record(
    artifact: ProgramWeekArtifactRecord,
) -> CoachWeekArtifactResponse:
    return CoachWeekArtifactResponse(
        week_revision_id=artifact.week_revision_id,
        week_number=artifact.week_number,
        revision_number=artifact.revision_number,
        lifecycle_status=artifact.lifecycle_status,
        origin=artifact.origin,
        artifact_schema_version=artifact.artifact_schema_version,
        artifact_fingerprint=artifact.artifact_fingerprint,
        artifact=artifact.artifact_json,
        requires_coach_review=artifact.requires_coach_review,
        review_reasons=artifact.review_reasons,
    )


def client_week_proposal_from_artifact(artifact: ProgramWeekArtifactRecord) -> ClientWeekArtifactResponse:
    payload = artifact.artifact_json
    if artifact.origin == ProgramWeekOrigin.WEEKLY_ADAPTATION:
        proposal = payload.get("proposal")
    else:
        proposal = payload.get("assembled", payload).get("proposal", payload.get("proposal"))
    if not isinstance(proposal, dict):
        proposal = {}
    return ClientWeekArtifactResponse(
        week_number=artifact.week_number,
        lifecycle_status=artifact.lifecycle_status,
        proposal=proposal,
    )


def program_lifecycle_record_to_dict(record: ProgramLifecycleRecord) -> dict[str, Any]:
    return record.model_dump(mode="json")


def week_revision_summary_to_dict(record: ProgramWeekRevisionSummary) -> dict[str, Any]:
    return record.model_dump(mode="json")


def validate_approval_acknowledgement(
    *,
    requires_coach_review: bool,
    review_reasons: tuple[str, ...],
    acknowledged_review_codes: tuple[str, ...],
    acknowledgement_note: str | None,
) -> list[str]:
    issues: list[str] = []
    if not requires_coach_review:
        return issues
    if not acknowledged_review_codes:
        issues.append("needs-review approval requires acknowledged_review_codes")
        return issues
    missing = [code for code in review_reasons if code not in acknowledged_review_codes]
    if missing:
        issues.append("acknowledged_review_codes must cover review reasons")
    pain_or_safety = any(_review_reason_requires_note(code) for code in acknowledged_review_codes)
    if pain_or_safety and not acknowledgement_note:
        issues.append("pain or safety acknowledgement requires acknowledgement_note")
    return issues


def reviewed_week_artifact_json(reviewed: ReviewedInitialWeek) -> dict[str, Any]:
    return reviewed_initial_week_to_dict(reviewed)


def adapted_week_artifact_json(adapted: AdaptedWeekTwo) -> dict[str, Any]:
    return adapted_week_two_to_dict(adapted)


def artifact_schema_for_origin(origin: ProgramWeekOrigin) -> str:
    if origin == ProgramWeekOrigin.INITIAL_GENERATION:
        return REVIEWED_SCHEMA_VERSION
    return ADAPTED_WEEK_SCHEMA_VERSION


def format_contract_validation_issues(exc: ValidationError) -> list[str]:
    return [f"{'.'.join(str(p) for p in err.get('loc', ()))}: {err.get('msg')}" for err in exc.errors()]


__all__ = [
    "ActivateWeekCommand",
    "ApproveWeekCommand",
    "ClientWeekArtifactResponse",
    "CoachWeekArtifactResponse",
    "CompleteWeekCommand",
    "CreateInitialProgramCommand",
    "GenerateNextWeekCommand",
    "GenerateNextWeekCommand",
    "GenerationRunStatus",
    "LifecycleActorType",
    "LifecycleEventType",
    "LifecycleOperation",
    "ProgramAgentV2LifecycleArtifactMismatchError",
    "ProgramAgentV2LifecycleAuthorizationError",
    "ProgramAgentV2LifecycleConcurrencyError",
    "ProgramAgentV2LifecycleError",
    "ProgramAgentV2LifecycleFeatureDisabledError",
    "ProgramAgentV2LifecycleGenerationInProgressError",
    "ProgramAgentV2LifecycleIdempotencyConflictError",
    "ProgramAgentV2LifecycleNotFoundError",
    "ProgramAgentV2LifecycleStateTransitionError",
    "ProgramAgentV2LifecycleValidationError",
    "ProgramLifecycleRecord",
    "ProgramLifecycleStatus",
    "ProgramWeekArtifactRecord",
    "ProgramWeekLifecycleStatus",
    "ProgramWeekOrigin",
    "ProgramWeekRevisionSummary",
    "RejectWeekCommand",
    "StageAdaptedWeekCommand",
    "client_week_proposal_from_artifact",
    "coach_week_artifact_response_from_record",
    "adapted_week_artifact_json",
    "artifact_schema_for_origin",
    "fingerprint_adapted_week",
    "fingerprint_program_agent_v2_context",
    "fingerprint_reviewed_initial_week",
    "format_contract_validation_issues",
    "program_lifecycle_record_to_dict",
    "reviewed_week_artifact_json",
    "validate_approval_acknowledgement",
    "week_revision_summary_to_dict",
]
