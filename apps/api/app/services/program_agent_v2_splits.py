"""Program Agent V2 Step 4 — hypertrophy split skeletons.

Defines role slot structure per weekly split. Does not select exercises,
rank candidates, call models, or build Week 1 plans.
"""

from __future__ import annotations

import re
from types import MappingProxyType
from typing import Collection, Iterable, Mapping

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.services.program_agent_v2_roles import (
    CORE_ROLES,
    FULL_BODY_OPTIONAL_ROLES,
    HIP_ISOLATION_ROLES,
    get_role_definition,
    list_role_definitions,
)
from app.services.program_agent_v2_taxonomy import (
    PROGRAM_ROLE_IDS,
    ProgramRoleId,
    SplitFamily,
    SplitId,
)

_SNAKE = re.compile(r"^[a-z][a-z0-9_]*$")
_TAG = re.compile(r"^[a-z][a-z0-9_]*$")

# Upper bound on slots in a single workout. Static skeletons stay well under
# this; the headroom exists so the volume-ledger augmentation pass can append
# deficit-filling optional slots. Session length, not this cap, is what
# actually trims a workout — see ``max_slots_for_minutes`` in schedule.py.
MAX_SLOTS_PER_WORKOUT = 10


def _norm_tag(raw: object) -> str:
    s = str(raw or "").strip().lower().replace("-", "_").replace(" ", "_")
    while "__" in s:
        s = s.replace("__", "_")
    return s.strip("_")


def _coerce_role(item: ProgramRoleId | str) -> ProgramRoleId:
    if isinstance(item, ProgramRoleId):
        return item
    return ProgramRoleId(str(item).strip())


def _frozen_roles(values: Iterable[ProgramRoleId | str]) -> tuple[ProgramRoleId, ...]:
    """Preserve declared order; sort only unordered set inputs. Reject duplicates."""
    if isinstance(values, (set, frozenset)):
        items: list[ProgramRoleId] = sorted(
            (_coerce_role(item) for item in values),
            key=lambda role: role.value,
        )
    else:
        items = [_coerce_role(item) for item in values]

    out: list[ProgramRoleId] = []
    seen: set[str] = set()
    for role in items:
        if role.value in seen:
            raise ValueError(
                f"allowed_role_ids must not contain duplicates: {role.value}"
            )
        seen.add(role.value)
        out.append(role)
    return tuple(out)


def _ordered_allowed_roles(
    default: ProgramRoleId,
    allowed: Collection[ProgramRoleId | str],
) -> tuple[ProgramRoleId, ...]:
    """Put default first; keep remaining roles in stable declared order."""
    declared = _frozen_roles(allowed)
    if default not in declared:
        return (default, *declared)
    rest = tuple(role for role in declared if role != default)
    return (default, *rest)


def _frozen_focus(values: Iterable[object]) -> tuple[str, ...]:
    out: list[str] = []
    seen: set[str] = set()
    for item in values:
        tag = _norm_tag(item)
        if not tag or tag in seen:
            continue
        if not _TAG.fullmatch(tag):
            raise ValueError(f"invalid focus tag: {tag!r}")
        seen.add(tag)
        out.append(tag)
    if not out:
        raise ValueError("focus must be non-empty")
    return tuple(out)


