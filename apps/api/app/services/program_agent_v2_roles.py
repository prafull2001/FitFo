"""Program Agent V2 Step 4 — canonical role definitions.

Defines programming jobs for each ProgramRoleId. Does not select exercises,
rank candidates, call models, or build Week 1 plans.
"""

from __future__ import annotations

import re
from typing import Iterable

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.services.program_agent_v2_taxonomy import (
    ACCESSORY_ROLES,
    COMPOUND_ROLES,
    MOVEMENT_FAMILIES,
    PAIN_TRIGGER_TAGS,
    PRIMARY_COMPOUND_ROLES,
    PROGRAM_ROLE_IDS,
    SECONDARY_COMPOUND_ROLES,
    SMALL_MUSCLE_ROLES,
    CatalogMovementType,
    FatigueCost,
    JacobRepRange,
    MovementFamily,
    PainTriggerTag,
    ProgramRoleId,
    RoleCategory,
    role_rep_range,
)

_SNAKE = re.compile(r"^[a-z][a-z0-9_]*$")
_TAG = re.compile(r"^[a-z][a-z0-9_]*$")

_FORBIDDEN_FAMILIES = frozenset(
    {"arms", "back", "legs", "miscellaneous", "weak_point"}
)


def _norm_tag(raw: object) -> str:
    s = str(raw or "").strip().lower().replace("-", "_").replace(" ", "_")
    while "__" in s:
        s = s.replace("__", "_")
    return s.strip("_")


def _frozen_tags(values: Iterable[object]) -> tuple[str, ...]:
    out: list[str] = []
    seen: set[str] = set()
    for item in values:
        tag = _norm_tag(item)
        if not tag or tag in seen:
            continue
        if not _TAG.fullmatch(tag):
            raise ValueError(f"invalid target tag: {tag!r}")
        seen.add(tag)
        out.append(tag)
    return tuple(out)


