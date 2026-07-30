"""Program Agent V2 Step 5 — deterministic exercise candidate ranking.

Retrieves and ranks role-compatible catalog exercises for a client context.
Does not select final exercises, call models, generate Week 1, or persist programs.
"""

from __future__ import annotations

from typing import Any, Iterable, Literal, Mapping, Sequence

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.services.program_agent_v2_context import ProgramAgentV2Context
from app.services.program_agent_v2_exercise_catalog import (
    ExerciseDefinition,
    QualityTier,
    get_v2_exercise,
    list_v2_exercises,
    list_v2_exercises_for_role,
    normalize_name,
)
from app.services.program_agent_v2_roles import get_role_definition
from app.services.program_agent_v2_splits import (
    RoleSlotSpec,
    SplitSkeleton,
    WorkoutRoleSkeleton,
)
from app.services.program_agent_v2_priority_taxonomy import (
    client_priority_tokens,
    normalize_priority_token,
    priority_muscle_universe,
)
from app.services.program_agent_v2_taxonomy import (
    PRIMARY_COMPOUND_ROLES,
    ROLE_MOVEMENT_FAMILIES,
    ProgramRoleId,
    SplitId,
    expand_equipment_filter,
)

SCHEMA_VERSION = "program_agent_v2_candidates_v1"

_MIN_LIMIT = 3
_MAX_LIMIT = 6
_DEFAULT_LIMIT = 5

CoverageStatus = Literal["sufficient", "limited", "unavailable"]
BundleStatus = Literal["ready", "needs_review", "blocked"]

_BEGINNER_EXPERIENCE = frozenset(
    {
        "zero_to_three_months",
        "three_to_twelve_months",
        "returning_after_layoff",
    }
)
_BEGINNER_CONSISTENCY = frozenset({"inconsistent_restart", "returning"})

_QUALITY_TIER_SCORE = {
    QualityTier.PRIMARY: 30,
    QualityTier.SECONDARY: 15,
    QualityTier.NICHE: 0,
}
_QUALITY_TIER_ORDER = {
    QualityTier.PRIMARY: 0,
    QualityTier.SECONDARY: 1,
    QualityTier.NICHE: 2,
}
_LEVEL_ORDER = {"high": 0, "medium": 1, "low": 2, "neutral": 3}

_PROGRESSION_SCORE = {"high": 20, "medium": 10, "low": 0}
_STABILITY_SCORE = {"high": 15, "medium": 8, "low": 0}
_LOADABILITY_SCORE = {"high": 15, "medium": 8, "low": 0}
_LENGTHENED_SCORE = {"high": 6, "medium": 3, "neutral": 1, "low": 0}

# House defaults for primary squats. Without this small bias, the stability and
# lengthened-position scores make pendulum squat the default on most gym plans.
# Explicit client preferences, dislikes, pain, and equipment rules still apply.
_ROLE_EXERCISE_PREFERENCE_SCORE: dict[ProgramRoleId, dict[str, int]] = {
    ProgramRoleId.PRIMARY_SQUAT: {
        "back_squat": 20,
        "hack_squat": 10,
    },
}


def _require_string_list(value: object, *, field_name: str) -> tuple[str, ...]:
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


def _dedupe_strings(values: Iterable[str]) -> tuple[str, ...]:
    out: list[str] = []
    seen: set[str] = set()
    for item in values:
        if not isinstance(item, str):
            continue
        text = item.strip()
        if not text or text in seen:
            continue
        seen.add(text)
        out.append(text)
    return tuple(out)


def _normalize_match_token(raw: object) -> str:
    if not isinstance(raw, str):
        return ""
    text = raw.strip()
    if not text:
        return ""
    snake = text.lower().replace("-", "_").replace(" ", "_")
    while "__" in snake:
        snake = snake.replace("__", "_")
    snake = snake.strip("_")
    if snake and all(c.isalnum() or c == "_" for c in snake) and "_" in snake:
        return snake
    return normalize_name(text)


def _exercise_match_keys(ex: ExerciseDefinition) -> frozenset[str]:
    keys = {ex.id, normalize_name(ex.name), normalize_name(ex.id.replace("_", " "))}
    for alias in ex.aliases:
        key = normalize_name(alias)
        if key:
            keys.add(key)
        snake = alias.strip().lower().replace("-", "_").replace(" ", "_")
        while "__" in snake:
            snake = snake.replace("__", "_")
        snake = snake.strip("_")
        if snake:
            keys.add(snake)
    return frozenset(k for k in keys if k)


def _token_matches_exercise(token: str, ex: ExerciseDefinition) -> bool:
    if not isinstance(token, str) or not token.strip():
        return False
    keys = _exercise_match_keys(ex)
    norm = _normalize_match_token(token)
    if norm in keys:
        return True
    name_form = normalize_name(token)
    return bool(name_form) and name_form in keys


def _resolve_tokens_to_exercise_ids(tokens: Sequence[str]) -> dict[str, str]:
    """Map each non-empty token to a matched catalog exercise id (first match by id)."""
    catalog = sorted(list_v2_exercises(), key=lambda e: e.id)
    resolved: dict[str, str] = {}
    for token in tokens:
        if not isinstance(token, str) or not token.strip():
            continue
        for ex in catalog:
            if _token_matches_exercise(token, ex):
                resolved[token] = ex.id
                break
    return resolved


def _is_beginner_like(context: ProgramAgentV2Context) -> bool:
    exp = (context.client.experience_level or "").strip().lower()
    if exp in _BEGINNER_EXPERIENCE:
        return True
    if "recent_consistency" in (context.data_quality.derived_fields or []):
        return False
    consistency = (context.client.training_history.recent_consistency or "").strip().lower()
    return consistency in _BEGINNER_CONSISTENCY


