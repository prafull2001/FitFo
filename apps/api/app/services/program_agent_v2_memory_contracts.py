"""Program Agent V2 Step 13 — memory contracts, commands, and fingerprints."""

from __future__ import annotations

import hashlib
import json
import re
from datetime import datetime
from enum import Enum
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator, model_validator

_FINGERPRINT_RE = re.compile(r"^[0-9a-f]{64}$")
_ID_RE = re.compile(r"^[a-zA-Z0-9_-]{8,128}$")
_IDEMPOTENCY_MAX = 128
_REASON_MAX = 500
_NOTE_MAX = 2000
_SUMMARY_MAX = 500

MEMORY_PROPOSAL_SCHEMA_VERSION = "program_agent_v2_memory_proposal_v1"
MEMORY_BUNDLE_SCHEMA_VERSION = "program_agent_v2_memory_proposal_bundle_v1"
MEMORY_ITEM_SCHEMA_VERSION = "program_agent_v2_memory_item_v1"

SAFETY_MEMORY_TYPES: frozenset[str] = frozenset(
    {
        "exercise_pain_trigger",
        "movement_family_pain_trigger",
        "pain_region_caution",
    }
)


class MemoryType(str, Enum):
    EXERCISE_LIKED = "exercise_liked"
    EXERCISE_DISLIKED = "exercise_disliked"
    EXERCISE_KEEP_PREFERENCE = "exercise_keep_preference"
    EXERCISE_REPLACE_PREFERENCE = "exercise_replace_preference"
    SUCCESSFUL_SUBSTITUTION_PREFERENCE = "successful_substitution_preference"
    EXERCISE_PAIN_TRIGGER = "exercise_pain_trigger"
    MOVEMENT_FAMILY_PAIN_TRIGGER = "movement_family_pain_trigger"
    PAIN_REGION_CAUTION = "pain_region_caution"
    PREFERRED_TRAINING_DAYS = "preferred_training_days"
    LOW_SCHEDULE_FIT_PATTERN = "low_schedule_fit_pattern"
    SESSION_DURATION_PREFERENCE = "session_duration_preference"
    OPTIONAL_VOLUME_TOLERANCE = "optional_volume_tolerance"
    OPTIONAL_VOLUME_INTOLERANCE = "optional_volume_intolerance"
    SPLIT_PREFERENCE_CONFIRMED = "split_preference_confirmed"
    REQUIRES_EXTRA_EXPLANATION = "requires_extra_explanation"
    PREFERS_MINIMAL_CHANGES = "prefers_minimal_changes"
    PREFERS_EXERCISE_VARIETY = "prefers_exercise_variety"


class MemoryScope(str, Enum):
    CLIENT = "client"
    CLIENT_COACH_RELATIONSHIP = "client_coach_relationship"


class MemoryProposalStatus(str, Enum):
    PROPOSED = "proposed"
    APPROVED = "approved"
    REJECTED = "rejected"
    SUPERSEDED = "superseded"
    EXPIRED = "expired"


class MemoryConfidence(str, Enum):
    LOW = "low"
    MEDIUM = "medium"
    HIGH = "high"


class MemoryPolarity(str, Enum):
    POSITIVE = "positive"
    NEGATIVE = "negative"
    CAUTION = "caution"
    NEUTRAL = "neutral"


class MemoryEvidenceType(str, Enum):
    COMPLETED_EXERCISE = "completed_exercise"
    EXPLICIT_EXERCISE_FEEDBACK = "explicit_exercise_feedback"
    REPLACEMENT_REQUEST = "replacement_request"
    SUCCESSFUL_SUBSTITUTION = "successful_substitution"
    STRUCTURED_PAIN_REPORT = "structured_pain_report"
    APPROVED_WEEK_ADAPTATION = "approved_week_adaptation"
    COMPLETED_WEEK_ADHERENCE = "completed_week_adherence"
    STRUCTURED_SCHEDULE_FEEDBACK = "structured_schedule_feedback"
    COACH_EXPLICIT_INSTRUCTION = "coach_explicit_instruction"


