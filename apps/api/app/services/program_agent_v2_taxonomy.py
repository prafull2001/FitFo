"""Program Agent V2 shared taxonomy — roles, equipment, pain tags, rep ranges.

Neutral source of truth for Step 3 contracts, the V2 exercise catalog, and
upcoming Step 4 split/role skeletons. Does not select exercises or call models.
"""

from __future__ import annotations

from enum import Enum


class ProgramRoleId(str, Enum):
    PRIMARY_HORIZONTAL_PRESS = "primary_horizontal_press"
    PRIMARY_VERTICAL_PRESS = "primary_vertical_press"
    PRIMARY_HORIZONTAL_PULL = "primary_horizontal_pull"
    PRIMARY_VERTICAL_PULL = "primary_vertical_pull"
    PRIMARY_SQUAT = "primary_squat"
    PRIMARY_HINGE = "primary_hinge"
    SECONDARY_HORIZONTAL_PRESS = "secondary_horizontal_press"
    SECONDARY_VERTICAL_PRESS = "secondary_vertical_press"
    SECONDARY_HORIZONTAL_PULL = "secondary_horizontal_pull"
    SECONDARY_VERTICAL_PULL = "secondary_vertical_pull"
    SECONDARY_SQUAT = "secondary_squat"
    SECONDARY_HINGE = "secondary_hinge"
    SINGLE_LEG_KNEE_DOMINANT = "single_leg_knee_dominant"
    HIP_EXTENSION = "hip_extension"
    CHEST_ISOLATION = "chest_isolation"
    LAT_ISOLATION = "lat_isolation"
    GLUTE_ISOLATION = "glute_isolation"
    BICEPS_SUPINATED_ISOLATION = "biceps_supinated_isolation"
    BICEPS_NEUTRAL_ISOLATION = "biceps_neutral_isolation"
    TRICEPS_PRESSDOWN_ISOLATION = "triceps_pressdown_isolation"
    TRICEPS_OVERHEAD_ISOLATION = "triceps_overhead_isolation"
    QUAD_ISOLATION = "quad_isolation"
    HAMSTRING_ISOLATION = "hamstring_isolation"
    TRAP_ISOLATION = "trap_isolation"
    LATERAL_DELT_ISOLATION = "lateral_delt_isolation"
    REAR_DELT_ISOLATION = "rear_delt_isolation"
    CALF_ISOLATION = "calf_isolation"
    HIP_ADDUCTION_ISOLATION = "hip_adduction_isolation"
    HIP_ABDUCTION_ISOLATION = "hip_abduction_isolation"
    CORE_FLEXION = "core_flexion"
    CORE_ANTI_EXTENSION = "core_anti_extension"


class JacobRepRange(str, Enum):
    COMPOUND = "3-6"
    ACCESSORY = "6-8"
    SMALL_MUSCLE = "6-10"


class EquipmentToken(str, Enum):
    BARBELL = "barbell"
    DUMBBELL = "dumbbell"
    CABLE = "cable"
    MACHINE = "machine"
    SMITH_MACHINE = "smith_machine"
    EZ_BAR = "ez_bar"
    BENCH = "bench"
    PULL_UP_BAR = "pull_up_bar"
    DIP_STATION = "dip_station"
    BODYWEIGHT = "bodyweight"
    KETTLEBELL = "kettlebell"
    RESISTANCE_BAND = "resistance_band"
    AB_WHEEL = "ab_wheel"


# Aligns with intake/context pain_flags (PAIN_KEYWORDS keys).
class PainRegionTag(str, Enum):
    SHOULDER = "shoulder"
    ELBOW = "elbow"
    WRIST = "wrist"
    LOWER_BACK = "lower_back"
    HIP = "hip"
    KNEE = "knee"
    ANKLE = "ankle"
    NECK = "neck"