def _resolve_session_minutes(
    context: ProgramAgentV2Context,
    override: int | None,
) -> int | None:
    if override is not None:
        if isinstance(override, bool) or not isinstance(override, int):
            raise ValueError("session_minutes must be an int or None")
        if override < 15 or override > 150:
            raise ValueError("session_minutes must be between 15 and 150")
        return override
    missing = set(context.data_quality.missing_fields or [])
    defaulted = set(context.data_quality.defaulted_fields or [])
    if "session_minutes" in missing or "session_length" in missing:
        return None
    if "session_minutes" in defaulted or "session_length" in defaulted:
        return None
    minutes = context.client.schedule.session_minutes
    if not isinstance(minutes, int) or isinstance(minutes, bool):
        return None
    return minutes


def _client_equipment(context: ProgramAgentV2Context) -> frozenset[str] | None:
    raw = list(context.client.equipment or [])
    if not raw:
        return None
    return expand_equipment_filter(raw)


def _equipment_available(
    ex: ExerciseDefinition, available: frozenset[str]
) -> bool:
    for option in ex.equipment_options:
        tokens = {t.value for t in option}
        if tokens and tokens.issubset(available):
            return True
    return False


def _flatten_pain_triggers(context: ProgramAgentV2Context) -> frozenset[str]:
    """Return only movement-specific triggers that are safe to hard-exclude.

    ``other`` is a questionnaire catch-all, not a shared movement identity.
    Matching it against catalog entries tagged ``other`` would otherwise make
    every such exercise look like a confirmed pain trigger. The client's pain
    region still keeps those candidates behind coach review.
    """
    out: set[str] = set()
    for values in (context.client.limitations.pain_triggers or {}).values():
        for item in values or []:
            if not isinstance(item, str):
                continue
            token = item.strip().lower().replace("-", "_").replace(" ", "_")
            while "__" in token:
                token = token.replace("__", "_")
            token = token.strip("_")
            if token and token != "other":
                out.add(token)
    return frozenset(out)


def _exercise_pain_trigger_conflicts(
    context: ProgramAgentV2Context,
    ex: ExerciseDefinition,
) -> tuple[tuple[str, str], ...]:
    """Return active ``(region, trigger)`` conflicts for one exercise.

    Questionnaire triggers are scoped to a pain region. Flattening them makes
    unrelated movements collide—for example, a shoulder response of
    ``curls_or_extensions`` must not eliminate knee-tagged leg curls.
    """
    exercise_regions = {tag.value for tag in ex.pain_region_tags}
    exercise_triggers = {tag.value for tag in ex.pain_trigger_tags}
    conflicts: list[tuple[str, str]] = []
    for raw_region, values in (context.client.limitations.pain_triggers or {}).items():
        if not isinstance(raw_region, str) or not isinstance(values, (list, tuple)):
            continue
        region = raw_region.strip().lower().replace("-", "_").replace(" ", "_")
        while "__" in region:
            region = region.replace("__", "_")
        region = region.strip("_")
        if not region or region not in exercise_regions:
            continue
        for item in values:
            if not isinstance(item, str):
                continue
            trigger = item.strip().lower().replace("-", "_").replace(" ", "_")
            while "__" in trigger:
                trigger = trigger.replace("__", "_")
            trigger = trigger.strip("_")
            if (
                trigger
                and trigger != "other"
                and trigger in exercise_triggers
                and (region, trigger) not in conflicts
            ):
                conflicts.append((region, trigger))
    return tuple(conflicts)


def _pain_regions(context: ProgramAgentV2Context) -> frozenset[str]:
    out: set[str] = set()
    for flag in context.client.limitations.pain_flags or []:
        if not isinstance(flag, str):
            continue
        token = flag.strip().lower().replace("-", "_").replace(" ", "_")
        while "__" in token:
            token = token.replace("__", "_")
        token = token.strip("_")
        if token and token != "none":
            out.add(token)
    return frozenset(out)


def _pain_review_reasons(context: ProgramAgentV2Context) -> list[str]:
    reasons: list[str] = []
    regions = sorted(_pain_regions(context))
    for region in regions:
        reasons.append(f"pain: {region}")
    if regions and not _flatten_pain_triggers(context):
        reasons.append("pain: missing movement-trigger detail")
    return reasons


def _priority_tags(context: ProgramAgentV2Context) -> frozenset[str]:
    """Expanded catalog muscle tokens implied by weak points / focus areas."""
    raw = (
        *(context.client.priorities.weak_points or []),
        *(context.client.priorities.body_focus_areas or []),
    )
    tags: set[str] = set(priority_muscle_universe(raw))
    # Also keep raw priority tokens for exact signal matching.
    tags.update(client_priority_tokens(raw))
    return frozenset(tags)


def _preference_lists(
    context: ProgramAgentV2Context,
) -> tuple[tuple[str, ...], tuple[str, ...], tuple[str, ...], list[str]]:
    preferred = tuple(
        t for t in (context.client.preferences.preferred_exercises or []) if isinstance(t, str)
    )
    disliked = tuple(
        t for t in (context.client.preferences.disliked_exercises or []) if isinstance(t, str)
    )
    avoid = tuple(
        t for t in (context.client.preferences.avoid_exercises or []) if isinstance(t, str)
    )

    pref_ids = set(_resolve_tokens_to_exercise_ids(preferred).values())
    dislike_ids = set(_resolve_tokens_to_exercise_ids(disliked).values())
    avoid_ids = set(_resolve_tokens_to_exercise_ids(avoid).values())

    conflicts: list[str] = []
    for eid in sorted(pref_ids & avoid_ids):
        conflicts.append(f"preference_conflict: avoid overrides preferred ({eid})")
    for eid in sorted(pref_ids & dislike_ids - avoid_ids):
        conflicts.append(f"preference_conflict: dislike overrides preferred ({eid})")
    return preferred, disliked, avoid, conflicts