class MemoryEventType(str, Enum):
    MEMORY_PROPOSED = "memory_proposed"
    MEMORY_APPROVED = "memory_approved"
    MEMORY_REJECTED = "memory_rejected"
    MEMORY_SUPERSEDED = "memory_superseded"
    MEMORY_EXPIRED = "memory_expired"
    MEMORY_EVIDENCE_ADDED = "memory_evidence_added"
    MEMORY_CONFLICT_DETECTED = "memory_conflict_detected"
    MEMORY_APPLIED_TO_CONTEXT = "memory_applied_to_context"
    MEMORY_IGNORED_DUE_TO_CURRENT_INPUT = "memory_ignored_due_to_current_input"


class MemorySubjectType(str, Enum):
    EXERCISE = "exercise"
    MOVEMENT_FAMILY = "movement_family"
    SCHEDULE = "schedule"
    COACHING_STYLE = "coaching_style"
    SPLIT = "split"
    VOLUME = "volume"
    PAIN_REGION = "pain_region"


class MemoryOperation(str, Enum):
    GENERATE_PROPOSALS = "generate_proposals"
    APPROVE_MEMORY = "approve_memory"
    REJECT_MEMORY = "reject_memory"
    SUPERSEDE_MEMORY = "supersede_memory"
    EXPIRE_MEMORY = "expire_memory"


class MemoryConflictKind(str, Enum):
    LIKED_DISLIKED = "liked_disliked"
    KEEP_REPLACE = "keep_replace"
    PREFERENCE_PAIN = "preference_pain"
    SCHEDULE = "schedule"
    VOLUME_TOLERANCE = "volume_tolerance"
    SPLIT = "split"
    APPROVED_CONTRADICTION = "approved_contradiction"


def _require_evidence_key(value: object) -> str:
    token = str(value or "").strip()
    if not token or len(token) > 256:
        raise ValueError("evidence_key must be non-empty and bounded")
    return token


def _require_subject_key(value: object) -> str:
    token = str(value or "").strip()
    if not token or len(token) > 256:
        raise ValueError("subject_key must be non-empty and bounded")
    return token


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


def _require_memory_version(value: object) -> int:
    if isinstance(value, bool) or not isinstance(value, int):
        raise ValueError("expected_memory_version must be an integer")
    if value < 1:
        raise ValueError("expected_memory_version must be positive")
    return value


def _require_fingerprint(value: object, *, field_name: str) -> str:
    token = str(value or "").strip().lower()
    if not _FINGERPRINT_RE.fullmatch(token):
        raise ValueError(f"{field_name} must be 64 lowercase hex characters")
    return token


def _canonical_json(payload: Any) -> str:
    return json.dumps(payload, sort_keys=True, separators=(",", ":"), default=str)


class ProgramAgentV2MemoryError(Exception):
    code: str = "memory_error"
    retryable: bool = False

    def __init__(self, message: str, *, issues: tuple[str, ...] = ()) -> None:
        super().__init__(message)
        self.message = message
        self.issues = issues


class ProgramAgentV2MemoryNotFoundError(ProgramAgentV2MemoryError):
    code = "not_found"


class ProgramAgentV2MemoryAuthorizationError(ProgramAgentV2MemoryError):
    code = "authorization_error"


class ProgramAgentV2MemoryValidationError(ProgramAgentV2MemoryError):
    code = "validation_error"


class ProgramAgentV2MemoryConcurrencyError(ProgramAgentV2MemoryError):
    code = "concurrency_conflict"
    retryable = True


class ProgramAgentV2MemoryIdempotencyConflictError(ProgramAgentV2MemoryError):
    code = "idempotency_conflict"


class ProgramAgentV2MemoryEvidenceMismatchError(ProgramAgentV2MemoryError):
    code = "evidence_mismatch"


class ProgramAgentV2MemoryConflictError(ProgramAgentV2MemoryError):
    code = "memory_conflict"


class ProgramAgentV2MemoryFeatureDisabledError(ProgramAgentV2MemoryError):
    code = "feature_disabled"