# Aligns with questionnaire PAIN_TRIGGER_VALUES.
class PainTriggerTag(str, Enum):
    HORIZONTAL_PRESSING = "horizontal_pressing"
    OVERHEAD_PRESSING = "overhead_pressing"
    PULLING = "pulling"
    SQUATTING_DEEP_KNEE_BEND = "squatting_deep_knee_bend"
    LUNGING = "lunging"
    HIP_HINGING = "hip_hinging"
    CURLS_OR_EXTENSIONS = "curls_or_extensions"
    RUNNING_OR_JUMPING = "running_or_jumping"
    OTHER = "other"


class MovementFamily(str, Enum):
    # Catalog exercise families (Step 3.5)
    HORIZONTAL_PRESS = "horizontal_press"
    INCLINE_PRESS = "incline_press"
    VERTICAL_PRESS = "vertical_press"
    CLOSE_GRIP_PRESS = "close_grip_press"
    DIP = "dip"
    CHEST_FLY = "chest_fly"
    HORIZONTAL_PULL = "horizontal_pull"
    VERTICAL_PULL = "vertical_pull"
    PULLOVER = "pullover"
    SHRUG = "shrug"
    LATERAL_RAISE = "lateral_raise"
    REAR_DELT_FLY = "rear_delt_fly"
    FACE_PULL = "face_pull"
    CURL = "curl"
    HAMMER_CURL = "hammer_curl"
    REVERSE_CURL = "reverse_curl"
    PRESSDOWN = "pressdown"
    OVERHEAD_EXTENSION = "overhead_extension"
    EXTENSION = "extension"
    SQUAT = "squat"
    LEG_PRESS = "leg_press"
    SPLIT_SQUAT = "split_squat"
    LUNGE = "lunge"
    STEP_UP = "step_up"
    LEG_EXTENSION = "leg_extension"
    HIP_EXTENSION = "hip_extension"
    HIP_ABDUCTION = "hip_abduction"
    HIP_ADDUCTION = "hip_adduction"
    HINGE = "hinge"
    LEG_CURL = "leg_curl"
    NORDIC = "nordic"
    CALF_RAISE = "calf_raise"
    CRUNCH = "crunch"
    LEG_RAISE = "leg_raise"
    ROLLOUT = "rollout"
    # Role-definition semantic families (Step 4)
    SINGLE_LEG = "single_leg"
    SHOULDER_EXTENSION = "shoulder_extension"
    ELBOW_FLEXION_SUPINATED = "elbow_flexion_supinated"
    ELBOW_FLEXION_NEUTRAL = "elbow_flexion_neutral"
    ELBOW_EXTENSION_PRESSDOWN = "elbow_extension_pressdown"
    ELBOW_EXTENSION_OVERHEAD = "elbow_extension_overhead"
    KNEE_EXTENSION = "knee_extension"
    KNEE_FLEXION = "knee_flexion"
    GLUTE_ISOLATION = "glute_isolation"
    SCAPULAR_ELEVATION = "scapular_elevation"
    REAR_DELT = "rear_delt"
    TRUNK_FLEXION = "trunk_flexion"
    ANTI_EXTENSION = "anti_extension"


class MovementType(str, Enum):
    COMPOUND = "compound"
    ISOLATION = "isolation"


# Alias used by Step 4 role definitions.
CatalogMovementType = MovementType


class FatigueCost(str, Enum):
    LOW = "low"
    MEDIUM = "medium"
    HIGH = "high"


class RoleCategory(str, Enum):
    PRIMARY_COMPOUND = "primary_compound"
    SECONDARY_COMPOUND = "secondary_compound"
    ACCESSORY = "accessory"
    SMALL_MUSCLE = "small_muscle"


class SplitId(str, Enum):
    FULL_BODY_1 = "full_body_1"
    FULL_BODY_AB_2 = "full_body_ab_2"
    UPPER_LOWER_FULL_3 = "upper_lower_full_3"
    UPPER_LOWER_4 = "upper_lower_4"
    PPL_UPPER_LOWER_5 = "ppl_upper_lower_5"
    PPL_6 = "ppl_6"
    ARNOLD_6 = "arnold_6"


