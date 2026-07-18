"""Program Agent V2 Step 7 — assembled Week 1 output contracts.

Wraps the existing WeekOnePlanProposal with deterministic provenance and
upstream review aggregation. Does not select exercises or call models.
"""

from __future__ import annotations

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

from app.services.program_agent_v2_contracts import WeekOnePlanProposal, WeekdaySlug
from app.services.program_agent_v2_taxonomy import ProgramRoleId, SplitId

ASSEMBLY_SCHEMA_VERSION = "program_agent_v2_assembled_week_v1"
PROVENANCE_SCHEMA_VERSION = "program_agent_v2_assembly_provenance_v1"

_SNAKE_CASE = re.compile(r"^[a-z][a-z0-9_]*$")


class AssemblyStatus(str, Enum):
    ASSEMBLED = "assembled"


def _require_nonempty_str(value: object, *, field_name: str) -> str:
    if not isinstance(value, str):
        raise ValueError(f"{field_name} must be a string")
    text = value.strip()
    if not text:
        raise ValueError(f"{field_name} must be non-empty")
    return text


def _require_snake_case(value: object, *, field_name: str) -> str:
    text = _require_nonempty_str(value, field_name=field_name)
    if not _SNAKE_CASE.fullmatch(text):
        raise ValueError(f"{field_name} must be snake_case")
    return text


def _require_string_tuple(value: object, *, field_name: str) -> tuple[str, ...]:
    if value is None:
        return ()
    if not isinstance(value, (list, tuple)):
        raise ValueError(f"{field_name} must be a list of strings")
    out: list[str] = []
    seen: set[str] = set()
    for item in value:
        if not isinstance(item, str):
            raise ValueError(f"{field_name} must contain only strings")
        text = item.strip()
        if not text or text in seen:
            continue
        seen.add(text)
        out.append(text)
    return tuple(out)


class SelectedExerciseProvenance(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    workout_id: str
    day_index: int = Field(ge=1, le=7)
    preferred_weekday: WeekdaySlug
    slot_id: str
    slot_order: int = Field(ge=1)
    required: bool
    role_id: ProgramRoleId
    exercise_id: str
    resolved_exercise_name: str = Field(min_length=1)
    candidate_rank: int = Field(ge=1)
    candidate_score: int
    selection_reason: str = Field(min_length=1)

    @field_validator("workout_id", "slot_id", "exercise_id")
    @classmethod
    def _snake(cls, v: object, info) -> str:
        return _require_snake_case(v, field_name=info.field_name)

    @field_validator("resolved_exercise_name", "selection_reason")
    @classmethod
    def _text(cls, v: object, info) -> str:
        return _require_nonempty_str(v, field_name=info.field_name)


class AssemblyProvenance(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    schema_version: Literal["program_agent_v2_assembly_provenance_v1"] = (
        PROVENANCE_SCHEMA_VERSION
    )
    split_id: SplitId
    planner_prompt_version: str = Field(min_length=1)
    selected_exercises: tuple[SelectedExerciseProvenance, ...] = ()
    included_slot_ids: tuple[str, ...] = ()
    omitted_slot_ids: tuple[str, ...] = ()
    assumptions: tuple[str, ...] = ()
    planner_warnings: tuple[str, ...] = ()

    @field_validator("planner_prompt_version")
    @classmethod
    def _prompt(cls, v: object) -> str:
        return _require_nonempty_str(v, field_name="planner_prompt_version")

    @field_validator(
        "included_slot_ids",
        "omitted_slot_ids",
        "assumptions",
        "planner_warnings",
        mode="before",
    )
    @classmethod
    def _lists(cls, v: object, info) -> tuple[str, ...]:
        return _require_string_tuple(v, field_name=info.field_name)

    @model_validator(mode="after")
    def _consistency(self) -> AssemblyProvenance:
        pairs = [(e.workout_id, e.slot_id) for e in self.selected_exercises]
        if len(pairs) != len(set(pairs)):
            raise ValueError(
                "selected exercise provenance must not contain duplicate "
                "workout/slot pairs"
            )
        expected_included = tuple(
            f"{e.workout_id}/{e.slot_id}" for e in self.selected_exercises
        )
        if self.included_slot_ids != expected_included:
            raise ValueError(
                "included_slot_ids must exactly match selected exercise provenance"
            )
        overlap = set(self.included_slot_ids) & set(self.omitted_slot_ids)
        if overlap:
            raise ValueError(
                "omitted_slot_ids must not overlap included_slot_ids"
            )
        return self


class AssembledInitialWeek(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    schema_version: Literal["program_agent_v2_assembled_week_v1"] = (
        ASSEMBLY_SCHEMA_VERSION
    )
    status: Literal["assembled"] = AssemblyStatus.ASSEMBLED.value
    proposal: WeekOnePlanProposal
    provenance: AssemblyProvenance
    upstream_requires_coach_review: bool = False
    upstream_review_reasons: tuple[str, ...] = ()
    assembly_warnings: tuple[str, ...] = ()

    @field_validator("upstream_review_reasons", "assembly_warnings", mode="before")
    @classmethod
    def _lists(cls, v: object, info) -> tuple[str, ...]:
        return _require_string_tuple(v, field_name=info.field_name)

    @model_validator(mode="after")
    def _consistency(self) -> AssembledInitialWeek:
        if self.upstream_requires_coach_review and not self.upstream_review_reasons:
            raise ValueError(
                "upstream_requires_coach_review=true requires review reasons"
            )
        if not self.upstream_requires_coach_review and self.upstream_review_reasons:
            raise ValueError(
                "upstream_requires_coach_review=false forbids review reasons"
            )
        if self.provenance.split_id != self.proposal.split.split_id:
            raise ValueError("provenance split ID must equal proposal split ID")
        return self


def assembled_initial_week_to_dict(assembled: AssembledInitialWeek) -> dict[str, Any]:
    return assembled.model_dump(mode="json")
