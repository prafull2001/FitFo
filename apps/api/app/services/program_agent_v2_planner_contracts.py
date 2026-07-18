"""Program Agent V2 Step 6 — planner decision output contracts.

Strict model-facing planning decisions only. Does not assemble WeekOnePlanProposal,
select catalog exercises outside Step 5 candidates, or persist programs.
"""

from __future__ import annotations

import re
from enum import Enum
from typing import Annotated, Any, Literal, Union

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    TypeAdapter,
    ValidationError,
    field_validator,
    model_validator,
)

from app.services.program_agent_v2_contracts import WeekdaySlug
from app.services.program_agent_v2_taxonomy import ProgramRoleId, SplitId

SCHEMA_VERSION = "program_agent_v2_plan_decision_v1"
MODE = "initial_week"

_SNAKE = re.compile(r"^[a-z][a-z0-9_]*$")
_CATALOG_ID = re.compile(r"^[a-z][a-z0-9_]*$")

MODEL_MUST_RETURN_PLANNED_ISSUE = (
    'model must return status="planned"; deterministic code owns blocking'
)


class PlannerSlotAction(str, Enum):
    INCLUDE = "include"
    OMIT = "omit"


def _require_snake(value: object, *, field_name: str) -> str:
    if not isinstance(value, str):
        raise ValueError(f"{field_name} must be a string")
    token = value.strip()
    if not token or not _SNAKE.fullmatch(token):
        raise ValueError(f"{field_name} must be non-empty snake_case")
    return token


def _require_nonempty_str(value: object, *, field_name: str) -> str:
    if not isinstance(value, str):
        raise ValueError(f"{field_name} must be a string")
    text = value.strip()
    if not text:
        raise ValueError(f"{field_name} must be non-empty")
    return text


def _require_string_list(value: object, *, field_name: str) -> list[str]:
    if value is None:
        return []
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
    return out


class PlannerSlotDecision(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    slot_id: str
    action: PlannerSlotAction
    selected_role_id: ProgramRoleId | None = None
    selected_exercise_id: str | None = None
    selection_reason: str = Field(min_length=1)

    @field_validator("slot_id")
    @classmethod
    def _slot_id(cls, v: object) -> str:
        return _require_snake(v, field_name="slot_id")

    @field_validator("selection_reason")
    @classmethod
    def _reason(cls, v: object) -> str:
        return _require_nonempty_str(v, field_name="selection_reason")

    @field_validator("selected_exercise_id")
    @classmethod
    def _exercise_id(cls, v: object) -> str | None:
        if v is None:
            return None
        if not isinstance(v, str):
            raise ValueError("selected_exercise_id must be a string or null")
        token = v.strip()
        if not token or not _CATALOG_ID.fullmatch(token):
            raise ValueError("selected_exercise_id must be a catalog-style id")
        return token

    @model_validator(mode="after")
    def _action_rules(self) -> PlannerSlotDecision:
        if self.action == PlannerSlotAction.INCLUDE:
            if self.selected_role_id is None:
                raise ValueError("include requires selected_role_id")
            if self.selected_exercise_id is None:
                raise ValueError("include requires selected_exercise_id")
        else:
            if self.selected_role_id is not None:
                raise ValueError("omit forbids selected_role_id")
            if self.selected_exercise_id is not None:
                raise ValueError("omit forbids selected_exercise_id")
        return self


class PlannerWorkoutDecision(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    workout_id: str
    day_index: int = Field(ge=1, le=7)
    preferred_weekday: WeekdaySlug
    slots: tuple[PlannerSlotDecision, ...] = Field(min_length=1)

    @field_validator("workout_id")
    @classmethod
    def _workout_id(cls, v: object) -> str:
        return _require_snake(v, field_name="workout_id")

    @model_validator(mode="after")
    def _slot_structure(self) -> PlannerWorkoutDecision:
        slot_ids = [s.slot_id for s in self.slots]
        if len(slot_ids) != len(set(slot_ids)):
            raise ValueError("slot_id values must be unique inside a workout")
        return self


class InitialWeekPlanningDecision(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    schema_version: Literal["program_agent_v2_plan_decision_v1"] = SCHEMA_VERSION
    mode: Literal["initial_week"] = MODE
    status: Literal["planned"] = "planned"
    split_id: SplitId
    program_name: str = Field(min_length=1)
    planning_summary: str = Field(min_length=1)
    workouts: tuple[PlannerWorkoutDecision, ...] = Field(min_length=1)
    assumptions: tuple[str, ...] = ()
    warnings: tuple[str, ...] = ()

    @field_validator("program_name", "planning_summary")
    @classmethod
    def _text(cls, v: object, info) -> str:
        return _require_nonempty_str(v, field_name=info.field_name)

    @field_validator("assumptions", "warnings", mode="before")
    @classmethod
    def _lists(cls, v: object, info) -> tuple[str, ...]:
        return tuple(_require_string_list(v, field_name=info.field_name))

    @model_validator(mode="after")
    def _workout_structure(self) -> InitialWeekPlanningDecision:
        workout_ids = [w.workout_id for w in self.workouts]
        days = [w.day_index for w in self.workouts]
        if len(workout_ids) != len(set(workout_ids)):
            raise ValueError("workout_id values must be unique")
        if len(days) != len(set(days)):
            raise ValueError("day_index values must be unique")
        return self


class InitialWeekPlanningBlocked(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    schema_version: Literal["program_agent_v2_plan_decision_v1"] = SCHEMA_VERSION
    mode: Literal["initial_week"] = MODE
    status: Literal["blocked"] = "blocked"
    block_reasons: tuple[str, ...] = Field(min_length=1)
    missing_fields: tuple[str, ...] = ()
    conflicts: tuple[str, ...] = ()

    @field_validator("block_reasons", "missing_fields", "conflicts", mode="before")
    @classmethod
    def _lists(cls, v: object, info) -> tuple[str, ...]:
        items = _require_string_list(v, field_name=info.field_name)
        if info.field_name == "block_reasons" and not items:
            raise ValueError("block_reasons must be non-empty")
        return tuple(items)


ProgramAgentV2PlanningOutput = Annotated[
    Union[InitialWeekPlanningDecision, InitialWeekPlanningBlocked],
    Field(discriminator="status"),
]

_OUTPUT_ADAPTER: TypeAdapter[ProgramAgentV2PlanningOutput] = TypeAdapter(
    ProgramAgentV2PlanningOutput
)
_DECISION_ADAPTER: TypeAdapter[InitialWeekPlanningDecision] = TypeAdapter(
    InitialWeekPlanningDecision
)


def parse_program_agent_v2_planning_output(
    payload: Any,
) -> InitialWeekPlanningDecision | InitialWeekPlanningBlocked:
    return _OUTPUT_ADAPTER.validate_python(payload)


def program_agent_v2_planning_output_json_schema() -> dict[str, Any]:
    return _OUTPUT_ADAPTER.json_schema()


def parse_initial_week_planning_decision(payload: Any) -> InitialWeekPlanningDecision:
    """Parse model-facing planned output only (status must be planned)."""
    return _DECISION_ADAPTER.validate_python(payload)


def initial_week_planning_decision_json_schema() -> dict[str, Any]:
    """JSON schema for the model-facing InitialWeekPlanningDecision only."""
    return _DECISION_ADAPTER.json_schema()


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
