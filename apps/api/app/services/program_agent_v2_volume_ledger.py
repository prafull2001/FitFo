"""Program Agent V2 — weekly direct-volume ledger.

Deterministic per-muscle-group volume targets, measurement of an assembled
Week 1, and skeleton feasibility bounds. Does not select exercises, call
models, mutate proposals, or persist programs.

This is a parallel, more precise view than
``summarize_weekly_muscle_exposure`` in ``program_agent_v2_quality_rules``:
that helper credits a flat ``2`` per muscle per exercise, this one reads
``exercise.sets`` and collapses the 18 catalog muscle tokens into 12 ledger
groups that can carry an enforceable floor.
"""

from __future__ import annotations

from enum import Enum
from typing import Literal, Mapping

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.services.program_agent_v2_assembly_contracts import AssembledInitialWeek
from app.services.program_agent_v2_candidates import (
    client_pain_region_tokens,
    is_beginner_like_client,
)
from app.services.program_agent_v2_context import ProgramAgentV2Context
from app.services.program_agent_v2_exercise_catalog import (
    get_v2_exercise,
    list_v2_exercises_for_role,
)
from app.services.program_agent_v2_priority_taxonomy import (
    client_priority_tokens,
    expand_priority_to_muscles,
)
from app.services.program_agent_v2_splits import SplitSkeleton
from app.services.program_agent_v2_taxonomy import ProgramRoleId

VOLUME_TARGETS_SCHEMA_VERSION = "program_agent_v2_volume_targets_v1"
VOLUME_ACTUAL_SCHEMA_VERSION = "program_agent_v2_volume_actual_v1"

_MIN_DAYS = 1
_MAX_DAYS = 6
_DEFAULT_SETS_PER_SLOT = 2


class LedgerGroup(str, Enum):
    CHEST = "chest"
    BACK = "back"              # lats + upper_back
    TRAPS = "traps"
    SIDE_DELTS = "side_delts"  # lateral_delts
    REAR_DELTS = "rear_delts"
    BICEPS = "biceps"          # biceps + brachialis + brachioradialis
    TRICEPS = "triceps"
    QUADS = "quads"
    HAMSTRINGS = "hamstrings"
    GLUTES = "glutes"
    CALVES = "calves"
    CORE = "core"              # abs


# Declaration order — the stable iteration order for every ledger collection.
LEDGER_GROUPS_ORDERED: tuple[LedgerGroup, ...] = tuple(LedgerGroup)

# ``front_delts``, ``adductors`` and ``abductors`` are deliberately unmapped:
# they are covered incidentally by the press and leg roles and never carry a
# floor. ``lower_back`` only ever appears as a secondary muscle.
MUSCLE_TO_LEDGER_GROUP: dict[str, LedgerGroup] = {
    "chest": LedgerGroup.CHEST,
    "lats": LedgerGroup.BACK,
    "upper_back": LedgerGroup.BACK,
    "traps": LedgerGroup.TRAPS,
    "lateral_delts": LedgerGroup.SIDE_DELTS,
    "rear_delts": LedgerGroup.REAR_DELTS,
    "biceps": LedgerGroup.BICEPS,
    "brachialis": LedgerGroup.BICEPS,
    "brachioradialis": LedgerGroup.BICEPS,
    "triceps": LedgerGroup.TRICEPS,
    "quads": LedgerGroup.QUADS,
    "hamstrings": LedgerGroup.HAMSTRINGS,
    "glutes": LedgerGroup.GLUTES,
    "calves": LedgerGroup.CALVES,
    "abs": LedgerGroup.CORE,
}

# Pain region → ledger groups whose floor stops being enforced. We never hard
# reject a program for under-training a painful area.
PAIN_REGION_UNENFORCED_GROUPS: dict[str, tuple[LedgerGroup, ...]] = {
    "lower_back": (LedgerGroup.HAMSTRINGS, LedgerGroup.GLUTES),
    "knee": (LedgerGroup.QUADS,),
    "shoulder": (LedgerGroup.CHEST, LedgerGroup.SIDE_DELTS),
}