class SplitFamily(str, Enum):
    FULL_BODY = "full_body"
    UPPER_LOWER = "upper_lower"
    UPPER_LOWER_FULL = "upper_lower_full"
    PPL_UPPER_LOWER = "ppl_upper_lower"
    PUSH_PULL_LEGS = "push_pull_legs"
    ARNOLD = "arnold"


PROGRAM_ROLE_IDS: frozenset[str] = frozenset(r.value for r in ProgramRoleId)
EQUIPMENT_TOKENS: frozenset[str] = frozenset(t.value for t in EquipmentToken)
PAIN_REGION_TAGS: frozenset[str] = frozenset(t.value for t in PainRegionTag)
PAIN_TRIGGER_TAGS: frozenset[str] = frozenset(t.value for t in PainTriggerTag)
MOVEMENT_FAMILIES: frozenset[str] = frozenset(f.value for f in MovementFamily)

PRIMARY_COMPOUND_ROLES: frozenset[str] = frozenset(
    {
        ProgramRoleId.PRIMARY_HORIZONTAL_PRESS.value,
        ProgramRoleId.PRIMARY_VERTICAL_PRESS.value,
        ProgramRoleId.PRIMARY_HORIZONTAL_PULL.value,
        ProgramRoleId.PRIMARY_VERTICAL_PULL.value,
        ProgramRoleId.PRIMARY_SQUAT.value,
        ProgramRoleId.PRIMARY_HINGE.value,
    }
)

SECONDARY_COMPOUND_ROLES: frozenset[str] = frozenset(
    {
        ProgramRoleId.SECONDARY_HORIZONTAL_PRESS.value,
        ProgramRoleId.SECONDARY_VERTICAL_PRESS.value,
        ProgramRoleId.SECONDARY_HORIZONTAL_PULL.value,
        ProgramRoleId.SECONDARY_VERTICAL_PULL.value,
        ProgramRoleId.SECONDARY_SQUAT.value,
        ProgramRoleId.SECONDARY_HINGE.value,
        ProgramRoleId.SINGLE_LEG_KNEE_DOMINANT.value,
        ProgramRoleId.HIP_EXTENSION.value,
    }
)

COMPOUND_ROLES: frozenset[str] = PRIMARY_COMPOUND_ROLES | SECONDARY_COMPOUND_ROLES

ISOLATION_ROLES: frozenset[str] = frozenset(
    {
        ProgramRoleId.CHEST_ISOLATION.value,
        ProgramRoleId.LAT_ISOLATION.value,
        ProgramRoleId.GLUTE_ISOLATION.value,
        ProgramRoleId.BICEPS_SUPINATED_ISOLATION.value,
        ProgramRoleId.BICEPS_NEUTRAL_ISOLATION.value,
        ProgramRoleId.TRICEPS_PRESSDOWN_ISOLATION.value,
        ProgramRoleId.TRICEPS_OVERHEAD_ISOLATION.value,
        ProgramRoleId.QUAD_ISOLATION.value,
        ProgramRoleId.HAMSTRING_ISOLATION.value,
        ProgramRoleId.TRAP_ISOLATION.value,
        ProgramRoleId.LATERAL_DELT_ISOLATION.value,
        ProgramRoleId.REAR_DELT_ISOLATION.value,
        ProgramRoleId.CALF_ISOLATION.value,
        ProgramRoleId.HIP_ADDUCTION_ISOLATION.value,
        ProgramRoleId.HIP_ABDUCTION_ISOLATION.value,
        ProgramRoleId.CORE_FLEXION.value,
        ProgramRoleId.CORE_ANTI_EXTENSION.value,
    }
)

