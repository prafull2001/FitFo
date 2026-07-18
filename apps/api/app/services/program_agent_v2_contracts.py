"""Program Agent V2 Step 3 — strict Week 1 output contract.

Internal proposal schemas only. Does not call models, select exercises,
or touch coaching_programs persistence / live generation.
"""

from __future__ import annotations

import re
from enum import Enum
from typing import Annotated, Any, Literal, Mapping, Union

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    TypeAdapter,
    field_validator,
    model_validator,
)

from app.services.client_training_profile import dedupe_string_list
from app.services.program_agent_v2_taxonomy import (
    JacobRepRange,
    ProgramRoleId,
    SplitId,
    role_rep_range,
)

SCHEMA_VERSION = "program_agent_v2_week1_v1"
MODE = "initial_week"

_SNAKE_CASE = re.compile(r"^[a-z][a-z0-9_]*$")
_CATALOG_ID = re.compile(r"^[a-z][a-z0-9_]*$")


class WeekdaySlug(str, Enum):
    MON = "mon"
    TUE = "tue"
    WED = "wed"
    THU = "thu"
    FRI = "fri"
    SAT = "sat"
    SUN = "sun"


WEEKDAY_SLUGS_ORDERED: tuple[WeekdaySlug, ...] = (
    WeekdaySlug.MON,
    WeekdaySlug.TUE,
    WeekdaySlug.WED,
    WeekdaySlug.THU,
    WeekdaySlug.FRI,
    WeekdaySlug.SAT,
    WeekdaySlug.SUN,
)
WEEKDAY_SLUG_TO_INDEX: dict[WeekdaySlug, int] = {
    slug: idx for idx, slug in enumerate(WEEKDAY_SLUGS_ORDERED)
}
WEEKDAY_INDEX_TO_SLUG: dict[int, WeekdaySlug] = {
    idx: slug for slug, idx in WEEKDAY_SLUG_TO_INDEX.items()
}


def weekday_slug_for_index(index: int) -> WeekdaySlug | None:
    """Return the canonical weekday slug for a 0=mon … 6=sun index."""
    if not isinstance(index, int) or isinstance(index, bool):
        return None
    return WEEKDAY_INDEX_TO_SLUG.get(index)


def _require_snake_case(value: str, *, field_name: str) -> str:
    token = str(value or "").strip()
    if not token or not _SNAKE_CASE.fullmatch(token):
        raise ValueError(f"{field_name} must be a non-empty snake_case string")
    return token


def _normalize_body_area(raw: str) -> str:
    s = raw.strip().lower().replace("-", "_").replace(" ", "_")
    while "__" in s:
        s = s.replace("__", "_")
    return s.strip("_")


def _require_string_list(value: object, *, field_name: str) -> list[str]:
    """Trim/dedupe string lists; reject non-list or non-string elements."""
    if value is None:
        return []
    if not isinstance(value, (list, tuple)):
        raise ValueError(f"{field_name} must be a list of strings")
    cleaned: list[str] = []
    for item in value:
        if not isinstance(item, str):
            raise ValueError(f"{field_name} must contain only strings")
        text = item.strip()
        if text:
            cleaned.append(text)
    return dedupe_string_list(cleaned)