class RoleSlotSpec(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    slot_id: str
    order: int = Field(ge=1)
    default_role_id: ProgramRoleId
    allowed_role_ids: tuple[ProgramRoleId, ...] = Field(min_length=1)
    required: bool
    min_session_minutes: int = Field(ge=15, le=150)
    purpose: str = Field(min_length=1)

    @field_validator("slot_id")
    @classmethod
    def _slot_id(cls, v: str) -> str:
        token = str(v or "").strip()
        if not token or not _SNAKE.fullmatch(token):
            raise ValueError("slot_id must be non-empty snake_case")
        return token

    @field_validator("purpose")
    @classmethod
    def _purpose(cls, v: str) -> str:
        text = str(v or "").strip()
        if not text:
            raise ValueError("purpose must be non-empty")
        return text

    @field_validator("allowed_role_ids", mode="before")
    @classmethod
    def _allowed(cls, v: object) -> tuple[ProgramRoleId, ...]:
        if not isinstance(v, (list, tuple, set, frozenset)):
            raise ValueError("allowed_role_ids must be a collection")
        roles = _frozen_roles(v)  # type: ignore[arg-type]
        if not roles:
            raise ValueError("allowed_role_ids must be non-empty")
        return roles

    @model_validator(mode="after")
    def _cross_check(self) -> RoleSlotSpec:
        if self.default_role_id not in self.allowed_role_ids:
            raise ValueError("default_role_id must be in allowed_role_ids")
        if self.allowed_role_ids[0] != self.default_role_id:
            raise ValueError(
                "default_role_id must be first in allowed_role_ids"
            )
        for role in self.allowed_role_ids:
            if role.value not in PROGRAM_ROLE_IDS:
                raise ValueError(f"unknown allowed role: {role.value}")
            get_role_definition(role)
        if self.required and self.min_session_minutes != 15:
            raise ValueError("required slots must use min_session_minutes=15")
        return self


class WorkoutRoleSkeleton(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    workout_id: str
    day_index: int = Field(ge=1, le=7)
    name: str = Field(min_length=1)
    focus: tuple[str, ...] = Field(min_length=1)
    slots: tuple[RoleSlotSpec, ...] = Field(min_length=1)

    @field_validator("workout_id")
    @classmethod
    def _workout_id(cls, v: str) -> str:
        token = str(v or "").strip()
        if not token or not _SNAKE.fullmatch(token):
            raise ValueError("workout_id must be non-empty snake_case")
        return token

    @field_validator("name")
    @classmethod
    def _name(cls, v: str) -> str:
        text = str(v or "").strip()
        if not text:
            raise ValueError("name must be non-empty")
        return text

    @field_validator("focus", mode="before")
    @classmethod
    def _focus(cls, v: object) -> tuple[str, ...]:
        if not isinstance(v, (list, tuple, set, frozenset)):
            raise ValueError("focus must be a collection")
        return _frozen_focus(v)

    @model_validator(mode="after")
    def _validate_slots(self) -> WorkoutRoleSkeleton:
        if len(self.slots) > MAX_SLOTS_PER_WORKOUT:
            raise ValueError(
                f"no workout can have more than {MAX_SLOTS_PER_WORKOUT} slots"
            )
        slot_ids = [s.slot_id for s in self.slots]
        orders = [s.order for s in self.slots]
        if len(slot_ids) != len(set(slot_ids)):
            raise ValueError("slot_id values must be unique")
        if len(orders) != len(set(orders)):
            raise ValueError("slot order values must be unique")
        expected = list(range(1, len(self.slots) + 1))
        if orders != expected:
            raise ValueError(
                "slot orders must be contiguous starting at 1 and already sorted"
            )
        saw_optional = False
        prev_minutes = 0
        for slot in self.slots:
            if not slot.required:
                saw_optional = True
            elif saw_optional:
                raise ValueError("required slots must come before optional slots")
            if slot.min_session_minutes < prev_minutes:
                raise ValueError("min_session_minutes must be non-decreasing by order")
            prev_minutes = slot.min_session_minutes
        return self


class SplitSkeleton(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    split_id: SplitId
    family: SplitFamily
    days_per_week: int = Field(ge=1, le=6)
    aliases: tuple[str, ...] = ()
    description: str = Field(min_length=1)
    workouts: tuple[WorkoutRoleSkeleton, ...] = Field(min_length=1)

    @field_validator("description")
    @classmethod
    def _description(cls, v: str) -> str:
        text = str(v or "").strip()
        if not text:
            raise ValueError("description must be non-empty")
        return text

    @field_validator("aliases", mode="before")
    @classmethod
    def _aliases(cls, v: object) -> tuple[str, ...]:
        if v is None:
            return ()
        if not isinstance(v, (list, tuple, set, frozenset)):
            raise ValueError("aliases must be a collection")
        out: list[str] = []
        seen: set[str] = set()
        for item in v:
            alias = _norm_tag(item)
            if not alias:
                continue
            if alias in seen:
                raise ValueError(f"duplicate alias: {alias}")
            seen.add(alias)
            out.append(alias)
        return tuple(out)

    @model_validator(mode="after")
    def _validate_workouts(self) -> SplitSkeleton:
        if len(self.workouts) != self.days_per_week:
            raise ValueError("workout count must equal days_per_week")
        workout_ids = [w.workout_id for w in self.workouts]
        days = [w.day_index for w in self.workouts]
        if len(workout_ids) != len(set(workout_ids)):
            raise ValueError("workout_id values must be unique")
        if len(days) != len(set(days)):
            raise ValueError("day_index values must be unique")
        expected = list(range(1, self.days_per_week + 1))
        if days != expected:
            raise ValueError(
                "day indexes must be ordered and contiguous starting at 1"
            )
        payload = self.model_dump()

        def _walk(obj: object) -> None:
            if isinstance(obj, dict):
                for key, value in obj.items():
                    if key in {"exercise_id", "exercise_name", "exercise"}:
                        raise ValueError(
                            f"split skeletons must not include exercise fields ({key})"
                        )
                    _walk(value)
            elif isinstance(obj, (list, tuple)):
                for item in obj:
                    _walk(item)

        _walk(payload)
        return self


def _req(
    slot_id: str,
    order: int,
    role: ProgramRoleId,
    purpose: str,
) -> RoleSlotSpec:
    return RoleSlotSpec(
        slot_id=slot_id,
        order=order,
        default_role_id=role,
        allowed_role_ids=(role,),
        required=True,
        min_session_minutes=15,
        purpose=purpose,
    )


def _reqm(
    slot_id: str,
    order: int,
    default: ProgramRoleId,
    allowed: Collection[ProgramRoleId],
    purpose: str,
) -> RoleSlotSpec:
    """Required slot with a multi-role allowed set."""
    return RoleSlotSpec(
        slot_id=slot_id,
        order=order,
        default_role_id=default,
        allowed_role_ids=_ordered_allowed_roles(default, allowed),
        required=True,
        min_session_minutes=15,
        purpose=purpose,
    )


def _workout(
    workout_id: str,
    day_index: int,
    name: str,
    focus: Collection[str],
    slots: Collection[RoleSlotSpec],
) -> WorkoutRoleSkeleton:
    return WorkoutRoleSkeleton(
        workout_id=workout_id,
        day_index=day_index,
        name=name,
        focus=tuple(focus),
        slots=tuple(slots),
    )


# Shared Legs A / Legs B from ppl_6 (also used by arnold_6). Five slots each.
_LEGS_A_SLOTS = (
    _req("legs_a_primary_squat", 1, ProgramRoleId.PRIMARY_SQUAT, "Primary squat compound."),
    _req("legs_a_secondary_hinge", 2, ProgramRoleId.SECONDARY_HINGE, "Supporting hinge."),
    _req(
        "legs_a_single_leg",
        3,
        ProgramRoleId.SINGLE_LEG_KNEE_DOMINANT,
        "Unilateral knee-dominant work.",
    ),
    _req(
        "legs_a_hamstring_isolation",
        4,
        ProgramRoleId.HAMSTRING_ISOLATION,
        "Hamstring isolation.",
    ),
    _req("legs_a_calf_isolation", 5, ProgramRoleId.CALF_ISOLATION, "Calf isolation."),
    _reqm(
        "legs_a_core",
        6,
        ProgramRoleId.CORE_FLEXION,
        (*CORE_ROLES, ProgramRoleId.CALF_ISOLATION),
        "Core or calf finisher.",
    ),
)

_LEGS_B_SLOTS = (
    _req("legs_b_primary_hinge", 1, ProgramRoleId.PRIMARY_HINGE, "Primary hinge compound."),
    _req("legs_b_secondary_squat", 2, ProgramRoleId.SECONDARY_SQUAT, "Supporting squat."),
    _reqm(
        "legs_b_hip_extension",
        3,
        ProgramRoleId.HIP_EXTENSION,
        (
            ProgramRoleId.HIP_EXTENSION,
            ProgramRoleId.GLUTE_ISOLATION,
            *HIP_ISOLATION_ROLES,
        ),
        "Hip-extension compound or glute/hip isolation.",
    ),
    _req("legs_b_quad_isolation", 4, ProgramRoleId.QUAD_ISOLATION, "Quad isolation."),
    _req("legs_b_calf_isolation", 5, ProgramRoleId.CALF_ISOLATION, "Calf isolation."),
    _reqm(
        "legs_b_core",
        6,
        ProgramRoleId.CORE_FLEXION,
        (*CORE_ROLES, ProgramRoleId.CALF_ISOLATION),
        "Core or calf finisher.",
    ),
    # Legs B is hinge-led but had zero knee-flexion work before this slot.
    _req(
        "legs_b_hamstring_isolation",
        7,
        ProgramRoleId.HAMSTRING_ISOLATION,
        "Hamstring isolation.",
    ),
)


_FULL_BODY_1 = SplitSkeleton(
    split_id=SplitId.FULL_BODY_1,
    family=SplitFamily.FULL_BODY,
    days_per_week=1,
    aliases=("full_body", "fb1", "one_day_full_body"),
    description="Single full-body session covering squat, press, pull, and hinge.",
    workouts=(
        _workout(
            "full_body",
            1,
            "Full Body",
            ("quads", "chest", "back", "hamstrings"),
            (
                _req("fb_primary_squat", 1, ProgramRoleId.PRIMARY_SQUAT, "Primary squat."),
                _req(
                    "fb_primary_horizontal_press",
                    2,
                    ProgramRoleId.PRIMARY_HORIZONTAL_PRESS,
                    "Primary horizontal press.",
                ),
                _req(
                    "fb_primary_vertical_pull",
                    3,
                    ProgramRoleId.PRIMARY_VERTICAL_PULL,
                    "Primary vertical pull.",
                ),
                _req(
                    "fb_secondary_hinge",
                    4,
                    ProgramRoleId.SECONDARY_HINGE,
                    "Supporting hinge.",
                ),
                _req(
                    "fb_secondary_horizontal_pull",
                    5,
                    ProgramRoleId.SECONDARY_HORIZONTAL_PULL,
                    "Second pull for back volume.",
                ),
                _reqm(
                    "fb_optional_priority",
                    6,
                    ProgramRoleId.CHEST_ISOLATION,
                    FULL_BODY_OPTIONAL_ROLES,
                    "Priority accessory.",
                ),
                _reqm(
                    "fb_calf_or_core",
                    7,
                    ProgramRoleId.CALF_ISOLATION,
                    (ProgramRoleId.CALF_ISOLATION, *CORE_ROLES),
                    "Calves or core finisher.",
                ),
            ),
        ),
    ),
)

_FULL_BODY_AB_2 = SplitSkeleton(
    split_id=SplitId.FULL_BODY_AB_2,
    family=SplitFamily.FULL_BODY,
    days_per_week=2,
    aliases=("full_body_ab", "fb_ab", "two_day_full_body"),
    description="Two alternating full-body sessions with complementary compounds.",
    workouts=(
        _workout(
            "full_body_a",
            1,
            "Full Body A",
            ("quads", "chest", "back", "hamstrings"),
            (
                _req("fba_primary_squat", 1, ProgramRoleId.PRIMARY_SQUAT, "Primary squat."),
                _req(
                    "fba_primary_horizontal_press",
                    2,
                    ProgramRoleId.PRIMARY_HORIZONTAL_PRESS,
                    "Primary horizontal press.",
                ),
                _req(
                    "fba_primary_horizontal_pull",
                    3,
                    ProgramRoleId.PRIMARY_HORIZONTAL_PULL,
                    "Primary horizontal pull.",
                ),
                _req(
                    "fba_secondary_hinge",
                    4,
                    ProgramRoleId.SECONDARY_HINGE,
                    "Supporting hinge.",
                ),
                _req(
                    "fba_secondary_vertical_press",
                    5,
                    ProgramRoleId.SECONDARY_VERTICAL_PRESS,
                    "Supporting vertical press.",
                ),
                _reqm(
                    "fba_optional_priority",
                    6,
                    ProgramRoleId.CHEST_ISOLATION,
                    FULL_BODY_OPTIONAL_ROLES,
                    "Priority accessory.",
                ),
                _reqm(
                    "fba_calf_or_core",
                    7,
                    ProgramRoleId.CALF_ISOLATION,
                    (ProgramRoleId.CALF_ISOLATION, *CORE_ROLES),
                    "Calves or core finisher.",
                ),
            ),
        ),
        _workout(
            "full_body_b",
            2,
            "Full Body B",
            ("hamstrings", "shoulders", "back", "quads"),
            (
                _req("fbb_primary_hinge", 1, ProgramRoleId.PRIMARY_HINGE, "Primary hinge."),
                _req(
                    "fbb_primary_vertical_press",
                    2,
                    ProgramRoleId.PRIMARY_VERTICAL_PRESS,
                    "Primary vertical press.",
                ),
                _req(
                    "fbb_primary_vertical_pull",
                    3,
                    ProgramRoleId.PRIMARY_VERTICAL_PULL,
                    "Primary vertical pull.",
                ),
                _req(
                    "fbb_secondary_squat",
                    4,
                    ProgramRoleId.SECONDARY_SQUAT,
                    "Supporting squat.",
                ),
                _req(
                    "fbb_secondary_horizontal_pull",
                    5,
                    ProgramRoleId.SECONDARY_HORIZONTAL_PULL,
                    "Supporting horizontal pull.",
                ),
                _reqm(
                    "fbb_optional_priority",
                    6,
                    ProgramRoleId.LAT_ISOLATION,
                    FULL_BODY_OPTIONAL_ROLES,
                    "Priority accessory.",
                ),
                _reqm(
                    "fbb_calf_or_core",
                    7,
                    ProgramRoleId.CALF_ISOLATION,
                    (ProgramRoleId.CALF_ISOLATION, *CORE_ROLES),
                    "Calves or core finisher.",
                ),
            ),
        ),
    ),
)

_UPPER_LOWER_FULL_3 = SplitSkeleton(
    split_id=SplitId.UPPER_LOWER_FULL_3,
    family=SplitFamily.UPPER_LOWER_FULL,
    days_per_week=3,
    aliases=("upper_lower_full", "ul_full", "three_day_upper_lower_full"),
    description="Upper / Lower / Full Body rotation for three training days.",
    workouts=(
        _workout(
            "upper",
            1,
            "Upper",
            ("chest", "back", "shoulders"),
            (
                _req(
                    "u_primary_horizontal_press",
                    1,
                    ProgramRoleId.PRIMARY_HORIZONTAL_PRESS,
                    "Primary horizontal press.",
                ),
                _req(
                    "u_primary_horizontal_pull",
                    2,
                    ProgramRoleId.PRIMARY_HORIZONTAL_PULL,
                    "Primary horizontal pull.",
                ),
                _req(
                    "u_secondary_vertical_press",
                    3,
                    ProgramRoleId.SECONDARY_VERTICAL_PRESS,
                    "Supporting vertical press.",
                ),
                _req(
                    "u_secondary_vertical_pull",
                    4,
                    ProgramRoleId.SECONDARY_VERTICAL_PULL,
                    "Supporting vertical pull.",
                ),
                _reqm(
                    "u_delt_optional",
                    5,
                    ProgramRoleId.LATERAL_DELT_ISOLATION,
                    (
                        ProgramRoleId.LATERAL_DELT_ISOLATION,
                        ProgramRoleId.REAR_DELT_ISOLATION,
                        ProgramRoleId.TRAP_ISOLATION,
                    ),
                    "Delt or trap isolation.",
                ),
                _reqm(
                    "u_arm_optional",
                    6,
                    ProgramRoleId.BICEPS_SUPINATED_ISOLATION,
                    (
                        ProgramRoleId.BICEPS_SUPINATED_ISOLATION,
                        ProgramRoleId.BICEPS_NEUTRAL_ISOLATION,
                    ),
                    "Biceps isolation.",
                ),
                _reqm(
                    "u_triceps",
                    7,
                    ProgramRoleId.TRICEPS_PRESSDOWN_ISOLATION,
                    (
                        ProgramRoleId.TRICEPS_PRESSDOWN_ISOLATION,
                        ProgramRoleId.TRICEPS_OVERHEAD_ISOLATION,
                    ),
                    "Triceps isolation.",
                ),
            ),
        ),
        _workout(
            "lower",
            2,
            "Lower",
            ("quads", "hamstrings", "glutes"),
            (
                _req("l_primary_squat", 1, ProgramRoleId.PRIMARY_SQUAT, "Primary squat."),
                _req("l_primary_hinge", 2, ProgramRoleId.PRIMARY_HINGE, "Primary hinge."),
                _req(
                    "l_single_leg",
                    3,
                    ProgramRoleId.SINGLE_LEG_KNEE_DOMINANT,
                    "Unilateral knee-dominant work.",
                ),
                _req(
                    "l_hamstring_isolation",
                    4,
                    ProgramRoleId.HAMSTRING_ISOLATION,
                    "Hamstring isolation.",
                ),
                _req(
                    "l_calf_optional",
                    5,
                    ProgramRoleId.CALF_ISOLATION,
                    "Calf isolation.",
                ),
                _reqm(
                    "l_lower_optional",
                    6,
                    ProgramRoleId.QUAD_ISOLATION,
                    (
                        ProgramRoleId.QUAD_ISOLATION,
                        ProgramRoleId.HIP_EXTENSION,
                        ProgramRoleId.GLUTE_ISOLATION,
                        *HIP_ISOLATION_ROLES,
                    ),
                    "Lower-body accessory.",
                ),
                _reqm(
                    "l_core",
                    7,
                    ProgramRoleId.CORE_FLEXION,
                    CORE_ROLES,
                    "Core finisher.",
                ),
            ),
        ),
        _workout(
            "full_body",
            3,
            "Full Body",
            ("quads", "back", "chest", "hamstrings"),
            (
                _req(
                    "fb_secondary_squat",
                    1,
                    ProgramRoleId.SECONDARY_SQUAT,
                    "Supporting squat.",
                ),
                _req(
                    "fb_primary_vertical_pull",
                    2,
                    ProgramRoleId.PRIMARY_VERTICAL_PULL,
                    "Primary vertical pull.",
                ),
                _req(
                    "fb_secondary_horizontal_press",
                    3,
                    ProgramRoleId.SECONDARY_HORIZONTAL_PRESS,
                    "Supporting horizontal press.",
                ),
                _req(
                    "fb_secondary_hinge",
                    4,
                    ProgramRoleId.SECONDARY_HINGE,
                    "Supporting hinge.",
                ),
                _req(
                    "fb_secondary_horizontal_pull",
                    5,
                    ProgramRoleId.SECONDARY_HORIZONTAL_PULL,
                    "Supporting horizontal pull.",
                ),
                _reqm(
                    "fb_optional_priority",
                    6,
                    ProgramRoleId.LATERAL_DELT_ISOLATION,
                    FULL_BODY_OPTIONAL_ROLES,
                    "Priority accessory.",
                ),
                _reqm(
                    "fb_core_optional",
                    7,
                    ProgramRoleId.CORE_FLEXION,
                    CORE_ROLES,
                    "Core finisher.",
                ),
            ),
        ),
    ),
)

_UPPER_LOWER_4 = SplitSkeleton(
    split_id=SplitId.UPPER_LOWER_4,
    family=SplitFamily.UPPER_LOWER,
    days_per_week=4,
    aliases=("upper_lower", "ul4", "four_day_upper_lower"),
    description="Classic four-day Upper A / Lower A / Upper B / Lower B split.",
    workouts=(
        _workout(
            "upper_a",
            1,
            "Upper A",
            ("chest", "back", "shoulders"),
            (
                _req(
                    "ua_primary_horizontal_press",
                    1,
                    ProgramRoleId.PRIMARY_HORIZONTAL_PRESS,
                    "Primary horizontal press.",
                ),
                _req(
                    "ua_primary_horizontal_pull",
                    2,
                    ProgramRoleId.PRIMARY_HORIZONTAL_PULL,
                    "Primary horizontal pull.",
                ),
                _req(
                    "ua_secondary_vertical_press",
                    3,
                    ProgramRoleId.SECONDARY_VERTICAL_PRESS,
                    "Supporting vertical press.",
                ),
                _req(
                    "ua_secondary_vertical_pull",
                    4,
                    ProgramRoleId.SECONDARY_VERTICAL_PULL,
                    "Supporting vertical pull.",
                ),
                _reqm(
                    "ua_delt_or_chest",
                    5,
                    ProgramRoleId.LATERAL_DELT_ISOLATION,
                    (
                        ProgramRoleId.LATERAL_DELT_ISOLATION,
                        ProgramRoleId.REAR_DELT_ISOLATION,
                        ProgramRoleId.CHEST_ISOLATION,
                    ),
                    "Delt or chest isolation.",
                ),
                _reqm(
                    "ua_arms",
                    6,
                    ProgramRoleId.BICEPS_SUPINATED_ISOLATION,
                    (
                        ProgramRoleId.BICEPS_SUPINATED_ISOLATION,
                        ProgramRoleId.BICEPS_NEUTRAL_ISOLATION,
                    ),
                    "Biceps isolation.",
                ),
                _reqm(
                    "ua_triceps",
                    7,
                    ProgramRoleId.TRICEPS_PRESSDOWN_ISOLATION,
                    (
                        ProgramRoleId.TRICEPS_PRESSDOWN_ISOLATION,
                        ProgramRoleId.TRICEPS_OVERHEAD_ISOLATION,
                    ),
                    "Triceps isolation.",
                ),
            ),
        ),
        _workout(
            "lower_a",
            2,
            "Lower A",
            ("quads", "hamstrings", "glutes"),
            (
                _req("la_primary_squat", 1, ProgramRoleId.PRIMARY_SQUAT, "Primary squat."),
                _req(
                    "la_secondary_hinge",
                    2,
                    ProgramRoleId.SECONDARY_HINGE,
                    "Supporting hinge.",
                ),
                _req(
                    "la_single_leg",
                    3,
                    ProgramRoleId.SINGLE_LEG_KNEE_DOMINANT,
                    "Unilateral knee-dominant work.",
                ),
                _req(
                    "la_hamstring_isolation",
                    4,
                    ProgramRoleId.HAMSTRING_ISOLATION,
                    "Hamstring isolation.",
                ),
                _req(
                    "la_quad_isolation",
                    5,
                    ProgramRoleId.QUAD_ISOLATION,
                    "Quad isolation.",
                ),
                _req(
                    "la_calf",
                    6,
                    ProgramRoleId.CALF_ISOLATION,
                    "Calf isolation.",
                ),
                _reqm(
                    "la_core",
                    7,
                    ProgramRoleId.CORE_FLEXION,
                    CORE_ROLES,
                    "Core finisher.",
                ),
            ),
        ),
        _workout(
            "upper_b",
            3,
            "Upper B",
            ("shoulders", "back", "chest"),
            (
                _req(
                    "ub_primary_vertical_press",
                    1,
                    ProgramRoleId.PRIMARY_VERTICAL_PRESS,
                    "Primary vertical press.",
                ),
                _req(
                    "ub_primary_vertical_pull",
                    2,
                    ProgramRoleId.PRIMARY_VERTICAL_PULL,
                    "Primary vertical pull.",
                ),
                _req(
                    "ub_secondary_horizontal_press",
                    3,
                    ProgramRoleId.SECONDARY_HORIZONTAL_PRESS,
                    "Supporting horizontal press.",
                ),
                _req(
                    "ub_secondary_horizontal_pull",
                    4,
                    ProgramRoleId.SECONDARY_HORIZONTAL_PULL,
                    "Supporting horizontal pull.",
                ),
                _reqm(
                    "ub_delt_or_lat",
                    5,
                    ProgramRoleId.REAR_DELT_ISOLATION,
                    (
                        ProgramRoleId.REAR_DELT_ISOLATION,
                        ProgramRoleId.LATERAL_DELT_ISOLATION,
                        ProgramRoleId.LAT_ISOLATION,
                        ProgramRoleId.TRAP_ISOLATION,
                    ),
                    "Delt, lat, or trap isolation.",
                ),
                _reqm(
                    "ub_arms",
                    6,
                    ProgramRoleId.TRICEPS_PRESSDOWN_ISOLATION,
                    (
                        ProgramRoleId.TRICEPS_PRESSDOWN_ISOLATION,
                        ProgramRoleId.TRICEPS_OVERHEAD_ISOLATION,
                    ),
                    "Triceps isolation.",
                ),
                _reqm(
                    "ub_biceps",
                    7,
                    ProgramRoleId.BICEPS_SUPINATED_ISOLATION,
                    (
                        ProgramRoleId.BICEPS_SUPINATED_ISOLATION,
                        ProgramRoleId.BICEPS_NEUTRAL_ISOLATION,
                    ),
                    "Biceps isolation.",
                ),
            ),
        ),
        _workout(
            "lower_b",
            4,
            "Lower B",
            ("hamstrings", "quads", "glutes"),
            (
                _req("lb_primary_hinge", 1, ProgramRoleId.PRIMARY_HINGE, "Primary hinge."),
                _req(
                    "lb_secondary_squat",
                    2,
                    ProgramRoleId.SECONDARY_SQUAT,
                    "Supporting squat.",
                ),
                _req(
                    "lb_hip_extension",
                    3,
                    ProgramRoleId.HIP_EXTENSION,
                    "Hip-extension compound.",
                ),
                _req(
                    "lb_quad_isolation",
                    4,
                    ProgramRoleId.QUAD_ISOLATION,
                    "Quad isolation.",
                ),
                _req(
                    "lb_hamstring_isolation",
                    5,
                    ProgramRoleId.HAMSTRING_ISOLATION,
                    "Hamstring isolation.",
                ),
                _req(
                    "lb_calf",
                    6,
                    ProgramRoleId.CALF_ISOLATION,
                    "Calf isolation.",
                ),
                _reqm(
                    "lb_glute_or_core",
                    7,
                    ProgramRoleId.GLUTE_ISOLATION,
                    (
                        ProgramRoleId.GLUTE_ISOLATION,
                        *HIP_ISOLATION_ROLES,
                        *CORE_ROLES,
                    ),
                    "Glute, hip, or core isolation.",
                ),
            ),
        ),
    ),
)

_PPL_UPPER_LOWER_5 = SplitSkeleton(
    split_id=SplitId.PPL_UPPER_LOWER_5,
    family=SplitFamily.PPL_UPPER_LOWER,
    days_per_week=5,
    aliases=("ppl_upper_lower", "ppl_ul", "five_day_ppl_ul"),
    description="Push / Pull / Legs plus Upper / Lower for five training days.",
    workouts=(
        _workout(
            "push",
            1,
            "Push",
            ("chest", "shoulders", "triceps"),
            (
                _req(
                    "push_primary_horizontal_press",
                    1,
                    ProgramRoleId.PRIMARY_HORIZONTAL_PRESS,
                    "Primary horizontal press.",
                ),
                _req(
                    "push_secondary_vertical_press",
                    2,
                    ProgramRoleId.SECONDARY_VERTICAL_PRESS,
                    "Supporting vertical press.",
                ),
                _reqm(
                    "push_side_or_rear_delt",
                    3,
                    ProgramRoleId.LATERAL_DELT_ISOLATION,
                    (
                        ProgramRoleId.LATERAL_DELT_ISOLATION,
                        ProgramRoleId.REAR_DELT_ISOLATION,
                    ),
                    "Side or rear delt isolation.",
                ),
                _req(
                    "push_triceps_pressdown",
                    4,
                    ProgramRoleId.TRICEPS_PRESSDOWN_ISOLATION,
                    "Triceps pressdown isolation.",
                ),
                _req(
                    "push_chest_isolation",
                    5,
                    ProgramRoleId.CHEST_ISOLATION,
                    "Chest isolation.",
                ),
            ),
        ),
        _workout(
            "pull",
            2,
            "Pull",
            ("back", "biceps"),
            (
                _req(
                    "pull_primary_vertical_pull",
                    1,
                    ProgramRoleId.PRIMARY_VERTICAL_PULL,
                    "Primary vertical pull.",
                ),
                _req(
                    "pull_secondary_horizontal_pull",
                    2,
                    ProgramRoleId.SECONDARY_HORIZONTAL_PULL,
                    "Supporting horizontal pull.",
                ),
                _req(
                    "pull_biceps_neutral",
                    3,
                    ProgramRoleId.BICEPS_NEUTRAL_ISOLATION,
                    "Neutral-grip biceps isolation.",
                ),
                _req(
                    "pull_biceps_supinated",
                    4,
                    ProgramRoleId.BICEPS_SUPINATED_ISOLATION,
                    "Supinated biceps isolation.",
                ),
                _reqm(
                    "pull_lat_or_trap",
                    5,
                    ProgramRoleId.LAT_ISOLATION,
                    (ProgramRoleId.LAT_ISOLATION, ProgramRoleId.TRAP_ISOLATION),
                    "Lat or trap isolation.",
                ),
            ),
        ),
        _workout(
            "legs",
            3,
            "Legs",
            ("quads", "hamstrings", "glutes"),
            (
                _req("legs_primary_squat", 1, ProgramRoleId.PRIMARY_SQUAT, "Primary squat."),
                _req(
                    "legs_secondary_hinge",
                    2,
                    ProgramRoleId.SECONDARY_HINGE,
                    "Supporting hinge.",
                ),
                _req(
                    "legs_single_leg",
                    3,
                    ProgramRoleId.SINGLE_LEG_KNEE_DOMINANT,
                    "Unilateral knee-dominant work.",
                ),
                _req(
                    "legs_hamstring_isolation",
                    4,
                    ProgramRoleId.HAMSTRING_ISOLATION,
                    "Hamstring isolation.",
                ),
                _req(
                    "legs_calf",
                    5,
                    ProgramRoleId.CALF_ISOLATION,
                    "Calf isolation.",
                ),
                _reqm(
                    "legs_core",
                    6,
                    ProgramRoleId.CORE_FLEXION,
                    CORE_ROLES,
                    "Core finisher.",
                ),
            ),
        ),
        _workout(
            "upper",
            4,
            "Upper",
            ("back", "chest", "shoulders", "arms"),
            (
                _req(
                    "upper_primary_horizontal_pull",
                    1,
                    ProgramRoleId.PRIMARY_HORIZONTAL_PULL,
                    "Primary horizontal pull.",
                ),
                _req(
                    "upper_secondary_horizontal_press",
                    2,
                    ProgramRoleId.SECONDARY_HORIZONTAL_PRESS,
                    "Supporting horizontal press.",
                ),
                _req(
                    "upper_secondary_vertical_pull",
                    3,
                    ProgramRoleId.SECONDARY_VERTICAL_PULL,
                    "Supporting vertical pull.",
                ),
                _req(
                    "upper_lateral_delt",
                    4,
                    ProgramRoleId.LATERAL_DELT_ISOLATION,
                    "Lateral delt isolation.",
                ),
                _reqm(
                    "upper_arms",
                    5,
                    ProgramRoleId.BICEPS_SUPINATED_ISOLATION,
                    (
                        ProgramRoleId.BICEPS_SUPINATED_ISOLATION,
                        ProgramRoleId.BICEPS_NEUTRAL_ISOLATION,
                    ),
                    "Biceps isolation.",
                ),
                _reqm(
                    "upper_chest_lat_rear",
                    6,
                    ProgramRoleId.CHEST_ISOLATION,
                    (
                        ProgramRoleId.CHEST_ISOLATION,
                        ProgramRoleId.LAT_ISOLATION,
                        ProgramRoleId.REAR_DELT_ISOLATION,
                        ProgramRoleId.LATERAL_DELT_ISOLATION,
                    ),
                    "Chest, lat, or delt isolation.",
                ),
                _reqm(
                    "upper_triceps",
                    7,
                    ProgramRoleId.TRICEPS_PRESSDOWN_ISOLATION,
                    (
                        ProgramRoleId.TRICEPS_PRESSDOWN_ISOLATION,
                        ProgramRoleId.TRICEPS_OVERHEAD_ISOLATION,
                    ),
                    "Triceps isolation.",
                ),
            ),
        ),
        _workout(
            "lower",
            5,
            "Lower",
            ("hamstrings", "quads", "glutes"),
            (
                _req("lower_primary_hinge", 1, ProgramRoleId.PRIMARY_HINGE, "Primary hinge."),
                _req(
                    "lower_secondary_squat",
                    2,
                    ProgramRoleId.SECONDARY_SQUAT,
                    "Supporting squat.",
                ),
                _req(
                    "lower_hip_extension",
                    3,
                    ProgramRoleId.HIP_EXTENSION,
                    "Hip-extension compound.",
                ),
                _req(
                    "lower_quad_isolation",
                    4,
                    ProgramRoleId.QUAD_ISOLATION,
                    "Quad isolation.",
                ),
                _req(
                    "lower_hamstring_isolation",
                    5,
                    ProgramRoleId.HAMSTRING_ISOLATION,
                    "Hamstring isolation.",
                ),
                _req(
                    "lower_calf",
                    6,
                    ProgramRoleId.CALF_ISOLATION,
                    "Calf isolation.",
                ),
                _reqm(
                    "lower_glute_or_core",
                    7,
                    ProgramRoleId.GLUTE_ISOLATION,
                    (
                        ProgramRoleId.GLUTE_ISOLATION,
                        *HIP_ISOLATION_ROLES,
                        *CORE_ROLES,
                    ),
                    "Glute, hip, or core isolation.",
                ),
            ),
        ),
    ),
)

_PPL_6 = SplitSkeleton(
    split_id=SplitId.PPL_6,
    family=SplitFamily.PUSH_PULL_LEGS,
    days_per_week=6,
    aliases=("ppl", "ppl6", "six_day_ppl"),
    description="Six-day Push / Pull / Legs A/B rotation.",
    workouts=(
        _workout(
            "push_a",
            1,
            "Push A",
            ("chest", "shoulders", "triceps"),
            (
                _req(
                    "push_a_primary_horizontal_press",
                    1,
                    ProgramRoleId.PRIMARY_HORIZONTAL_PRESS,
                    "Primary horizontal press.",
                ),
                _reqm(
                    "push_a_secondary_press",
                    2,
                    ProgramRoleId.SECONDARY_VERTICAL_PRESS,
                    (
                        ProgramRoleId.SECONDARY_VERTICAL_PRESS,
                        ProgramRoleId.SECONDARY_HORIZONTAL_PRESS,
                    ),
                    "Supporting press.",
                ),
                _req(
                    "push_a_lateral_delt",
                    3,
                    ProgramRoleId.LATERAL_DELT_ISOLATION,
                    "Lateral delt isolation.",
                ),
                _req(
                    "push_a_triceps_pressdown",
                    4,
                    ProgramRoleId.TRICEPS_PRESSDOWN_ISOLATION,
                    "Triceps pressdown isolation.",
                ),
                _req(
                    "push_a_chest_isolation",
                    5,
                    ProgramRoleId.CHEST_ISOLATION,
                    "Chest isolation.",
                ),
                _reqm(
                    "push_a_rear_or_side_delt",
                    6,
                    ProgramRoleId.REAR_DELT_ISOLATION,
                    (
                        ProgramRoleId.REAR_DELT_ISOLATION,
                        ProgramRoleId.LATERAL_DELT_ISOLATION,
                    ),
                    "Rear or side delt isolation.",
                ),
            ),
        ),
        _workout(
            "pull_a",
            2,
            "Pull A",
            ("back", "biceps"),
            (
                _req(
                    "pull_a_primary_vertical_pull",
                    1,
                    ProgramRoleId.PRIMARY_VERTICAL_PULL,
                    "Primary vertical pull.",
                ),
                _req(
                    "pull_a_secondary_horizontal_pull",
                    2,
                    ProgramRoleId.SECONDARY_HORIZONTAL_PULL,
                    "Supporting horizontal pull.",
                ),
                _req(
                    "pull_a_biceps_neutral",
                    3,
                    ProgramRoleId.BICEPS_NEUTRAL_ISOLATION,
                    "Neutral-grip biceps isolation.",
                ),
                _req(
                    "pull_a_biceps_supinated",
                    4,
                    ProgramRoleId.BICEPS_SUPINATED_ISOLATION,
                    "Supinated biceps isolation.",
                ),
                _reqm(
                    "pull_a_lat_or_trap",
                    5,
                    ProgramRoleId.LAT_ISOLATION,
                    (ProgramRoleId.LAT_ISOLATION, ProgramRoleId.TRAP_ISOLATION),
                    "Lat or trap isolation.",
                ),
            ),
        ),
        _workout(
            "legs_a",
            3,
            "Legs A",
            ("quads", "hamstrings", "calves"),
            _LEGS_A_SLOTS,
        ),
        _workout(
            "push_b",
            4,
            "Push B",
            ("shoulders", "chest", "triceps"),
            (
                _req(
                    "push_b_primary_vertical_press",
                    1,
                    ProgramRoleId.PRIMARY_VERTICAL_PRESS,
                    "Primary vertical press.",
                ),
                _req(
                    "push_b_secondary_horizontal_press",
                    2,
                    ProgramRoleId.SECONDARY_HORIZONTAL_PRESS,
                    "Supporting horizontal press.",
                ),
                _req(
                    "push_b_triceps_pressdown",
                    3,
                    ProgramRoleId.TRICEPS_PRESSDOWN_ISOLATION,
                    "Triceps pressdown isolation.",
                ),
                _req(
                    "push_b_triceps_overhead",
                    4,
                    ProgramRoleId.TRICEPS_OVERHEAD_ISOLATION,
                    "Overhead triceps isolation.",
                ),
                _req(
                    "push_b_chest_isolation",
                    5,
                    ProgramRoleId.CHEST_ISOLATION,
                    "Chest isolation.",
                ),
                _reqm(
                    "push_b_rear_or_side_delt",
                    6,
                    ProgramRoleId.REAR_DELT_ISOLATION,
                    (
                        ProgramRoleId.REAR_DELT_ISOLATION,
                        ProgramRoleId.LATERAL_DELT_ISOLATION,
                    ),
                    "Rear or side delt isolation.",
                ),
            ),
        ),
        _workout(
            "pull_b",
            5,
            "Pull B",
            ("back", "biceps"),
            (
                _req(
                    "pull_b_primary_horizontal_pull",
                    1,
                    ProgramRoleId.PRIMARY_HORIZONTAL_PULL,
                    "Primary horizontal pull.",
                ),
                _req(
                    "pull_b_secondary_vertical_pull",
                    2,
                    ProgramRoleId.SECONDARY_VERTICAL_PULL,
                    "Supporting vertical pull.",
                ),
                _req(
                    "pull_b_biceps_supinated",
                    3,
                    ProgramRoleId.BICEPS_SUPINATED_ISOLATION,
                    "Supinated biceps isolation.",
                ),
                _req(
                    "pull_b_biceps_neutral",
                    4,
                    ProgramRoleId.BICEPS_NEUTRAL_ISOLATION,
                    "Neutral-grip biceps isolation.",
                ),
                _reqm(
                    "pull_b_lat_or_trap",
                    5,
                    ProgramRoleId.LAT_ISOLATION,
                    (ProgramRoleId.LAT_ISOLATION, ProgramRoleId.TRAP_ISOLATION),
                    "Lat or trap isolation.",
                ),
            ),
        ),
        _workout(
            "legs_b",
            6,
            "Legs B",
            ("hamstrings", "quads", "calves"),
            _LEGS_B_SLOTS,
        ),
    ),
)

_ARNOLD_6 = SplitSkeleton(
    split_id=SplitId.ARNOLD_6,
    family=SplitFamily.ARNOLD,
    days_per_week=6,
    aliases=("arnold", "arnold_split", "six_day_arnold"),
    description="Six-day Arnold-style Chest/Back, Shoulders/Arms, Legs rotation.",
    workouts=(
        _workout(
            "chest_back_a",
            1,
            "Chest & Back A",
            ("chest", "back"),
            (
                _req(
                    "cba_primary_horizontal_press",
                    1,
                    ProgramRoleId.PRIMARY_HORIZONTAL_PRESS,
                    "Primary horizontal press.",
                ),
                _req(
                    "cba_primary_horizontal_pull",
                    2,
                    ProgramRoleId.PRIMARY_HORIZONTAL_PULL,
                    "Primary horizontal pull.",
                ),
                _req(
                    "cba_secondary_vertical_pull",
                    3,
                    ProgramRoleId.SECONDARY_VERTICAL_PULL,
                    "Supporting vertical pull.",
                ),
                _req(
                    "cba_chest_isolation",
                    4,
                    ProgramRoleId.CHEST_ISOLATION,
                    "Chest isolation.",
                ),
                _reqm(
                    "cba_lat_or_trap",
                    5,
                    ProgramRoleId.LAT_ISOLATION,
                    (ProgramRoleId.LAT_ISOLATION, ProgramRoleId.TRAP_ISOLATION),
                    "Lat or trap isolation.",
                ),
                _reqm(
                    "cba_secondary_press",
                    6,
                    ProgramRoleId.SECONDARY_HORIZONTAL_PRESS,
                    (
                        ProgramRoleId.SECONDARY_HORIZONTAL_PRESS,
                        ProgramRoleId.CHEST_ISOLATION,
                    ),
                    "Second chest press or isolation.",
                ),
            ),
        ),
        _workout(
            "shoulders_arms_a",
            2,
            "Shoulders & Arms A",
            ("shoulders", "biceps", "triceps"),
            (
                _req(
                    "saa_primary_vertical_press",
                    1,
                    ProgramRoleId.PRIMARY_VERTICAL_PRESS,
                    "Primary vertical press.",
                ),
                _req(
                    "saa_lateral_delt",
                    2,
                    ProgramRoleId.LATERAL_DELT_ISOLATION,
                    "Lateral delt isolation.",
                ),
                _req(
                    "saa_biceps_supinated",
                    3,
                    ProgramRoleId.BICEPS_SUPINATED_ISOLATION,
                    "Supinated biceps isolation.",
                ),
                _req(
                    "saa_triceps_pressdown",
                    4,
                    ProgramRoleId.TRICEPS_PRESSDOWN_ISOLATION,
                    "Triceps pressdown isolation.",
                ),
                _reqm(
                    "saa_rear_or_side_delt",
                    5,
                    ProgramRoleId.REAR_DELT_ISOLATION,
                    (
                        ProgramRoleId.REAR_DELT_ISOLATION,
                        ProgramRoleId.LATERAL_DELT_ISOLATION,
                    ),
                    "Rear or side delt isolation.",
                ),
                _req(
                    "saa_biceps_neutral",
                    6,
                    ProgramRoleId.BICEPS_NEUTRAL_ISOLATION,
                    "Neutral-grip biceps isolation.",
                ),
            ),
        ),
        _workout(
            "legs_a",
            3,
            "Legs A",
            ("quads", "hamstrings", "calves"),
            _LEGS_A_SLOTS,
        ),
        _workout(
            "chest_back_b",
            4,
            "Chest & Back B",
            ("back", "chest"),
            (
                _req(
                    "cbb_primary_vertical_pull",
                    1,
                    ProgramRoleId.PRIMARY_VERTICAL_PULL,
                    "Primary vertical pull.",
                ),
                _req(
                    "cbb_secondary_horizontal_press",
                    2,
                    ProgramRoleId.SECONDARY_HORIZONTAL_PRESS,
                    "Supporting horizontal press.",
                ),
                _req(
                    "cbb_secondary_horizontal_pull",
                    3,
                    ProgramRoleId.SECONDARY_HORIZONTAL_PULL,
                    "Supporting horizontal pull.",
                ),
                _req(
                    "cbb_chest_isolation",
                    4,
                    ProgramRoleId.CHEST_ISOLATION,
                    "Chest isolation.",
                ),
                _reqm(
                    "cbb_lat_or_trap",
                    5,
                    ProgramRoleId.LAT_ISOLATION,
                    (ProgramRoleId.LAT_ISOLATION, ProgramRoleId.TRAP_ISOLATION),
                    "Lat or trap isolation.",
                ),
            ),
        ),
        _workout(
            "shoulders_arms_b",
            5,
            "Shoulders & Arms B",
            ("shoulders", "biceps", "triceps"),
            (
                _req(
                    "sab_secondary_vertical_press",
                    1,
                    ProgramRoleId.SECONDARY_VERTICAL_PRESS,
                    "Supporting vertical press.",
                ),
                _req(
                    "sab_lateral_delt",
                    2,
                    ProgramRoleId.LATERAL_DELT_ISOLATION,
                    "Lateral delt isolation.",
                ),
                _req(
                    "sab_biceps_neutral",
                    3,
                    ProgramRoleId.BICEPS_NEUTRAL_ISOLATION,
                    "Neutral-grip biceps isolation.",
                ),
                _req(
                    "sab_triceps_overhead",
                    4,
                    ProgramRoleId.TRICEPS_OVERHEAD_ISOLATION,
                    "Overhead triceps isolation.",
                ),
                _reqm(
                    "sab_rear_or_side_delt",
                    5,
                    ProgramRoleId.REAR_DELT_ISOLATION,
                    (
                        ProgramRoleId.REAR_DELT_ISOLATION,
                        ProgramRoleId.LATERAL_DELT_ISOLATION,
                    ),
                    "Rear or side delt isolation.",
                ),
                _req(
                    "sab_biceps_supinated",
                    6,
                    ProgramRoleId.BICEPS_SUPINATED_ISOLATION,
                    "Supinated biceps isolation.",
                ),
            ),
        ),
        _workout(
            "legs_b",
            6,
            "Legs B",
            ("hamstrings", "quads", "calves"),
            _LEGS_B_SLOTS,
        ),
    ),
)

_SPLIT_SKELETONS: tuple[SplitSkeleton, ...] = (
    _FULL_BODY_1,
    _FULL_BODY_AB_2,
    _UPPER_LOWER_FULL_3,
    _UPPER_LOWER_4,
    _PPL_UPPER_LOWER_5,
    _PPL_6,
    _ARNOLD_6,
)

_SPLIT_BY_ID: dict[str, SplitSkeleton] = {
    s.split_id.value: s for s in _SPLIT_SKELETONS
}

DEFAULT_SPLIT_BY_DAYS: Mapping[int, SplitId] = MappingProxyType(
    {
        1: SplitId.FULL_BODY_1,
        2: SplitId.FULL_BODY_AB_2,
        3: SplitId.UPPER_LOWER_FULL_3,
        4: SplitId.UPPER_LOWER_4,
        5: SplitId.PPL_UPPER_LOWER_5,
        6: SplitId.PPL_6,
    }
)

# Alias → SplitId; built once; ambiguous aliases omitted.
_ALIAS_TO_SPLIT: dict[str, SplitId] = {}
for _skeleton in _SPLIT_SKELETONS:
    for _alias in _skeleton.aliases:
        if _alias in _ALIAS_TO_SPLIT and _ALIAS_TO_SPLIT[_alias] != _skeleton.split_id:
            raise RuntimeError(f"ambiguous split alias at import: {_alias}")
        _ALIAS_TO_SPLIT[_alias] = _skeleton.split_id
    _ALIAS_TO_SPLIT[_skeleton.split_id.value] = _skeleton.split_id


def get_split_skeleton(split_id: SplitId | str) -> SplitSkeleton:
    key = split_id.value if isinstance(split_id, SplitId) else str(split_id).strip()
    try:
        return _SPLIT_BY_ID[key]
    except KeyError as exc:
        raise ValueError(f"unknown split_id: {key}") from exc


def list_split_skeletons(days_per_week: int | None = None) -> tuple[SplitSkeleton, ...]:
    if days_per_week is None:
        return _SPLIT_SKELETONS
    if days_per_week not in range(1, 7):
        raise ValueError("days_per_week must be between 1 and 6")
    return tuple(s for s in _SPLIT_SKELETONS if s.days_per_week == days_per_week)


def default_split_id_for_days(days_per_week: int) -> SplitId:
    try:
        return DEFAULT_SPLIT_BY_DAYS[days_per_week]
    except KeyError as exc:
        raise ValueError(
            f"no default split for days_per_week={days_per_week}"
        ) from exc


def resolve_split_id(value: str) -> SplitId:
    token = _norm_tag(value)
    if not token:
        raise ValueError("split id/alias must be non-empty")
    if token in _SPLIT_BY_ID:
        return SplitId(token)
    found = _ALIAS_TO_SPLIT.get(token)
    if found is None:
        raise ValueError(f"unknown split id or alias: {value}")
    return found


def validate_split_skeleton_registry() -> list[str]:
    issues: list[str] = []
    ids = [s.split_id.value for s in _SPLIT_SKELETONS]
    if len(ids) != len(set(ids)):
        issues.append("duplicate split_id in registry")
    if len(_SPLIT_SKELETONS) != len(SplitId):
        issues.append(
            f"expected {len(SplitId)} split skeletons, got {len(_SPLIT_SKELETONS)}"
        )
    for split_enum in SplitId:
        if split_enum.value not in _SPLIT_BY_ID:
            issues.append(f"missing skeleton for {split_enum.value}")
    if set(DEFAULT_SPLIT_BY_DAYS.keys()) != {1, 2, 3, 4, 5, 6}:
        issues.append("DEFAULT_SPLIT_BY_DAYS must contain exactly days 1–6")
    for days, split_id in DEFAULT_SPLIT_BY_DAYS.items():
        skeleton = _SPLIT_BY_ID.get(split_id.value)
        if skeleton is None:
            issues.append(f"default split missing skeleton: {split_id.value}")
            continue
        if skeleton.days_per_week != days:
            issues.append(
                f"default for {days} days points to {split_id.value} "
                f"with days_per_week={skeleton.days_per_week}"
            )
    alias_owners: dict[str, str] = {}
    for skeleton in _SPLIT_SKELETONS:
        for alias in skeleton.aliases:
            if alias in alias_owners and alias_owners[alias] != skeleton.split_id.value:
                issues.append(f"ambiguous alias {alias}")
            alias_owners[alias] = skeleton.split_id.value
            if alias == skeleton.split_id.value:
                continue
    return issues


def validate_catalog_role_coverage() -> list[str]:
    """Deterministic consistency checks vs the V2 exercise catalog (no ranking)."""
    from app.services.program_agent_v2_exercise_catalog import (
        QualityTier,
        list_v2_exercises,
        list_v2_exercises_for_equipment,
        list_v2_exercises_for_role,
    )
    from app.services.program_agent_v2_taxonomy import (
        FULL_GYM_EQUIPMENT,
        CatalogMovementType,
        MovementType,
    )

    issues: list[str] = []
    exercises = list_v2_exercises()
    full_gym = list_v2_exercises_for_equipment(sorted(FULL_GYM_EQUIPMENT))
    full_gym_ids = {ex.id for ex in full_gym}

    catalog_roles: set[str] = set()
    for ex in exercises:
        for role in ex.compatible_roles:
            catalog_roles.add(role.value)

    for role in catalog_roles:
        if role not in PROGRAM_ROLE_IDS:
            issues.append(f"catalog role not in ProgramRoleId: {role}")

    def _full_gym_non_niche(role: str) -> list:
        return [
            ex
            for ex in list_v2_exercises_for_role(role)
            if ex.id in full_gym_ids and ex.quality_tier != QualityTier.NICHE
        ]

    required_roles: set[str] = set()
    default_roles: set[str] = set()
    for skeleton in _SPLIT_SKELETONS:
        for workout in skeleton.workouts:
            for slot in workout.slots:
                default_roles.add(slot.default_role_id.value)
                if slot.required:
                    required_roles.add(slot.default_role_id.value)

    for role in sorted(required_roles):
        candidates = _full_gym_non_niche(role)
        if len(candidates) < 2:
            issues.append(
                f"required role {role} has fewer than 2 non-niche full-gym candidates "
                f"({len(candidates)})"
            )

    for role in sorted(default_roles):
        if not list_v2_exercises_for_role(role):
            issues.append(f"default role {role} has no compatible catalog exercise")

    for definition in list_role_definitions():
        role = definition.role_id.value
        matches = list(list_v2_exercises_for_role(role))
        if not matches:
            continue
        if definition.catalog_movement_type == CatalogMovementType.COMPOUND:
            if not any(ex.movement_type == MovementType.COMPOUND for ex in matches):
                issues.append(f"compound role {role} has no compound candidates")
        if definition.catalog_movement_type == CatalogMovementType.ISOLATION:
            if not any(ex.movement_type == MovementType.ISOLATION for ex in matches):
                issues.append(f"isolation role {role} has no isolation candidates")

    return issues