class CandidateScoreBreakdown(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    quality_tier_score: int
    progression_quality_score: int
    stability_score: int
    loadability_score: int
    skill_fit_score: int
    fatigue_fit_score: int
    setup_fit_score: int
    lengthened_bias_score: int
    preference_score: int
    continuity_score: int
    priority_score: int
    dislike_penalty: int
    pain_region_penalty: int
    total_score: int

    @model_validator(mode="after")
    def _sum_matches(self) -> CandidateScoreBreakdown:
        components = (
            self.quality_tier_score
            + self.progression_quality_score
            + self.stability_score
            + self.loadability_score
            + self.skill_fit_score
            + self.fatigue_fit_score
            + self.setup_fit_score
            + self.lengthened_bias_score
            + self.preference_score
            + self.continuity_score
            + self.priority_score
            + self.dislike_penalty
            + self.pain_region_penalty
        )
        if self.total_score != components:
            raise ValueError(
                f"total_score {self.total_score} != component sum {components}"
            )
        return self


class RankedExerciseCandidate(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    rank: int = Field(ge=1)
    exercise_id: str
    name: str = Field(min_length=1)
    role_id: ProgramRoleId
    score: int
    score_breakdown: CandidateScoreBreakdown
    selection_signals: tuple[str, ...] = ()
    warnings: tuple[str, ...] = ()
    requires_coach_review: bool = False

    @field_validator("exercise_id")
    @classmethod
    def _exercise_id(cls, v: object) -> str:
        if not isinstance(v, str) or not v.strip():
            raise ValueError("exercise_id must be a non-empty string")
        return v.strip()

    @field_validator("name")
    @classmethod
    def _name(cls, v: object) -> str:
        if not isinstance(v, str) or not v.strip():
            raise ValueError("name must be a non-empty string")
        return v.strip()

    @field_validator("selection_signals", "warnings", mode="before")
    @classmethod
    def _strings(cls, v: object, info) -> tuple[str, ...]:
        return _require_string_list(v, field_name=info.field_name)

    @model_validator(mode="after")
    def _catalog_and_score(self) -> RankedExerciseCandidate:
        if self.score != self.score_breakdown.total_score:
            raise ValueError("score must equal score_breakdown.total_score")
        try:
            ex = get_v2_exercise(self.exercise_id)
        except KeyError as exc:
            raise ValueError(f"unknown exercise_id: {self.exercise_id}") from exc
        if self.name != ex.name:
            raise ValueError("name must equal catalog-resolved name")
        if self.role_id not in ex.compatible_roles:
            raise ValueError("role_id must be in exercise compatible_roles")
        role_def = get_role_definition(self.role_id)
        if ex.movement_type.value != role_def.catalog_movement_type.value:
            raise ValueError("movement_type does not match role")
        families = ROLE_MOVEMENT_FAMILIES.get(self.role_id.value, frozenset())
        if ex.movement_family.value not in families:
            raise ValueError("movement_family does not match role")
        return self


class RoleCandidateCoverage(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    status: CoverageStatus
    requested_limit: int = Field(ge=_MIN_LIMIT, le=_MAX_LIMIT)
    eligible_count: int = Field(ge=0)
    returned_count: int = Field(ge=0)
    excluded_by_role: int = Field(ge=0)
    excluded_by_movement_type: int = Field(ge=0)
    excluded_by_movement_family: int = Field(ge=0)
    excluded_by_equipment: int = Field(ge=0)
    excluded_by_avoid: int = Field(ge=0)
    excluded_by_pain_trigger: int = Field(ge=0)
    review_reasons: tuple[str, ...] = ()

    @field_validator("review_reasons", mode="before")
    @classmethod
    def _reasons(cls, v: object) -> tuple[str, ...]:
        return _require_string_list(v, field_name="review_reasons")

    @model_validator(mode="after")
    def _coverage_rules(self) -> RoleCandidateCoverage:
        for field in (
            "excluded_by_role",
            "excluded_by_movement_type",
            "excluded_by_movement_family",
            "excluded_by_equipment",
            "excluded_by_avoid",
            "excluded_by_pain_trigger",
        ):
            if getattr(self, field) < 0:
                raise ValueError(f"{field} cannot be negative")
        if self.returned_count > self.eligible_count:
            raise ValueError("returned_count cannot exceed eligible_count")
        if self.status == "unavailable" and self.returned_count != 0:
            raise ValueError("unavailable requires returned_count == 0")
        if self.status == "limited" and not (
            0 < self.returned_count < self.requested_limit
        ):
            raise ValueError("limited requires 0 < returned_count < requested_limit")
        if self.status == "sufficient" and self.returned_count != self.requested_limit:
            raise ValueError("sufficient requires returned_count == requested_limit")
        return self


class RoleCandidateSet(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    role_id: ProgramRoleId
    candidates: tuple[RankedExerciseCandidate, ...] = ()
    coverage: RoleCandidateCoverage

    @model_validator(mode="after")
    def _validate_candidates(self) -> RoleCandidateSet:
        ids = [c.exercise_id for c in self.candidates]
        if len(ids) != len(set(ids)):
            raise ValueError("candidate IDs must be unique")
        ranks = [c.rank for c in self.candidates]
        expected = list(range(1, len(self.candidates) + 1))
        if ranks != expected:
            raise ValueError("candidate ranks must be contiguous starting at 1")
        for candidate in self.candidates:
            if candidate.role_id != self.role_id:
                raise ValueError("candidate role_id mismatch")
        if self.coverage.returned_count != len(self.candidates):
            raise ValueError("coverage.returned_count mismatch")
        return self


class SlotCandidateBundle(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    slot_id: str
    order: int = Field(ge=1)
    required: bool
    default_role_id: ProgramRoleId
    allowed_role_ids: tuple[ProgramRoleId, ...]
    role_candidate_sets: tuple[RoleCandidateSet, ...]

    @model_validator(mode="after")
    def _validate(self) -> SlotCandidateBundle:
        if not self.allowed_role_ids:
            raise ValueError("allowed_role_ids must be non-empty")
        if len(self.allowed_role_ids) != len({r.value for r in self.allowed_role_ids}):
            raise ValueError("allowed_role_ids must be unique")
        if self.allowed_role_ids[0] != self.default_role_id:
            raise ValueError("default_role_id must be first in allowed_role_ids")
        if len(self.role_candidate_sets) != len(self.allowed_role_ids):
            raise ValueError("role_candidate_sets must cover every allowed role")
        for expected, role_set in zip(self.allowed_role_ids, self.role_candidate_sets):
            if role_set.role_id != expected:
                raise ValueError(
                    "role_candidate_sets order must match allowed_role_ids"
                )
        return self


class WorkoutCandidateBundle(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    workout_id: str
    day_index: int = Field(ge=1, le=7)
    slots: tuple[SlotCandidateBundle, ...]

    @model_validator(mode="after")
    def _validate_slots(self) -> WorkoutCandidateBundle:
        slot_ids = [s.slot_id for s in self.slots]
        orders = [s.order for s in self.slots]
        if len(slot_ids) != len(set(slot_ids)):
            raise ValueError("slot IDs must be unique")
        if len(orders) != len(set(orders)):
            raise ValueError("slot orders must be unique")
        expected = list(range(1, len(self.slots) + 1))
        if orders != expected:
            raise ValueError("slot orders must be contiguous, sorted, starting at 1")
        return self


class SplitCandidateBundle(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    schema_version: str = SCHEMA_VERSION
    split_id: SplitId
    status: BundleStatus
    workouts: tuple[WorkoutCandidateBundle, ...] = ()
    requires_coach_review: bool = False
    review_reasons: tuple[str, ...] = ()
    blocked_reasons: tuple[str, ...] = ()

    @field_validator("review_reasons", "blocked_reasons", mode="before")
    @classmethod
    def _reasons(cls, v: object, info) -> tuple[str, ...]:
        return _require_string_list(v, field_name=info.field_name)

    @model_validator(mode="after")
    def _consistency(self) -> SplitCandidateBundle:
        if self.schema_version != SCHEMA_VERSION:
            raise ValueError("invalid schema_version")
        if self.workouts:
            workout_ids = [w.workout_id for w in self.workouts]
            days = [w.day_index for w in self.workouts]
            if len(workout_ids) != len(set(workout_ids)):
                raise ValueError("workout IDs must be unique")
            if len(days) != len(set(days)):
                raise ValueError("day indexes must be unique")
            expected = list(range(1, len(self.workouts) + 1))
            if days != expected:
                raise ValueError(
                    "day indexes must be contiguous, sorted, starting at 1"
                )
        if self.status == "ready":
            if self.requires_coach_review or self.review_reasons or self.blocked_reasons:
                raise ValueError("ready bundle must have empty review/block state")
        elif self.status == "needs_review":
            if not self.requires_coach_review or not self.review_reasons:
                raise ValueError("needs_review requires review reasons")
            if self.blocked_reasons:
                raise ValueError("needs_review must not include blocked_reasons")
        elif self.status == "blocked":
            if not self.blocked_reasons:
                raise ValueError("blocked requires blocked_reasons")
        return self


def _validate_limit(limit: object) -> int:
    if isinstance(limit, bool) or not isinstance(limit, int):
        raise ValueError("limit must be an integer between 3 and 6")
    if limit < _MIN_LIMIT or limit > _MAX_LIMIT:
        raise ValueError(f"limit must be between {_MIN_LIMIT} and {_MAX_LIMIT}")
    return limit


def _resolve_role(role_id: ProgramRoleId | str) -> ProgramRoleId:
    if isinstance(role_id, ProgramRoleId):
        return role_id
    if not isinstance(role_id, str):
        raise ValueError("role_id must be a ProgramRoleId or string")
    return ProgramRoleId(role_id.strip())


def _skill_fit(ex: ExerciseDefinition, beginner: bool) -> tuple[int, list[str]]:
    level = ex.skill_requirement.value
    signals: list[str] = []
    if beginner:
        score = {"low": 12, "medium": 4, "high": -15}[level]
        if level == "low":
            signals.append("skill_fit: beginner_friendly")
        elif level == "high":
            signals.append("skill_fit: high_skill_penalty")
    else:
        score = {"low": 8, "medium": 6, "high": -5}[level]
        if level == "high":
            signals.append("skill_fit: high_skill_soft_penalty")
    return score, signals


def _fatigue_fit(
    ex: ExerciseDefinition, minutes: int | None
) -> tuple[int, list[str]]:
    if minutes is None:
        return 0, ["time_fit: unknown_session_duration"]
    level = ex.fatigue_cost.value
    if minutes <= 45:
        score = {"low": 8, "medium": 3, "high": -8}[level]
    else:
        score = {"low": 6, "medium": 4, "high": 0}[level]
    signals: list[str] = []
    if minutes <= 45 and level == "low":
        signals.append("fatigue_fit: short_session_low_fatigue")
    elif minutes <= 45 and level == "high":
        signals.append("fatigue_fit: short_session_high_fatigue_penalty")
    return score, signals


def _setup_fit(
    ex: ExerciseDefinition, minutes: int | None
) -> tuple[int, list[str]]:
    if minutes is None:
        return 0, ["time_fit: unknown_session_duration"]
    level = ex.setup_cost.value
    if minutes <= 45:
        score = {"low": 8, "medium": 2, "high": -8}[level]
    else:
        score = {"low": 5, "medium": 3, "high": 0}[level]
    signals: list[str] = []
    if minutes <= 45 and level == "low":
        signals.append("setup_fit: short_session_low_setup")
    elif minutes <= 45 and level == "high":
        signals.append("setup_fit: short_session_high_setup_penalty")
    return score, signals


def _preference_score(
    ex: ExerciseDefinition,
    preferred: Sequence[str],
    disliked: Sequence[str],
    avoid: Sequence[str],
) -> tuple[int, int, list[str]]:
    avoided = any(_token_matches_exercise(t, ex) for t in avoid)
    if avoided:
        return 0, 0, []
    is_disliked = any(_token_matches_exercise(t, ex) for t in disliked)
    is_preferred = any(_token_matches_exercise(t, ex) for t in preferred)
    if is_disliked:
        return 0, -25, ["dislike_match"]
    if is_preferred:
        return 25, 0, ["preferred_match"]
    return 0, 0, []


def _continuity_score(
    ex: ExerciseDefinition,
    context: ProgramAgentV2Context,
    *,
    disliked: bool,
) -> tuple[int, list[str]]:
    if disliked:
        return 0, []
    split_pref = (context.client.preferences.split_change_preference or "").strip()
    if split_pref == "replace_completely":
        return 0, []

    recent = 0
    signals: list[str] = []
    history = context.client.training_history

    for row in history.recent_working_sets or []:
        row_id = (row.exercise_id or "").strip() if row.exercise_id else ""
        if row_id and row_id == ex.id:
            recent = max(recent, 15)
            signals.append("continuity: recent_working_set_id")
            continue
        if row.exercise_name and _token_matches_exercise(row.exercise_name, ex):
            recent = max(recent, 12)
            signals.append("continuity: recent_working_set_name")

    lift = 0
    for key, value in (history.current_lifts or {}).items():
        matched = _token_matches_exercise(str(key), ex) if isinstance(key, str) else False
        if not matched and isinstance(value, Mapping):
            for nested_key in ("exercise_id", "exercise_name", "name", "id"):
                nested = value.get(nested_key)
                if isinstance(nested, str) and _token_matches_exercise(nested, ex):
                    matched = True
                    break
        if matched:
            lift = 8
            signals.append("continuity: current_lift")
            break

    return min(20, recent + lift), list(_dedupe_strings(signals))


def _priority_score(
    ex: ExerciseDefinition,
    priorities: frozenset[str],
) -> tuple[int, list[str]]:
    if not priorities:
        return 0, []
    score = 0
    signals: list[str] = []
    seen_primary: set[str] = set()
    seen_secondary: set[str] = set()

    for muscle in ex.primary_muscles:
        muscle_token = normalize_priority_token(muscle)
        if muscle_token in priorities and muscle not in seen_primary:
            seen_primary.add(muscle)
            score += 10
            signals.append(f"priority: primary:{muscle_token}")
    for muscle in ex.secondary_muscles:
        muscle_token = normalize_priority_token(muscle)
        if muscle_token in priorities and muscle not in seen_secondary:
            seen_secondary.add(muscle)
            score += 4
            signals.append(f"priority: secondary:{muscle_token}")
    return min(20, score), signals


def _pain_region_penalty(
    ex: ExerciseDefinition,
    regions: frozenset[str],
) -> tuple[int, list[str], bool]:
    if not regions:
        return 0, [], False
    ex_regions = {t.value for t in ex.pain_region_tags}
    overlap = sorted(ex_regions & set(regions))
    if not overlap:
        return 0, [], False
    warnings = [f"pain_region_overlap: {','.join(overlap)}"]
    return -20, warnings, True


def _score_exercise(
    ex: ExerciseDefinition,
    context: ProgramAgentV2Context,
    role_id: ProgramRoleId,
    *,
    preferred: Sequence[str],
    disliked: Sequence[str],
    avoid: Sequence[str],
    priorities: frozenset[str],
    pain_regions: frozenset[str],
    session_minutes: int | None,
) -> tuple[CandidateScoreBreakdown, tuple[str, ...], tuple[str, ...], bool]:
    beginner = _is_beginner_like(context)

    quality = _QUALITY_TIER_SCORE[ex.quality_tier]
    progression = _PROGRESSION_SCORE[ex.progression_quality.value]
    stability = _STABILITY_SCORE[ex.stability.value]
    loadability = _LOADABILITY_SCORE[ex.loadability.value]
    skill, skill_signals = _skill_fit(ex, beginner)
    fatigue, fatigue_signals = _fatigue_fit(ex, session_minutes)
    setup, setup_signals = _setup_fit(ex, session_minutes)
    lengthened = _LENGTHENED_SCORE[ex.lengthened_bias.value]

    pref, dislike_pen, pref_signals = _preference_score(
        ex, preferred, disliked, avoid
    )
    house_preference = _ROLE_EXERCISE_PREFERENCE_SCORE.get(role_id, {}).get(ex.id, 0)
    if house_preference:
        pref += house_preference
        pref_signals.append("programming_default: preferred_primary_squat")
    is_disliked = dislike_pen < 0
    continuity, cont_signals = _continuity_score(
        ex, context, disliked=is_disliked
    )
    priority, pri_signals = _priority_score(ex, priorities)
    pain_pen, pain_warnings, needs_review = _pain_region_penalty(ex, pain_regions)

    signals = _dedupe_strings(
        [
            f"quality_tier:{ex.quality_tier.value}",
            *skill_signals,
            *fatigue_signals,
            *setup_signals,
            *pref_signals,
            *cont_signals,
            *pri_signals,
        ]
    )
    if role_id.value in PRIMARY_COMPOUND_ROLES and ex.fatigue_cost.value == "high":
        signals = _dedupe_strings(
            [*signals, "role_aware: primary_compound_high_fatigue_ok"]
        )

    breakdown = CandidateScoreBreakdown(
        quality_tier_score=quality,
        progression_quality_score=progression,
        stability_score=stability,
        loadability_score=loadability,
        skill_fit_score=skill,
        fatigue_fit_score=fatigue,
        setup_fit_score=setup,
        lengthened_bias_score=lengthened,
        preference_score=pref,
        continuity_score=continuity,
        priority_score=priority,
        dislike_penalty=dislike_pen,
        pain_region_penalty=pain_pen,
        total_score=(
            quality
            + progression
            + stability
            + loadability
            + skill
            + fatigue
            + setup
            + lengthened
            + pref
            + continuity
            + priority
            + dislike_pen
            + pain_pen
        ),
    )
    return breakdown, signals, tuple(pain_warnings), needs_review


def _sort_key(
    ex: ExerciseDefinition, total: int
) -> tuple[int, int, int, int, int, str]:
    return (
        -total,
        _QUALITY_TIER_ORDER[ex.quality_tier],
        _LEVEL_ORDER[ex.progression_quality.value],
        _LEVEL_ORDER[ex.stability.value],
        _LEVEL_ORDER[ex.loadability.value],
        ex.id,
    )


def _filter_and_count(
    context: ProgramAgentV2Context,
    role_id: ProgramRoleId,
) -> tuple[list[ExerciseDefinition], dict[str, int], list[str]]:
    role_def = get_role_definition(role_id)
    allowed_families = ROLE_MOVEMENT_FAMILIES.get(role_id.value, frozenset())
    preferred, disliked, avoid, pref_conflicts = _preference_lists(context)
    equipment = _client_equipment(context)

    counts = {
        "excluded_by_role": 0,
        "excluded_by_movement_type": 0,
        "excluded_by_movement_family": 0,
        "excluded_by_equipment": 0,
        "excluded_by_avoid": 0,
        "excluded_by_pain_trigger": 0,
    }
    review: list[str] = list(pref_conflicts)

    if equipment is None:
        return [], counts, ["missing: equipment"]

    catalog = list_v2_exercises()
    role_pool = list(list_v2_exercises_for_role(role_id))
    role_ids = {ex.id for ex in role_pool}
    counts["excluded_by_role"] = sum(1 for ex in catalog if ex.id not in role_ids)

    eligible: list[ExerciseDefinition] = []
    for ex in sorted(role_pool, key=lambda e: e.id):
        if ex.movement_type.value != role_def.catalog_movement_type.value:
            counts["excluded_by_movement_type"] += 1
            continue
        if ex.movement_family.value not in allowed_families:
            counts["excluded_by_movement_family"] += 1
            continue
        if not _equipment_available(ex, equipment):
            counts["excluded_by_equipment"] += 1
            continue
        if any(_token_matches_exercise(token, ex) for token in avoid):
            counts["excluded_by_avoid"] += 1
            continue
        if _exercise_pain_trigger_conflicts(context, ex):
            counts["excluded_by_pain_trigger"] += 1
            continue
        eligible.append(ex)

    _ = (preferred, disliked)
    return eligible, counts, review


def rank_exercises_for_role(
    context: ProgramAgentV2Context,
    role_id: ProgramRoleId | str,
    *,
    limit: int = _DEFAULT_LIMIT,
    session_minutes: int | None = None,
    memory_context: Any | None = None,
) -> RoleCandidateSet:
    limit = _validate_limit(limit)
    role = _resolve_role(role_id)
    get_role_definition(role)
    minutes = _resolve_session_minutes(context, session_minutes)

    preferred, disliked, avoid, pref_conflicts = _preference_lists(context)
    priorities = _priority_tags(context)
    pain_regions = _pain_regions(context)

    eligible, counts, filter_reviews = _filter_and_count(context, role)
    review_reasons = list(_dedupe_strings([*pref_conflicts, *filter_reviews]))
    if minutes is None:
        review_reasons.append("missing: session_minutes")
    review_reasons = list(_dedupe_strings(review_reasons))

    empty_coverage_kwargs = dict(
        requested_limit=limit,
        eligible_count=0,
        returned_count=0,
        excluded_by_role=counts["excluded_by_role"],
        excluded_by_movement_type=counts["excluded_by_movement_type"],
        excluded_by_movement_family=counts["excluded_by_movement_family"],
        excluded_by_equipment=counts["excluded_by_equipment"],
        excluded_by_avoid=counts["excluded_by_avoid"],
        excluded_by_pain_trigger=counts["excluded_by_pain_trigger"],
        review_reasons=tuple(review_reasons),
    )

    if _client_equipment(context) is None:
        return RoleCandidateSet(
            role_id=role,
            candidates=(),
            coverage=RoleCandidateCoverage(status="unavailable", **empty_coverage_kwargs),
        )

    scored: list[
        tuple[
            ExerciseDefinition,
            CandidateScoreBreakdown,
            tuple[str, ...],
            tuple[str, ...],
            bool,
        ]
    ] = []
    for ex in eligible:
        breakdown, signals, warnings, needs_review = _score_exercise(
            ex,
            context,
            role,
            preferred=preferred,
            disliked=disliked,
            avoid=avoid,
            priorities=priorities,
            pain_regions=pain_regions,
            session_minutes=minutes,
        )
        if memory_context is not None:
            from app.services.program_agent_v2_memory_context import memory_candidate_signals

            mem_signals = memory_candidate_signals(ex.id, memory_context)
            if mem_signals:
                signals = _dedupe_strings([*signals, *mem_signals])
        scored.append((ex, breakdown, signals, warnings, needs_review))

    scored.sort(key=lambda row: _sort_key(row[0], row[1].total_score))
    top = scored[:limit]

    candidates: list[RankedExerciseCandidate] = []
    for index, (ex, breakdown, signals, warnings, needs_review) in enumerate(
        top, start=1
    ):
        candidates.append(
            RankedExerciseCandidate(
                rank=index,
                exercise_id=ex.id,
                name=ex.name,
                role_id=role,
                score=breakdown.total_score,
                score_breakdown=breakdown,
                selection_signals=signals,
                warnings=warnings,
                requires_coach_review=needs_review,
            )
        )

    returned = len(candidates)
    eligible_count = len(eligible)
    if returned == 0:
        status: CoverageStatus = "unavailable"
        if counts["excluded_by_pain_trigger"]:
            review_reasons = list(
                _dedupe_strings(
                    [
                        *review_reasons,
                        f"role:{role.value}: all candidates excluded by pain triggers/filters",
                    ]
                )
            )
    elif returned < limit:
        status = "limited"
        review_reasons = list(
            _dedupe_strings(
                [
                    *review_reasons,
                    f"role:{role.value}: limited candidates ({returned}/{limit})",
                ]
            )
        )
    else:
        status = "sufficient"

    coverage = RoleCandidateCoverage(
        status=status,
        requested_limit=limit,
        eligible_count=eligible_count,
        returned_count=returned,
        excluded_by_role=counts["excluded_by_role"],
        excluded_by_movement_type=counts["excluded_by_movement_type"],
        excluded_by_movement_family=counts["excluded_by_movement_family"],
        excluded_by_equipment=counts["excluded_by_equipment"],
        excluded_by_avoid=counts["excluded_by_avoid"],
        excluded_by_pain_trigger=counts["excluded_by_pain_trigger"],
        review_reasons=tuple(review_reasons),
    )
    return RoleCandidateSet(
        role_id=role,
        candidates=tuple(candidates),
        coverage=coverage,
    )


def build_slot_candidate_bundle(
    context: ProgramAgentV2Context,
    slot: RoleSlotSpec,
    *,
    limit_per_role: int = _DEFAULT_LIMIT,
    session_minutes: int | None = None,
    memory_context: Any | None = None,
) -> SlotCandidateBundle:
    limit_per_role = _validate_limit(limit_per_role)
    sets = tuple(
        rank_exercises_for_role(
            context,
            role,
            limit=limit_per_role,
            session_minutes=session_minutes,
            memory_context=memory_context,
        )
        for role in slot.allowed_role_ids
    )
    return SlotCandidateBundle(
        slot_id=slot.slot_id,
        order=slot.order,
        required=slot.required,
        default_role_id=slot.default_role_id,
        allowed_role_ids=tuple(slot.allowed_role_ids),
        role_candidate_sets=sets,
    )


def build_workout_candidate_bundle(
    context: ProgramAgentV2Context,
    workout: WorkoutRoleSkeleton,
    *,
    limit_per_role: int = _DEFAULT_LIMIT,
    session_minutes: int | None = None,
    memory_context: Any | None = None,
) -> WorkoutCandidateBundle:
    limit_per_role = _validate_limit(limit_per_role)
    slots = tuple(
        build_slot_candidate_bundle(
            context,
            slot,
            limit_per_role=limit_per_role,
            session_minutes=session_minutes,
            memory_context=memory_context,
        )
        for slot in workout.slots
    )
    return WorkoutCandidateBundle(
        workout_id=workout.workout_id,
        day_index=workout.day_index,
        slots=slots,
    )


def build_split_candidate_bundle(
    context: ProgramAgentV2Context,
    split: SplitSkeleton,
    *,
    limit_per_role: int = _DEFAULT_LIMIT,
    session_minutes: int | None = None,
    session_minutes_by_workout_id: Mapping[str, int | None] | None = None,
    memory_context: Any | None = None,
) -> SplitCandidateBundle:
    limit_per_role = _validate_limit(limit_per_role)

    if _client_equipment(context) is None:
        return SplitCandidateBundle(
            schema_version=SCHEMA_VERSION,
            split_id=split.split_id,
            status="blocked",
            workouts=(),
            requires_coach_review=False,
            review_reasons=(),
            blocked_reasons=("missing: equipment",),
        )

    per_workout = dict(session_minutes_by_workout_id or {})
    pain_limited_slots = {
        (workout.workout_id, slot.slot_id)
        for workout in split.workouts
        for slot in workout.slots
        if slot.purpose.startswith("Pain-limited coach substitution required.")
    }
    workouts = tuple(
        build_workout_candidate_bundle(
            context,
            workout,
            limit_per_role=limit_per_role,
            session_minutes=per_workout.get(workout.workout_id, session_minutes),
            memory_context=memory_context,
        )
        for workout in split.workouts
    )

    blocked: list[str] = []
    review: list[str] = list(_pain_review_reasons(context))

    base_minutes = _resolve_session_minutes(context, session_minutes)
    if base_minutes is None and not per_workout:
        review.append("missing: session_minutes")

    for workout in workouts:
        for slot in workout.slots:
            for role_set in slot.role_candidate_sets:
                review.extend(role_set.coverage.review_reasons)
                for candidate in role_set.candidates:
                    if candidate.requires_coach_review:
                        review.append(
                            f"candidate_review: {candidate.exercise_id} "
                            f"({role_set.role_id.value})"
                        )
                    review.extend(candidate.warnings)

            default_set = slot.role_candidate_sets[0]
            alt_available = any(
                alt.coverage.status != "unavailable"
                for alt in slot.role_candidate_sets[1:]
            )
            if default_set.coverage.status == "unavailable":
                if alt_available:
                    # Multi-role slots (priority accessory, calf/core) stay
                    # plannable when a non-default allowed role has coverage.
                    review.append(
                        f"default_role_unavailable: "
                        f"{slot.slot_id}/{default_set.role_id.value}"
                    )
                    for alt in slot.role_candidate_sets[1:]:
                        if alt.coverage.status != "unavailable":
                            review.append(
                                f"alternative_role_available: "
                                f"{slot.slot_id}/{alt.role_id.value}"
                            )
                elif slot.required:
                    blocked.append(
                        f"required_role_unavailable: "
                        f"{slot.slot_id}/{default_set.role_id.value}"
                    )
                elif (workout.workout_id, slot.slot_id) in pain_limited_slots:
                    review.append(
                        f"pain_limited_role_unavailable: "
                        f"{slot.slot_id}/{default_set.role_id.value}"
                    )
                else:
                    review.append(
                        f"optional_role_unavailable: "
                        f"{slot.slot_id}/{default_set.role_id.value}"
                    )
            elif default_set.coverage.status == "limited":
                review.append(
                    f"limited_candidates: {slot.slot_id}/{default_set.role_id.value}"
                )

    review = list(_dedupe_strings(review))
    blocked = list(_dedupe_strings(blocked))

    if blocked:
        return SplitCandidateBundle(
            schema_version=SCHEMA_VERSION,
            split_id=split.split_id,
            status="blocked",
            workouts=workouts,
            requires_coach_review=False,
            review_reasons=(),
            blocked_reasons=tuple(blocked),
        )
    if review:
        return SplitCandidateBundle(
            schema_version=SCHEMA_VERSION,
            split_id=split.split_id,
            status="needs_review",
            workouts=workouts,
            requires_coach_review=True,
            review_reasons=tuple(review),
            blocked_reasons=(),
        )
    return SplitCandidateBundle(
        schema_version=SCHEMA_VERSION,
        split_id=split.split_id,
        status="ready",
        workouts=workouts,
        requires_coach_review=False,
        review_reasons=(),
        blocked_reasons=(),
    )


def validate_ranked_candidate(candidate: RankedExerciseCandidate) -> list[str]:
    try:
        RankedExerciseCandidate.model_validate(candidate.model_dump())
        return []
    except Exception as exc:  # noqa: BLE001
        return [str(exc)]


def candidate_bundle_to_prompt_dict(bundle: SplitCandidateBundle) -> dict[str, Any]:
    workouts: list[dict[str, Any]] = []
    for workout in bundle.workouts:
        slots: list[dict[str, Any]] = []
        for slot in workout.slots:
            role_sets: list[dict[str, Any]] = []
            for role_set in slot.role_candidate_sets:
                role_sets.append(
                    {
                        "role_id": role_set.role_id.value,
                        "coverage": {
                            "status": role_set.coverage.status,
                            "eligible_count": role_set.coverage.eligible_count,
                            "returned_count": role_set.coverage.returned_count,
                        },
                        "candidates": [
                            {
                                "rank": c.rank,
                                "exercise_id": c.exercise_id,
                                "name": c.name,
                                "score": c.score,
                                "selection_signals": list(c.selection_signals),
                                "warnings": list(c.warnings),
                                "requires_coach_review": c.requires_coach_review,
                            }
                            for c in role_set.candidates
                        ],
                    }
                )
            slots.append(
                {
                    "slot_id": slot.slot_id,
                    "order": slot.order,
                    "required": slot.required,
                    "default_role_id": slot.default_role_id.value,
                    "allowed_role_ids": [r.value for r in slot.allowed_role_ids],
                    "role_candidate_sets": role_sets,
                }
            )
        workouts.append(
            {
                "workout_id": workout.workout_id,
                "day_index": workout.day_index,
                "slots": slots,
            }
        )
    return {
        "schema_version": bundle.schema_version,
        "split_id": bundle.split_id.value,
        "status": bundle.status,
        "requires_coach_review": bundle.requires_coach_review,
        "review_reasons": list(bundle.review_reasons),
        "blocked_reasons": list(bundle.blocked_reasons),
        "workouts": workouts,
    }


def explain_role_candidate_filtering(
    context: ProgramAgentV2Context,
    role_id: ProgramRoleId | str,
) -> dict[str, Any]:
    role = _resolve_role(role_id)
    role_def = get_role_definition(role)
    allowed_families = ROLE_MOVEMENT_FAMILIES.get(role.value, frozenset())
    equipment = _client_equipment(context)
    avoid = tuple(
        t for t in (context.client.preferences.avoid_exercises or []) if isinstance(t, str)
    )

    catalog = list_v2_exercises()
    role_compatible = [ex for ex in catalog if role in ex.compatible_roles]
    type_ok = [
        ex
        for ex in role_compatible
        if ex.movement_type.value == role_def.catalog_movement_type.value
    ]
    family_ok = [
        ex for ex in type_ok if ex.movement_family.value in allowed_families
    ]
    if equipment is None:
        equipment_compatible: list[ExerciseDefinition] = []
    else:
        equipment_compatible = [
            ex for ex in family_ok if _equipment_available(ex, equipment)
        ]
    after_avoid = [
        ex
        for ex in equipment_compatible
        if not any(_token_matches_exercise(token, ex) for token in avoid)
    ]
    final = [ex for ex in after_avoid if not _exercise_pain_trigger_conflicts(context, ex)]
    return {
        "role_id": role.value,
        "total_catalog_count": len(catalog),
        "compatible_role_count": len(role_compatible),
        "excluded_by_role": len(catalog) - len(role_compatible),
        "excluded_by_movement_type": len(role_compatible) - len(type_ok),
        "excluded_by_movement_family": len(type_ok) - len(family_ok),
        "movement_compatible_count": len(family_ok),
        "equipment_compatible_count": len(equipment_compatible),
        "excluded_by_equipment": len(family_ok) - len(equipment_compatible),
        "avoided_exclusions": len(equipment_compatible) - len(after_avoid),
        "pain_trigger_exclusions": len(after_avoid) - len(final),
        "final_eligible_ids": [ex.id for ex in sorted(final, key=lambda e: e.id)],
        "missing_equipment": equipment is None,
    }


# ---------------------------------------------------------------------------
# Narrow public helpers for Step 8 (reuse private matching logic; no copies).
# ---------------------------------------------------------------------------


def normalize_exercise_match_token(raw: object) -> str:
    """Public wrapper for preference/avoid token normalization."""
    return _normalize_match_token(raw)


def exercise_matches_preference_token(token: str, ex: ExerciseDefinition) -> bool:
    """True when token matches exercise id, normalized name, or alias."""
    return _token_matches_exercise(token, ex)


def client_pain_trigger_tokens(context: ProgramAgentV2Context) -> frozenset[str]:
    """Client-reported movement pain triggers (flattened)."""
    return _flatten_pain_triggers(context)


def exercise_has_active_pain_trigger(
    context: ProgramAgentV2Context,
    ex: ExerciseDefinition,
) -> bool:
    """True only when an exercise matches both pain region and trigger."""
    return bool(_exercise_pain_trigger_conflicts(context, ex))


def exercise_active_pain_trigger_conflicts(
    context: ProgramAgentV2Context,
    ex: ExerciseDefinition,
) -> tuple[tuple[str, str], ...]:
    """Active ``(region, trigger)`` pairs for coach-facing diagnostics."""
    return _exercise_pain_trigger_conflicts(context, ex)


def client_pain_region_tokens(context: ProgramAgentV2Context) -> frozenset[str]:
    """Client-reported pain region flags."""
    return _pain_regions(context)


def client_equipment_tokens(
    context: ProgramAgentV2Context,
) -> frozenset[str] | None:
    """Expanded client equipment tokens, or None when equipment is missing."""
    return _client_equipment(context)


def exercise_equipment_available(
    ex: ExerciseDefinition,
    available: frozenset[str],
) -> bool:
    """True when at least one complete equipment option is available."""
    return _equipment_available(ex, available)


def preference_lists_for_context(
    context: ProgramAgentV2Context,
) -> tuple[tuple[str, ...], tuple[str, ...], tuple[str, ...], tuple[str, ...]]:
    """Return (preferred, disliked, avoid, conflict_reasons)."""
    preferred, disliked, avoid, conflicts = _preference_lists(context)
    return preferred, disliked, avoid, tuple(conflicts)


def is_beginner_like_client(context: ProgramAgentV2Context) -> bool:
    """True for beginner-like or returning experience profiles."""
    return _is_beginner_like(context)


def priority_muscle_tags(context: ProgramAgentV2Context) -> frozenset[str]:
    """Normalized weak-point and body-focus tags for personalization checks."""
    return _priority_tags(context)
