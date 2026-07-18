"""Program Agent V2 Step 9 — safe preview request/response contracts.

Frozen, extra=forbid models for the admin-only end-to-end preview.
Does not persist programs or accept activation/save flags.

Blocked-stage convention
------------------------
- Context intake blockers → ``blocked_stage=context``; ``planning_decision=None``
  (do not fabricate a planning blocked artifact). Context stage may be
  ``succeeded`` (compiled) while planning is ``blocked`` at the gate, or the
  context stage itself is marked ``blocked``; ``blocked_stage`` is authoritative.
- Required candidate coverage blockers → ``blocked_stage=candidates``;
  ``planning_decision=None``; planning stage ``not_run``.
- Deterministic Step 6 planner blockers → ``blocked_stage=planning``;
  ``planning_decision=InitialWeekPlanningBlocked`` when diagnostics are enabled.
"""

from __future__ import annotations

import copy
import json
import re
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
from app.services.program_agent_v2_planner_contracts import (
    InitialWeekPlanningBlocked,
    InitialWeekPlanningDecision,
)
from app.services.program_agent_v2_quality_contracts import (
    QualityReviewStatus,
    ReviewedInitialWeek,
)
from app.services.program_agent_v2_schedule import InitialWeekSchedule
from app.services.program_agent_v2_split_selection import SplitSelection

PREVIEW_REQUEST_SCHEMA_VERSION = "program_agent_v2_preview_request_v1"
PREVIEW_RESPONSE_SCHEMA_VERSION = "program_agent_v2_preview_response_v1"

# Conservative serialized request ceiling (bytes of compact JSON).
MAX_PREVIEW_REQUEST_BYTES = 256_000
# Representative six-day preview ceiling for serialized safe responses.
MAX_PREVIEW_RESPONSE_BYTES = 750_000

CANONICAL_PREVIEW_STAGE_ORDER: tuple[str, ...] = (
    "context",
    "split",
    "schedule",
    "candidates",
    "planning",
    "assembly",
    "quality",
)

_REDACT_EMAIL = re.compile(
    r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b"
)
_REDACT_PHONE = re.compile(
    r"(?<!\w)(?:\+?\d[\d\-.\s()]{7,}\d)"
)
_REDACT_BEARER = re.compile(
    r"(?i)\b(?:bearer\s+[A-Za-z0-9._\-+/=]+|authorization\s*:\s*\S+)"
)
_REDACT_SK_TOKEN = re.compile(r"\bsk-[A-Za-z0-9]{10,}\b")
_REDACT_PAYMENT_ID = re.compile(
    r"\b(?:cus|sub|pi|pm|price|prod|ch|in)_[A-Za-z0-9]{8,}\b"
)
_REDACT_PRIVATE_URL = re.compile(
    r"https?://[^\s\"']*(?:photo|private|storage|cdn)[^\s\"']*",
    re.IGNORECASE,
)


class PreviewStage(str, Enum):
    CONTEXT = "context"
    SPLIT = "split"
    SCHEDULE = "schedule"
    CANDIDATES = "candidates"
    PLANNING = "planning"
    ASSEMBLY = "assembly"
    QUALITY = "quality"


class PreviewStageStatus(str, Enum):
    NOT_RUN = "not_run"
    SUCCEEDED = "succeeded"
    BLOCKED = "blocked"
    FAILED = "failed"


class PreviewResultStatus(str, Enum):
    READY = "ready"
    NEEDS_REVIEW = "needs_review"
    REJECTED = "rejected"
    BLOCKED = "blocked"
    ERROR = "error"


class PreviewErrorType(str, Enum):
    CONTEXT_ERROR = "context_error"
    SPLIT_ERROR = "split_error"
    SCHEDULE_ERROR = "schedule_error"
    CANDIDATE_ERROR = "candidate_error"
    PLANNER_VALIDATION_ERROR = "planner_validation_error"
    PLANNER_TRANSPORT_ERROR = "planner_transport_error"
    ASSEMBLY_INPUT_ERROR = "assembly_input_error"
    ASSEMBLY_CANDIDATE_ERROR = "assembly_candidate_error"
    ASSEMBLY_CONTRACT_ERROR = "assembly_contract_error"
    QUALITY_ERROR = "quality_error"
    MODEL_UNAVAILABLE = "model_unavailable"
    FEATURE_DISABLED = "feature_disabled"
    INTERNAL_ERROR = "internal_error"
    RESPONSE_TOO_LARGE = "response_too_large"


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


