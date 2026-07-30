"""Program Agent V2 — deterministic skeleton augmentation.

Appends optional role slots to a static split skeleton so it can reach the
client's enforced weekly volume floors. Does not generate skeletons from
scratch, select exercises, call models, or persist programs.

Every failure path degrades to the unmodified base skeleton and records a
reason string — augmentation must never crash generation.
"""

from __future__ import annotations

import logging

from app.services.program_agent_v2_candidates import (
    client_equipment_tokens,
    exercise_equipment_available,
    rank_exercises_for_role,
)
from app.services.program_agent_v2_context import ProgramAgentV2Context
from app.services.program_agent_v2_exercise_catalog import list_v2_exercises_for_role
from app.services.program_agent_v2_splits import (
    MAX_SLOTS_PER_WORKOUT,
    RoleSlotSpec,
    SplitSkeleton,
    WorkoutRoleSkeleton,
)
from app.services.program_agent_v2_taxonomy import ProgramRoleId
from app.services.program_agent_v2_volume_ledger import (
    LedgerGroup,
    WeeklyVolumeTargets,
    guaranteed_direct_sets,
    ledger_group_for_muscle,
)

logger = logging.getLogger(__name__)


def _role_group_by_role() -> dict[ProgramRoleId, str]:
    """Lazy accessor for the role bucket map.

    quality_rules imports the assembler, and the assembler imports this module
    to augment its own skeleton, so a module-level import here would close an
    import cycle.
    """
    from app.services.program_agent_v2_quality_rules import ROLE_GROUP_BY_ROLE

    return ROLE_GROUP_BY_ROLE

# Ordered filler-role preferences per ledger group. The first role with at
# least one catalog exercise the client can actually perform wins.
GROUP_FILLER_ROLES: dict[LedgerGroup, tuple[ProgramRoleId, ...]] = {
    LedgerGroup.HAMSTRINGS: (
        ProgramRoleId.HAMSTRING_ISOLATION,
        ProgramRoleId.SECONDARY_HINGE,
    ),
    LedgerGroup.QUADS: (
        ProgramRoleId.QUAD_ISOLATION,
        ProgramRoleId.SINGLE_LEG_KNEE_DOMINANT,
        ProgramRoleId.SECONDARY_SQUAT,
    ),
    LedgerGroup.GLUTES: (
        ProgramRoleId.GLUTE_ISOLATION,
        ProgramRoleId.HIP_EXTENSION,
        # Keeps the otherwise-unreachable hip abduction/adduction roles alive;
        # ROLE_COVERAGE_REQUIREMENTS forces the catalog to carry them.
        ProgramRoleId.HIP_ABDUCTION_ISOLATION,
        ProgramRoleId.HIP_ADDUCTION_ISOLATION,
    ),
    LedgerGroup.REAR_DELTS: (ProgramRoleId.REAR_DELT_ISOLATION,),
    LedgerGroup.SIDE_DELTS: (ProgramRoleId.LATERAL_DELT_ISOLATION,),
    LedgerGroup.CHEST: (
        ProgramRoleId.CHEST_ISOLATION,
        ProgramRoleId.SECONDARY_HORIZONTAL_PRESS,
    ),
    LedgerGroup.BACK: (
        ProgramRoleId.LAT_ISOLATION,
        ProgramRoleId.SECONDARY_HORIZONTAL_PULL,
        ProgramRoleId.SECONDARY_VERTICAL_PULL,
    ),
    LedgerGroup.BICEPS: (
        ProgramRoleId.BICEPS_SUPINATED_ISOLATION,
        ProgramRoleId.BICEPS_NEUTRAL_ISOLATION,
    ),
    LedgerGroup.TRICEPS: (
        ProgramRoleId.TRICEPS_PRESSDOWN_ISOLATION,
        ProgramRoleId.TRICEPS_OVERHEAD_ISOLATION,
    ),
    LedgerGroup.CALVES: (ProgramRoleId.CALF_ISOLATION,),
    LedgerGroup.CORE: (
        ProgramRoleId.CORE_FLEXION,
        ProgramRoleId.CORE_ANTI_EXTENSION,
    ),
    LedgerGroup.TRAPS: (ProgramRoleId.TRAP_ISOLATION,),
}