class MemoryEvidenceReference(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    evidence_type: MemoryEvidenceType
    program_id: str
    week_revision_id: str
    compiled_results_fingerprint: str | None = None
    workout_id: str | None = None
    slot_id: str | None = None
    exercise_id: str | None = None
    evidence_key: str
    evidence_fingerprint: str
    occurred_at: datetime

    @field_validator("program_id", "week_revision_id", mode="before")
    @classmethod
    def _ids(cls, v: object, info) -> str:
        return _require_id(v, field_name=str(info.field_name))

    @field_validator("evidence_key", mode="before")
    @classmethod
    def _evidence_key(cls, v: object) -> str:
        return _require_evidence_key(v)

    @field_validator("compiled_results_fingerprint", "evidence_fingerprint", mode="before")
    @classmethod
    def _fps(cls, v: object, info) -> str | None:
        if info.field_name == "compiled_results_fingerprint" and v is None:
            return None
        return _require_fingerprint(v, field_name=str(info.field_name))


class MemoryEvidenceObservation(BaseModel):
    """Internal extracted observation before proposal promotion."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    evidence_type: MemoryEvidenceType
    program_id: str
    week_revision_id: str
    week_number: int = Field(ge=1)
    compiled_results_fingerprint: str | None = None
    workout_id: str | None = None
    slot_id: str | None = None
    exercise_id: str | None = None
    movement_family: str | None = None
    pain_region: str | None = None
    pain_trigger: str | None = None
    schedule_fit: int | None = None
    evidence_key: str
    evidence_json: dict[str, Any]
    occurred_at: datetime
    coach_confirmed: bool = False

    @field_validator("program_id", "week_revision_id", mode="before")
    @classmethod
    def _ids(cls, v: object, info) -> str:
        return _require_id(v, field_name=str(info.field_name))

    @field_validator("evidence_key", mode="before")
    @classmethod
    def _evidence_key(cls, v: object) -> str:
        return _require_evidence_key(v)


def fingerprint_memory_evidence(observation: MemoryEvidenceObservation) -> str:
    payload = {
        "evidence_type": observation.evidence_type.value,
        "program_id": observation.program_id,
        "week_revision_id": observation.week_revision_id,
        "week_number": observation.week_number,
        "compiled_results_fingerprint": observation.compiled_results_fingerprint,
        "workout_id": observation.workout_id,
        "slot_id": observation.slot_id,
        "exercise_id": observation.exercise_id,
        "movement_family": observation.movement_family,
        "pain_region": observation.pain_region,
        "pain_trigger": observation.pain_trigger,
        "schedule_fit": observation.schedule_fit,
        "evidence_key": observation.evidence_key,
        "evidence_json": observation.evidence_json,
        "occurred_at": observation.occurred_at.isoformat(),
        "coach_confirmed": observation.coach_confirmed,
    }
    return hashlib.sha256(_canonical_json(payload).encode("utf-8")).hexdigest()


def observation_to_reference(observation: MemoryEvidenceObservation) -> MemoryEvidenceReference:
    return MemoryEvidenceReference(
        evidence_type=observation.evidence_type,
        program_id=observation.program_id,
        week_revision_id=observation.week_revision_id,
        compiled_results_fingerprint=observation.compiled_results_fingerprint,
        workout_id=observation.workout_id,
        slot_id=observation.slot_id,
        exercise_id=observation.exercise_id,
        evidence_key=observation.evidence_key,
        evidence_fingerprint=fingerprint_memory_evidence(observation),
        occurred_at=observation.occurred_at,
    )


class MemoryProposal(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    schema_version: Literal["program_agent_v2_memory_proposal_v1"] = MEMORY_PROPOSAL_SCHEMA_VERSION
    proposal_id: str
    client_id: str
    coach_id: str | None = None
    coaching_relationship_id: str | None = None
    memory_type: MemoryType
    scope: MemoryScope
    subject_type: MemorySubjectType
    subject_key: str
    polarity: MemoryPolarity
    confidence: MemoryConfidence
    canonical_value: dict[str, Any]
    summary: str
    evidence: tuple[MemoryEvidenceReference, ...]
    proposal_fingerprint: str
    requires_coach_review: Literal[True] = True
    proposed_at: datetime
    needs_review: bool = False
    conflict_kinds: tuple[MemoryConflictKind, ...] = ()

    @field_validator("proposal_id", "client_id", mode="before")
    @classmethod
    def _ids(cls, v: object, info) -> str:
        return _require_id(v, field_name=str(info.field_name))

    @field_validator("subject_key", mode="before")
    @classmethod
    def _subject(cls, v: object) -> str:
        return _require_subject_key(v)

    @field_validator("proposal_fingerprint", mode="before")
    @classmethod
    def _fp(cls, v: object) -> str:
        return _require_fingerprint(v, field_name="proposal_fingerprint")

    @field_validator("summary", mode="before")
    @classmethod
    def _summary(cls, v: object) -> str:
        token = str(v or "").strip()
        if not token or len(token) > _SUMMARY_MAX:
            raise ValueError("summary must be non-empty and bounded")
        return token

    @model_validator(mode="after")
    def _evidence_nonempty(self) -> MemoryProposal:
        if not self.evidence:
            raise ValueError("proposal evidence must be non-empty")
        keys = [e.evidence_key for e in self.evidence]
        if len(keys) != len(set(keys)):
            raise ValueError("proposal evidence keys must be unique")
        return self


def fingerprint_memory_proposal(proposal: MemoryProposal) -> str:
    payload = {
        "schema_version": proposal.schema_version,
        "proposal_id": proposal.proposal_id,
        "client_id": proposal.client_id,
        "coach_id": proposal.coach_id,
        "coaching_relationship_id": proposal.coaching_relationship_id,
        "memory_type": proposal.memory_type.value,
        "scope": proposal.scope.value,
        "subject_type": proposal.subject_type.value,
        "subject_key": proposal.subject_key,
        "polarity": proposal.polarity.value,
        "confidence": proposal.confidence.value,
        "canonical_value": proposal.canonical_value,
        "summary": proposal.summary,
        "evidence": [
            {
                "evidence_type": e.evidence_type.value,
                "program_id": e.program_id,
                "week_revision_id": e.week_revision_id,
                "compiled_results_fingerprint": e.compiled_results_fingerprint,
                "workout_id": e.workout_id,
                "slot_id": e.slot_id,
                "exercise_id": e.exercise_id,
                "evidence_key": e.evidence_key,
                "evidence_fingerprint": e.evidence_fingerprint,
                "occurred_at": e.occurred_at.isoformat(),
            }
            for e in proposal.evidence
        ],
        "requires_coach_review": proposal.requires_coach_review,
        "proposed_at": proposal.proposed_at.isoformat(),
        "needs_review": proposal.needs_review,
        "conflict_kinds": [k.value for k in proposal.conflict_kinds],
    }
    return hashlib.sha256(_canonical_json(payload).encode("utf-8")).hexdigest()


class MemoryItem(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    schema_version: Literal["program_agent_v2_memory_item_v1"] = MEMORY_ITEM_SCHEMA_VERSION
    memory_id: str
    client_id: str
    coach_id: str | None = None
    coaching_relationship_id: str | None = None
    memory_type: MemoryType
    scope: MemoryScope
    subject_type: MemorySubjectType
    subject_key: str
    polarity: MemoryPolarity
    confidence: MemoryConfidence
    status: MemoryProposalStatus
    canonical_value: dict[str, Any]
    summary: str
    memory_version: int = Field(ge=1)
    is_current: bool
    evidence: tuple[MemoryEvidenceReference, ...] = ()
    proposal_fingerprint: str | None = None
    approved_by: str | None = None
    approved_at: datetime | None = None
    rejected_by: str | None = None
    rejected_at: datetime | None = None
    rejection_reason: str | None = None
    superseded_by: str | None = None
    superseded_at: datetime | None = None
    expires_at: datetime | None = None
    created_at: datetime
    updated_at: datetime

    @field_validator("memory_id", "client_id", mode="before")
    @classmethod
    def _ids(cls, v: object, info) -> str:
        return _require_id(v, field_name=str(info.field_name))

    @field_validator("subject_key", mode="before")
    @classmethod
    def _subject(cls, v: object) -> str:
        return _require_subject_key(v)

    @field_validator("proposal_fingerprint", mode="before")
    @classmethod
    def _fp(cls, v: object) -> str | None:
        if v is None:
            return None
        return _require_fingerprint(v, field_name="proposal_fingerprint")

    @model_validator(mode="after")
    def _status_fields(self) -> MemoryItem:
        if self.status == MemoryProposalStatus.APPROVED:
            if not self.approved_by or not self.approved_at:
                raise ValueError("approved memory requires approved_by and approved_at")
        if self.status == MemoryProposalStatus.REJECTED:
            if not self.rejected_by or not self.rejected_at or not self.rejection_reason:
                raise ValueError("rejected memory requires rejected_by, rejected_at, reason")
        if self.status == MemoryProposalStatus.SUPERSEDED:
            if not self.superseded_by or not self.superseded_at:
                raise ValueError("superseded memory requires superseded_by and superseded_at")
            if self.is_current:
                raise ValueError("superseded memory cannot be current")
        if self.status == MemoryProposalStatus.EXPIRED and self.is_current:
            raise ValueError("expired memory cannot be current")
        if self.status in {MemoryProposalStatus.REJECTED, MemoryProposalStatus.SUPERSEDED, MemoryProposalStatus.EXPIRED}:
            if self.is_current:
                raise ValueError(f"{self.status.value} memory cannot be current")
        return self


class MemoryConflict(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    kind: MemoryConflictKind
    subject_type: MemorySubjectType
    subject_key: str
    proposal_ids: tuple[str, ...]
    approved_memory_ids: tuple[str, ...] = ()
    message: str
    needs_review: Literal[True] = True


class MemoryProposalBundle(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    schema_version: Literal["program_agent_v2_memory_proposal_bundle_v1"] = MEMORY_BUNDLE_SCHEMA_VERSION
    client_id: str
    through_week_number: int = Field(ge=1)
    source_week_revision_ids: tuple[str, ...]
    proposals: tuple[MemoryProposal, ...]
    conflicts: tuple[MemoryConflict, ...]
    no_change_reasons: tuple[str, ...] = ()
    proposal_count: int = Field(ge=0)
    conflict_count: int = Field(ge=0)
    requires_coach_review: bool
    bundle_fingerprint: str

    @field_validator("client_id", mode="before")
    @classmethod
    def _client(cls, v: object) -> str:
        return _require_id(v, field_name="client_id")

    @field_validator("bundle_fingerprint", mode="before")
    @classmethod
    def _fp(cls, v: object) -> str:
        return _require_fingerprint(v, field_name="bundle_fingerprint")

    @model_validator(mode="after")
    def _counts(self) -> MemoryProposalBundle:
        if self.proposal_count != len(self.proposals):
            raise ValueError("proposal_count must match proposals length")
        if self.conflict_count != len(self.conflicts):
            raise ValueError("conflict_count must match conflicts length")
        if not self.proposals and not self.no_change_reasons:
            raise ValueError("empty proposals require no_change_reasons")
        return self


def fingerprint_memory_bundle(bundle: MemoryProposalBundle) -> str:
    payload = {
        "schema_version": bundle.schema_version,
        "client_id": bundle.client_id,
        "through_week_number": bundle.through_week_number,
        "source_week_revision_ids": list(bundle.source_week_revision_ids),
        "proposals": [fingerprint_memory_proposal(p) for p in bundle.proposals],
        "conflicts": [
            {
                "kind": c.kind.value,
                "subject_type": c.subject_type.value,
                "subject_key": c.subject_key,
                "proposal_ids": list(c.proposal_ids),
                "approved_memory_ids": list(c.approved_memory_ids),
                "message": c.message,
            }
            for c in bundle.conflicts
        ],
        "no_change_reasons": list(bundle.no_change_reasons),
        "requires_coach_review": bundle.requires_coach_review,
    }
    return hashlib.sha256(_canonical_json(payload).encode("utf-8")).hexdigest()


class GenerateMemoryProposalsCommand(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    client_id: str
    coaching_relationship_id: str
    through_week_revision_id: str
    expected_latest_completed_week_number: int = Field(ge=1)
    idempotency_key: str
    actor_id: str

    @field_validator("client_id", "coaching_relationship_id", "through_week_revision_id", "actor_id", mode="before")
    @classmethod
    def _ids(cls, v: object, info) -> str:
        return _require_id(v, field_name=str(info.field_name))

    @field_validator("idempotency_key", mode="before")
    @classmethod
    def _idem(cls, v: object) -> str:
        return _require_idempotency_key(v)


class ApproveMemoryCommand(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    memory_id: str
    expected_memory_version: int = Field(ge=1)
    acknowledgement_note: str | None = None
    expires_at: datetime | None = None
    idempotency_key: str
    actor_id: str

    @field_validator("memory_id", "actor_id", mode="before")
    @classmethod
    def _ids(cls, v: object, info) -> str:
        return _require_id(v, field_name=str(info.field_name))

    @field_validator("idempotency_key", mode="before")
    @classmethod
    def _idem(cls, v: object) -> str:
        return _require_idempotency_key(v)

    @field_validator("acknowledgement_note", mode="before")
    @classmethod
    def _note(cls, v: object) -> str | None:
        if v is None:
            return None
        token = str(v).strip()
        if not token or len(token) > _NOTE_MAX:
            raise ValueError("acknowledgement_note must be non-empty and bounded")
        return token


class RejectMemoryCommand(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    memory_id: str
    expected_memory_version: int = Field(ge=1)
    reason: str
    idempotency_key: str
    actor_id: str

    @field_validator("memory_id", "actor_id", mode="before")
    @classmethod
    def _ids(cls, v: object, info) -> str:
        return _require_id(v, field_name=str(info.field_name))

    @field_validator("idempotency_key", mode="before")
    @classmethod
    def _idem(cls, v: object) -> str:
        return _require_idempotency_key(v)

    @field_validator("reason", mode="before")
    @classmethod
    def _reason(cls, v: object) -> str:
        token = str(v or "").strip()
        if not token or len(token) > _REASON_MAX:
            raise ValueError("reason must be non-empty and bounded")
        return token


class SupersedeMemoryCommand(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    current_memory_id: str
    replacement_memory_id: str
    expected_current_version: int = Field(ge=1)
    idempotency_key: str
    actor_id: str

    @field_validator("current_memory_id", "replacement_memory_id", "actor_id", mode="before")
    @classmethod
    def _ids(cls, v: object, info) -> str:
        return _require_id(v, field_name=str(info.field_name))

    @field_validator("idempotency_key", mode="before")
    @classmethod
    def _idem(cls, v: object) -> str:
        return _require_idempotency_key(v)


class ExpireMemoryCommand(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    memory_id: str
    expected_memory_version: int = Field(ge=1)
    idempotency_key: str
    actor_id: str

    @field_validator("memory_id", "actor_id", mode="before")
    @classmethod
    def _ids(cls, v: object, info) -> str:
        return _require_id(v, field_name=str(info.field_name))

    @field_validator("idempotency_key", mode="before")
    @classmethod
    def _idem(cls, v: object) -> str:
        return _require_idempotency_key(v)


class RecordMemoryCoachInstructionCommand(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    client_id: str
    coaching_relationship_id: str
    coaching_style: Literal[
        "requires_extra_explanation",
        "prefers_minimal_changes",
        "prefers_exercise_variety",
    ]
    instruction_text: str
    idempotency_key: str
    actor_id: str

    @field_validator("client_id", "coaching_relationship_id", "actor_id", mode="before")
    @classmethod
    def _ids(cls, v: object, info) -> str:
        return _require_id(v, field_name=str(info.field_name))

    @field_validator("idempotency_key", mode="before")
    @classmethod
    def _idem(cls, v: object) -> str:
        return _require_idempotency_key(v)

    @field_validator("instruction_text", mode="before")
    @classmethod
    def _text(cls, v: object) -> str:
        token = str(v or "").strip()
        if not token or len(token) > _NOTE_MAX:
            raise ValueError("instruction_text must be non-empty and bounded")
        return token


class ResolveMemoryConflictCommand(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    memory_id: str
    expected_memory_version: int = Field(ge=1)
    resolution: Literal["approve", "reject", "supersede"]
    replacement_memory_id: str | None = None
    idempotency_key: str
    actor_id: str

    @field_validator("memory_id", "actor_id", mode="before")
    @classmethod
    def _ids(cls, v: object, info) -> str:
        return _require_id(v, field_name=str(info.field_name))

    @field_validator("replacement_memory_id", mode="before")
    @classmethod
    def _replacement(cls, v: object) -> str | None:
        if v is None:
            return None
        return _require_id(v, field_name="replacement_memory_id")

    @field_validator("idempotency_key", mode="before")
    @classmethod
    def _idem(cls, v: object) -> str:
        return _require_idempotency_key(v)


class ClientSafeMemoryResponse(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    memory_id: str
    memory_type: MemoryType
    summary: str
    status: MemoryProposalStatus
    subject_display_name: str | None = None
    approved_at: datetime | None = None
    expires_at: datetime | None = None


def memory_item_to_client_safe(item: MemoryItem) -> ClientSafeMemoryResponse:
    display = item.subject_key
    if item.subject_type == MemorySubjectType.EXERCISE:
        display = item.canonical_value.get("exercise_name") or item.subject_key
    return ClientSafeMemoryResponse(
        memory_id=item.memory_id,
        memory_type=item.memory_type,
        summary=item.summary,
        status=item.status,
        subject_display_name=display,
        approved_at=item.approved_at,
        expires_at=item.expires_at,
    )


def format_contract_validation_issues(exc: ValidationError) -> tuple[str, ...]:
    return tuple(f"{'.'.join(str(p) for p in err['loc'])}: {err['msg']}" for err in exc.errors())


def memory_requires_acknowledgement(memory_type: MemoryType) -> bool:
    return memory_type.value in SAFETY_MEMORY_TYPES


__all__ = [
    "ApproveMemoryCommand",
    "ClientSafeMemoryResponse",
    "ExpireMemoryCommand",
    "GenerateMemoryProposalsCommand",
    "MemoryConfidence",
    "MemoryConflict",
    "MemoryConflictKind",
    "MemoryEvidenceObservation",
    "MemoryEvidenceReference",
    "MemoryEvidenceType",
    "MemoryEventType",
    "MemoryItem",
    "MemoryOperation",
    "MemoryPolarity",
    "MemoryProposal",
    "MemoryProposalBundle",
    "MemoryProposalStatus",
    "MemoryScope",
    "MemorySubjectType",
    "MemoryType",
    "ProgramAgentV2MemoryAuthorizationError",
    "ProgramAgentV2MemoryConcurrencyError",
    "ProgramAgentV2MemoryConflictError",
    "ProgramAgentV2MemoryError",
    "ProgramAgentV2MemoryEvidenceMismatchError",
    "ProgramAgentV2MemoryFeatureDisabledError",
    "ProgramAgentV2MemoryIdempotencyConflictError",
    "ProgramAgentV2MemoryNotFoundError",
    "ProgramAgentV2MemoryValidationError",
    "RecordMemoryCoachInstructionCommand",
    "RejectMemoryCommand",
    "ResolveMemoryConflictCommand",
    "SupersedeMemoryCommand",
    "fingerprint_memory_bundle",
    "fingerprint_memory_evidence",
    "fingerprint_memory_proposal",
    "format_contract_validation_issues",
    "memory_item_to_client_safe",
    "memory_requires_acknowledgement",
    "observation_to_reference",
]
