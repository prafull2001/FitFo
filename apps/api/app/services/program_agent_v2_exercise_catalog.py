"""Program Agent V2 curated hypertrophy exercise library (Step 3.5B).

Isolated from the live voice-workout catalog in ``exercise_catalog.py``.
Does not select exercises for programs, call models, or touch live generation.
"""

from __future__ import annotations

import json
import re
from enum import Enum
from functools import lru_cache
from pathlib import Path
from typing import Collection, Sequence

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.services.program_agent_v2_taxonomy import (
    COMPOUND_ROLES,
    EQUIPMENT_TOKENS,
    ISOLATION_ROLES,
    MOVEMENT_FAMILIES,
    PAIN_REGION_TAGS,
    PAIN_TRIGGER_TAGS,
    PROGRAM_ROLE_IDS,
    ROLE_COVERAGE_REQUIREMENTS,
    ROLE_MOVEMENT_FAMILIES,
    EquipmentToken,
    FatigueCost,
    JacobRepRange,
    MovementFamily,
    MovementType,
    PainRegionTag,
    PainTriggerTag,
    ProgramRoleId,
    expand_equipment_filter,
    normalize_equipment_token,
    role_rep_range,
)

_SNAKE = re.compile(r"^[a-z][a-z0-9_]*$")
_DATA_PATH = (
    Path(__file__).resolve().parents[1] / "data" / "program_agent_v2_exercises.json"
)

# Timed-hold / non-rep-protocol movement ids banned from the active catalog.
BANNED_TIMED_HOLD_IDS: frozenset[str] = frozenset(
    {
        "plank",
        "dead_bug",
        "copenhagen_adductor",
        "copenhagen_plank_adductor",
        "cable_anti_extension_press",
        "pallof_press",
    }
)


class Stability(str, Enum):
    LOW = "low"
    MEDIUM = "medium"
    HIGH = "high"


class Loadability(str, Enum):
    LOW = "low"
    MEDIUM = "medium"
    HIGH = "high"


class ProgressionQuality(str, Enum):
    LOW = "low"
    MEDIUM = "medium"
    HIGH = "high"


class SetupCost(str, Enum):
    LOW = "low"
    MEDIUM = "medium"
    HIGH = "high"


class SkillRequirement(str, Enum):
    LOW = "low"
    MEDIUM = "medium"
    HIGH = "high"


class LengthenedBias(str, Enum):
    LOW = "low"
    MEDIUM = "medium"
    HIGH = "high"
    NEUTRAL = "neutral"


class QualityTier(str, Enum):
    PRIMARY = "primary"
    SECONDARY = "secondary"
    NICHE = "niche"


def normalize_name(value: str) -> str:
    s = str(value or "").strip().lower()
    s = re.sub(r"[^a-z0-9]+", " ", s)
    return " ".join(s.split())