class ProgramRoleDefinition(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    role_id: ProgramRoleId
    label: str = Field(min_length=1)
    description: str = Field(min_length=1)
    category: RoleCategory
    movement_family: MovementFamily
    catalog_movement_type: CatalogMovementType
    primary_targets: tuple[str, ...] = Field(min_length=1)
    secondary_targets: tuple[str, ...] = ()
    rep_range: JacobRepRange
    order_tier: int = Field(ge=1, le=4)
    fatigue_cost: FatigueCost
    pain_trigger_tags: tuple[PainTriggerTag, ...] = ()

    @field_validator("label", "description")
    @classmethod
    def _trim_text(cls, v: str) -> str:
        text = str(v or "").strip()
        if not text:
            raise ValueError("must be non-empty")
        return text

    @field_validator("primary_targets", "secondary_targets", mode="before")
    @classmethod
    def _coerce_targets(cls, v: object) -> tuple[str, ...]:
        if v is None:
            return ()
        if isinstance(v, str):
            return _frozen_tags([v])
        if not isinstance(v, (list, tuple, set, frozenset)):
            raise ValueError("targets must be a collection of strings")
        return _frozen_tags(v)

    @field_validator("pain_trigger_tags", mode="before")
    @classmethod
    def _coerce_triggers(cls, v: object) -> tuple[PainTriggerTag, ...]:
        if v is None:
            return ()
        if not isinstance(v, (list, tuple, set, frozenset)):
            raise ValueError("pain_trigger_tags must be a collection")
        out: list[PainTriggerTag] = []
        seen: set[str] = set()
        for item in v:
            tag = item.value if isinstance(item, PainTriggerTag) else str(item).strip()
            if tag in seen:
                continue
            if tag not in PAIN_TRIGGER_TAGS:
                raise ValueError(f"unknown pain_trigger_tag: {tag}")
            seen.add(tag)
            out.append(PainTriggerTag(tag))
        return tuple(out)

    @model_validator(mode="after")
    def _cross_check(self) -> ProgramRoleDefinition:
        if self.movement_family.value in _FORBIDDEN_FAMILIES:
            raise ValueError(
                f"vague movement_family not allowed: {self.movement_family.value}"
            )
        if self.movement_family.value not in MOVEMENT_FAMILIES:
            raise ValueError(
                f"unknown movement_family: {self.movement_family.value}"
            )
        expected = role_rep_range(self.role_id)
        if self.rep_range != expected:
            raise ValueError(
                f"rep_range for {self.role_id.value} must be {expected.value}, "
                f"got {self.rep_range.value}"
            )
        return self


def _def(
    role_id: ProgramRoleId,
    *,
    label: str,
    description: str,
    category: RoleCategory,
    movement_family: MovementFamily,
    catalog_movement_type: CatalogMovementType,
    primary_targets: tuple[str, ...] | list[str],
    secondary_targets: tuple[str, ...] | list[str] = (),
    order_tier: int,
    fatigue_cost: FatigueCost,
    pain_trigger_tags: tuple[PainTriggerTag, ...] | list[PainTriggerTag] = (),
) -> ProgramRoleDefinition:
    return ProgramRoleDefinition(
        role_id=role_id,
        label=label,
        description=description,
        category=category,
        movement_family=movement_family,
        catalog_movement_type=catalog_movement_type,
        primary_targets=tuple(primary_targets),
        secondary_targets=tuple(secondary_targets),
        rep_range=role_rep_range(role_id),
        order_tier=order_tier,
        fatigue_cost=fatigue_cost,
        pain_trigger_tags=tuple(pain_trigger_tags),
    )


_ROLE_DEFINITIONS: tuple[ProgramRoleDefinition, ...] = (
    # PRIMARY
    _def(
        ProgramRoleId.PRIMARY_HORIZONTAL_PRESS,
        label="Primary horizontal press",
        description="Main heavy horizontal pressing compound for the session.",
        category=RoleCategory.PRIMARY_COMPOUND,
        movement_family=MovementFamily.HORIZONTAL_PRESS,
        catalog_movement_type=CatalogMovementType.COMPOUND,
        primary_targets=("chest",),
        secondary_targets=("triceps", "front_delts"),
        order_tier=1,
        fatigue_cost=FatigueCost.HIGH,
        pain_trigger_tags=(PainTriggerTag.HORIZONTAL_PRESSING,),
    ),
    _def(
        ProgramRoleId.PRIMARY_VERTICAL_PRESS,
        label="Primary vertical press",
        description="Main heavy overhead pressing compound for the session.",
        category=RoleCategory.PRIMARY_COMPOUND,
        movement_family=MovementFamily.VERTICAL_PRESS,
        catalog_movement_type=CatalogMovementType.COMPOUND,
        primary_targets=("front_delts",),
        secondary_targets=("triceps",),
        order_tier=1,
        fatigue_cost=FatigueCost.HIGH,
        pain_trigger_tags=(PainTriggerTag.OVERHEAD_PRESSING,),
    ),
    _def(
        ProgramRoleId.PRIMARY_HORIZONTAL_PULL,
        label="Primary horizontal pull",
        description="Main heavy horizontal pulling compound for the session.",
        category=RoleCategory.PRIMARY_COMPOUND,
        movement_family=MovementFamily.HORIZONTAL_PULL,
        catalog_movement_type=CatalogMovementType.COMPOUND,
        primary_targets=("upper_back", "lats"),
        secondary_targets=("biceps", "rear_delts"),
        order_tier=1,
        fatigue_cost=FatigueCost.HIGH,
        pain_trigger_tags=(PainTriggerTag.PULLING,),
    ),
    _def(
        ProgramRoleId.PRIMARY_VERTICAL_PULL,
        label="Primary vertical pull",
        description="Main heavy vertical pulling compound for the session.",
        category=RoleCategory.PRIMARY_COMPOUND,
        movement_family=MovementFamily.VERTICAL_PULL,
        catalog_movement_type=CatalogMovementType.COMPOUND,
        primary_targets=("lats",),
        secondary_targets=("biceps", "upper_back"),
        order_tier=1,
        fatigue_cost=FatigueCost.HIGH,
        pain_trigger_tags=(PainTriggerTag.PULLING,),
    ),
    _def(
        ProgramRoleId.PRIMARY_SQUAT,
        label="Primary squat",
        description="Main heavy knee-dominant lower compound for the session.",
        category=RoleCategory.PRIMARY_COMPOUND,
        movement_family=MovementFamily.SQUAT,
        catalog_movement_type=CatalogMovementType.COMPOUND,
        primary_targets=("quads", "glutes"),
        secondary_targets=("adductors",),
        order_tier=1,
        fatigue_cost=FatigueCost.HIGH,
        pain_trigger_tags=(PainTriggerTag.SQUATTING_DEEP_KNEE_BEND,),
    ),
    _def(
        ProgramRoleId.PRIMARY_HINGE,
        label="Primary hinge",
        description="Main heavy hip-hinge compound for the session.",
        category=RoleCategory.PRIMARY_COMPOUND,
        movement_family=MovementFamily.HINGE,
        catalog_movement_type=CatalogMovementType.COMPOUND,
        primary_targets=("hamstrings", "glutes"),
        secondary_targets=("lower_back",),
        order_tier=1,
        fatigue_cost=FatigueCost.HIGH,
        pain_trigger_tags=(PainTriggerTag.HIP_HINGING,),
    ),
    # SECONDARY
    _def(
        ProgramRoleId.SECONDARY_HORIZONTAL_PRESS,
        label="Secondary horizontal press",
        description="Supporting horizontal press after the primary compound.",
        category=RoleCategory.SECONDARY_COMPOUND,
        movement_family=MovementFamily.HORIZONTAL_PRESS,
        catalog_movement_type=CatalogMovementType.COMPOUND,
        primary_targets=("chest",),
        secondary_targets=("triceps", "front_delts"),
        order_tier=2,
        fatigue_cost=FatigueCost.MEDIUM,
        pain_trigger_tags=(PainTriggerTag.HORIZONTAL_PRESSING,),
    ),
    _def(
        ProgramRoleId.SECONDARY_VERTICAL_PRESS,
        label="Secondary vertical press",
        description="Supporting overhead press after the primary compound.",
        category=RoleCategory.SECONDARY_COMPOUND,
        movement_family=MovementFamily.VERTICAL_PRESS,
        catalog_movement_type=CatalogMovementType.COMPOUND,
        primary_targets=("front_delts",),
        secondary_targets=("triceps",),
        order_tier=2,
        fatigue_cost=FatigueCost.MEDIUM,
        pain_trigger_tags=(PainTriggerTag.OVERHEAD_PRESSING,),
    ),
    _def(
        ProgramRoleId.SECONDARY_HORIZONTAL_PULL,
        label="Secondary horizontal pull",
        description="Supporting horizontal pull after the primary compound.",
        category=RoleCategory.SECONDARY_COMPOUND,
        movement_family=MovementFamily.HORIZONTAL_PULL,
        catalog_movement_type=CatalogMovementType.COMPOUND,
        primary_targets=("upper_back", "lats"),
        secondary_targets=("biceps", "rear_delts"),
        order_tier=2,
        fatigue_cost=FatigueCost.MEDIUM,
        pain_trigger_tags=(PainTriggerTag.PULLING,),
    ),
    _def(
        ProgramRoleId.SECONDARY_VERTICAL_PULL,
        label="Secondary vertical pull",
        description="Supporting vertical pull after the primary compound.",
        category=RoleCategory.SECONDARY_COMPOUND,
        movement_family=MovementFamily.VERTICAL_PULL,
        catalog_movement_type=CatalogMovementType.COMPOUND,
        primary_targets=("lats",),
        secondary_targets=("biceps", "upper_back"),
        order_tier=2,
        fatigue_cost=FatigueCost.MEDIUM,
        pain_trigger_tags=(PainTriggerTag.PULLING,),
    ),
    _def(
        ProgramRoleId.SECONDARY_SQUAT,
        label="Secondary squat",
        description="Supporting knee-dominant lower compound.",
        category=RoleCategory.SECONDARY_COMPOUND,
        movement_family=MovementFamily.SQUAT,
        catalog_movement_type=CatalogMovementType.COMPOUND,
        primary_targets=("quads", "glutes"),
        secondary_targets=("adductors",),
        order_tier=2,
        fatigue_cost=FatigueCost.MEDIUM,
        pain_trigger_tags=(PainTriggerTag.SQUATTING_DEEP_KNEE_BEND,),
    ),
    _def(
        ProgramRoleId.SECONDARY_HINGE,
        label="Secondary hinge",
        description="Supporting hip-hinge compound.",
        category=RoleCategory.SECONDARY_COMPOUND,
        movement_family=MovementFamily.HINGE,
        catalog_movement_type=CatalogMovementType.COMPOUND,
        primary_targets=("hamstrings", "glutes"),
        secondary_targets=("lower_back",),
        order_tier=2,
        fatigue_cost=FatigueCost.MEDIUM,
        pain_trigger_tags=(PainTriggerTag.HIP_HINGING,),
    ),
    _def(
        ProgramRoleId.SINGLE_LEG_KNEE_DOMINANT,
        label="Single-leg knee dominant",
        description="Unilateral knee-dominant compound for balance and volume.",
        category=RoleCategory.SECONDARY_COMPOUND,
        movement_family=MovementFamily.SINGLE_LEG,
        catalog_movement_type=CatalogMovementType.COMPOUND,
        primary_targets=("quads", "glutes"),
        secondary_targets=(),
        order_tier=2,
        fatigue_cost=FatigueCost.MEDIUM,
        pain_trigger_tags=(
            PainTriggerTag.LUNGING,
            PainTriggerTag.SQUATTING_DEEP_KNEE_BEND,
        ),
    ),
    _def(
        ProgramRoleId.HIP_EXTENSION,
        label="Hip extension",
        description="Glute-biased hip-extension compound.",
        category=RoleCategory.SECONDARY_COMPOUND,
        movement_family=MovementFamily.HIP_EXTENSION,
        catalog_movement_type=CatalogMovementType.COMPOUND,
        primary_targets=("glutes",),
        secondary_targets=("hamstrings",),
        order_tier=2,
        fatigue_cost=FatigueCost.MEDIUM,
        pain_trigger_tags=(PainTriggerTag.HIP_HINGING,),
    ),
    # ACCESSORIES
    _def(
        ProgramRoleId.CHEST_ISOLATION,
        label="Chest isolation",
        description="Direct chest fly / isolation volume.",
        category=RoleCategory.ACCESSORY,
        movement_family=MovementFamily.CHEST_FLY,
        catalog_movement_type=CatalogMovementType.ISOLATION,
        primary_targets=("chest",),
        order_tier=3,
        fatigue_cost=FatigueCost.LOW,
        pain_trigger_tags=(PainTriggerTag.HORIZONTAL_PRESSING,),
    ),
    _def(
        ProgramRoleId.LAT_ISOLATION,
        label="Lat isolation",
        description="Direct lat stretch / shoulder-extension isolation.",
        category=RoleCategory.ACCESSORY,
        movement_family=MovementFamily.SHOULDER_EXTENSION,
        catalog_movement_type=CatalogMovementType.ISOLATION,
        primary_targets=("lats",),
        order_tier=3,
        fatigue_cost=FatigueCost.LOW,
        pain_trigger_tags=(PainTriggerTag.PULLING,),
    ),
    _def(
        ProgramRoleId.BICEPS_SUPINATED_ISOLATION,
        label="Biceps (supinated) isolation",
        description="Supinated elbow-flexion isolation for biceps.",
        category=RoleCategory.ACCESSORY,
        movement_family=MovementFamily.ELBOW_FLEXION_SUPINATED,
        catalog_movement_type=CatalogMovementType.ISOLATION,
        primary_targets=("biceps",),
        order_tier=3,
        fatigue_cost=FatigueCost.LOW,
        pain_trigger_tags=(PainTriggerTag.CURLS_OR_EXTENSIONS,),
    ),
    _def(
        ProgramRoleId.BICEPS_NEUTRAL_ISOLATION,
        label="Biceps (neutral) isolation",
        description="Neutral-grip elbow-flexion isolation for brachialis emphasis.",
        category=RoleCategory.ACCESSORY,
        movement_family=MovementFamily.ELBOW_FLEXION_NEUTRAL,
        catalog_movement_type=CatalogMovementType.ISOLATION,
        primary_targets=("brachialis", "brachioradialis"),
        secondary_targets=("biceps",),
        order_tier=3,
        fatigue_cost=FatigueCost.LOW,
        pain_trigger_tags=(PainTriggerTag.CURLS_OR_EXTENSIONS,),
    ),
    _def(
        ProgramRoleId.TRICEPS_PRESSDOWN_ISOLATION,
        label="Triceps pressdown isolation",
        description="Pressdown-pattern elbow-extension isolation.",
        category=RoleCategory.ACCESSORY,
        movement_family=MovementFamily.ELBOW_EXTENSION_PRESSDOWN,
        catalog_movement_type=CatalogMovementType.ISOLATION,
        primary_targets=("triceps",),
        order_tier=3,
        fatigue_cost=FatigueCost.LOW,
        pain_trigger_tags=(PainTriggerTag.CURLS_OR_EXTENSIONS,),
    ),
    _def(
        ProgramRoleId.TRICEPS_OVERHEAD_ISOLATION,
        label="Triceps overhead isolation",
        description="Overhead elbow-extension isolation for long-head emphasis.",
        category=RoleCategory.ACCESSORY,
        movement_family=MovementFamily.ELBOW_EXTENSION_OVERHEAD,
        catalog_movement_type=CatalogMovementType.ISOLATION,
        primary_targets=("triceps",),
        order_tier=3,
        fatigue_cost=FatigueCost.LOW,
        pain_trigger_tags=(PainTriggerTag.CURLS_OR_EXTENSIONS,),
    ),
    _def(
        ProgramRoleId.QUAD_ISOLATION,
        label="Quad isolation",
        description="Direct knee-extension isolation for quads.",
        category=RoleCategory.ACCESSORY,
        movement_family=MovementFamily.KNEE_EXTENSION,
        catalog_movement_type=CatalogMovementType.ISOLATION,
        primary_targets=("quads",),
        order_tier=3,
        fatigue_cost=FatigueCost.LOW,
        pain_trigger_tags=(),
    ),
    _def(
        ProgramRoleId.HAMSTRING_ISOLATION,
        label="Hamstring isolation",
        description="Direct knee-flexion isolation for hamstrings.",
        category=RoleCategory.ACCESSORY,
        movement_family=MovementFamily.KNEE_FLEXION,
        catalog_movement_type=CatalogMovementType.ISOLATION,
        primary_targets=("hamstrings",),
        order_tier=3,
        fatigue_cost=FatigueCost.LOW,
        pain_trigger_tags=(),
    ),
    _def(
        ProgramRoleId.GLUTE_ISOLATION,
        label="Glute isolation",
        description="Direct glute isolation without a heavy compound hinge.",
        category=RoleCategory.ACCESSORY,
        movement_family=MovementFamily.GLUTE_ISOLATION,
        catalog_movement_type=CatalogMovementType.ISOLATION,
        primary_targets=("glutes",),
        order_tier=3,
        fatigue_cost=FatigueCost.LOW,
        pain_trigger_tags=(),
    ),
    _def(
        ProgramRoleId.TRAP_ISOLATION,
        label="Trap isolation",
        description="Scapular-elevation isolation for upper traps.",
        category=RoleCategory.ACCESSORY,
        movement_family=MovementFamily.SCAPULAR_ELEVATION,
        catalog_movement_type=CatalogMovementType.ISOLATION,
        primary_targets=("traps",),
        order_tier=3,
        fatigue_cost=FatigueCost.LOW,
        pain_trigger_tags=(PainTriggerTag.PULLING,),
    ),
    # SMALL MUSCLE
    _def(
        ProgramRoleId.LATERAL_DELT_ISOLATION,
        label="Lateral delt isolation",
        description="Low-load lateral raise volume for side delts.",
        category=RoleCategory.SMALL_MUSCLE,
        movement_family=MovementFamily.LATERAL_RAISE,
        catalog_movement_type=CatalogMovementType.ISOLATION,
        primary_targets=("lateral_delts",),
        order_tier=4,
        fatigue_cost=FatigueCost.LOW,
        pain_trigger_tags=(),
    ),
    _def(
        ProgramRoleId.REAR_DELT_ISOLATION,
        label="Rear delt isolation",
        description="Low-load rear-delt work for shoulder balance.",
        category=RoleCategory.SMALL_MUSCLE,
        movement_family=MovementFamily.REAR_DELT,
        catalog_movement_type=CatalogMovementType.ISOLATION,
        primary_targets=("rear_delts",),
        secondary_targets=("upper_back",),
        order_tier=4,
        fatigue_cost=FatigueCost.LOW,
        pain_trigger_tags=(PainTriggerTag.PULLING,),
    ),
    _def(
        ProgramRoleId.CALF_ISOLATION,
        label="Calf isolation",
        description="Direct calf raise volume.",
        category=RoleCategory.SMALL_MUSCLE,
        movement_family=MovementFamily.CALF_RAISE,
        catalog_movement_type=CatalogMovementType.ISOLATION,
        primary_targets=("calves",),
        order_tier=4,
        fatigue_cost=FatigueCost.LOW,
        pain_trigger_tags=(),
    ),
    _def(
        ProgramRoleId.HIP_ADDUCTION_ISOLATION,
        label="Hip adduction isolation",
        description="Direct adductor isolation.",
        category=RoleCategory.SMALL_MUSCLE,
        movement_family=MovementFamily.HIP_ADDUCTION,
        catalog_movement_type=CatalogMovementType.ISOLATION,
        primary_targets=("adductors",),
        order_tier=4,
        fatigue_cost=FatigueCost.LOW,
        pain_trigger_tags=(),
    ),
    _def(
        ProgramRoleId.HIP_ABDUCTION_ISOLATION,
        label="Hip abduction isolation",
        description="Direct glute-medius / abductor isolation.",
        category=RoleCategory.SMALL_MUSCLE,
        movement_family=MovementFamily.HIP_ABDUCTION,
        catalog_movement_type=CatalogMovementType.ISOLATION,
        primary_targets=("glute_medius", "abductors"),
        order_tier=4,
        fatigue_cost=FatigueCost.LOW,
        pain_trigger_tags=(),
    ),
    _def(
        ProgramRoleId.CORE_FLEXION,
        label="Core flexion",
        description="Trunk-flexion core work.",
        category=RoleCategory.SMALL_MUSCLE,
        movement_family=MovementFamily.TRUNK_FLEXION,
        catalog_movement_type=CatalogMovementType.ISOLATION,
        primary_targets=("abs",),
        order_tier=4,
        fatigue_cost=FatigueCost.LOW,
        pain_trigger_tags=(),
    ),
    _def(
        ProgramRoleId.CORE_ANTI_EXTENSION,
        label="Core anti-extension",
        description="Anti-extension core work for deep trunk stability.",
        category=RoleCategory.SMALL_MUSCLE,
        movement_family=MovementFamily.ANTI_EXTENSION,
        catalog_movement_type=CatalogMovementType.ISOLATION,
        primary_targets=("abs", "deep_core"),
        order_tier=4,
        fatigue_cost=FatigueCost.LOW,
        pain_trigger_tags=(),
    ),
)

_ROLE_BY_ID: dict[str, ProgramRoleDefinition] = {
    d.role_id.value: d for d in _ROLE_DEFINITIONS
}

# Ordered priority tuples — use these for RoleSlotSpec.allowed_role_ids.
# frozenset views are derived for membership/validation only.
UPPER_COMPOUND_ROLES: tuple[ProgramRoleId, ...] = (
    ProgramRoleId.PRIMARY_HORIZONTAL_PRESS,
    ProgramRoleId.PRIMARY_VERTICAL_PRESS,
    ProgramRoleId.PRIMARY_HORIZONTAL_PULL,
    ProgramRoleId.PRIMARY_VERTICAL_PULL,
    ProgramRoleId.SECONDARY_HORIZONTAL_PRESS,
    ProgramRoleId.SECONDARY_VERTICAL_PRESS,
    ProgramRoleId.SECONDARY_HORIZONTAL_PULL,
    ProgramRoleId.SECONDARY_VERTICAL_PULL,
)

LOWER_COMPOUND_ROLES: tuple[ProgramRoleId, ...] = (
    ProgramRoleId.PRIMARY_SQUAT,
    ProgramRoleId.PRIMARY_HINGE,
    ProgramRoleId.SECONDARY_SQUAT,
    ProgramRoleId.SECONDARY_HINGE,
    ProgramRoleId.SINGLE_LEG_KNEE_DOMINANT,
    ProgramRoleId.HIP_EXTENSION,
)

CHEST_PRIORITY_ROLES: tuple[ProgramRoleId, ...] = (
    ProgramRoleId.SECONDARY_HORIZONTAL_PRESS,
    ProgramRoleId.CHEST_ISOLATION,
)

BACK_PRIORITY_ROLES: tuple[ProgramRoleId, ...] = (
    ProgramRoleId.SECONDARY_HORIZONTAL_PULL,
    ProgramRoleId.SECONDARY_VERTICAL_PULL,
    ProgramRoleId.LAT_ISOLATION,
    ProgramRoleId.REAR_DELT_ISOLATION,
)

SHOULDER_PRIORITY_ROLES: tuple[ProgramRoleId, ...] = (
    ProgramRoleId.SECONDARY_VERTICAL_PRESS,
    ProgramRoleId.LATERAL_DELT_ISOLATION,
    ProgramRoleId.REAR_DELT_ISOLATION,
)

ARM_PRIORITY_ROLES: tuple[ProgramRoleId, ...] = (
    ProgramRoleId.BICEPS_SUPINATED_ISOLATION,
    ProgramRoleId.BICEPS_NEUTRAL_ISOLATION,
    ProgramRoleId.TRICEPS_PRESSDOWN_ISOLATION,
    ProgramRoleId.TRICEPS_OVERHEAD_ISOLATION,
)

QUAD_PRIORITY_ROLES: tuple[ProgramRoleId, ...] = (
    ProgramRoleId.PRIMARY_SQUAT,
    ProgramRoleId.SECONDARY_SQUAT,
    ProgramRoleId.SINGLE_LEG_KNEE_DOMINANT,
    ProgramRoleId.QUAD_ISOLATION,
)

HAMSTRING_PRIORITY_ROLES: tuple[ProgramRoleId, ...] = (
    ProgramRoleId.PRIMARY_HINGE,
    ProgramRoleId.SECONDARY_HINGE,
    ProgramRoleId.HAMSTRING_ISOLATION,
)

GLUTE_PRIORITY_ROLES: tuple[ProgramRoleId, ...] = (
    ProgramRoleId.HIP_EXTENSION,
    ProgramRoleId.GLUTE_ISOLATION,
    ProgramRoleId.HIP_ABDUCTION_ISOLATION,
)

CORE_ROLES: tuple[ProgramRoleId, ...] = (
    ProgramRoleId.CORE_FLEXION,
    ProgramRoleId.CORE_ANTI_EXTENSION,
)

# Hip abduction/adduction. ROLE_COVERAGE_REQUIREMENTS forces the catalog to
# carry candidates for both, so they must be reachable from some slot.
HIP_ISOLATION_ROLES: tuple[ProgramRoleId, ...] = (
    ProgramRoleId.HIP_ABDUCTION_ISOLATION,
    ProgramRoleId.HIP_ADDUCTION_ISOLATION,
)

FULL_BODY_OPTIONAL_ROLES: tuple[ProgramRoleId, ...] = (
    ProgramRoleId.CHEST_ISOLATION,
    ProgramRoleId.LAT_ISOLATION,
    ProgramRoleId.LATERAL_DELT_ISOLATION,
    ProgramRoleId.BICEPS_SUPINATED_ISOLATION,
    ProgramRoleId.TRICEPS_PRESSDOWN_ISOLATION,
    ProgramRoleId.CALF_ISOLATION,
    # Direct leg isolation: without these a full-body split can only reach
    # hamstrings and quads through its compound hinge and squat slots.
    ProgramRoleId.HAMSTRING_ISOLATION,
    ProgramRoleId.QUAD_ISOLATION,
    ProgramRoleId.CORE_FLEXION,
    ProgramRoleId.CORE_ANTI_EXTENSION,
)

UPPER_COMPOUND_ROLE_SET: frozenset[ProgramRoleId] = frozenset(UPPER_COMPOUND_ROLES)
LOWER_COMPOUND_ROLE_SET: frozenset[ProgramRoleId] = frozenset(LOWER_COMPOUND_ROLES)
CHEST_PRIORITY_ROLE_SET: frozenset[ProgramRoleId] = frozenset(CHEST_PRIORITY_ROLES)
BACK_PRIORITY_ROLE_SET: frozenset[ProgramRoleId] = frozenset(BACK_PRIORITY_ROLES)
SHOULDER_PRIORITY_ROLE_SET: frozenset[ProgramRoleId] = frozenset(
    SHOULDER_PRIORITY_ROLES
)
ARM_PRIORITY_ROLE_SET: frozenset[ProgramRoleId] = frozenset(ARM_PRIORITY_ROLES)
QUAD_PRIORITY_ROLE_SET: frozenset[ProgramRoleId] = frozenset(QUAD_PRIORITY_ROLES)
HAMSTRING_PRIORITY_ROLE_SET: frozenset[ProgramRoleId] = frozenset(
    HAMSTRING_PRIORITY_ROLES
)
GLUTE_PRIORITY_ROLE_SET: frozenset[ProgramRoleId] = frozenset(GLUTE_PRIORITY_ROLES)
CORE_ROLE_SET: frozenset[ProgramRoleId] = frozenset(CORE_ROLES)
FULL_BODY_OPTIONAL_ROLE_SET: frozenset[ProgramRoleId] = frozenset(
    FULL_BODY_OPTIONAL_ROLES
)

_ROLE_GROUPS: dict[str, tuple[ProgramRoleId, ...]] = {
    "UPPER_COMPOUND_ROLES": UPPER_COMPOUND_ROLES,
    "LOWER_COMPOUND_ROLES": LOWER_COMPOUND_ROLES,
    "CHEST_PRIORITY_ROLES": CHEST_PRIORITY_ROLES,
    "BACK_PRIORITY_ROLES": BACK_PRIORITY_ROLES,
    "SHOULDER_PRIORITY_ROLES": SHOULDER_PRIORITY_ROLES,
    "ARM_PRIORITY_ROLES": ARM_PRIORITY_ROLES,
    "QUAD_PRIORITY_ROLES": QUAD_PRIORITY_ROLES,
    "HAMSTRING_PRIORITY_ROLES": HAMSTRING_PRIORITY_ROLES,
    "GLUTE_PRIORITY_ROLES": GLUTE_PRIORITY_ROLES,
    "CORE_ROLES": CORE_ROLES,
    "FULL_BODY_OPTIONAL_ROLES": FULL_BODY_OPTIONAL_ROLES,
}


def get_role_definition(role_id: ProgramRoleId | str) -> ProgramRoleDefinition:
    key = role_id.value if isinstance(role_id, ProgramRoleId) else str(role_id).strip()
    try:
        return _ROLE_BY_ID[key]
    except KeyError as exc:
        raise ValueError(f"unknown role_id: {key}") from exc


def list_role_definitions() -> tuple[ProgramRoleDefinition, ...]:
    return _ROLE_DEFINITIONS


def validate_program_role_registry() -> list[str]:
    issues: list[str] = []
    ids = [d.role_id.value for d in _ROLE_DEFINITIONS]
    if len(ids) != len(set(ids)):
        issues.append("duplicate role_id in registry")
    for role in ProgramRoleId:
        if role.value not in _ROLE_BY_ID:
            issues.append(f"missing definition for {role.value}")
    for role_id, definition in _ROLE_BY_ID.items():
        if role_id not in PROGRAM_ROLE_IDS:
            issues.append(f"unknown role in registry: {role_id}")
        if not _SNAKE.fullmatch(role_id):
            issues.append(f"role_id not snake_case: {role_id}")
        expected_range = role_rep_range(role_id)
        if definition.rep_range != expected_range:
            issues.append(
                f"{role_id}: rep_range {definition.rep_range.value} "
                f"!= {expected_range.value}"
            )
        if role_id in PRIMARY_COMPOUND_ROLES:
            if definition.category != RoleCategory.PRIMARY_COMPOUND:
                issues.append(f"{role_id}: category must be primary_compound")
            if definition.order_tier != 1:
                issues.append(f"{role_id}: order_tier must be 1")
            if definition.catalog_movement_type != CatalogMovementType.COMPOUND:
                issues.append(f"{role_id}: expected compound movement type")
        elif role_id in SECONDARY_COMPOUND_ROLES:
            if definition.category != RoleCategory.SECONDARY_COMPOUND:
                issues.append(f"{role_id}: category must be secondary_compound")
            if definition.order_tier != 2:
                issues.append(f"{role_id}: order_tier must be 2")
            if definition.catalog_movement_type != CatalogMovementType.COMPOUND:
                issues.append(f"{role_id}: expected compound movement type")
        elif role_id in SMALL_MUSCLE_ROLES:
            if definition.category != RoleCategory.SMALL_MUSCLE:
                issues.append(f"{role_id}: category must be small_muscle")
            if definition.order_tier != 4:
                issues.append(f"{role_id}: order_tier must be 4")
            if definition.catalog_movement_type != CatalogMovementType.ISOLATION:
                issues.append(f"{role_id}: expected isolation movement type")
        elif role_id in ACCESSORY_ROLES:
            if definition.category != RoleCategory.ACCESSORY:
                issues.append(f"{role_id}: category must be accessory")
            if definition.order_tier != 3:
                issues.append(f"{role_id}: order_tier must be 3")
            if definition.catalog_movement_type != CatalogMovementType.ISOLATION:
                issues.append(f"{role_id}: expected isolation movement type")
        for tag in definition.pain_trigger_tags:
            if tag.value not in PAIN_TRIGGER_TAGS:
                issues.append(f"{role_id}: non-canonical pain trigger {tag.value}")
        for tag in (*definition.primary_targets, *definition.secondary_targets):
            if tag != _norm_tag(tag) or not _TAG.fullmatch(tag):
                issues.append(f"{role_id}: non-normalized target {tag!r}")
        if definition.movement_family.value not in MOVEMENT_FAMILIES:
            issues.append(
                f"{role_id}: non-canonical movement_family "
                f"{definition.movement_family.value}"
            )
        if definition.movement_family.value in _FORBIDDEN_FAMILIES:
            issues.append(
                f"{role_id}: vague movement_family "
                f"{definition.movement_family.value}"
            )
    for name, group in _ROLE_GROUPS.items():
        if not isinstance(group, tuple):
            issues.append(f"{name}: must be an ordered tuple")
        values = [r.value for r in group]
        if len(values) != len(set(values)):
            issues.append(f"{name}: duplicate roles")
        for role in group:
            if role.value not in PROGRAM_ROLE_IDS:
                issues.append(f"{name}: invalid role {role.value}")
    # Immutability: registry mapping must not be the public return type.
    if len(_ROLE_DEFINITIONS) != len(ProgramRoleId):
        issues.append(
            f"expected {len(ProgramRoleId)} definitions, got {len(_ROLE_DEFINITIONS)}"
        )
    _ = COMPOUND_ROLES  # keep import intentional for category coverage
    return issues