SMALL_MUSCLE_ROLES: frozenset[str] = frozenset(
    {
        ProgramRoleId.LATERAL_DELT_ISOLATION.value,
        ProgramRoleId.REAR_DELT_ISOLATION.value,
        ProgramRoleId.CALF_ISOLATION.value,
        ProgramRoleId.HIP_ADDUCTION_ISOLATION.value,
        ProgramRoleId.HIP_ABDUCTION_ISOLATION.value,
        ProgramRoleId.CORE_FLEXION.value,
        ProgramRoleId.CORE_ANTI_EXTENSION.value,
    }
)

ACCESSORY_ROLES: frozenset[str] = ISOLATION_ROLES - SMALL_MUSCLE_ROLES

# Role → minimum total candidates / minimum non-niche candidates.
ROLE_COVERAGE_REQUIREMENTS: dict[str, tuple[int, int]] = {
    # Main compounds: ≥3 total, ≥2 non-niche
    **{r: (3, 2) for r in PRIMARY_COMPOUND_ROLES},
    **{r: (3, 2) for r in SECONDARY_COMPOUND_ROLES},
    # Frequent isolation: ≥3 total, ≥2 non-niche
    ProgramRoleId.CHEST_ISOLATION.value: (3, 2),
    ProgramRoleId.LAT_ISOLATION.value: (2, 2),
    ProgramRoleId.GLUTE_ISOLATION.value: (2, 2),
    ProgramRoleId.BICEPS_SUPINATED_ISOLATION.value: (3, 2),
    ProgramRoleId.BICEPS_NEUTRAL_ISOLATION.value: (3, 2),
    ProgramRoleId.TRICEPS_PRESSDOWN_ISOLATION.value: (3, 2),
    ProgramRoleId.TRICEPS_OVERHEAD_ISOLATION.value: (3, 2),
    ProgramRoleId.QUAD_ISOLATION.value: (3, 2),
    ProgramRoleId.HAMSTRING_ISOLATION.value: (3, 2),
    ProgramRoleId.TRAP_ISOLATION.value: (3, 2),
    ProgramRoleId.LATERAL_DELT_ISOLATION.value: (3, 2),
    ProgramRoleId.REAR_DELT_ISOLATION.value: (3, 2),
    ProgramRoleId.CALF_ISOLATION.value: (3, 2),
    ProgramRoleId.CORE_FLEXION.value: (3, 2),
    # Specialized: ≥2 high-quality (non-niche) candidates
    ProgramRoleId.HIP_ADDUCTION_ISOLATION.value: (2, 2),
    ProgramRoleId.HIP_ABDUCTION_ISOLATION.value: (2, 2),
    ProgramRoleId.CORE_ANTI_EXTENSION.value: (2, 2),
}