# Focus tags a workout may declare that imply a ledger group.
_FOCUS_TOKENS_BY_GROUP: dict[LedgerGroup, frozenset[str]] = {
    LedgerGroup.CHEST: frozenset({"chest", "push"}),
    LedgerGroup.BACK: frozenset({"back", "lats", "upper_back", "pull"}),
    LedgerGroup.TRAPS: frozenset({"traps", "back", "pull"}),
    LedgerGroup.SIDE_DELTS: frozenset({"shoulders", "delts", "push"}),
    LedgerGroup.REAR_DELTS: frozenset({"shoulders", "delts", "rear_delts", "pull"}),
    LedgerGroup.BICEPS: frozenset({"arms", "biceps", "pull"}),
    LedgerGroup.TRICEPS: frozenset({"arms", "triceps", "push"}),
    LedgerGroup.QUADS: frozenset({"quads", "legs", "lower"}),
    LedgerGroup.HAMSTRINGS: frozenset({"hamstrings", "legs", "lower"}),
    LedgerGroup.GLUTES: frozenset({"glutes", "legs", "lower"}),
    LedgerGroup.CALVES: frozenset({"calves", "legs", "lower"}),
    LedgerGroup.CORE: frozenset({"core", "abs"}),
}

# min_session_minutes for an appended slot, keyed by its 1-based position.
# WorkoutRoleSkeleton requires these to be non-decreasing by order, and
# RoleSlotSpec requires exactly 15 for required slots — appended slots are
# always optional, so these are safe.
_APPENDED_SLOT_MINUTES: dict[int, int] = {8: 75, 9: 90, 10: 105}
_DEFAULT_APPENDED_MINUTES = 60


def _role_has_available_exercise(
    role: ProgramRoleId,
    equipment: frozenset[str] | None,
) -> bool:
    """True when the client can perform at least one exercise in this role."""
    try:
        pool = list_v2_exercises_for_role(role)
    except ValueError:
        return False
    if not pool:
        return False
    if equipment is None:
        # Equipment is unknown; the candidate stage blocks separately. Treat
        # the role as reachable so augmentation stays a no-op rather than
        # silently stripping volume.
        return True
    return any(
        exercise_equipment_available(ex, equipment)
        for ex in sorted(pool, key=lambda e: e.id)
    )


def _role_reaches_group(role: ProgramRoleId, group: LedgerGroup) -> bool:
    try:
        pool = list_v2_exercises_for_role(role)
    except ValueError:
        return False
    return any(
        ledger_group_for_muscle(m) is group
        for ex in pool
        for m in ex.primary_muscles
    )


def _pick_filler_role(
    group: LedgerGroup,
    equipment: frozenset[str] | None,
) -> ProgramRoleId | None:
    """First filler role for this group the client can actually train."""
    for role in GROUP_FILLER_ROLES.get(group, ()):
        if not _role_reaches_group(role, group):
            continue
        if _role_has_available_exercise(role, equipment):
            return role
    return None


def _appended_slot_minutes(position: int, previous_minutes: int) -> int:
    """Non-decreasing min_session_minutes for the slot at ``position``."""
    return max(
        previous_minutes,
        _APPENDED_SLOT_MINUTES.get(position, _DEFAULT_APPENDED_MINUTES),
    )


def _host_sort_key(
    workout: WorkoutRoleSkeleton,
    group: LedgerGroup,
    filler_role: ProgramRoleId,
) -> tuple[int, int, int, str]:
    """Rank a workout as a host. Lower is better; fully deterministic.

    Focus overlap beats role-group affinity, then fewest slots (so additions
    spread across the week instead of stacking on day one), then day order.
    """
    focus_tokens = _FOCUS_TOKENS_BY_GROUP.get(group, frozenset())
    focus_match = 0 if (set(workout.focus) & focus_tokens) else 1

    buckets = _role_group_by_role()
    filler_bucket = buckets.get(filler_role)
    role_match = 1
    if filler_bucket is not None:
        for slot in workout.slots:
            if any(
                buckets.get(role) == filler_bucket
                for role in slot.allowed_role_ids
            ):
                role_match = 0
                break

    return (focus_match, role_match, len(workout.slots), workout.workout_id)


def _slot_budget(context: ProgramAgentV2Context) -> int:
    """How many slots a workout can hold for this client.

    An appended slot beyond what the session length allows is dropped by
    ``eligible_slots_for_workout`` and delivers no volume at all, so there is
    no point appending one — better to record an honest reason.
    """
    from app.services.program_agent_v2_schedule import max_slots_for_minutes

    minutes = context.client.schedule.session_minutes
    if isinstance(minutes, bool) or not isinstance(minutes, int):
        minutes = None
    return min(MAX_SLOTS_PER_WORKOUT, max_slots_for_minutes(minutes))