class ProposedExerciseSlot(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    slot_id: str
    order: int = Field(ge=1)
    role_id: ProgramRoleId
    exercise_id: str
    sets: Literal[2]
    rep_range: JacobRepRange
    effort: Literal["failure"]
    selection_reason: str = Field(min_length=1, max_length=500)

    @field_validator("slot_id")
    @classmethod
    def _slot_id(cls, v: str) -> str:
        return _require_snake_case(v, field_name="slot_id")

    @field_validator("exercise_id")
    @classmethod
    def _exercise_id(cls, v: str) -> str:
        token = str(v or "").strip()
        if not token or not _CATALOG_ID.fullmatch(token):
            raise ValueError("exercise_id must be a non-empty catalog-style id")
        return token

    @field_validator("selection_reason")
    @classmethod
    def _selection_reason(cls, v: str) -> str:
        text = str(v or "").strip()
        if not text:
            raise ValueError("selection_reason must be non-empty")
        return text

    @model_validator(mode="after")
    def _rep_range_matches_role(self) -> ProposedExerciseSlot:
        expected = role_rep_range(self.role_id)
        if self.rep_range != expected:
            raise ValueError(
                f"rep_range for role {self.role_id.value} must be {expected.value}, "
                f"got {self.rep_range.value}"
            )
        return self


class ProposedWorkout(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    workout_id: str
    day_index: int = Field(ge=1, le=7)
    preferred_weekday: WeekdaySlug | None = None
    name: str = Field(min_length=1, max_length=80)
    focus: tuple[str, ...] = Field(min_length=1, max_length=8)
    estimated_minutes: int | None = None
    rationale: str = Field(min_length=1, max_length=500)
    exercises: tuple[ProposedExerciseSlot, ...] = Field(min_length=1, max_length=10)

    @field_validator("workout_id")
    @classmethod
    def _workout_id(cls, v: str) -> str:
        return _require_snake_case(v, field_name="workout_id")

    @field_validator("name", "rationale")
    @classmethod
    def _trim_text(cls, v: str) -> str:
        text = str(v or "").strip()
        if not text:
            raise ValueError("must be non-empty")
        return text

    @field_validator("estimated_minutes", mode="before")
    @classmethod
    def _estimated_minutes(cls, v: object) -> int | None:
        if v is None:
            return None
        if isinstance(v, bool) or not isinstance(v, int):
            raise ValueError(
                "estimated_minutes must be an integer from 15 through 150, or null"
            )
        if v < 15 or v > 150:
            raise ValueError(
                "estimated_minutes must be an integer from 15 through 150, or null"
            )
        return v

    @field_validator("focus", mode="before")
    @classmethod
    def _normalize_focus(cls, v: object) -> tuple[str, ...]:
        if v is None:
            raise ValueError("focus is required")
        if not isinstance(v, (list, tuple)):
            raise ValueError("focus must be a list of strings")
        normalized: list[str] = []
        for item in v:
            if not isinstance(item, str):
                raise ValueError("focus must contain only strings")
            area = _normalize_body_area(item)
            if area:
                normalized.append(area)
        cleaned = dedupe_string_list(normalized)
        if not cleaned:
            raise ValueError(
                "focus must contain between 1 and 8 normalized body-area strings"
            )
        if len(cleaned) > 8:
            raise ValueError("focus must contain at most 8 body-area strings")
        return tuple(cleaned)

    @field_validator("exercises", mode="before")
    @classmethod
    def _tuple_exercises(cls, v: object) -> object:
        if isinstance(v, list):
            return tuple(v)
        return v

    @model_validator(mode="after")
    def _validate_exercise_structure(self) -> ProposedWorkout:
        orders = [slot.order for slot in self.exercises]
        slot_ids = [slot.slot_id for slot in self.exercises]
        exercise_ids = [slot.exercise_id for slot in self.exercises]

        if len(slot_ids) != len(set(slot_ids)):
            raise ValueError("slot_id values must be unique inside a workout")
        if len(exercise_ids) != len(set(exercise_ids)):
            raise ValueError("exercise_id values must not repeat inside a workout")
        if len(orders) != len(set(orders)):
            raise ValueError("exercise order values must be unique")

        expected = list(range(1, len(self.exercises) + 1))
        if orders != expected:
            if sorted(orders) == expected:
                raise ValueError("exercises must be sorted by order starting at 1")
            raise ValueError(
                "exercise order values must be contiguous starting at 1"
            )
        return self


class ProposedSplit(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    split_id: SplitId
    reason: str = Field(min_length=1, max_length=500)

    @field_validator("reason")
    @classmethod
    def _reason(cls, v: str) -> str:
        text = str(v or "").strip()
        if not text:
            raise ValueError("reason must be non-empty")
        return text


class ProposedWeekOne(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    week_number: Literal[1]
    label: str = Field(min_length=1, max_length=120)
    workouts: tuple[ProposedWorkout, ...] = Field(min_length=1, max_length=7)

    @field_validator("label")
    @classmethod
    def _label(cls, v: str) -> str:
        text = str(v or "").strip()
        if not text:
            raise ValueError("label must be non-empty")
        return text

    @field_validator("workouts", mode="before")
    @classmethod
    def _tuple_workouts(cls, v: object) -> object:
        if isinstance(v, list):
            return tuple(v)
        return v

    @model_validator(mode="after")
    def _validate_workouts(self) -> ProposedWeekOne:
        workout_ids = [w.workout_id for w in self.workouts]
        day_indexes = [w.day_index for w in self.workouts]
        if len(workout_ids) != len(set(workout_ids)):
            raise ValueError("workout_id values must be unique")
        if len(day_indexes) != len(set(day_indexes)):
            raise ValueError("day_index values must be unique")
        sorted_days = sorted(day_indexes)
        if day_indexes != sorted_days:
            raise ValueError("workouts must be sorted by day_index")
        return self


class WeekOnePlanProposal(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    schema_version: Literal["program_agent_v2_week1_v1"]
    mode: Literal["initial_week"]
    status: Literal["ready", "needs_review"]
    program_name: str = Field(min_length=1, max_length=120)
    summary: str = Field(min_length=1, max_length=1000)
    split: ProposedSplit
    week: ProposedWeekOne
    assumptions: tuple[str, ...] = ()
    warnings: tuple[str, ...] = ()
    requires_coach_review: bool
    review_reasons: tuple[str, ...] = ()

    @field_validator("program_name", "summary")
    @classmethod
    def _trim_required(cls, v: str) -> str:
        text = str(v or "").strip()
        if not text:
            raise ValueError("must be non-empty")
        return text

    @field_validator("assumptions", "warnings", "review_reasons", mode="before")
    @classmethod
    def _dedupe_strings(cls, v: object, info) -> tuple[str, ...]:
        return tuple(_require_string_list(v, field_name=info.field_name))

    @model_validator(mode="after")
    def _status_consistency(self) -> WeekOnePlanProposal:
        if self.status == "ready":
            if self.requires_coach_review:
                raise ValueError(
                    "status='ready' requires requires_coach_review=false"
                )
            if self.review_reasons:
                raise ValueError(
                    "status='ready' must not contain review_reasons"
                )
        elif self.status == "needs_review":
            if not self.requires_coach_review:
                raise ValueError(
                    "status='needs_review' requires requires_coach_review=true"
                )
            if not self.review_reasons:
                raise ValueError(
                    "requires_coach_review=true requires at least one review reason"
                )

        if self.requires_coach_review and not self.review_reasons:
            raise ValueError(
                "requires_coach_review=true requires at least one review reason"
            )
        if not self.requires_coach_review and self.review_reasons:
            raise ValueError(
                "requires_coach_review=false must not contain review_reasons"
            )

        unknown_duration = any(w.estimated_minutes is None for w in self.week.workouts)
        if unknown_duration:
            if not self.requires_coach_review:
                raise ValueError(
                    "estimated_minutes=None is allowed only when the proposal "
                    "requires coach review"
                )
            if "missing: session_minutes" not in self.review_reasons:
                raise ValueError(
                    "estimated_minutes=None requires review reason "
                    "'missing: session_minutes'"
                )
        return self


class WeekOneGenerationBlocked(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    schema_version: Literal["program_agent_v2_week1_v1"]
    mode: Literal["initial_week"]
    status: Literal["blocked"]
    block_reasons: tuple[str, ...] = Field(min_length=1)
    missing_fields: tuple[str, ...] = ()
    conflicts: tuple[str, ...] = ()

    @field_validator("block_reasons", "missing_fields", "conflicts", mode="before")
    @classmethod
    def _dedupe_strings(cls, v: object, info) -> tuple[str, ...]:
        return tuple(_require_string_list(v, field_name=info.field_name))

    @model_validator(mode="after")
    def _require_block_reasons(self) -> WeekOneGenerationBlocked:
        if not self.block_reasons:
            raise ValueError("blocked response requires at least one block_reason")
        return self


ProgramAgentV2Output = Annotated[
    Union[WeekOnePlanProposal, WeekOneGenerationBlocked],
    Field(discriminator="status"),
]

_OUTPUT_ADAPTER: TypeAdapter[WeekOnePlanProposal | WeekOneGenerationBlocked] = TypeAdapter(
    ProgramAgentV2Output
)


def parse_program_agent_v2_output(
    payload: Mapping[str, Any],
) -> WeekOnePlanProposal | WeekOneGenerationBlocked:
    """Validate an arbitrary dict as a Program Agent V2 Week 1 output."""
    if not isinstance(payload, Mapping):
        raise TypeError("payload must be a mapping")
    return _OUTPUT_ADAPTER.validate_python(dict(payload))


def program_agent_v2_output_json_schema() -> dict[str, Any]:
    """JSON Schema suitable for a future structured-output API (not wired yet)."""
    return _OUTPUT_ADAPTER.json_schema()