class _BaseVolumeRow(BaseModel):
    """One row of the base weekly direct-set table (days 1 through 6)."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    group: LedgerGroup
    sets_by_days: tuple[int, int, int, int, int, int]
    # Minimum days_per_week at which the floor becomes enforced; None = never.
    floor_from_days: int | None = None

    def min_sets_for_days(self, days: int) -> int:
        return self.sets_by_days[days - 1]

    def floor_enforced_for_days(self, days: int) -> bool:
        return self.floor_from_days is not None and days >= self.floor_from_days


# Enforceable weekly direct-set floors, days 1 through 6.
#
# These are calibrated against what the split skeletons actually deliver when
# every slot takes its default role, taken as the minimum across all splits at
# a given day count, and clamped to be non-decreasing in days. A floor above
# that line would reject programs no client or coach could fix, because the
# short-session slot budget leaves no room to add work.
#
# Two numbers are lower than the training intent would suggest, and both are
# template limitations rather than deliberate policy:
#   side_delts at 5-6 days sits at 2 because ppl_6 defaults only one slot to
#   lateral raises; rear_delts below 6 days sits at 0 because no slot in
#   ppl_upper_lower_5 defaults to a rear-delt role. A single default-role flip
#   in each would let both rise; see the volume-ledger notes in the PR.
BASE_VOLUME_TABLE: tuple[_BaseVolumeRow, ...] = (
    _BaseVolumeRow(
        group=LedgerGroup.CHEST, sets_by_days=(2, 4, 4, 4, 8, 8), floor_from_days=1
    ),
    _BaseVolumeRow(
        group=LedgerGroup.BACK, sets_by_days=(2, 4, 6, 8, 10, 12), floor_from_days=1
    ),
    _BaseVolumeRow(
        group=LedgerGroup.TRAPS, sets_by_days=(0, 0, 0, 0, 0, 0), floor_from_days=None
    ),
    _BaseVolumeRow(
        group=LedgerGroup.SIDE_DELTS,
        sets_by_days=(0, 0, 2, 2, 2, 2),
        floor_from_days=1,
    ),
    _BaseVolumeRow(
        group=LedgerGroup.REAR_DELTS,
        sets_by_days=(0, 0, 0, 0, 0, 4),
        floor_from_days=3,
    ),
    _BaseVolumeRow(
        group=LedgerGroup.BICEPS, sets_by_days=(0, 0, 2, 4, 6, 6), floor_from_days=3
    ),
    _BaseVolumeRow(
        group=LedgerGroup.TRICEPS, sets_by_days=(0, 0, 2, 4, 4, 6), floor_from_days=3
    ),
    _BaseVolumeRow(
        group=LedgerGroup.QUADS, sets_by_days=(2, 4, 6, 6, 8, 8), floor_from_days=1
    ),
    _BaseVolumeRow(
        group=LedgerGroup.HAMSTRINGS,
        sets_by_days=(2, 4, 4, 6, 6, 8),
        floor_from_days=1,
    ),
    _BaseVolumeRow(
        group=LedgerGroup.GLUTES, sets_by_days=(0, 0, 0, 2, 2, 2), floor_from_days=None
    ),
    _BaseVolumeRow(
        group=LedgerGroup.CALVES, sets_by_days=(0, 2, 2, 4, 4, 4), floor_from_days=None
    ),
    _BaseVolumeRow(
        group=LedgerGroup.CORE, sets_by_days=(0, 0, 2, 2, 2, 4), floor_from_days=None
    ),
)

_BASE_ROW_BY_GROUP: Mapping[LedgerGroup, _BaseVolumeRow] = {
    row.group: row for row in BASE_VOLUME_TABLE
}


# ---------------------------------------------------------------------------
# Contracts
# ---------------------------------------------------------------------------


class VolumeTarget(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    group: LedgerGroup
    min_direct_sets: int = Field(ge=0, le=40)
    target_direct_sets: int = Field(ge=0, le=40)
    is_floor_enforced: bool
    reason: str = Field(min_length=1)

    @field_validator("reason")
    @classmethod
    def _reason(cls, v: object) -> str:
        text = str(v or "").strip()
        if not text:
            raise ValueError("reason must be non-empty")
        return text

    @model_validator(mode="after")
    def _ordering(self) -> VolumeTarget:
        if self.target_direct_sets < self.min_direct_sets:
            raise ValueError(
                "target_direct_sets must be >= min_direct_sets"
            )
        return self


class WeeklyVolumeTargets(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    schema_version: Literal["program_agent_v2_volume_targets_v1"] = (
        VOLUME_TARGETS_SCHEMA_VERSION
    )
    days_per_week: int = Field(ge=_MIN_DAYS, le=_MAX_DAYS)
    targets: tuple[VolumeTarget, ...]

    @model_validator(mode="after")
    def _one_per_group(self) -> WeeklyVolumeTargets:
        groups = [t.group for t in self.targets]
        if len(groups) != len(set(groups)):
            raise ValueError("targets must not repeat a ledger group")
        if set(groups) != set(LEDGER_GROUPS_ORDERED):
            raise ValueError("targets must contain exactly one entry per ledger group")
        return self

    def target_for(self, group: LedgerGroup) -> VolumeTarget:
        for entry in self.targets:
            if entry.group == group:
                return entry
        raise KeyError(f"no target for ledger group: {group.value}")


class GroupVolumeActual(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    group: LedgerGroup
    direct_sets: int = Field(ge=0)
    indirect_sets: int = Field(ge=0)
    exercise_ids: tuple[str, ...] = ()
    workout_ids: tuple[str, ...] = ()


class WeeklyVolumeActual(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    schema_version: Literal["program_agent_v2_volume_actual_v1"] = (
        VOLUME_ACTUAL_SCHEMA_VERSION
    )
    groups: tuple[GroupVolumeActual, ...]

    @model_validator(mode="after")
    def _one_per_group(self) -> WeeklyVolumeActual:
        groups = [g.group for g in self.groups]
        if len(groups) != len(set(groups)):
            raise ValueError("groups must not repeat a ledger group")
        if set(groups) != set(LEDGER_GROUPS_ORDERED):
            raise ValueError("groups must contain exactly one entry per ledger group")
        return self

    def actual_for(self, group: LedgerGroup) -> GroupVolumeActual:
        for entry in self.groups:
            if entry.group == group:
                return entry
        raise KeyError(f"no actual for ledger group: {group.value}")


class VolumeDeficit(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    group: LedgerGroup
    min_direct_sets: int = Field(ge=0, le=40)
    actual_direct_sets: int = Field(ge=0)
    shortfall_sets: int = Field(ge=1)

    @model_validator(mode="after")
    def _arithmetic(self) -> VolumeDeficit:
        if self.shortfall_sets != self.min_direct_sets - self.actual_direct_sets:
            raise ValueError(
                "shortfall_sets must equal min_direct_sets - actual_direct_sets"
            )
        return self


# ---------------------------------------------------------------------------
# Targets
# ---------------------------------------------------------------------------


def ledger_group_for_muscle(muscle: object) -> LedgerGroup | None:
    """Resolve a catalog muscle token to its ledger group, or None."""
    if not isinstance(muscle, str):
        return None
    return MUSCLE_TO_LEDGER_GROUP.get(muscle.strip().lower())


def _client_days_per_week(context: ProgramAgentV2Context) -> int:
    raw = context.client.schedule.days_per_week
    if isinstance(raw, bool) or not isinstance(raw, int):
        return _MIN_DAYS
    return max(_MIN_DAYS, min(_MAX_DAYS, raw))


def _priority_groups_by_token(
    context: ProgramAgentV2Context,
) -> dict[LedgerGroup, str]:
    """Map each boosted ledger group to the client token that raised it.

    Tokens are visited in sorted order so the recorded reason is deterministic
    when two weak points resolve to the same group.
    """
    raw = (
        *(context.client.priorities.weak_points or []),
        *(context.client.priorities.body_focus_areas or []),
    )
    out: dict[LedgerGroup, str] = {}
    for token in client_priority_tokens(raw):
        for muscle in sorted(expand_priority_to_muscles(token)):
            group = ledger_group_for_muscle(muscle)
            if group is not None and group not in out:
                out[group] = token
    return out


def _priority_cap(base_min: int) -> int:
    """1.5x the base row, but never below ``base + 2``.

    A flat 1.5x would silently swallow the weak-point boost for any group whose
    base row is 0 or 2 (rear delts on a 2-day plan, for example), which is
    exactly the client who asked for more of it.
    """
    return max(base_min + 2, (3 * base_min) // 2)


def _beginner_scaled_min(min_sets: int) -> int:
    """75% of the floor, rounded down to the nearest even number."""
    scaled = (min_sets * 3) // 4
    return scaled - (scaled % 2)


def build_weekly_volume_targets(
    context: ProgramAgentV2Context,
) -> WeeklyVolumeTargets:
    """Deterministic weekly direct-set targets for this client."""
    days = _client_days_per_week(context)
    priority_groups = _priority_groups_by_token(context)
    beginner = is_beginner_like_client(context)

    unenforced_by_pain: dict[LedgerGroup, str] = {}
    for region in sorted(client_pain_region_tokens(context)):
        for group in PAIN_REGION_UNENFORCED_GROUPS.get(region, ()):
            unenforced_by_pain.setdefault(group, region)

    targets: list[VolumeTarget] = []
    for group in LEDGER_GROUPS_ORDERED:
        row = _BASE_ROW_BY_GROUP[group]
        base_min = row.min_sets_for_days(days)
        min_sets = base_min
        target_sets = base_min
        enforced = row.floor_enforced_for_days(days)
        reasons = [f"base: {days}d table"]

        # 1. Weak points / body focus.
        #
        # The boost raises the *target*, not the enforced floor. The base row
        # is already calibrated to the most the skeletons can deliver, so
        # adding to min_direct_sets would reject a client purely for naming a
        # weak point. Augmentation chases target_direct_sets and adds slots
        # when the session has room, which is where the boost does its work.
        token = priority_groups.get(group)
        if token is not None:
            target_sets = min(target_sets + 4, _priority_cap(base_min))
            enforced = True
            reasons.append(f"weak_point: {token}")

        # 2. Beginner-like clients carry a lighter floor.
        if beginner:
            scaled = _beginner_scaled_min(min_sets)
            if enforced and min_sets >= 2:
                scaled = max(scaled, 2)
            min_sets = scaled
            reasons.append("beginner_like: floor scaled to 75%")

        # 3. Painful regions never hard-reject.
        region = unenforced_by_pain.get(group)
        if region is not None and enforced:
            enforced = False
            reasons.append(f"pain: {region}")

        target_sets = max(target_sets, min_sets)
        targets.append(
            VolumeTarget(
                group=group,
                min_direct_sets=min_sets,
                target_direct_sets=target_sets,
                is_floor_enforced=enforced,
                reason="; ".join(reasons),
            )
        )

    return WeeklyVolumeTargets(days_per_week=days, targets=tuple(targets))


# ---------------------------------------------------------------------------
# Measurement
# ---------------------------------------------------------------------------


def measure_weekly_volume(assembled: AssembledInitialWeek) -> WeeklyVolumeActual:
    """Count direct and indirect working sets per ledger group for a week.

    Reads ``exercise.sets`` rather than assuming the current house protocol of
    two sets, so this keeps working when volume becomes variable.
    """
    direct: dict[LedgerGroup, int] = {g: 0 for g in LEDGER_GROUPS_ORDERED}
    indirect: dict[LedgerGroup, int] = {g: 0 for g in LEDGER_GROUPS_ORDERED}
    exercise_ids: dict[LedgerGroup, list[str]] = {
        g: [] for g in LEDGER_GROUPS_ORDERED
    }
    workout_ids: dict[LedgerGroup, list[str]] = {g: [] for g in LEDGER_GROUPS_ORDERED}

    for workout in assembled.proposal.week.workouts:
        for exercise in workout.exercises:
            try:
                ex = get_v2_exercise(exercise.exercise_id)
            except KeyError:
                continue
            sets = exercise.sets

            primary_groups: list[LedgerGroup] = []
            for muscle in ex.primary_muscles:
                group = ledger_group_for_muscle(muscle)
                if group is not None and group not in primary_groups:
                    primary_groups.append(group)

            secondary_groups: list[LedgerGroup] = []
            for muscle in ex.secondary_muscles:
                group = ledger_group_for_muscle(muscle)
                if (
                    group is not None
                    and group not in primary_groups
                    and group not in secondary_groups
                ):
                    secondary_groups.append(group)

            for group in primary_groups:
                direct[group] += sets
                if exercise.exercise_id not in exercise_ids[group]:
                    exercise_ids[group].append(exercise.exercise_id)
                if workout.workout_id not in workout_ids[group]:
                    workout_ids[group].append(workout.workout_id)
            for group in secondary_groups:
                indirect[group] += sets

    return WeeklyVolumeActual(
        groups=tuple(
            GroupVolumeActual(
                group=group,
                direct_sets=direct[group],
                indirect_sets=indirect[group],
                exercise_ids=tuple(exercise_ids[group]),
                workout_ids=tuple(workout_ids[group]),
            )
            for group in LEDGER_GROUPS_ORDERED
        )
    )


def compute_volume_deficits(
    targets: WeeklyVolumeTargets,
    actual: WeeklyVolumeActual,
    *,
    enforced_only: bool = True,
) -> tuple[VolumeDeficit, ...]:
    """Groups whose measured direct volume falls below their floor."""
    out: list[VolumeDeficit] = []
    for group in LEDGER_GROUPS_ORDERED:
        target = targets.target_for(group)
        if enforced_only and not target.is_floor_enforced:
            continue
        measured = actual.actual_for(group).direct_sets
        shortfall = target.min_direct_sets - measured
        if shortfall < 1:
            continue
        out.append(
            VolumeDeficit(
                group=group,
                min_direct_sets=target.min_direct_sets,
                actual_direct_sets=measured,
                shortfall_sets=shortfall,
            )
        )
    return tuple(out)


# ---------------------------------------------------------------------------
# Skeleton feasibility
# ---------------------------------------------------------------------------


def roles_reaching_group(group: LedgerGroup) -> frozenset[ProgramRoleId]:
    """Roles with at least one catalog exercise whose primary muscle is in group.

    Recomputed on every call rather than cached — tests monkeypatch the catalog
    and a cached answer would go stale.
    """
    out: set[ProgramRoleId] = set()
    for role in ProgramRoleId:
        try:
            pool = list_v2_exercises_for_role(role)
        except ValueError:
            continue
        for ex in pool:
            if any(ledger_group_for_muscle(m) is group for m in ex.primary_muscles):
                out.add(role)
                break
    return frozenset(out)


def max_achievable_direct_sets(
    split: SplitSkeleton,
    group: LedgerGroup,
    *,
    sets_per_slot: int = _DEFAULT_SETS_PER_SLOT,
) -> int:
    """Upper bound on direct sets this skeleton could ever give ``group``.

    A slot counts when any role it allows has at least one catalog exercise
    whose primary muscle maps to ``group``. Slots are independent here, so this
    answers "could this skeleton ever satisfy the floor?", not "will it".
    """
    reaching = roles_reaching_group(group)
    if not reaching:
        return 0
    total = 0
    for workout in split.workouts:
        for slot in workout.slots:
            if any(role in reaching for role in slot.allowed_role_ids):
                total += sets_per_slot
    return total


def guaranteed_direct_sets(
    split: SplitSkeleton,
    group: LedgerGroup,
    *,
    sets_per_slot: int = _DEFAULT_SETS_PER_SLOT,
    slot_limit_by_workout_id: Mapping[str, int] | None = None,
) -> int:
    """Lower bound on direct sets this skeleton delivers for ``group``.

    Counts only slots whose *default* role reaches the group, because that is
    what the planner takes when nothing client-specific argues otherwise. The
    counterpart to ``max_achievable_direct_sets``: that one answers "could this
    skeleton ever", this one answers "will it, absent a better reason".

    ``slot_limit_by_workout_id`` caps each workout at the number of slots the
    client's session length can actually hold, so trailing slots that would be
    dropped by ``eligible_slots_for_workout`` are not counted as delivered.
    """
    total = 0
    for workout in split.workouts:
        limit = (
            (slot_limit_by_workout_id or {}).get(workout.workout_id, len(workout.slots))
        )
        for slot in workout.slots[:limit]:
            if _role_reaches_group_directly(slot.default_role_id, group):
                total += sets_per_slot
    return total


def _role_reaches_group_directly(role: ProgramRoleId, group: LedgerGroup) -> bool:
    """True only when *every* exercise in ``role`` hits ``group`` primarily.

    Deliberately strict. ``any`` would over-count: some exercise in
    secondary_horizontal_press is triceps-primary (close-grip bench), but the
    exercise actually selected is usually chest-primary, so crediting the slot
    to triceps would set a floor nothing delivers. Requiring the whole pool to
    hit the group means the slot contributes no matter which exercise wins.
    """
    try:
        pool = list_v2_exercises_for_role(role)
    except ValueError:
        return False
    if not pool:
        return False
    return all(
        any(ledger_group_for_muscle(m) is group for m in ex.primary_muscles)
        for ex in pool
    )


def validate_skeleton_volume_feasibility(
    split: SplitSkeleton,
    targets: WeeklyVolumeTargets,
) -> list[str]:
    """One issue string per group whose floor this skeleton cannot reach."""
    issues: list[str] = []
    for group in LEDGER_GROUPS_ORDERED:
        target = targets.target_for(group)
        if target.min_direct_sets <= 0:
            continue
        achievable = max_achievable_direct_sets(split, group)
        if achievable < target.min_direct_sets:
            issues.append(
                f"{split.split_id.value}: {group.value} can reach at most "
                f"{achievable} direct sets/week, floor is {target.min_direct_sets}"
            )
    return issues


__all__ = [
    "BASE_VOLUME_TABLE",
    "LEDGER_GROUPS_ORDERED",
    "MUSCLE_TO_LEDGER_GROUP",
    "PAIN_REGION_UNENFORCED_GROUPS",
    "VOLUME_ACTUAL_SCHEMA_VERSION",
    "VOLUME_TARGETS_SCHEMA_VERSION",
    "GroupVolumeActual",
    "LedgerGroup",
    "VolumeDeficit",
    "VolumeTarget",
    "WeeklyVolumeActual",
    "WeeklyVolumeTargets",
    "build_weekly_volume_targets",
    "compute_volume_deficits",
    "guaranteed_direct_sets",
    "ledger_group_for_muscle",
    "max_achievable_direct_sets",
    "measure_weekly_volume",
    "roles_reaching_group",
    "validate_skeleton_volume_feasibility",
]