# Compatible movement families per role (exercise must use one of these).
ROLE_MOVEMENT_FAMILIES: dict[str, frozenset[str]] = {
    ProgramRoleId.PRIMARY_HORIZONTAL_PRESS.value: frozenset(
        {"horizontal_press", "incline_press"}
    ),
    ProgramRoleId.SECONDARY_HORIZONTAL_PRESS.value: frozenset(
        {"horizontal_press", "incline_press", "close_grip_press", "dip"}
    ),
    ProgramRoleId.PRIMARY_VERTICAL_PRESS.value: frozenset({"vertical_press"}),
    ProgramRoleId.SECONDARY_VERTICAL_PRESS.value: frozenset({"vertical_press"}),
    ProgramRoleId.PRIMARY_HORIZONTAL_PULL.value: frozenset({"horizontal_pull"}),
    ProgramRoleId.SECONDARY_HORIZONTAL_PULL.value: frozenset({"horizontal_pull"}),
    ProgramRoleId.PRIMARY_VERTICAL_PULL.value: frozenset({"vertical_pull"}),
    ProgramRoleId.SECONDARY_VERTICAL_PULL.value: frozenset({"vertical_pull"}),
    ProgramRoleId.PRIMARY_SQUAT.value: frozenset({"squat", "leg_press"}),
    ProgramRoleId.SECONDARY_SQUAT.value: frozenset(
        {"squat", "leg_press", "split_squat"}
    ),
    ProgramRoleId.PRIMARY_HINGE.value: frozenset({"hinge"}),
    ProgramRoleId.SECONDARY_HINGE.value: frozenset({"hinge"}),
    ProgramRoleId.SINGLE_LEG_KNEE_DOMINANT.value: frozenset(
        {"split_squat", "lunge", "step_up"}
    ),
    ProgramRoleId.HIP_EXTENSION.value: frozenset({"hip_extension", "hinge"}),
    ProgramRoleId.CHEST_ISOLATION.value: frozenset({"chest_fly"}),
    ProgramRoleId.LAT_ISOLATION.value: frozenset({"pullover"}),
    ProgramRoleId.GLUTE_ISOLATION.value: frozenset({"hip_extension"}),
    ProgramRoleId.BICEPS_SUPINATED_ISOLATION.value: frozenset({"curl"}),
    ProgramRoleId.BICEPS_NEUTRAL_ISOLATION.value: frozenset(
        {"hammer_curl", "reverse_curl"}
    ),
    ProgramRoleId.TRICEPS_PRESSDOWN_ISOLATION.value: frozenset(
        {"pressdown", "extension"}
    ),
    ProgramRoleId.TRICEPS_OVERHEAD_ISOLATION.value: frozenset(
        {"overhead_extension", "extension"}
    ),
    ProgramRoleId.QUAD_ISOLATION.value: frozenset({"leg_extension"}),
    ProgramRoleId.HAMSTRING_ISOLATION.value: frozenset({"leg_curl", "nordic"}),
    ProgramRoleId.TRAP_ISOLATION.value: frozenset({"shrug"}),
    ProgramRoleId.LATERAL_DELT_ISOLATION.value: frozenset({"lateral_raise"}),
    ProgramRoleId.REAR_DELT_ISOLATION.value: frozenset(
        {"rear_delt_fly", "face_pull"}
    ),
    ProgramRoleId.CALF_ISOLATION.value: frozenset({"calf_raise"}),
    ProgramRoleId.HIP_ADDUCTION_ISOLATION.value: frozenset({"hip_adduction"}),
    ProgramRoleId.HIP_ABDUCTION_ISOLATION.value: frozenset({"hip_abduction"}),
    ProgramRoleId.CORE_FLEXION.value: frozenset({"crunch", "leg_raise"}),
    ProgramRoleId.CORE_ANTI_EXTENSION.value: frozenset({"rollout"}),
}

FULL_GYM_EQUIPMENT: frozenset[str] = frozenset(EQUIPMENT_TOKENS)

_EQUIPMENT_ALIASES: dict[str, str] = {
    "db": "dumbbell",
    "dumbbells": "dumbbell",
    "adjustable_dumbbell": "dumbbell",
    "adjustable_dumbbells": "dumbbell",
    "bb": "barbell",
    "barbells": "barbell",
    "cables": "cable",
    "machines": "machine",
    "smith": "smith_machine",
    "smith machine": "smith_machine",
    "ez bar": "ez_bar",
    "ez-bar": "ez_bar",
    "pull-up bar": "pull_up_bar",
    "pullup bar": "pull_up_bar",
    "pullup_bar": "pull_up_bar",
    "dip bars": "dip_station",
    "dip station": "dip_station",
    "body weight": "bodyweight",
    "bodyweight_only": "bodyweight",
    "bands": "resistance_band",
    "resistance band": "resistance_band",
    "resistance_bands": "resistance_band",
}