def _pick_host_workout(
    workouts: list[WorkoutRoleSkeleton],
    group: LedgerGroup,
    filler_role: ProgramRoleId,
    slot_budget: int,
) -> WorkoutRoleSkeleton | None:
    candidates = [
        w
        for w in workouts
        if len(w.slots) < slot_budget
        # A workout that already defaults to this role would get two slots
        # resolving to the same top-ranked exercise, and the assembler rejects
        # duplicate exercises within a workout. Spread to another day instead.
        and all(slot.default_role_id != filler_role for slot in w.slots)
    ]
    if not candidates:
        return None
    ranked = sorted(
        candidates,
        key=lambda w: (*_host_sort_key(w, group, filler_role), w.day_index),
    )
    best = ranked[0]
    focus_match, role_match = _host_sort_key(best, group, filler_role)[:2]
    if focus_match and role_match:
        # No day trains this group and no day has a related slot. Adding a
        # chest fly to a back day would meet the number and wreck the program,
        # so decline and let the caller record why.
        return None
    return best


def _append_slot(
    workout: WorkoutRoleSkeleton,
    group: LedgerGroup,
    filler_role: ProgramRoleId,
) -> WorkoutRoleSkeleton:
    position = len(workout.slots) + 1
    previous_minutes = (
        workout.slots[-1].min_session_minutes if workout.slots else 15
    )
    slot = RoleSlotSpec(
        # Position keeps the id unique when one group needs two slots in the
        # same workout; slot_id values must be unique within a workout.
        slot_id=f"{workout.workout_id}_volume_{group.value}_{position}",
        order=position,
        default_role_id=filler_role,
        allowed_role_ids=(filler_role,),
        required=False,
        min_session_minutes=_appended_slot_minutes(position, previous_minutes),
        purpose=f"Volume floor: {group.value}.",
    )
    return workout.model_copy(update={"slots": (*workout.slots, slot)})


def _slot_is_pain_limited(
    context: ProgramAgentV2Context,
    slot: RoleSlotSpec,
    cache: dict[ProgramRoleId, tuple[bool, bool]],
) -> bool:
    """True when every allowed role is empty specifically because of pain."""
    saw_pain_exclusion = False
    for role in slot.allowed_role_ids:
        cached = cache.get(role)
        if cached is None:
            ranked = rank_exercises_for_role(context, role, limit=3)
            cached = (
                bool(ranked.candidates),
                ranked.coverage.excluded_by_pain_trigger > 0,
            )
            cache[role] = cached
        has_candidates, excluded_by_pain = cached
        if has_candidates:
            return False
        saw_pain_exclusion = saw_pain_exclusion or excluded_by_pain
    return saw_pain_exclusion


def _relax_pain_limited_required_slots(
    context: ProgramAgentV2Context,
    split: SplitSkeleton,
) -> tuple[SplitSkeleton, tuple[str, ...]]:
    """Move pain-eliminated required roles to optional coach-review slots.

    Safe required work remains mandatory. The empty pain-limited slots stay in
    the planner input so the model must explicitly omit them, preserving an
    auditable record instead of blocking the entire week.
    """
    cache: dict[ProgramRoleId, tuple[bool, bool]] = {}
    reasons: list[str] = []
    workouts: list[WorkoutRoleSkeleton] = []
    changed = False

    for workout in split.workouts:
        required: list[RoleSlotSpec] = []
        optional: list[RoleSlotSpec] = []
        pain_limited: list[RoleSlotSpec] = []
        for slot in workout.slots:
            if slot.required and _slot_is_pain_limited(context, slot, cache):
                pain_limited.append(slot)
                reasons.append(
                    f"pain-limited slot requires coach substitution: "
                    f"{workout.workout_id}/{slot.slot_id}/"
                    f"{slot.default_role_id.value}"
                )
                changed = True
            elif slot.required:
                required.append(slot)
            else:
                optional.append(slot)

        reordered = [*required, *optional, *pain_limited]
        rebuilt: list[RoleSlotSpec] = []
        previous_minutes = 0
        pain_ids = {slot.slot_id for slot in pain_limited}
        for index, slot in enumerate(reordered, start=1):
            is_pain_limited = slot.slot_id in pain_ids
            required_now = slot.required and not is_pain_limited
            minimum = 15 if required_now else max(previous_minutes, slot.min_session_minutes)
            rebuilt_slot = slot.model_copy(
                update={
                    "order": index,
                    "required": required_now,
                    "min_session_minutes": minimum,
                    "purpose": (
                        f"Pain-limited coach substitution required. {slot.purpose}"
                        if is_pain_limited
                        else slot.purpose
                    ),
                }
            )
            rebuilt.append(rebuilt_slot)
            previous_minutes = minimum

        workouts.append(workout.model_copy(update={"slots": tuple(rebuilt)}))

    if not changed:
        return split, ()
    relaxed = split.model_copy(update={"workouts": tuple(workouts)})
    return SplitSkeleton.model_validate(relaxed.model_dump()), tuple(reasons)