def _assert_json_safe(value: object, *, path: str = "snapshot") -> None:
    """Reject values that cannot be represented as strict JSON."""
    if value is None or isinstance(value, (bool, int, float, str)):
        if isinstance(value, float) and (
            value != value or value in (float("inf"), float("-inf"))
        ):
            raise ValueError(f"{path} contains a non-JSON float")
        return
    if isinstance(value, list):
        for i, item in enumerate(value):
            _assert_json_safe(item, path=f"{path}[{i}]")
        return
    if isinstance(value, dict):
        for key, item in value.items():
            if not isinstance(key, str):
                raise ValueError(f"{path} keys must be strings")
            _assert_json_safe(item, path=f"{path}.{key}")
        return
    raise ValueError(f"{path} contains a non-JSON value of type {type(value).__name__}")


def sanitize_preview_text(value: str) -> str:
    """Deterministically redact sensitive patterns from externally generated text."""
    text = value
    text = _REDACT_EMAIL.sub("[redacted-email]", text)
    text = _REDACT_BEARER.sub("[redacted-auth]", text)
    text = _REDACT_SK_TOKEN.sub("[redacted-token]", text)
    text = _REDACT_PAYMENT_ID.sub("[redacted-id]", text)
    text = _REDACT_PRIVATE_URL.sub("[redacted-url]", text)
    text = _REDACT_PHONE.sub("[redacted-phone]", text)
    return text


def sanitize_text_tuple(values: tuple[str, ...] | list[str] | None) -> tuple[str, ...]:
    if not values:
        return ()
    return tuple(sanitize_preview_text(v) for v in values if isinstance(v, str) and v.strip())


class ProgramAgentV2PreviewRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    schema_version: Literal["program_agent_v2_preview_request_v1"] = (
        PREVIEW_REQUEST_SCHEMA_VERSION
    )
    snapshot: dict[str, Any]
    limit_per_role: int = 5
    include_diagnostics: bool = True

    @field_validator("snapshot", mode="before")
    @classmethod
    def _snapshot(cls, v: object) -> dict[str, Any]:
        if not isinstance(v, dict):
            raise ValueError("snapshot must be a mapping")
        if not v:
            raise ValueError("snapshot must not be empty")
        _assert_json_safe(v)
        # Deep-copy so nested caller mutations never affect the stored request.
        return copy.deepcopy(v)

    @field_validator("limit_per_role", mode="before")
    @classmethod
    def _limit(cls, v: object) -> int:
        if isinstance(v, bool) or not isinstance(v, int):
            raise ValueError("limit_per_role must be a strict integer from 3 through 6")
        if v < 3 or v > 6:
            raise ValueError("limit_per_role must be a strict integer from 3 through 6")
        return v

    @field_validator("include_diagnostics", mode="before")
    @classmethod
    def _diag(cls, v: object) -> bool:
        if not isinstance(v, bool):
            raise ValueError("include_diagnostics must be a strict bool")
        return v

    @model_validator(mode="after")
    def _size_and_forbidden(self) -> ProgramAgentV2PreviewRequest:
        forbidden = {
            "client_id",
            "coaching_program_id",
            "activate",
            "activation",
            "save",
            "publish",
            "approve",
            "approval",
            "calendar_sync",
            "sync_calendar",
        }
        for key in forbidden:
            if key in self.snapshot:
                raise ValueError(f"snapshot must not include {key}")
        # Strict JSON encode — never coerce with default=str.
        encoded = json.dumps(self.model_dump(mode="json"), separators=(",", ":"))
        if len(encoded.encode("utf-8")) > MAX_PREVIEW_REQUEST_BYTES:
            raise ValueError("preview request exceeds size limit")
        return self