# Intake token → catalog tokens it unlocks (parity with V1 coaching_dynamic_program).
_EQUIPMENT_GRANTS: dict[str, frozenset[str]] = {
    "barbell": frozenset({"barbell", "bench", "ez_bar"}),
    "barbells": frozenset({"barbell", "bench", "ez_bar"}),
    "dumbbell": frozenset({"dumbbell", "bench"}),
    "dumbbells": frozenset({"dumbbell", "bench"}),
    "adjustable_dumbbell": frozenset({"dumbbell", "bench"}),
    "adjustable_dumbbells": frozenset({"dumbbell", "bench"}),
    "home_gym": frozenset({"dumbbell", "bench", "barbell"}),
    "machine": frozenset({"machine"}),
    "machines": frozenset({"machine"}),
    "cable": frozenset({"cable"}),
    "cables": frozenset({"cable"}),
    "kettlebell": frozenset({"kettlebell"}),
    "kettlebells": frozenset({"kettlebell"}),
    "bench": frozenset({"bench"}),
    "smith_machine": frozenset({"smith_machine"}),
    "ez_bar": frozenset({"ez_bar"}),
    "bands": frozenset({"resistance_band"}),
    "resistance_bands": frozenset({"resistance_band"}),
    "resistance_band": frozenset({"resistance_band"}),
    "pull_up_bar": frozenset({"pull_up_bar"}),
    "pullup_bar": frozenset({"pull_up_bar"}),
    "dip_station": frozenset({"dip_station"}),
    "squat_rack": frozenset({"barbell", "bench"}),
    "bodyweight": frozenset({"bodyweight"}),
    "bodyweight_only": frozenset({"bodyweight"}),
    "body_weight": frozenset({"bodyweight"}),
    "ab_wheel": frozenset({"ab_wheel"}),
}


def role_rep_range(role_id: str | ProgramRoleId) -> JacobRepRange:
    """Rep range is owned by the selected role, not the exercise."""
    role = role_id.value if isinstance(role_id, ProgramRoleId) else str(role_id).strip()
    if role not in PROGRAM_ROLE_IDS:
        raise ValueError(f"unrecognized role_id: {role}")
    if role in PRIMARY_COMPOUND_ROLES:
        return JacobRepRange.COMPOUND
    if role in SMALL_MUSCLE_ROLES:
        return JacobRepRange.SMALL_MUSCLE
    return JacobRepRange.ACCESSORY


def normalize_equipment_token(raw: object) -> str:
    s = str(raw or "").strip().lower().replace("-", "_").replace(" ", "_")
    while "__" in s:
        s = s.replace("__", "_")
    if s in EQUIPMENT_TOKENS:
        return s
    spaced = str(raw or "").strip().lower()
    if spaced in _EQUIPMENT_ALIASES:
        return _EQUIPMENT_ALIASES[spaced]
    underscored = spaced.replace(" ", "_").replace("-", "_")
    if underscored in _EQUIPMENT_ALIASES:
        return _EQUIPMENT_ALIASES[underscored]
    return s if s in EQUIPMENT_TOKENS else ""


def expand_equipment_filter(equipment: list[str] | tuple[str, ...] | set[str]) -> frozenset[str]:
    """Expand intake equipment into catalog tokens.

    Matches V1 coaching equipment grants: free-weight selections unlock a bench,
    and bodyweight is always available once any equipment resolves.
    """
    tokens: set[str] = set()
    for item in equipment:
        key = str(item or "").strip().lower().replace(" ", "_").replace("-", "_")
        while "__" in key:
            key = key.replace("__", "_")
        if key in {"full_commercial_gym", "full_gym", "commercial_gym", "gym"}:
            tokens |= set(FULL_GYM_EQUIPMENT)
            continue
        grants = _EQUIPMENT_GRANTS.get(key)
        if grants:
            tokens |= set(grants)
            continue
        tok = normalize_equipment_token(item)
        if tok:
            tokens.add(tok)
    if tokens:
        tokens.add(EquipmentToken.BODYWEIGHT.value)
    return frozenset(tokens)