def build_augmented_skeleton(
    context: ProgramAgentV2Context,
    base: SplitSkeleton,
    targets: WeeklyVolumeTargets,
) -> tuple[SplitSkeleton, tuple[str, ...]]:
    """Append optional slots to ``base`` until enforced volume floors are met.

    Returns ``(skeleton, augmentation_reasons)``. On any failure the base
    skeleton comes back unchanged with a reason explaining why.
    """
    reasons: list[str] = []
    try:
        equipment = client_equipment_tokens(context)
        slot_budget = _slot_budget(context)

        # Deficits are measured against what the skeleton *guarantees* (default
        # roles, within the session's slot budget), not what it could reach at
        # best. A multi-role slot that merely allows a role delivers nothing
        # unless the planner picks it, so the optimistic bound would silently
        # suppress augmentation exactly where it is needed.
        # Chase target_direct_sets, not min_direct_sets: the target carries the
        # weak-point boost, so a client who names a weak point gets extra work
        # whenever the session has room for it. Falling short of a target is
        # never a hard failure, so aiming high here costs nothing.
        deficits: list[tuple[int, str, LedgerGroup]] = []
        for target in targets.targets:
            if not target.is_floor_enforced or target.target_direct_sets <= 0:
                continue
            delivered = guaranteed_direct_sets(
                base,
                target.group,
                slot_limit_by_workout_id={
                    w.workout_id: slot_budget for w in base.workouts
                },
            )
            shortfall = target.target_direct_sets - delivered
            if shortfall > 0:
                deficits.append((shortfall, target.group.value, target.group))
        if not deficits:
            return base, ()

        # Largest shortfall first, group name as the deterministic tie-break.
        deficits.sort(key=lambda row: (-row[0], row[1]))

        workouts = list(base.workouts)
        changed = False

        for shortfall, group_value, group in deficits:
            filler_role = _pick_filler_role(group, equipment)
            if filler_role is None:
                reasons.append(
                    f"no available filler role for {group_value}; "
                    f"floor left unmet"
                )
                continue

            remaining = shortfall
            while remaining > 0:
                host = _pick_host_workout(workouts, group, filler_role, slot_budget)
                if host is None:
                    reasons.append(
                        f"session length leaves no room for {group_value}; "
                        f"{remaining} sets/week short"
                    )
                    break
                index = workouts.index(host)
                workouts[index] = _append_slot(host, group, filler_role)
                changed = True
                reasons.append(
                    f"added {filler_role.value} to {host.workout_id} "
                    f"for {group_value} volume floor"
                )
                # Each appended slot contributes the house two working sets.
                remaining -= 2

        if not changed:
            return base, tuple(dict.fromkeys(reasons))

        augmented = base.model_copy(update={"workouts": tuple(workouts)})
        # Re-validate: the pydantic validators are the real safety net here.
        augmented = SplitSkeleton.model_validate(augmented.model_dump())
        return augmented, tuple(dict.fromkeys(reasons))

    except Exception as exc:  # noqa: BLE001 — augmentation must never crash generation
        logger.warning(
            "skeleton augmentation failed for %s: %s",
            base.split_id.value,
            exc,
        )
        reasons.append(f"augmentation skipped: {exc}")
        return base, tuple(dict.fromkeys(reasons))


def augmented_skeleton_for_context(
    context: ProgramAgentV2Context,
    base: SplitSkeleton,
) -> tuple[SplitSkeleton, tuple[str, ...]]:
    """Convenience wrapper that resolves this client's targets first.

    Every pipeline stage must thread the *same* skeleton object through
    candidates, planner, assembler, and quality, or the assembler raises
    ProgramAgentV2AssemblyInputMismatchError. Going through one helper keeps
    the stages from drifting apart.
    """
    from app.services.program_agent_v2_volume_ledger import (
        build_weekly_volume_targets,
    )

    augmented, augmentation_reasons = build_augmented_skeleton(
        context,
        base,
        build_weekly_volume_targets(context),
    )
    relaxed, pain_reasons = _relax_pain_limited_required_slots(context, augmented)
    return relaxed, tuple(
        dict.fromkeys((*augmentation_reasons, *pain_reasons))
    )


__all__ = [
    "GROUP_FILLER_ROLES",
    "augmented_skeleton_for_context",
    "build_augmented_skeleton",
]