class PreviewStageResult(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    stage: PreviewStage
    status: PreviewStageStatus
    summary: str = Field(min_length=1)
    issues: tuple[str, ...] = ()
    duration_ms: int | None = None

    @field_validator("summary")
    @classmethod
    def _summary(cls, v: object) -> str:
        return sanitize_preview_text(_require_nonempty_str(v, field_name="summary"))

    @field_validator("issues", mode="before")
    @classmethod
    def _issues(cls, v: object) -> tuple[str, ...]:
        return sanitize_text_tuple(_require_string_tuple(v, field_name="issues"))

    @field_validator("duration_ms", mode="before")
    @classmethod
    def _duration(cls, v: object) -> int | None:
        if v is None:
            return None
        if isinstance(v, bool) or not isinstance(v, int):
            raise ValueError("duration_ms must be a nonnegative integer or null")
        if v < 0:
            raise ValueError("duration_ms must be a nonnegative integer or null")
        return v


class PreviewContextSummary(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    primary_goal: str | None = None
    secondary_goal: str | None = None
    experience_level: str | None = None
    days_per_week: int | None = None
    available_weekdays: tuple[str, ...] = ()
    equipment: tuple[str, ...] = ()
    weak_points: tuple[str, ...] = ()
    body_focus_areas: tuple[str, ...] = ()
    active_pain_flags: tuple[str, ...] = ()
    missing_fields: tuple[str, ...] = ()
    conflicts: tuple[str, ...] = ()
    requires_coach_review: bool = False
    review_reasons: tuple[str, ...] = ()

    @field_validator(
        "available_weekdays",
        "equipment",
        "weak_points",
        "body_focus_areas",
        "active_pain_flags",
        "missing_fields",
        "conflicts",
        "review_reasons",
        mode="before",
    )
    @classmethod
    def _str_tuples(cls, v: object) -> tuple[str, ...]:
        return sanitize_text_tuple(_require_string_tuple(v, field_name="tuple field"))


class PreviewCandidateRoleSummary(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    role_id: str = Field(min_length=1)
    coverage_status: str = Field(min_length=1)
    returned_count: int = Field(ge=0)
    top_candidate_ids: tuple[str, ...] = ()
    requires_coach_review: bool = False

    @field_validator("top_candidate_ids", mode="before")
    @classmethod
    def _ids(cls, v: object) -> tuple[str, ...]:
        ids = _require_string_tuple(v, field_name="top_candidate_ids")
        return ids[:3]


class PreviewCandidateSlotSummary(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    workout_id: str = Field(min_length=1)
    slot_id: str = Field(min_length=1)
    required: bool
    allowed_role_ids: tuple[str, ...] = ()
    role_summaries: tuple[PreviewCandidateRoleSummary, ...] = ()

    @field_validator("allowed_role_ids", mode="before")
    @classmethod
    def _roles(cls, v: object) -> tuple[str, ...]:
        return _require_string_tuple(v, field_name="allowed_role_ids")


class PreviewCandidateSummary(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    status: str = Field(min_length=1)
    slot_summaries: tuple[PreviewCandidateSlotSummary, ...] = ()
    review_reasons: tuple[str, ...] = ()
    blocked_reasons: tuple[str, ...] = ()

    @field_validator("review_reasons", "blocked_reasons", mode="before")
    @classmethod
    def _reasons(cls, v: object) -> tuple[str, ...]:
        return sanitize_text_tuple(_require_string_tuple(v, field_name="reasons"))


class ProgramAgentV2PreviewError(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    type: PreviewErrorType
    stage: PreviewStage
    message: str = Field(min_length=1)
    issues: tuple[str, ...] = ()
    retryable: bool

    @field_validator("message")
    @classmethod
    def _message(cls, v: object) -> str:
        return sanitize_preview_text(_require_nonempty_str(v, field_name="message"))

    @field_validator("issues", mode="before")
    @classmethod
    def _issues(cls, v: object) -> tuple[str, ...]:
        return sanitize_text_tuple(_require_string_tuple(v, field_name="issues"))


class PreviewSideEffectSummary(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    database_writes: Literal[0] = 0
    calendar_writes: Literal[0] = 0
    notifications_sent: Literal[0] = 0
    payment_actions: Literal[0] = 0
    programs_created: Literal[0] = 0
    programs_activated: Literal[0] = 0


def _all_stages_succeeded(stages: tuple[PreviewStageResult, ...]) -> bool:
    return all(s.status == PreviewStageStatus.SUCCEEDED for s in stages)


def _exactly_one_failed(stages: tuple[PreviewStageResult, ...]) -> bool:
    return sum(1 for s in stages if s.status == PreviewStageStatus.FAILED) == 1


def _no_blocked(stages: tuple[PreviewStageResult, ...]) -> bool:
    return all(s.status != PreviewStageStatus.BLOCKED for s in stages)


class ProgramAgentV2PreviewResponse(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    schema_version: Literal["program_agent_v2_preview_response_v1"] = (
        PREVIEW_RESPONSE_SCHEMA_VERSION
    )
    status: PreviewResultStatus
    prompt_version: str | None = None
    stages: tuple[PreviewStageResult, ...]
    context_summary: PreviewContextSummary | None = None
    split_selection: SplitSelection | None = None
    schedule: InitialWeekSchedule | None = None
    candidate_summary: PreviewCandidateSummary | None = None
    planning_decision: (
        InitialWeekPlanningDecision | InitialWeekPlanningBlocked | None
    ) = None
    assembled_week: AssembledInitialWeek | None = None
    reviewed_week: ReviewedInitialWeek | None = None
    final_review_reasons: tuple[str, ...] = ()
    block_reasons: tuple[str, ...] = ()
    blocked_stage: PreviewStage | None = None
    error: ProgramAgentV2PreviewError | None = None
    side_effects: PreviewSideEffectSummary = Field(
        default_factory=PreviewSideEffectSummary
    )

    @field_validator("final_review_reasons", "block_reasons", mode="before")
    @classmethod
    def _reason_tuples(cls, v: object) -> tuple[str, ...]:
        return sanitize_text_tuple(_require_string_tuple(v, field_name="reasons"))

    @model_validator(mode="after")
    def _consistency(self) -> ProgramAgentV2PreviewResponse:
        if len(self.stages) != 7:
            raise ValueError("stages must contain exactly seven entries")
        got = tuple(s.stage.value for s in self.stages)
        if got != CANONICAL_PREVIEW_STAGE_ORDER:
            raise ValueError("stages must use the canonical order exactly once")
        if len(set(got)) != 7:
            raise ValueError("duplicate stage rejected")

        side = self.side_effects
        if any(
            getattr(side, name) != 0
            for name in (
                "database_writes",
                "calendar_writes",
                "notifications_sent",
                "payment_actions",
                "programs_created",
                "programs_activated",
            )
        ):
            raise ValueError("side_effect counts must all be zero")

        by_stage = {s.stage: s for s in self.stages}
        order = list(CANONICAL_PREVIEW_STAGE_ORDER)

        if self.status == PreviewResultStatus.READY:
            if not _all_stages_succeeded(self.stages):
                raise ValueError("ready requires all seven stages succeeded")
            if self.error is not None:
                raise ValueError("ready forbids error")
            if self.block_reasons or self.blocked_stage is not None:
                raise ValueError("ready forbids block reasons and blocked_stage")
            if self.final_review_reasons:
                raise ValueError("ready forbids final review reasons")
            if self.reviewed_week is None:
                raise ValueError("ready requires reviewed_week")
            if self.reviewed_week.status != QualityReviewStatus.PASS:
                raise ValueError("ready requires reviewed_week.status == pass")
            # When diagnostics are on, assembled_week must be present.
            # When off, planning_decision and intermediates must be null.
            if self.planning_decision is None and self.assembled_week is not None:
                # diagnostics-off path: planning null, assembled null
                pass
            if self.context_summary is None:
                # diagnostics disabled — assembled must also be null
                if self.assembled_week is not None:
                    raise ValueError(
                        "diagnostics-disabled ready forbids assembled_week"
                    )
                if self.planning_decision is not None:
                    raise ValueError(
                        "diagnostics-disabled ready forbids planning_decision"
                    )
            else:
                if self.assembled_week is None:
                    raise ValueError(
                        "diagnostics-enabled ready requires assembled_week"
                    )

        elif self.status == PreviewResultStatus.NEEDS_REVIEW:
            if not _all_stages_succeeded(self.stages):
                raise ValueError("needs_review requires all seven stages succeeded")
            if self.error is not None:
                raise ValueError("needs_review forbids error")
            if self.block_reasons or self.blocked_stage is not None:
                raise ValueError("needs_review forbids block reasons")
            if self.reviewed_week is None:
                raise ValueError("needs_review requires reviewed_week")
            if self.reviewed_week.status != QualityReviewStatus.NEEDS_REVIEW:
                raise ValueError(
                    "needs_review requires reviewed_week.status == needs_review"
                )
            if not self.final_review_reasons:
                raise ValueError("needs_review requires final_review_reasons")
            if self.context_summary is None and self.planning_decision is not None:
                raise ValueError(
                    "diagnostics-disabled needs_review forbids planning_decision"
                )

        elif self.status == PreviewResultStatus.REJECTED:
            if not _all_stages_succeeded(self.stages):
                raise ValueError("rejected requires all seven stages succeeded")
            if self.error is not None:
                raise ValueError("rejected forbids error")
            if self.block_reasons or self.blocked_stage is not None:
                raise ValueError("rejected forbids block reasons")
            if self.reviewed_week is None:
                raise ValueError("rejected requires reviewed_week")
            if self.reviewed_week.status != QualityReviewStatus.REJECTED:
                raise ValueError("rejected requires reviewed_week.status == rejected")
            if not self.final_review_reasons:
                raise ValueError("rejected requires final_review_reasons")
            if self.context_summary is None and self.planning_decision is not None:
                raise ValueError(
                    "diagnostics-disabled rejected forbids planning_decision"
                )

        elif self.status == PreviewResultStatus.BLOCKED:
            if self.error is not None:
                raise ValueError("blocked forbids error")
            if not self.block_reasons:
                raise ValueError("blocked requires block_reasons")
            if self.blocked_stage is None:
                raise ValueError("blocked requires blocked_stage")
            if self.assembled_week is not None or self.reviewed_week is not None:
                raise ValueError("blocked forbids assembled and reviewed artifacts")
            if by_stage[PreviewStage.ASSEMBLY].status != PreviewStageStatus.NOT_RUN:
                raise ValueError("blocked requires assembly stage not_run")
            if by_stage[PreviewStage.QUALITY].status != PreviewStageStatus.NOT_RUN:
                raise ValueError("blocked requires quality stage not_run")
            if self.final_review_reasons:
                raise ValueError("blocked forbids final_review_reasons")

            # Pre-planning blocks must not fabricate planning decisions.
            if self.blocked_stage in {
                PreviewStage.CONTEXT,
                PreviewStage.CANDIDATES,
            }:
                if self.planning_decision is not None:
                    raise ValueError(
                        "pre-planning blocked responses forbid planning_decision"
                    )
                if self.blocked_stage == PreviewStage.CANDIDATES:
                    if by_stage[PreviewStage.CANDIDATES].status != PreviewStageStatus.BLOCKED:
                        raise ValueError(
                            "candidates blocked requires candidates stage blocked"
                        )
                    if by_stage[PreviewStage.PLANNING].status != PreviewStageStatus.NOT_RUN:
                        raise ValueError(
                            "candidates blocked requires planning not_run"
                        )
            elif self.blocked_stage == PreviewStage.PLANNING:
                # planning_decision may be null (diagnostics disabled) or a
                # real InitialWeekPlanningBlocked (diagnostics enabled).
                if self.planning_decision is not None and not isinstance(
                    self.planning_decision, InitialWeekPlanningBlocked
                ):
                    raise ValueError(
                        "planning blocked requires InitialWeekPlanningBlocked "
                        "or null planning_decision"
                    )
                if by_stage[PreviewStage.PLANNING].status != PreviewStageStatus.BLOCKED:
                    raise ValueError("planning blocked requires planning stage blocked")
            else:
                raise ValueError(
                    "blocked_stage must be context, candidates, or planning"
                )

        elif self.status == PreviewResultStatus.ERROR:
            if self.error is None:
                raise ValueError("error requires an error payload")
            if not _exactly_one_failed(self.stages):
                raise ValueError("error requires exactly one failed stage")
            if not _no_blocked(self.stages):
                raise ValueError("error forbids blocked stages")
            if self.block_reasons or self.blocked_stage is not None:
                raise ValueError("error forbids block reasons")
            failed = by_stage[self.error.stage]
            if failed.status != PreviewStageStatus.FAILED:
                raise ValueError("error requires failed stage matching error.stage")
            idx = order.index(self.error.stage.value)
            for later in order[idx + 1 :]:
                if by_stage[PreviewStage(later)].status != PreviewStageStatus.NOT_RUN:
                    raise ValueError("later stages after failure must be not_run")
            # No artifacts from stages after the failed stage.
            if idx < order.index("assembly") and self.assembled_week is not None:
                raise ValueError("error forbids later-stage assembled artifact")
            if idx < order.index("quality") and self.reviewed_week is not None:
                raise ValueError("error forbids later-stage reviewed artifact")
            if idx < order.index("planning") and self.planning_decision is not None:
                raise ValueError("error forbids later-stage planning artifact")
            # Diagnostics-off: omit all intermediate artifacts.
            if self.context_summary is None:
                if any(
                    x is not None
                    for x in (
                        self.split_selection,
                        self.schedule,
                        self.candidate_summary,
                        self.planning_decision,
                        self.assembled_week,
                    )
                ):
                    raise ValueError(
                        "diagnostics-disabled error forbids intermediate artifacts"
                    )

        return self


def strip_duration_ms(response: ProgramAgentV2PreviewResponse) -> dict[str, Any]:
    """Serialize response without duration_ms for deterministic comparisons."""
    data = response.model_dump(mode="json")
    for stage in data.get("stages") or []:
        if isinstance(stage, dict):
            stage.pop("duration_ms", None)
    return data


def program_agent_v2_preview_response_to_dict(
    response: ProgramAgentV2PreviewResponse,
) -> dict[str, Any]:
    return response.model_dump(mode="json")


def response_json_bytes(response: ProgramAgentV2PreviewResponse) -> bytes:
    return json.dumps(
        program_agent_v2_preview_response_to_dict(response),
        separators=(",", ":"),
    ).encode("utf-8")


def reduce_preview_diagnostics_for_size(
    response: ProgramAgentV2PreviewResponse,
) -> ProgramAgentV2PreviewResponse:
    """Deterministically shrink diagnostic-only fields to fit the size ceiling.

    Never truncates status, reviewed_week, final proposal content, hard failures,
    final review reasons, block reasons, error, or stage statuses.
    """
    data = response.model_dump(mode="python")

    # Step 1: keep only the first top candidate id per role.
    cand = data.get("candidate_summary")
    if isinstance(cand, dict):
        slots = cand.get("slot_summaries") or []
        for slot in slots:
            if not isinstance(slot, dict):
                continue
            for role in slot.get("role_summaries") or []:
                if not isinstance(role, dict):
                    continue
                ids = role.get("top_candidate_ids") or []
                if isinstance(ids, (list, tuple)) and len(ids) > 1:
                    role["top_candidate_ids"] = list(ids[:1])
        reduced = ProgramAgentV2PreviewResponse.model_validate(data)
        if len(response_json_bytes(reduced)) <= MAX_PREVIEW_RESPONSE_BYTES:
            return reduced

        # Step 2: remove candidate slot diagnostics entirely.
        cand["slot_summaries"] = []
        data["candidate_summary"] = cand
        reduced = ProgramAgentV2PreviewResponse.model_validate(data)
        if len(response_json_bytes(reduced)) <= MAX_PREVIEW_RESPONSE_BYTES:
            return reduced

    # Step 3: drop other intermediate diagnostic wrappers.
    data["context_summary"] = None
    data["split_selection"] = None
    data["schedule"] = None
    data["candidate_summary"] = None
    # Keep planning_decision / assembled_week only when they are required finals.
    # For ready/needs_review/rejected with diagnostics they are diagnostic;
    # reviewed_week remains. Drop assembled + planning when still oversized.
    data["planning_decision"] = None
    data["assembled_week"] = None
    return ProgramAgentV2PreviewResponse.model_validate(data)


def enforce_preview_response_size(
    response: ProgramAgentV2PreviewResponse,
) -> ProgramAgentV2PreviewResponse:
    """Enforce MAX_PREVIEW_RESPONSE_BYTES; return typed error if required content overflows."""
    raw = response_json_bytes(response)
    if len(raw) <= MAX_PREVIEW_RESPONSE_BYTES:
        return response

    # Only reduce when diagnostics-bearing intermediates are present.
    has_diagnostics = any(
        x is not None
        for x in (
            response.context_summary,
            response.split_selection,
            response.schedule,
            response.candidate_summary,
            response.planning_decision,
            response.assembled_week,
        )
    )
    if has_diagnostics:
        reduced = reduce_preview_diagnostics_for_size(response)
        if len(response_json_bytes(reduced)) <= MAX_PREVIEW_RESPONSE_BYTES:
            return reduced
        response = reduced

    # Required final content still too large → typed safe error.
    stages = tuple(
        PreviewStageResult(
            stage=s.stage,
            status=(
                PreviewStageStatus.FAILED
                if s.stage == PreviewStage.QUALITY
                else (
                    PreviewStageStatus.SUCCEEDED
                    if s.status == PreviewStageStatus.SUCCEEDED
                    and s.stage
                    in {
                        PreviewStage.CONTEXT,
                        PreviewStage.SPLIT,
                        PreviewStage.SCHEDULE,
                        PreviewStage.CANDIDATES,
                        PreviewStage.PLANNING,
                        PreviewStage.ASSEMBLY,
                    }
                    else PreviewStageStatus.NOT_RUN
                )
            ),
            summary=(
                "response exceeded size ceiling"
                if s.stage == PreviewStage.QUALITY
                else s.summary
            ),
            issues=s.issues if s.stage != PreviewStage.QUALITY else (),
            duration_ms=None,
        )
        for s in response.stages
    )
    # Rebuild a minimal ERROR response without oversized artifacts.
    # Prefer marking quality failed if we had a reviewed week; else planning.
    fail_stage = PreviewStage.QUALITY
    rebuilt_stages: list[PreviewStageResult] = []
    seen_fail = False
    for stage in PreviewStage:
        if seen_fail:
            rebuilt_stages.append(
                PreviewStageResult(
                    stage=stage,
                    status=PreviewStageStatus.NOT_RUN,
                    summary=f"{stage.value} not run",
                )
            )
            continue
        if stage == fail_stage:
            rebuilt_stages.append(
                PreviewStageResult(
                    stage=stage,
                    status=PreviewStageStatus.FAILED,
                    summary="response exceeded size ceiling",
                )
            )
            seen_fail = True
            continue
        rebuilt_stages.append(
            PreviewStageResult(
                stage=stage,
                status=PreviewStageStatus.SUCCEEDED,
                summary=f"{stage.value} succeeded",
            )
        )
    return ProgramAgentV2PreviewResponse(
        status=PreviewResultStatus.ERROR,
        prompt_version=response.prompt_version,
        stages=tuple(rebuilt_stages),
        error=ProgramAgentV2PreviewError(
            type=PreviewErrorType.RESPONSE_TOO_LARGE,
            stage=fail_stage,
            message="preview response exceeded size ceiling after diagnostic reduction",
            issues=("response_too_large",),
            retryable=False,
        ),
        side_effects=PreviewSideEffectSummary(),
    )


__all__ = [
    "CANONICAL_PREVIEW_STAGE_ORDER",
    "MAX_PREVIEW_REQUEST_BYTES",
    "MAX_PREVIEW_RESPONSE_BYTES",
    "PREVIEW_REQUEST_SCHEMA_VERSION",
    "PREVIEW_RESPONSE_SCHEMA_VERSION",
    "PreviewCandidateRoleSummary",
    "PreviewCandidateSlotSummary",
    "PreviewCandidateSummary",
    "PreviewContextSummary",
    "PreviewErrorType",
    "PreviewResultStatus",
    "PreviewSideEffectSummary",
    "PreviewStage",
    "PreviewStageResult",
    "PreviewStageStatus",
    "ProgramAgentV2PreviewError",
    "ProgramAgentV2PreviewRequest",
    "ProgramAgentV2PreviewResponse",
    "enforce_preview_response_size",
    "program_agent_v2_preview_response_to_dict",
    "reduce_preview_diagnostics_for_size",
    "response_json_bytes",
    "sanitize_preview_text",
    "sanitize_text_tuple",
    "strip_duration_ms",
]
