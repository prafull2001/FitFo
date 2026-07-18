"""Program Agent V2 Step 10 — deterministic performance-band and confidence rules.

Pure helpers only. No next-load recommendations or exercise selection.
"""

from __future__ import annotations

from app.services.program_agent_v2_taxonomy import JacobRepRange
from app.services.program_agent_v2_weekly_results_contracts import (
    CompletedWorkingSet,
    ExerciseExecutionStatus,
    ExercisePerformanceBand,
    ExecutionConfidence,
    FailureEffortConfirmation,
    LoadUnit,
)


def parse_rep_range_bounds(rep_range: JacobRepRange | str) -> tuple[int, int]:
    raw = rep_range.value if isinstance(rep_range, JacobRepRange) else str(rep_range)
    lo_s, hi_s = raw.split("-", 1)
    return int(lo_s), int(hi_s)


def completed_sets(
    working_sets: tuple[CompletedWorkingSet, ...] | list[CompletedWorkingSet],
) -> tuple[CompletedWorkingSet, ...]:
    return tuple(s for s in working_sets if s.completed)


def classify_performance_band(
    *,
    status: ExerciseExecutionStatus,
    working_sets: tuple[CompletedWorkingSet, ...] | list[CompletedWorkingSet],
    prescribed_rep_min: int,
    prescribed_rep_max: int,
) -> ExercisePerformanceBand:
    if status == ExerciseExecutionStatus.SKIPPED:
        return ExercisePerformanceBand.SKIPPED
    if status == ExerciseExecutionStatus.SUBSTITUTED:
        return ExercisePerformanceBand.SUBSTITUTED

    done = completed_sets(working_sets)
    if not done:
        return ExercisePerformanceBand.NO_DATA

    set_numbers = [s.set_number for s in done]
    if len(set_numbers) != len(set(set_numbers)):
        return ExercisePerformanceBand.INCOMPLETE
    if len(done) != 2:
        return ExercisePerformanceBand.INCOMPLETE

    reps = [s.reps for s in done]
    below = [r < prescribed_rep_min for r in reps]
    above = [r > prescribed_rep_max for r in reps]
    at_upper = [r == prescribed_rep_max for r in reps]
    in_range = [prescribed_rep_min <= r <= prescribed_rep_max for r in reps]

    if all(above):
        return ExercisePerformanceBand.ABOVE_TARGET_ALL_SETS
    if all(at_upper):
        return ExercisePerformanceBand.AT_UPPER_BOUND_ALL_SETS
    if any(below) and any(above):
        return ExercisePerformanceBand.MIXED
    if any(below) and not any(above):
        return ExercisePerformanceBand.BELOW_TARGET_ANY_SET
    if any(in_range) and any(above) and not any(below):
        return ExercisePerformanceBand.MIXED
    if all(in_range):
        return ExercisePerformanceBand.WITHIN_TARGET_ALL_SETS
    return ExercisePerformanceBand.MIXED


def same_load_across_completed_sets(
    working_sets: tuple[CompletedWorkingSet, ...] | list[CompletedWorkingSet],
) -> bool | None:
    """Return same-load evidence only for exactly two completed sets."""
    done = completed_sets(working_sets)
    if len(done) != 2:
        return None
    loads = [s.load for s in done]
    units = [s.load_unit for s in done]
    if any(u == LoadUnit.UNKNOWN for u in units):
        return None
    if len(set(units)) != 1:
        return None
    unit = units[0]
    if unit in {LoadUnit.BODYWEIGHT, LoadUnit.ASSISTED_BODYWEIGHT}:
        if any(load is None for load in loads):
            return None
    if any(load is None for load in loads):
        return None
    return loads[0] == loads[1]


def classify_execution_confidence(
    *,
    status: ExerciseExecutionStatus,
    working_sets: tuple[CompletedWorkingSet, ...] | list[CompletedWorkingSet],
    substituted: bool,
    performed_known_v2: bool,
    ambiguous: bool,
) -> ExecutionConfidence:
    """Classify evidence-quality confidence (not client performance quality)."""
    if status in {
        ExerciseExecutionStatus.SKIPPED,
        ExerciseExecutionStatus.NOT_LOGGED,
    }:
        return ExecutionConfidence.NONE
    if ambiguous:
        return ExecutionConfidence.NONE

    done = completed_sets(working_sets)
    if not done:
        return ExecutionConfidence.NONE

    set_numbers = [s.set_number for s in done]
    if len(set_numbers) != len(set(set_numbers)):
        return ExecutionConfidence.NONE

    substituted_flag = substituted or status == ExerciseExecutionStatus.SUBSTITUTED
    units = {s.load_unit for s in done}
    mixed_or_unknown_units = LoadUnit.UNKNOWN in units or len(units) > 1
    failure_unknown = any(
        s.failure_confirmation == FailureEffortConfirmation.UNKNOWN for s in done
    )
    failure_not_to_failure = any(
        s.failure_confirmation == FailureEffortConfirmation.NOT_TO_FAILURE for s in done
    )
    failure_confirmed_all = all(
        s.failure_confirmation == FailureEffortConfirmation.CONFIRMED for s in done
    )

    # LOW branches (must not fall through to MEDIUM).
    if substituted_flag:
        return ExecutionConfidence.LOW
    if not performed_known_v2:
        return ExecutionConfidence.LOW
    if failure_unknown or failure_not_to_failure:
        return ExecutionConfidence.LOW
    if mixed_or_unknown_units:
        return ExecutionConfidence.LOW
    if status == ExerciseExecutionStatus.PARTIAL:
        return ExecutionConfidence.LOW
    if len(done) > 2:
        return ExecutionConfidence.LOW

    exact_high = (
        len(done) == 2
        and sorted(set_numbers) == [1, 2]
        and all(isinstance(s.reps, int) for s in done)
        and failure_confirmed_all
        and not mixed_or_unknown_units
        and not substituted_flag
        and performed_known_v2
    )
    if exact_high:
        return ExecutionConfidence.HIGH

    # MEDIUM: usable 1–2 completed sets, confirmed failure, clean units, V2, no sub.
    if (
        len(done) in {1, 2}
        and performed_known_v2
        and not substituted_flag
        and failure_confirmed_all
        and not mixed_or_unknown_units
    ):
        return ExecutionConfidence.MEDIUM

    return ExecutionConfidence.LOW


def half_up_percent(numerator: int, denominator: int) -> int:
    """Integer percent with deterministic half-up rounding, clamped 0–100."""
    if denominator <= 0:
        return 0
    if numerator <= 0:
        return 0
    pct = (numerator * 100 + denominator // 2) // denominator
    if pct > 100:
        return 100
    return int(pct)


def credited_completed_sets(completed_set_count: int) -> int:
    """Per-exercise protocol credit capped at two working sets."""
    if completed_set_count <= 0:
        return 0
    return min(int(completed_set_count), 2)


__all__ = [
    "classify_execution_confidence",
    "classify_performance_band",
    "completed_sets",
    "credited_completed_sets",
    "half_up_percent",
    "parse_rep_range_bounds",
    "same_load_across_completed_sets",
]