class ExerciseDefinition(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    id: str
    name: str = Field(min_length=1, max_length=120)
    aliases: tuple[str, ...] = ()
    primary_muscles: tuple[str, ...] = Field(min_length=1)
    secondary_muscles: tuple[str, ...] = ()
    movement_family: MovementFamily
    compatible_roles: tuple[ProgramRoleId, ...] = Field(min_length=1)
    equipment_options: tuple[tuple[EquipmentToken, ...], ...] = Field(min_length=1)
    movement_type: MovementType
    unilateral: bool
    stability: Stability
    loadability: Loadability
    progression_quality: ProgressionQuality
    fatigue_cost: FatigueCost
    setup_cost: SetupCost
    skill_requirement: SkillRequirement
    lengthened_bias: LengthenedBias
    pain_region_tags: tuple[PainRegionTag, ...] = ()
    pain_trigger_tags: tuple[PainTriggerTag, ...] = ()
    quality_tier: QualityTier
    notes: str = ""

    @field_validator("id")
    @classmethod
    def _id(cls, v: str) -> str:
        token = str(v or "").strip()
        if not token or not _SNAKE.fullmatch(token):
            raise ValueError("id must be non-empty snake_case")
        if token in BANNED_TIMED_HOLD_IDS:
            raise ValueError(f"{token} is banned from the active V2 catalog")
        return token

    @field_validator("name")
    @classmethod
    def _name(cls, v: str) -> str:
        text = str(v or "").strip()
        if not text:
            raise ValueError("name must be non-empty")
        return text

    @field_validator("aliases", mode="before")
    @classmethod
    def _aliases(cls, v: object) -> tuple[str, ...]:
        if v is None:
            return ()
        if not isinstance(v, (list, tuple)):
            raise ValueError("aliases must be a list of strings")
        out: list[str] = []
        seen: set[str] = set()
        for item in v:
            if not isinstance(item, str):
                raise ValueError("aliases must contain only strings")
            text = item.strip()
            if not text:
                continue
            key = normalize_name(text)
            if not key or key in seen:
                continue
            seen.add(key)
            out.append(text)
        return tuple(out)

    @field_validator("primary_muscles", "secondary_muscles", mode="before")
    @classmethod
    def _muscle_lists(cls, v: object) -> tuple[str, ...]:
        if v is None:
            return ()
        if not isinstance(v, (list, tuple)):
            raise ValueError("must be a list of strings")
        out: list[str] = []
        seen: set[str] = set()
        for item in v:
            if not isinstance(item, str):
                raise ValueError("muscle lists must contain only strings")
            token = item.strip().lower().replace(" ", "_").replace("-", "_")
            if not token or token in seen:
                continue
            if not _SNAKE.fullmatch(token):
                raise ValueError(f"invalid muscle token {token!r}")
            seen.add(token)
            out.append(token)
        return tuple(out)

    @field_validator("movement_family", mode="before")
    @classmethod
    def _family(cls, v: object) -> str:
        token = str(v or "").strip().lower().replace(" ", "_").replace("-", "_")
        if token not in MOVEMENT_FAMILIES:
            raise ValueError(f"unrecognized movement_family: {token}")
        return token

    @field_validator("compatible_roles", mode="before")
    @classmethod
    def _roles(cls, v: object) -> list[str]:
        if not isinstance(v, (list, tuple)) or not v:
            raise ValueError("compatible_roles must be a non-empty list")
        out: list[str] = []
        seen: set[str] = set()
        for item in v:
            token = item.value if isinstance(item, ProgramRoleId) else str(item).strip()
            if token in seen:
                continue
            if token not in PROGRAM_ROLE_IDS:
                raise ValueError(f"unrecognized role_id: {token}")
            seen.add(token)
            out.append(token)
        if not out:
            raise ValueError("compatible_roles must be non-empty")
        return out

    @field_validator("equipment_options", mode="before")
    @classmethod
    def _equipment_options(cls, v: object) -> list[list[str]]:
        if not isinstance(v, (list, tuple)) or not v:
            raise ValueError("equipment_options must be a non-empty list of options")
        options: list[list[str]] = []
        seen_opts: set[tuple[str, ...]] = set()
        for opt in v:
            if not isinstance(opt, (list, tuple)) or not opt:
                raise ValueError("each equipment option must be a non-empty list")
            tokens: list[str] = []
            seen: set[str] = set()
            for item in opt:
                raw = item.value if isinstance(item, EquipmentToken) else item
                tok = normalize_equipment_token(raw)
                if not tok or tok not in EQUIPMENT_TOKENS:
                    raise ValueError(f"unrecognized equipment token: {raw!r}")
                if tok in seen:
                    continue
                seen.add(tok)
                tokens.append(tok)
            if not tokens:
                raise ValueError("equipment option cannot be empty after normalization")
            key = tuple(sorted(tokens))
            if key in seen_opts:
                continue
            seen_opts.add(key)
            # Preserve first-seen order of tokens within the option.
            options.append(tokens)
        if not options:
            raise ValueError("equipment_options must contain at least one unique option")
        return options

    @field_validator("pain_region_tags", mode="before")
    @classmethod
    def _pain_regions(cls, v: object) -> list[str]:
        return _parse_tag_list(v, allowed=PAIN_REGION_TAGS, field_name="pain_region_tags")

    @field_validator("pain_trigger_tags", mode="before")
    @classmethod
    def _pain_triggers(cls, v: object) -> list[str]:
        return _parse_tag_list(v, allowed=PAIN_TRIGGER_TAGS, field_name="pain_trigger_tags")

    @field_validator("notes", mode="before")
    @classmethod
    def _notes(cls, v: object) -> str:
        if v is None:
            return ""
        if not isinstance(v, str):
            raise ValueError("notes must be a string")
        return v.strip()

    @model_validator(mode="after")
    def _semantic_rules(self) -> ExerciseDefinition:
        name_key = normalize_name(self.name)
        cleaned_aliases = tuple(
            a for a in self.aliases if normalize_name(a) != name_key
        )
        if cleaned_aliases != self.aliases:
            object.__setattr__(self, "aliases", cleaned_aliases)

        if self.quality_tier == QualityTier.PRIMARY:
            if self.skill_requirement == SkillRequirement.HIGH:
                raise ValueError(
                    f"{self.id}: primary-tier exercises cannot be high-skill"
                )
            if self.progression_quality == ProgressionQuality.LOW:
                raise ValueError(
                    f"{self.id}: primary-tier exercises cannot have low progression quality"
                )

        family = self.movement_family.value
        roles = {r.value for r in self.compatible_roles}
        for role in roles:
            if role in COMPOUND_ROLES and self.movement_type != MovementType.COMPOUND:
                raise ValueError(
                    f"{self.id}: compound role {role} requires movement_type=compound"
                )
            if role in ISOLATION_ROLES and self.movement_type != MovementType.ISOLATION:
                raise ValueError(
                    f"{self.id}: isolation role {role} requires movement_type=isolation"
                )
            allowed_families = ROLE_MOVEMENT_FAMILIES.get(role, frozenset())
            if family not in allowed_families:
                raise ValueError(
                    f"{self.id}: role {role} incompatible with movement_family {family}"
                )

        if "handstand" in name_key:
            raise ValueError("handstand push-up must not exist in V2 catalog")
        return self


def _parse_tag_list(v: object, *, allowed: frozenset[str], field_name: str) -> list[str]:
    if v is None:
        return []
    if not isinstance(v, (list, tuple)):
        raise ValueError(f"{field_name} must be a list of strings")
    out: list[str] = []
    seen: set[str] = set()
    for item in v:
        if isinstance(item, Enum):
            token = str(item.value)
        elif isinstance(item, str):
            token = item.strip().lower().replace(" ", "_").replace("-", "_")
        else:
            raise ValueError(f"{field_name} must contain only strings")
        if not token:
            continue
        if token not in allowed:
            raise ValueError(f"unrecognized {field_name} value: {token}")
        if token in seen:
            continue
        seen.add(token)
        out.append(token)
    return out


def _load_raw_document() -> dict:
    raw = json.loads(_DATA_PATH.read_text(encoding="utf-8"))
    if not isinstance(raw, dict) or not isinstance(raw.get("exercises"), list):
        raise ValueError("program_agent_v2_exercises.json must contain exercises[]")
    return raw


@lru_cache(maxsize=1)
def _catalog_tuple() -> tuple[ExerciseDefinition, ...]:
    doc = _load_raw_document()
    return tuple(ExerciseDefinition.model_validate(row) for row in doc["exercises"])


@lru_cache(maxsize=1)
def _by_id() -> dict[str, ExerciseDefinition]:
    return {ex.id: ex for ex in _catalog_tuple()}


@lru_cache(maxsize=1)
def _by_role() -> dict[str, tuple[ExerciseDefinition, ...]]:
    buckets: dict[str, list[ExerciseDefinition]] = {
        r: [] for r in sorted(PROGRAM_ROLE_IDS)
    }
    for ex in _catalog_tuple():
        for role in ex.compatible_roles:
            buckets[role.value].append(ex)
    return {k: tuple(v) for k, v in buckets.items()}


def get_v2_exercise(exercise_id: str) -> ExerciseDefinition:
    key = str(exercise_id or "").strip()
    entry = _by_id().get(key)
    if entry is None:
        raise KeyError(f"unknown V2 exercise id: {key!r}")
    return entry


def list_v2_exercises() -> tuple[ExerciseDefinition, ...]:
    return _catalog_tuple()


def list_v2_exercises_for_role(role_id: str | ProgramRoleId) -> tuple[ExerciseDefinition, ...]:
    role = role_id.value if isinstance(role_id, ProgramRoleId) else str(role_id).strip()
    if role not in PROGRAM_ROLE_IDS:
        raise ValueError(f"unrecognized role_id: {role}")
    return _by_role().get(role, ())


def list_v2_exercises_for_equipment(
    equipment: Collection[str],
) -> tuple[ExerciseDefinition, ...]:
    """Return exercises where any equipment_option ⊆ available equipment."""
    available = expand_equipment_filter(equipment)
    if not available:
        return ()
    out: list[ExerciseDefinition] = []
    for ex in _catalog_tuple():
        for option in ex.equipment_options:
            if set(t.value for t in option).issubset(available):
                out.append(ex)
                break
    return tuple(out)


def validate_v2_exercise_catalog() -> list[str]:
    issues: list[str] = []
    try:
        doc = _load_raw_document()
        catalog = list_v2_exercises()
    except Exception as exc:  # noqa: BLE001
        return [f"catalog failed to load: {exc}"]

    declared = doc.get("exercise_count")
    if declared != len(catalog):
        issues.append(
            f"exercise_count metadata {declared!r} != actual {len(catalog)}"
        )

    ids = [ex.id for ex in catalog]
    if len(ids) != len(set(ids)):
        issues.append("duplicate exercise ids")

    names = [normalize_name(ex.name) for ex in catalog]
    if len(names) != len(set(names)):
        issues.append("duplicate normalized exercise names")

    alias_owners: dict[str, str] = {}
    for ex in catalog:
        keys = {normalize_name(ex.name), *(normalize_name(a) for a in ex.aliases)}
        for key in keys:
            if not key:
                continue
            prev = alias_owners.get(key)
            if prev and prev != ex.id:
                issues.append(
                    f"alias/name collision {key!r} between {prev} and {ex.id}"
                )
            else:
                alias_owners[key] = ex.id

    for role, (min_total, min_non_niche) in ROLE_COVERAGE_REQUIREMENTS.items():
        candidates = list_v2_exercises_for_role(role)
        non_niche = [c for c in candidates if c.quality_tier != QualityTier.NICHE]
        if len(candidates) < min_total:
            issues.append(
                f"role {role} has {len(candidates)} candidates (need ≥ {min_total})"
            )
        if len(non_niche) < min_non_niche:
            issues.append(
                f"role {role} has {len(non_niche)} non-niche candidates "
                f"(need ≥ {min_non_niche})"
            )

    for ex in catalog:
        if ex.id in BANNED_TIMED_HOLD_IDS:
            issues.append(f"timed-hold exercise present: {ex.id}")
        if "handstand" in normalize_name(ex.name):
            issues.append(f"handstand movement present: {ex.id}")

    return issues


def reload_v2_exercise_catalog() -> None:
    _catalog_tuple.cache_clear()
    _by_id.cache_clear()
    _by_role.cache_clear()


# Re-exports for callers/tests.
__all__ = [
    "ExerciseDefinition",
    "QualityTier",
    "get_v2_exercise",
    "list_v2_exercises",
    "list_v2_exercises_for_role",
    "list_v2_exercises_for_equipment",
    "validate_v2_exercise_catalog",
    "reload_v2_exercise_catalog",
    "normalize_name",
    "role_rep_range",
    "JacobRepRange",
    "ProgramRoleId",
    "EquipmentToken",
    "PainRegionTag",
    "PainTriggerTag",
    "MovementFamily",
    "MovementType",
]
