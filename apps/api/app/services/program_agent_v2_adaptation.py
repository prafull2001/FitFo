"""Program Agent V2 Step 11 — Week 2 adaptation engine.

Bounded weekly adaptation from compiled Week 1 results. Calls the model only in
generate_week_two_adaptation; assembly and validation are deterministic.
"""

from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass
from typing import Any, Mapping, Sequence

from pydantic import ValidationError

from app.services.program_agent_v2_adaptation_contracts import (
    AdaptationFinding,
    AdaptationFindingCode,
    AdaptationFindingSeverity,
    AdaptationOmittedSlotRecord,
    AdaptationProvenance,
    AdaptationReplacementRecord,
    AdaptationRetainedExerciseRecord,
    AdaptedExercisePrescription,
    AdaptedWeekTwo,
    AdaptedWeekTwoProposal,
    AdaptedWorkout,
    ProgressionDirective,
    ProgressionPolicyRecord,
    ProgressionPolicyResult,
    SlotAdaptationAction,
    WeeklyAdaptationBlocked,
    WeeklyAdaptationStatus,
    WeekTwoAdaptationDecision,
    WeekTwoSlotDecision,
    adapted_week_two_to_dict,
    format_pydantic_validation_issues,
    parse_week_two_adaptation_decision,
    week_two_adaptation_decision_json_schema,
    weekly_adaptation_blocked_to_dict,
)
from app.services.program_agent_v2_adaptation_prompt import (
    WEEKLY_ADAPTATION_PROMPT_VERSION,
    WEEKLY_ADAPTATION_SYSTEM_PROMPT,
    AdaptationPromptSlotRow,
    build_weekly_adaptation_prompt_input,
    weekly_adaptation_prompt_input_to_dict,
)
from app.services.program_agent_v2_adaptation_rules import (
    derive_optional_slot_policy,
    derive_progression_policy,
)
from app.services.program_agent_v2_candidates import (
    RankedExerciseCandidate,
    SplitCandidateBundle,
    client_equipment_tokens,
    client_pain_trigger_tokens,
    exercise_equipment_available,
    exercise_matches_preference_token,
    preference_lists_for_context,
)
from app.services.program_agent_v2_context import ProgramAgentV2Context
from app.services.program_agent_v2_contracts import ProposedSplit
from app.services.program_agent_v2_exercise_catalog import get_v2_exercise
from app.services.program_agent_v2_planner import InitialWeekPlannerModelClient
from app.services.program_agent_v2_quality_contracts import (
    QualityReviewStatus,
    ReviewedInitialWeek,
)
from app.services.program_agent_v2_schedule import InitialWeekSchedule, eligible_slots_for_workout
from app.services.program_agent_v2_split_selection import SplitSelection
from app.services.program_agent_v2_splits import RoleSlotSpec, SplitSkeleton
from app.services.program_agent_v2_taxonomy import role_rep_range
from app.services.program_agent_v2_weekly_results import (
    fingerprint_reviewed_week,
    validate_compiled_weekly_results_source_integrity,
)
from app.services.program_agent_v2_weekly_results_contracts import (
    CompiledExerciseResult,
    CompiledWeeklyResults,
    WeeklyResultsStatus,
    compiled_weekly_results_to_dict,
)

MODEL_MUST_RETURN_ADAPTED_ISSUE = (
    'model must return status="adapted"; deterministic code owns blocking'
)

_REPLACEMENT_LIMIT = 5
_INCREASE_DIRECTIVES = frozenset(
    {
        ProgressionDirective.INCREASE_LOAD_SMALLEST_INCREMENT,
        ProgressionDirective.PROGRESS_BODYWEIGHT_RESISTANCE,
    }
)
_GENERIC_REASONS = frozenset(
    {
        "better option",
        "safer variation",
        "client preference",
        "exercise swap",
        "variation swap",
    }
)

_FINDING_ORDER: dict[AdaptationFindingCode, int] = {
    AdaptationFindingCode.PREVIOUS_WEEK_NOT_ADAPTABLE: 10,
    AdaptationFindingCode.COMPILED_RESULTS_SOURCE_MISMATCH: 20,
    AdaptationFindingCode.SOURCE_FINGERPRINT_MISMATCH: 21,
    AdaptationFindingCode.COMPLETED_WEEK_NUMBER_MISMATCH: 22,
    AdaptationFindingCode.SPLIT_MISMATCH: 30,
    AdaptationFindingCode.WORKOUT_STRUCTURE_MISMATCH: 31,
    AdaptationFindingCode.SCHEDULE_MISMATCH: 32,
    AdaptationFindingCode.CANDIDATE_BUNDLE_MISMATCH: 33,
    AdaptationFindingCode.COMPILED_RESULTS_BLOCKED: 40,
    AdaptationFindingCode.INSUFFICIENT_ADAPTATION_EVIDENCE: 41,
    AdaptationFindingCode.NO_SAFE_REPLACEMENT_CANDIDATE: 42,
    AdaptationFindingCode.MODEL_DECISION_INVALID_AFTER_REPAIR: 50,
    AdaptationFindingCode.ACTIVE_PAIN_REQUIRES_REVIEW: 60,
    AdaptationFindingCode.PAIN_TRIGGER_REQUIRES_REPLACEMENT: 61,
    AdaptationFindingCode.PAIN_REGION_REQUIRES_REVIEW: 62,
    AdaptationFindingCode.REPLACEMENT_REQUESTED: 70,
    AdaptationFindingCode.DISLIKED_EXERCISE_RETAINED: 71,
    AdaptationFindingCode.PERFORMED_SUBSTITUTION_REQUIRES_REVIEW: 72,
    AdaptationFindingCode.EXPLICIT_AVOID_SELECTED: 80,
    AdaptationFindingCode.EQUIPMENT_UNAVAILABLE: 81,
    AdaptationFindingCode.CANDIDATE_PAIN_CONFLICT: 82,
    AdaptationFindingCode.REQUIRED_SLOT_OMITTED: 90,
    AdaptationFindingCode.OPTIONAL_SLOT_REINTRODUCED: 91,
    AdaptationFindingCode.ROLE_CHANGED: 92,
    AdaptationFindingCode.EXERCISE_OUTSIDE_CANDIDATE_SET: 93,
    AdaptationFindingCode.NON_V2_EXERCISE: 94,
    AdaptationFindingCode.SETS_MISMATCH: 100,
    AdaptationFindingCode.REP_RANGE_MISMATCH: 101,
    AdaptationFindingCode.EFFORT_MISMATCH: 102,
    AdaptationFindingCode.FUTURE_WEEK_GENERATED: 110,
    AdaptationFindingCode.PROGRESSION_WITH_LOW_CONFIDENCE: 120,
    AdaptationFindingCode.PROGRESSION_DESPITE_PAIN: 121,
    AdaptationFindingCode.PROGRESSION_DESPITE_POOR_RECOVERY: 122,
    AdaptationFindingCode.UNSUPPORTED_LOAD_INCREASE: 123,
    AdaptationFindingCode.UNSUPPORTED_LOAD_DECREASE: 124,
    AdaptationFindingCode.BODYWEIGHT_PROGRESSION_REQUIRES_REVIEW: 125,
    AdaptationFindingCode.NO_LOAD_EVIDENCE: 126,
    AdaptationFindingCode.MIXED_UNIT_PROGRESSION_BLOCKED: 127,
    AdaptationFindingCode.UNSUPPORTED_ADAPTATION_REASON: 130,
    AdaptationFindingCode.GENERIC_REPLACEMENT_REASON: 131,
    AdaptationFindingCode.MODEL_IGNORED_POLICY_RECOMMENDATION: 132,
    AdaptationFindingCode.LOWER_RANK_REPLACEMENT_WITHOUT_SIGNAL: 133,
    AdaptationFindingCode.SOURCE_WEEK_REQUIRES_REVIEW: 140,
    AdaptationFindingCode.WEEKLY_RESULTS_REQUIRE_REVIEW: 141,
    AdaptationFindingCode.QUALITY_REVIEW_REQUIRED: 142,
}


class ProgramAgentV2AdaptationError(Exception):
    def __init__(
        self,
        message: str,
        *,
        issues: Sequence[str] = (),
    ) -> None:
        super().__init__(message)
        self.issues = tuple(issues)
        self.first_response = None
        self.repaired_response = None


class ProgramAgentV2AdaptationInputMismatchError(ProgramAgentV2AdaptationError):
    pass


class ProgramAgentV2AdaptationValidationError(ProgramAgentV2AdaptationError):
    pass


class ProgramAgentV2AdaptationTransportError(ProgramAgentV2AdaptationError):
    pass


class ProgramAgentV2AdaptationCandidateError(ProgramAgentV2AdaptationError):
    pass


class ProgramAgentV2AdaptationContractError(ProgramAgentV2AdaptationError):
    pass


@dataclass(frozen=True)
class _AdaptationSlotContext:
    spec: RoleSlotSpec
    week1_status: str
    previous_exercise_id: str | None
    role_id: Any
    compiled: CompiledExerciseResult | None
    progression_policy: ProgressionPolicyResult | None
    replacement_candidates: tuple[RankedExerciseCandidate, ...]
    replacement_requested: bool
    mandatory_replacement: bool


def fingerprint_compiled_weekly_results(weekly_results: CompiledWeeklyResults) -> str:
    """SHA-256 of canonical compiled weekly results JSON (lowercase hex)."""
    payload = compiled_weekly_results_to_dict(weekly_results)
    encoded = json.dumps(payload, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(encoded.encode("utf-8")).hexdigest()


def _slot_key(workout_id: str, slot_id: str) -> str:
    return f"{workout_id}/{slot_id}"


def _finding(
    code: AdaptationFindingCode,
    severity: AdaptationFindingSeverity,
    message: str,
    *,
    workout_id: str | None = None,
    slot_id: str | None = None,
    previous_exercise_id: str | None = None,
    selected_exercise_id: str | None = None,
    evidence: Sequence[str] = (),
) -> AdaptationFinding:
    review = severity != AdaptationFindingSeverity.INFO
    block = severity == AdaptationFindingSeverity.BLOCKER
    return AdaptationFinding(
        code=code,
        severity=severity,
        message=message,
        workout_id=workout_id,
        slot_id=slot_id,
        previous_exercise_id=previous_exercise_id,
        selected_exercise_id=selected_exercise_id,
        evidence=tuple(evidence),
        requires_coach_review=review,
        blocks_adaptation=block,
    )


def _sort_findings(findings: Sequence[AdaptationFinding]) -> tuple[AdaptationFinding, ...]:
    return _dedupe_findings(findings)


def _dedupe_findings(findings: Sequence[AdaptationFinding]) -> tuple[AdaptationFinding, ...]:
    grouped: dict[
        tuple[Any, ...],
        tuple[list[str], AdaptationFinding],
    ] = {}
    for finding in findings:
        key = (
            finding.code,
            finding.workout_id,
            finding.slot_id,
            finding.previous_exercise_id,
            finding.selected_exercise_id,
        )
        if key not in grouped:
            grouped[key] = ([], finding)
        grouped[key][0].extend(finding.evidence)
    merged: list[AdaptationFinding] = []
    for (_code, _wid, _sid, _prev, _sel), (evidence, finding) in grouped.items():
        merged.append(
            finding.model_copy(
                update={"evidence": tuple(sorted(set(evidence)))},
            )
        )
    return tuple(
        sorted(
            merged,
            key=lambda f: (
                _FINDING_ORDER.get(f.code, 999),
                f.code.value,
                f.workout_id or "",
                f.slot_id or "",
                f.previous_exercise_id or "",
                f.selected_exercise_id or "",
                f.message,
            ),
        )
    )


def _compiled_by_slot(
    weekly_results: CompiledWeeklyResults,
) -> dict[tuple[str, str], CompiledExerciseResult]:
    out: dict[tuple[str, str], CompiledExerciseResult] = {}
    for workout in weekly_results.workout_results:
        for exercise in workout.exercise_results:
            out[(workout.workout_id, exercise.slot_id)] = exercise
    return out


def _find_candidate(
    candidate_bundle: SplitCandidateBundle,
    *,
    workout_id: str,
    slot_id: str,
    role_id,
    exercise_id: str,
) -> RankedExerciseCandidate | None:
    for workout in candidate_bundle.workouts:
        if workout.workout_id != workout_id:
            continue
        for slot in workout.slots:
            if slot.slot_id != slot_id:
                continue
            for role_set in slot.role_candidate_sets:
                if role_set.role_id != role_id:
                    continue
                for candidate in role_set.candidates:
                    if candidate.exercise_id == exercise_id:
                        return candidate
    return None


def _candidate_is_safe(
    context: ProgramAgentV2Context,
    *,
    exercise_id: str,
    role_id,
) -> tuple[bool, list[str]]:
    issues: list[str] = []
    try:
        ex = get_v2_exercise(exercise_id)
    except KeyError:
        return False, ["non_v2"]
    if role_id not in ex.compatible_roles:
        issues.append("role")
    equipment = client_equipment_tokens(context)
    if equipment is None:
        issues.append("equipment")
    elif not exercise_equipment_available(ex, equipment):
        issues.append("equipment")
    _, _, avoid, _ = preference_lists_for_context(context)
    if any(exercise_matches_preference_token(token, ex) for token in avoid):
        issues.append("avoid")
    pain_triggers = client_pain_trigger_tokens(context)
    ex_triggers = {t.value for t in ex.pain_trigger_tags}
    if ex_triggers & set(pain_triggers):
        issues.append("pain_trigger")
    return len(issues) == 0, issues


def _exercise_on_avoid_list(context: ProgramAgentV2Context, exercise_id: str) -> bool:
    try:
        ex = get_v2_exercise(exercise_id)
    except KeyError:
        return False
    _, _, avoid, _ = preference_lists_for_context(context)
    return any(exercise_matches_preference_token(token, ex) for token in avoid)


def _current_exercise_equipment_available(
    context: ProgramAgentV2Context,
    exercise_id: str,
) -> bool:
    equipment = client_equipment_tokens(context)
    if equipment is None:
        return False
    try:
        ex = get_v2_exercise(exercise_id)
    except KeyError:
        return False
    return exercise_equipment_available(ex, equipment)


def _exercise_pain_trigger_conflict(
    context: ProgramAgentV2Context,
    exercise_id: str,
) -> bool:
    try:
        ex = get_v2_exercise(exercise_id)
    except KeyError:
        return False
    pain_triggers = client_pain_trigger_tokens(context)
    ex_triggers = {t.value for t in ex.pain_trigger_tags}
    return bool(ex_triggers & set(pain_triggers))


def _exact_safe_candidate_ids(
    context: ProgramAgentV2Context,
    candidate_bundle: SplitCandidateBundle,
    *,
    workout_id: str,
    slot_id: str,
    role_id,
    current_exercise_id: str | None,
) -> frozenset[str]:
    ids: set[str] = set()
    for workout in candidate_bundle.workouts:
        if workout.workout_id != workout_id:
            continue
        for slot in workout.slots:
            if slot.slot_id != slot_id:
                continue
            for role_set in slot.role_candidate_sets:
                if role_set.role_id != role_id:
                    continue
                for candidate in role_set.candidates:
                    safe, _ = _candidate_is_safe(
                        context,
                        exercise_id=candidate.exercise_id,
                        role_id=role_id,
                    )
                    if safe:
                        ids.add(candidate.exercise_id)
    if current_exercise_id:
        safe, _ = _candidate_is_safe(
            context,
            exercise_id=current_exercise_id,
            role_id=role_id,
        )
        if safe:
            ids.add(current_exercise_id)
        else:
            ids.discard(current_exercise_id)
    return frozenset(ids)


def _replacement_requested(
    weekly_results: CompiledWeeklyResults,
    exercise_id: str,
) -> bool:
    return exercise_id in weekly_results.client_feedback.replacement_requested_exercise_ids


def _mandatory_replacement(
    *,
    context: ProgramAgentV2Context,
    weekly_results: CompiledWeeklyResults,
    exercise_id: str | None,
    role_id,
    compiled: CompiledExerciseResult | None,
) -> bool:
    if not exercise_id:
        return False
    if _replacement_requested(weekly_results, exercise_id):
        return True
    if compiled is not None and compiled.pain_reported:
        return True
    if compiled is not None and compiled.pain_triggers:
        return True
    if _exercise_pain_trigger_conflict(context, exercise_id):
        return True
    if _exercise_on_avoid_list(context, exercise_id):
        return True
    if not _current_exercise_equipment_available(context, exercise_id):
        return True
    try:
        ex = get_v2_exercise(exercise_id)
    except KeyError:
        return True
    if role_id not in ex.compatible_roles:
        return True
    return False


def _build_replacement_candidates(
    context: ProgramAgentV2Context,
    candidate_bundle: SplitCandidateBundle,
    *,
    workout_id: str,
    slot_id: str,
    role_id,
    current_exercise_id: str | None,
    mandatory: bool,
) -> tuple[RankedExerciseCandidate, ...]:
    pool: list[RankedExerciseCandidate] = []
    for workout in candidate_bundle.workouts:
        if workout.workout_id != workout_id:
            continue
        for slot in workout.slots:
            if slot.slot_id != slot_id:
                continue
            for role_set in slot.role_candidate_sets:
                if role_set.role_id != role_id:
                    continue
                for candidate in role_set.candidates:
                    if mandatory and candidate.exercise_id == current_exercise_id:
                        continue
                    safe, _ = _candidate_is_safe(
                        context,
                        exercise_id=candidate.exercise_id,
                        role_id=role_id,
                    )
                    if safe:
                        pool.append(candidate)
    pool.sort(key=lambda c: (c.rank, c.exercise_id))
    return tuple(pool[:_REPLACEMENT_LIMIT])


def _week1_included_slots(
    previous_week: ReviewedInitialWeek,
) -> dict[tuple[str, str], tuple[str, Any]]:
    out: dict[tuple[str, str], tuple[str, Any]] = {}
    for workout in previous_week.assembled.proposal.week.workouts:
        for slot in workout.exercises:
            out[(workout.workout_id, slot.slot_id)] = (slot.exercise_id, slot.role_id)
    return out


def _build_slot_contexts(
    *,
    context: ProgramAgentV2Context,
    previous_week: ReviewedInitialWeek,
    weekly_results: CompiledWeeklyResults,
    split: SplitSkeleton,
    schedule: InitialWeekSchedule,
    candidate_bundle: SplitCandidateBundle,
) -> dict[str, tuple[_AdaptationSlotContext, ...]]:
    included = _week1_included_slots(previous_week)
    compiled_map = _compiled_by_slot(weekly_results)
    schedule_by_id = {w.workout_id: w for w in schedule.workouts}
    omitted_keys = set(previous_week.assembled.provenance.omitted_slot_ids)

    out: dict[str, tuple[_AdaptationSlotContext, ...]] = {}
    for skeleton in split.workouts:
        scheduled = schedule_by_id[skeleton.workout_id]
        eligible = eligible_slots_for_workout(
            skeleton, available_minutes=scheduled.available_minutes
        )
        rows: list[_AdaptationSlotContext] = []
        for slot_spec in eligible:
            key = _slot_key(skeleton.workout_id, slot_spec.slot_id)
            tuple_key = (skeleton.workout_id, slot_spec.slot_id)
            if tuple_key in included:
                exercise_id, role_id = included[tuple_key]
                week1_status = "included"
            elif key in omitted_keys:
                exercise_id, role_id = None, slot_spec.default_role_id
                week1_status = "omitted_optional"
            else:
                continue
            compiled = compiled_map.get((skeleton.workout_id, slot_spec.slot_id))
            mandatory = _mandatory_replacement(
                context=context,
                weekly_results=weekly_results,
                exercise_id=exercise_id,
                role_id=role_id,
                compiled=compiled,
            )
            replacement_requested = bool(
                exercise_id and _replacement_requested(weekly_results, exercise_id)
            )
            policy = None
            if week1_status == "included" and compiled is not None:
                ex_tags_regions: tuple[str, ...] = ()
                ex_tags_triggers: tuple[str, ...] = ()
                if exercise_id:
                    try:
                        week1_ex = get_v2_exercise(exercise_id)
                        ex_tags_regions = tuple(t.value for t in week1_ex.pain_region_tags)
                        ex_tags_triggers = tuple(t.value for t in week1_ex.pain_trigger_tags)
                    except KeyError:
                        pass
                policy = derive_progression_policy(
                    compiled_exercise=compiled,
                    recovery=weekly_results.recovery,
                    exercise_pain_regions=ex_tags_regions,
                    exercise_pain_triggers=ex_tags_triggers,
                )
            candidates = ()
            if week1_status == "included":
                candidates = _build_replacement_candidates(
                    context,
                    candidate_bundle,
                    workout_id=skeleton.workout_id,
                    slot_id=slot_spec.slot_id,
                    role_id=role_id,
                    current_exercise_id=exercise_id,
                    mandatory=mandatory,
                )
            rows.append(
                _AdaptationSlotContext(
                    spec=slot_spec,
                    week1_status=week1_status,
                    previous_exercise_id=exercise_id,
                    role_id=role_id,
                    compiled=compiled,
                    progression_policy=policy,
                    replacement_candidates=candidates,
                    replacement_requested=replacement_requested,
                    mandatory_replacement=mandatory,
                )
            )
        out[skeleton.workout_id] = tuple(rows)
    return out


def _slot_rows_for_prompt(
    contexts: dict[str, tuple[_AdaptationSlotContext, ...]],
) -> dict[str, tuple[AdaptationPromptSlotRow, ...]]:
    out: dict[str, tuple[AdaptationPromptSlotRow, ...]] = {}
    for workout_id, rows in contexts.items():
        out[workout_id] = tuple(
            AdaptationPromptSlotRow(
                slot_id=row.spec.slot_id,
                order=row.spec.order,
                required=row.spec.required,
                role_id=row.role_id,
                week1_status=row.week1_status,  # type: ignore[arg-type]
                previous_exercise_id=row.previous_exercise_id,
                compiled=row.compiled,
                progression_policy=row.progression_policy,
                replacement_candidates=row.replacement_candidates,
                replacement_requested=row.replacement_requested,
                mandatory_replacement=row.mandatory_replacement,
            )
            for row in rows
        )
    return out


def _progression_policies_by_slot(
    contexts: dict[str, tuple[_AdaptationSlotContext, ...]],
) -> dict[tuple[str, str], ProgressionPolicyResult]:
    out: dict[tuple[str, str], ProgressionPolicyResult] = {}
    for workout_id, rows in contexts.items():
        for row in rows:
            if row.progression_policy is not None:
                out[(workout_id, row.spec.slot_id)] = row.progression_policy
    return out


def _replacement_sets_by_slot(
    contexts: dict[str, tuple[_AdaptationSlotContext, ...]],
) -> dict[tuple[str, str], tuple[RankedExerciseCandidate, ...]]:
    out: dict[tuple[str, str], tuple[RankedExerciseCandidate, ...]] = {}
    for workout_id, rows in contexts.items():
        for row in rows:
            out[(workout_id, row.spec.slot_id)] = row.replacement_candidates
    return out


def _validate_previous_week_source(previous_week: ReviewedInitialWeek) -> list[str]:
    try:
        proposal = previous_week.assembled.proposal
        if not proposal.week.workouts:
            return ["previous week proposal has no workouts"]
        if proposal.week.week_number != 1:
            return ["previous week proposal is not week 1"]
        return []
    except Exception as exc:  # noqa: BLE001
        return [f"malformed previous week: {exc}"]


def _candidate_bundle_structure_issues(
    *,
    split: SplitSkeleton,
    candidate_bundle: SplitCandidateBundle,
    contexts: dict[str, tuple[_AdaptationSlotContext, ...]],
) -> list[str]:
    issues: list[str] = []
    if candidate_bundle.split_id != split.split_id:
        issues.append("candidate bundle split_id mismatch")
    expected_workouts = [w.workout_id for w in split.workouts]
    bundle_workouts = [w.workout_id for w in candidate_bundle.workouts]
    if bundle_workouts != expected_workouts:
        issues.append("candidate bundle workout order mismatch")
    bundle_by_workout = {w.workout_id: w for w in candidate_bundle.workouts}
    for skeleton in split.workouts:
        bundle_workout = bundle_by_workout.get(skeleton.workout_id)
        if bundle_workout is None:
            issues.append(f"candidate bundle missing workout: {skeleton.workout_id}")
            continue
        expected_slots = [row.spec.slot_id for row in contexts.get(skeleton.workout_id, ())]
        bundle_slots = [slot.slot_id for slot in bundle_workout.slots]
        if bundle_slots != expected_slots:
            issues.append(
                f"candidate bundle slot order mismatch: {skeleton.workout_id}"
            )
        ctx_by_slot = {row.spec.slot_id: row for row in contexts.get(skeleton.workout_id, ())}
        bundle_slot_by_id = {slot.slot_id: slot for slot in bundle_workout.slots}
        for slot_id in expected_slots:
            ctx = ctx_by_slot.get(slot_id)
            slot_bundle = bundle_slot_by_id.get(slot_id)
            if ctx is None or slot_bundle is None:
                continue
            role_set = next(
                (rs for rs in slot_bundle.role_candidate_sets if rs.role_id == ctx.role_id),
                None,
            )
            if role_set is None:
                issues.append(f"candidate bundle missing role set: {skeleton.workout_id}/{slot_id}")
                continue
            ranks = [c.rank for c in role_set.candidates]
            expected_ranks = list(range(1, len(ranks) + 1))
            if ranks != expected_ranks:
                issues.append(
                    f"candidate ranks not contiguous: {skeleton.workout_id}/{slot_id}"
                )
            for candidate in role_set.candidates:
                try:
                    get_v2_exercise(candidate.exercise_id)
                except KeyError:
                    issues.append(
                        f"candidate bundle non-V2 exercise: "
                        f"{skeleton.workout_id}/{slot_id}/{candidate.exercise_id}"
                    )
    return issues


def _allowed_evidence_tokens_for_slot(
    *,
    ctx: _AdaptationSlotContext,
    policy: ProgressionPolicyResult | None,
    replacement_candidates: Sequence[RankedExerciseCandidate],
) -> frozenset[str]:
    tokens: set[str] = set()
    if ctx.compiled is not None:
        tokens.update(ctx.compiled.evidence)
        tokens.add(f"performance:{ctx.compiled.performance_band.value}")
        tokens.add(f"confidence:{ctx.compiled.confidence.value}")
    if policy is not None:
        tokens.add(f"policy:{policy.recommended_directive.value}")
        for directive in policy.allowed_directives:
            tokens.add(f"policy_allowed:{directive.value}")
    for candidate in replacement_candidates:
        tokens.add(f"candidate_rank:{candidate.rank}")
        tokens.update(candidate.selection_signals)
    if ctx.replacement_requested:
        tokens.add("feedback:replacement_requested")
    if ctx.mandatory_replacement:
        tokens.add("policy:mandatory_replacement")
    return frozenset(tokens)


def _generic_adaptation_reason(reason: str) -> bool:
    normalized = reason.strip().lower()
    if len(normalized) < 12:
        return True
    return normalized in _GENERIC_REASONS


def _replacement_has_meaningful_signal(
    *,
    ctx: _AdaptationSlotContext,
    selected: RankedExerciseCandidate | None,
) -> bool:
    if ctx.replacement_requested:
        return True
    if ctx.compiled is not None and ctx.compiled.substituted:
        return True
    if selected is None:
        return False
    for signal in selected.selection_signals:
        if signal == "preferred_match":
            return True
        if signal.startswith("continuity:"):
            return True
        if signal.startswith("priority:"):
            return True
    return False


def _blocked_from_reasons(
    *,
    source_fp: str | None,
    block_reasons: Sequence[str],
    missing_evidence: Sequence[str] = (),
    conflicts: Sequence[str] = (),
) -> WeeklyAdaptationBlocked:
    return WeeklyAdaptationBlocked(
        source_program_fingerprint=source_fp,
        block_reasons=tuple(dict.fromkeys(block_reasons)),
        missing_evidence=tuple(dict.fromkeys(missing_evidence)),
        conflicts=tuple(dict.fromkeys(conflicts)),
    )


def _previous_week_adaptable(previous_week: ReviewedInitialWeek) -> tuple[bool, list[str]]:
    reasons: list[str] = []
    if previous_week.status == QualityReviewStatus.REJECTED:
        reasons.append("previous week quality review rejected")
    if previous_week.quality_review.hard_failure_count > 0:
        reasons.append("previous week contains hard quality failures")
    proposal = previous_week.assembled.proposal
    if proposal.week.week_number != 1:
        reasons.append("previous week proposal is not week 1")
    return not reasons, reasons


def _schedule_matches_proposal(
    schedule: InitialWeekSchedule,
    previous_week: ReviewedInitialWeek,
) -> list[str]:
    issues: list[str] = []
    proposal_by_id = {
        w.workout_id: w for w in previous_week.assembled.proposal.week.workouts
    }
    for scheduled in schedule.workouts:
        planned = proposal_by_id.get(scheduled.workout_id)
        if planned is None:
            issues.append(f"proposal missing scheduled workout: {scheduled.workout_id}")
            continue
        if planned.day_index != scheduled.day_index:
            issues.append(f"day_index mismatch: {scheduled.workout_id}")
        if planned.preferred_weekday != scheduled.preferred_weekday:
            issues.append(
                f"preferred_weekday mismatch: {scheduled.workout_id} "
                f"proposal={planned.preferred_weekday.value} "
                f"schedule={scheduled.preferred_weekday.value}"
            )
    return issues


def _workout_structure_issues(
    *,
    split: SplitSkeleton,
    schedule: InitialWeekSchedule,
    previous_week: ReviewedInitialWeek,
    contexts: dict[str, tuple[_AdaptationSlotContext, ...]],
) -> list[str]:
    issues: list[str] = []
    proposal = previous_week.assembled.proposal
    expected_workout_ids = [w.workout_id for w in split.workouts]
    proposal_ids = [w.workout_id for w in proposal.week.workouts]
    if proposal_ids != expected_workout_ids:
        issues.append("proposal workout order does not match split")

    schedule_by_id = {w.workout_id: w for w in schedule.workouts}
    for skeleton in split.workouts:
        scheduled = schedule_by_id.get(skeleton.workout_id)
        if scheduled is None:
            issues.append(f"schedule missing workout: {skeleton.workout_id}")
            continue
        eligible = eligible_slots_for_workout(
            skeleton, available_minutes=scheduled.available_minutes
        )
        included_keys = {
            _slot_key(workout_id, slot_id)
            for workout_id, slot_id in _week1_included_slots(previous_week)
        } | set(previous_week.assembled.provenance.omitted_slot_ids)
        expected_slot_ids = [
            s.slot_id
            for s in eligible
            if _slot_key(skeleton.workout_id, s.slot_id) in included_keys
        ]
        got_slot_ids = [row.spec.slot_id for row in contexts.get(skeleton.workout_id, ())]
        if got_slot_ids != expected_slot_ids:
            issues.append(f"adaptation slot structure mismatch: {skeleton.workout_id}")
    return issues


def _usable_adaptation_evidence(weekly_results: CompiledWeeklyResults) -> bool:
    if weekly_results.usable_completed_exercise_count > 0:
        return True
    feedback = weekly_results.client_feedback
    return bool(
        feedback.disliked_exercise_ids
        or feedback.replacement_requested_exercise_ids
        or feedback.liked_exercise_ids
        or feedback.keep_requested_exercise_ids
    )


def _candidate_bundle_required_blockers(
    candidate_bundle: SplitCandidateBundle,
) -> tuple[str, ...]:
    if candidate_bundle.status != "blocked":
        return ()
    return tuple(candidate_bundle.blocked_reasons)


def _pre_model_blockers(
    *,
    context: ProgramAgentV2Context,
    previous_week: ReviewedInitialWeek,
    weekly_results: CompiledWeeklyResults,
    split_selection: SplitSelection,
    split: SplitSkeleton,
    schedule: InitialWeekSchedule,
    candidate_bundle: SplitCandidateBundle,
    contexts: dict[str, tuple[_AdaptationSlotContext, ...]],
) -> WeeklyAdaptationBlocked | None:
    _ = context
    block_reasons: list[str] = []
    missing_evidence: list[str] = []
    conflicts: list[str] = []

    if weekly_results.status == WeeklyResultsStatus.BLOCKED or not weekly_results.ready_for_adaptation:
        block_reasons.append("compiled weekly results are not ready for adaptation")
        if weekly_results.block_reasons:
            block_reasons.extend(weekly_results.block_reasons)

    expected_fp = fingerprint_reviewed_week(previous_week)
    if weekly_results.source_program_fingerprint != expected_fp:
        block_reasons.append("compiled results source_program_fingerprint mismatch")

    adaptable, prev_reasons = _previous_week_adaptable(previous_week)
    if not adaptable:
        block_reasons.extend(prev_reasons)

    if weekly_results.completed_week_number != 1:
        block_reasons.append("completed_week_number must be 1")

    if split_selection.split_id != split.split_id:
        conflicts.append("split_selection.split_id does not match split")
        block_reasons.append("split mismatch")
    if schedule.split_id != split.split_id:
        conflicts.append("schedule.split_id does not match split")
        block_reasons.append("split mismatch")
    if candidate_bundle.split_id != split.split_id:
        conflicts.append("candidate_bundle.split_id does not match split")
        block_reasons.append("split mismatch")
    if (
        weekly_results.source_split_id is not None
        and weekly_results.source_split_id != split.split_id
    ):
        block_reasons.append("compiled results split mismatch")

    schedule_issues = _schedule_matches_proposal(schedule, previous_week)
    if schedule_issues:
        block_reasons.append("schedule mismatch with Week 1 proposal")
        conflicts.extend(schedule_issues)

    structure_issues = _workout_structure_issues(
        split=split,
        schedule=schedule,
        previous_week=previous_week,
        contexts=contexts,
    )
    if structure_issues:
        block_reasons.append("workout structure mismatch")
        conflicts.extend(structure_issues)

    required_blocks = _candidate_bundle_required_blockers(candidate_bundle)
    if required_blocks:
        block_reasons.append("candidate bundle blocked for required roles")
        conflicts.extend(required_blocks)

    bundle_issues = _candidate_bundle_structure_issues(
        split=split,
        candidate_bundle=candidate_bundle,
        contexts=contexts,
    )
    if bundle_issues:
        block_reasons.append("candidate bundle structure mismatch")
        conflicts.extend(bundle_issues)

    for workout_id, rows in contexts.items():
        for row in rows:
            if row.week1_status != "included":
                continue
            if row.mandatory_replacement and not row.replacement_candidates:
                block_reasons.append("no_safe_replacement_candidate")
                conflicts.append(
                    f"no safe replacement candidate: {workout_id}/{row.spec.slot_id}"
                )

    if not _usable_adaptation_evidence(weekly_results):
        block_reasons.append("no usable adaptation evidence")
        missing_evidence.append("execution evidence and actionable feedback absent")

    if not block_reasons:
        return None

    return WeeklyAdaptationBlocked(
        source_program_fingerprint=expected_fp,
        block_reasons=tuple(dict.fromkeys(block_reasons)),
        missing_evidence=tuple(dict.fromkeys(missing_evidence)),
        conflicts=tuple(dict.fromkeys(conflicts)),
    )


def _safe_response_mapping(payload: Any) -> Mapping[str, Any] | None:
    _ = payload
    return None


def _parse_model_decision(
    payload: Any,
) -> tuple[WeekTwoAdaptationDecision | None, list[str]]:
    if isinstance(payload, Mapping) and payload.get("status") == "blocked":
        return None, [MODEL_MUST_RETURN_ADAPTED_ISSUE]
    try:
        return parse_week_two_adaptation_decision(payload), []
    except ValidationError as exc:
        return None, format_pydantic_validation_issues(exc)


def _call_model(
    model_client: InitialWeekPlannerModelClient,
    *,
    input_payload: Mapping[str, Any],
    output_schema: Mapping[str, Any],
    repair_issues: Sequence[str] | None,
) -> Mapping[str, Any]:
    try:
        raw = model_client.generate_structured(
            system_prompt=WEEKLY_ADAPTATION_SYSTEM_PROMPT,
            input_payload=input_payload,
            output_schema=output_schema,
            repair_issues=repair_issues,
        )
    except ProgramAgentV2AdaptationTransportError:
        raise
    except Exception as exc:  # noqa: BLE001
        label = "repair" if repair_issues is not None else "model"
        raise ProgramAgentV2AdaptationTransportError(
            f"adaptation {label} transport failed"
        ) from exc
    if not isinstance(raw, Mapping):
        raise ProgramAgentV2AdaptationTransportError(
            "adaptation model returned a non-mapping payload"
        )
    return raw


def validate_week_two_adaptation_decision(
    decision: WeekTwoAdaptationDecision,
    *,
    context: ProgramAgentV2Context,
    previous_week: ReviewedInitialWeek,
    weekly_results: CompiledWeeklyResults,
    split: SplitSkeleton,
    schedule: InitialWeekSchedule,
    candidate_bundle: SplitCandidateBundle,
    slot_contexts: dict[str, tuple[_AdaptationSlotContext, ...]] | None = None,
    progression_policies: dict[tuple[str, str], ProgressionPolicyResult] | None = None,
    replacement_sets: dict[tuple[str, str], tuple[RankedExerciseCandidate, ...]] | None = None,
) -> list[str]:
    issues: list[str] = []
    contexts = slot_contexts or _build_slot_contexts(
        context=context,
        previous_week=previous_week,
        weekly_results=weekly_results,
        split=split,
        schedule=schedule,
        candidate_bundle=candidate_bundle,
    )
    policies = progression_policies or _progression_policies_by_slot(contexts)
    replacements = replacement_sets or _replacement_sets_by_slot(contexts)

    expected_fp = fingerprint_reviewed_week(previous_week)
    if decision.source_program_fingerprint != expected_fp:
        issues.append("source_program_fingerprint mismatch")
    if decision.split_id != split.split_id:
        issues.append(
            f"split_id mismatch: decision={decision.split_id.value} "
            f"expected={split.split_id.value}"
        )
    if decision.source_week_number != 1 or decision.target_week_number != 2:
        issues.append("week numbers must be source=1 target=2")

    expected_workouts = [w.workout_id for w in split.workouts]
    decided_ids = [w.workout_id for w in decision.workouts]
    if decided_ids != expected_workouts:
        decided_set = set(decided_ids)
        for wid in expected_workouts:
            if wid not in decided_set:
                issues.append(f"missing workout: {wid}")
        for wid in decided_ids:
            if wid not in expected_workouts:
                issues.append(f"extra workout: {wid}")
        if set(decided_ids) == set(expected_workouts) and decided_ids != expected_workouts:
            issues.append("workouts are reordered")

    schedule_by_id = {w.workout_id: w for w in schedule.workouts}
    proposal_by_id = {
        w.workout_id: w for w in previous_week.assembled.proposal.week.workouts
    }

    for skeleton in split.workouts:
        wid = skeleton.workout_id
        if wid not in {w.workout_id: w for w in decision.workouts}:
            continue
        d_workout = next(w for w in decision.workouts if w.workout_id == wid)
        scheduled = schedule_by_id[wid]
        planned = proposal_by_id[wid]
        if d_workout.day_index != skeleton.day_index:
            issues.append(f"day_index mismatch: {wid}")
        if d_workout.preferred_weekday != scheduled.preferred_weekday:
            issues.append(f"preferred_weekday mismatch: {wid}")
        if d_workout.preferred_weekday != planned.preferred_weekday:
            issues.append(f"weekday drift from Week 1 proposal: {wid}")

        expected_slots = [row.spec.slot_id for row in contexts.get(wid, ())]
        decided_slot_ids = [s.slot_id for s in d_workout.slots]
        if decided_slot_ids != expected_slots:
            for sid in expected_slots:
                if sid not in decided_slot_ids:
                    issues.append(f"missing slot: {wid}/{sid}")
            for sid in decided_slot_ids:
                if sid not in expected_slots:
                    issues.append(f"extra slot: {wid}/{sid}")
            if set(decided_slot_ids) == set(expected_slots) and (
                decided_slot_ids != expected_slots
            ):
                issues.append(f"slots reordered: {wid}")

        context_by_slot = {row.spec.slot_id: row for row in contexts.get(wid, ())}
        exercise_seen: set[str] = set()
        for slot_decision in d_workout.slots:
            sid = slot_decision.slot_id
            ctx = context_by_slot.get(sid)
            if ctx is None:
                continue
            if ctx.week1_status == "omitted_optional":
                if slot_decision.action != SlotAdaptationAction.REMAIN_OMITTED:
                    issues.append(
                        f"omitted optional slot must remain_omitted: {wid}/{sid}"
                    )
                if slot_decision.role_id != ctx.role_id:
                    issues.append(
                        f"role changed on remain_omitted: {wid}/{sid} "
                        f"got={slot_decision.role_id.value} "
                        f"expected={ctx.role_id.value}"
                    )
                continue
            if ctx.spec.required and slot_decision.action in {
                SlotAdaptationAction.OMIT_OPTIONAL,
                SlotAdaptationAction.REMAIN_OMITTED,
            }:
                issues.append(f"required slot omitted: {wid}/{sid}")

            keep_allowed = _exact_safe_candidate_ids(
                context,
                candidate_bundle,
                workout_id=wid,
                slot_id=sid,
                role_id=ctx.role_id,
                current_exercise_id=ctx.previous_exercise_id,
            )
            replace_allowed = {c.exercise_id for c in replacements.get((wid, sid), ())}
            policy = policies.get((wid, sid))
            allowed_evidence = _allowed_evidence_tokens_for_slot(
                ctx=ctx,
                policy=policy,
                replacement_candidates=replacements.get((wid, sid), ()),
            )
            invented_evidence = [
                ref for ref in slot_decision.evidence_refs if ref not in allowed_evidence
            ]
            if invented_evidence:
                issues.append(
                    f"unsupported evidence refs: {wid}/{sid}/"
                    f"{','.join(invented_evidence)}"
                )
            if _generic_adaptation_reason(slot_decision.adaptation_reason):
                issues.append(f"generic adaptation reason: {wid}/{sid}")

            if slot_decision.action == SlotAdaptationAction.KEEP:
                if slot_decision.previous_exercise_id != ctx.previous_exercise_id:
                    issues.append(
                        f"keep previous_exercise_id mismatch: {wid}/{sid}"
                    )
                if slot_decision.selected_exercise_id != ctx.previous_exercise_id:
                    issues.append(
                        f"keep selected_exercise_id must equal Week 1 exercise: {wid}/{sid}"
                    )
                if slot_decision.role_id != ctx.role_id:
                    issues.append(f"keep role mismatch: {wid}/{sid}")
                if policy and slot_decision.progression_directive not in policy.allowed_directives:
                    issues.append(
                        f"progression_directive not allowed: {wid}/{sid}/"
                        f"{slot_decision.progression_directive.value}"
                    )
                if ctx.previous_exercise_id not in keep_allowed:
                    issues.append(
                        f"keep exercise not in safe candidate set: {wid}/{sid}/"
                        f"{ctx.previous_exercise_id}"
                    )
                if ctx.mandatory_replacement:
                    issues.append(f"mandatory replacement required: {wid}/{sid}")
                ex_id = slot_decision.selected_exercise_id
                if ex_id and ex_id in exercise_seen:
                    issues.append(f"duplicate exercise in workout: {wid}/{ex_id}")
                if ex_id:
                    exercise_seen.add(ex_id)

            if slot_decision.action == SlotAdaptationAction.REPLACE:
                ex_id = slot_decision.selected_exercise_id
                if slot_decision.previous_exercise_id != ctx.previous_exercise_id:
                    issues.append(
                        f"replace previous_exercise_id mismatch: {wid}/{sid}"
                    )
                if ex_id and ex_id in exercise_seen:
                    issues.append(f"duplicate exercise in workout: {wid}/{ex_id}")
                if ex_id:
                    exercise_seen.add(ex_id)
                if ex_id not in replace_allowed:
                    issues.append(
                        f"replace exercise outside candidate set: {wid}/{sid}/{ex_id}"
                    )
                if ex_id:
                    safe, _ = _candidate_is_safe(
                        context, exercise_id=ex_id, role_id=slot_decision.role_id
                    )
                    if not safe:
                        issues.append(f"unsafe replacement selected: {wid}/{sid}/{ex_id}")

            if slot_decision.action == SlotAdaptationAction.OMIT_OPTIONAL:
                if ctx.spec.required:
                    issues.append(f"required slot omit_optional: {wid}/{sid}")
                omit_policy = derive_optional_slot_policy(
                    compiled_exercise=ctx.compiled,
                    weekly_results=weekly_results,
                    recovery=weekly_results.recovery,
                    schedule=schedule,
                    slot_spec=ctx.spec,
                    replacement_candidates=replacements.get((wid, sid), ()),
                    replacement_requested=ctx.replacement_requested,
                    session_minutes=scheduled.available_minutes,
                    estimated_minutes=planned.estimated_minutes,
                )
                if not omit_policy.omission_allowed:
                    issues.append(f"omit_optional not allowed: {wid}/{sid}")

            if slot_decision.role_id != ctx.role_id:
                issues.append(
                    f"role changed: {wid}/{sid} got={slot_decision.role_id.value} "
                    f"expected={ctx.role_id.value}"
                )

            if slot_decision.selected_exercise_id:
                try:
                    ex = get_v2_exercise(slot_decision.selected_exercise_id)
                except KeyError:
                    issues.append(
                        f"non-V2 exercise: {wid}/{sid}/{slot_decision.selected_exercise_id}"
                    )
                else:
                    if slot_decision.role_id not in ex.compatible_roles:
                        issues.append(
                            f"exercise does not support role: {wid}/{sid}/"
                            f"{slot_decision.selected_exercise_id}"
                        )

    return list(dict.fromkeys(issues))


def _deterministic_findings(
    *,
    context: ProgramAgentV2Context,
    previous_week: ReviewedInitialWeek,
    weekly_results: CompiledWeeklyResults,
    decision: WeekTwoAdaptationDecision,
    slot_contexts: dict[str, tuple[_AdaptationSlotContext, ...]],
    progression_policies: dict[tuple[str, str], ProgressionPolicyResult],
    replacement_sets: dict[tuple[str, str], tuple[RankedExerciseCandidate, ...]],
) -> tuple[AdaptationFinding, ...]:
    findings: list[AdaptationFinding] = []

    if previous_week.final_requires_coach_review:
        findings.append(
            _finding(
                AdaptationFindingCode.SOURCE_WEEK_REQUIRES_REVIEW,
                AdaptationFindingSeverity.REVIEW,
                "source week requires coach review",
                evidence=previous_week.final_review_reasons,
            )
        )
    if weekly_results.requires_coach_review:
        findings.append(
            _finding(
                AdaptationFindingCode.WEEKLY_RESULTS_REQUIRE_REVIEW,
                AdaptationFindingSeverity.REVIEW,
                "weekly results require coach review",
                evidence=weekly_results.review_reasons,
            )
        )

    context_by_workout = slot_contexts
    for workout in decision.workouts:
        wid = workout.workout_id
        ctx_by_slot = {row.spec.slot_id: row for row in context_by_workout.get(wid, ())}
        for slot in workout.slots:
            sid = slot.slot_id
            ctx = ctx_by_slot.get(sid)
            if ctx is None or ctx.week1_status != "included":
                continue
            policy = progression_policies.get((wid, sid))
            if slot.action == SlotAdaptationAction.KEEP and ctx.compiled:
                if ctx.compiled.pain_reported or ctx.compiled.pain_triggers:
                    findings.append(
                        _finding(
                            AdaptationFindingCode.PROGRESSION_DESPITE_PAIN,
                            AdaptationFindingSeverity.REVIEW,
                            "exercise with pain retained",
                            workout_id=wid,
                            slot_id=sid,
                            previous_exercise_id=ctx.previous_exercise_id,
                            selected_exercise_id=slot.selected_exercise_id,
                            evidence=ctx.compiled.evidence,
                        )
                    )
                if ctx.replacement_requested:
                    findings.append(
                        _finding(
                            AdaptationFindingCode.REPLACEMENT_REQUESTED,
                            AdaptationFindingSeverity.REVIEW,
                            "client requested replacement but exercise kept",
                            workout_id=wid,
                            slot_id=sid,
                            previous_exercise_id=ctx.previous_exercise_id,
                        )
                    )
                if (
                    ctx.previous_exercise_id
                    in weekly_results.client_feedback.disliked_exercise_ids
                ):
                    findings.append(
                        _finding(
                            AdaptationFindingCode.DISLIKED_EXERCISE_RETAINED,
                            AdaptationFindingSeverity.REVIEW,
                            "disliked exercise retained",
                            workout_id=wid,
                            slot_id=sid,
                            previous_exercise_id=ctx.previous_exercise_id,
                        )
                    )
                if ctx.compiled.substituted:
                    findings.append(
                        _finding(
                            AdaptationFindingCode.PERFORMED_SUBSTITUTION_REQUIRES_REVIEW,
                            AdaptationFindingSeverity.REVIEW,
                            "substituted execution retained without replacement",
                            workout_id=wid,
                            slot_id=sid,
                            previous_exercise_id=ctx.previous_exercise_id,
                        )
                    )
                if policy and slot.progression_directive:
                    if policy.confidence.value == "low":
                        findings.append(
                            _finding(
                                AdaptationFindingCode.PROGRESSION_WITH_LOW_CONFIDENCE,
                                AdaptationFindingSeverity.REVIEW,
                                "progression retained with low confidence evidence",
                                workout_id=wid,
                                slot_id=sid,
                                previous_exercise_id=ctx.previous_exercise_id,
                                selected_exercise_id=slot.selected_exercise_id,
                                evidence=(policy.confidence.value,),
                            )
                        )
                    if (
                        policy.recommended_directive != slot.progression_directive
                        and slot.progression_directive in policy.allowed_directives
                    ):
                        findings.append(
                            _finding(
                                AdaptationFindingCode.MODEL_IGNORED_POLICY_RECOMMENDATION,
                                AdaptationFindingSeverity.REVIEW,
                                "progression directive differs from policy recommendation",
                                workout_id=wid,
                                slot_id=sid,
                                previous_exercise_id=ctx.previous_exercise_id,
                                selected_exercise_id=slot.selected_exercise_id,
                                evidence=(
                                    f"recommended:{policy.recommended_directive.value}",
                                    f"selected:{slot.progression_directive.value}",
                                ),
                            )
                        )
                    if (
                        slot.progression_directive
                        == ProgressionDirective.PROGRESS_BODYWEIGHT_RESISTANCE
                    ):
                        findings.append(
                            _finding(
                                AdaptationFindingCode.BODYWEIGHT_PROGRESSION_REQUIRES_REVIEW,
                                AdaptationFindingSeverity.REVIEW,
                                "bodyweight progression requires coach review",
                                workout_id=wid,
                                slot_id=sid,
                                previous_exercise_id=ctx.previous_exercise_id,
                                selected_exercise_id=slot.selected_exercise_id,
                                evidence=(slot.progression_directive.value,),
                            )
                        )
                if weekly_results.recovery.pain_regions and ctx.previous_exercise_id:
                    try:
                        week1_ex = get_v2_exercise(ctx.previous_exercise_id)
                        ex_regions = {t.value for t in week1_ex.pain_region_tags}
                        recovery_regions = set(weekly_results.recovery.pain_regions)
                        if ex_regions & recovery_regions:
                            findings.append(
                                _finding(
                                    AdaptationFindingCode.PAIN_REGION_REQUIRES_REVIEW,
                                    AdaptationFindingSeverity.REVIEW,
                                    "weekly pain region overlaps exercise tags",
                                    workout_id=wid,
                                    slot_id=sid,
                                    evidence=tuple(sorted(ex_regions & recovery_regions)),
                                )
                            )
                    except KeyError:
                        pass
                if _generic_adaptation_reason(slot.adaptation_reason):
                    findings.append(
                        _finding(
                            AdaptationFindingCode.GENERIC_REPLACEMENT_REASON,
                            AdaptationFindingSeverity.REVIEW,
                            "adaptation reason is too generic",
                            workout_id=wid,
                            slot_id=sid,
                        )
                    )
            if slot.action == SlotAdaptationAction.REPLACE:
                candidates = replacement_sets.get((wid, sid), ())
                selected = next(
                    (c for c in candidates if c.exercise_id == slot.selected_exercise_id),
                    None,
                )
                if (
                    selected
                    and selected.rank > 1
                    and not _replacement_has_meaningful_signal(ctx=ctx, selected=selected)
                ):
                    findings.append(
                        _finding(
                            AdaptationFindingCode.LOWER_RANK_REPLACEMENT_WITHOUT_SIGNAL,
                            AdaptationFindingSeverity.REVIEW,
                            "lower-ranked replacement without clear client signal",
                            workout_id=wid,
                            slot_id=sid,
                            selected_exercise_id=slot.selected_exercise_id,
                            evidence=(f"rank={selected.rank}",),
                        )
                    )
                if ctx.mandatory_replacement:
                    findings.append(
                        _finding(
                            AdaptationFindingCode.REPLACEMENT_REQUESTED,
                            AdaptationFindingSeverity.INFO,
                            "mandatory replacement applied",
                            workout_id=wid,
                            slot_id=sid,
                            previous_exercise_id=ctx.previous_exercise_id,
                            selected_exercise_id=slot.selected_exercise_id,
                        )
                    )
                if _generic_adaptation_reason(slot.adaptation_reason):
                    findings.append(
                        _finding(
                            AdaptationFindingCode.GENERIC_REPLACEMENT_REASON,
                            AdaptationFindingSeverity.REVIEW,
                            "replacement reason is too generic",
                            workout_id=wid,
                            slot_id=sid,
                            selected_exercise_id=slot.selected_exercise_id,
                        )
                    )

            if slot.action == SlotAdaptationAction.OMIT_OPTIONAL and ctx.spec.required:
                findings.append(
                    _finding(
                        AdaptationFindingCode.REQUIRED_SLOT_OMITTED,
                        AdaptationFindingSeverity.BLOCKER,
                        "required slot omitted",
                        workout_id=wid,
                        slot_id=sid,
                    )
                )

            if (
                slot.action == SlotAdaptationAction.REPLACE
                and slot.selected_exercise_id
                and _exercise_pain_trigger_conflict(context, slot.selected_exercise_id)
            ):
                findings.append(
                    _finding(
                        AdaptationFindingCode.CANDIDATE_PAIN_CONFLICT,
                        AdaptationFindingSeverity.REVIEW,
                        "replacement conflicts with active pain trigger",
                        workout_id=wid,
                        slot_id=sid,
                        selected_exercise_id=slot.selected_exercise_id,
                    )
                )

    return _sort_findings(findings)


def _assemble_week_two_adaptation_impl(
    *,
    context: ProgramAgentV2Context,
    previous_week: ReviewedInitialWeek,
    weekly_results: CompiledWeeklyResults,
    split_selection: SplitSelection,
    split: SplitSkeleton,
    schedule: InitialWeekSchedule,
    candidate_bundle: SplitCandidateBundle,
    decision: WeekTwoAdaptationDecision,
) -> AdaptedWeekTwo:
    reviewed_before = json.dumps(
        previous_week.model_dump(mode="json"), sort_keys=True, separators=(",", ":")
    )
    results_before = json.dumps(
        compiled_weekly_results_to_dict(weekly_results),
        sort_keys=True,
        separators=(",", ":"),
    )

    slot_contexts = _build_slot_contexts(
        context=context,
        previous_week=previous_week,
        weekly_results=weekly_results,
        split=split,
        schedule=schedule,
        candidate_bundle=candidate_bundle,
    )
    progression_policies = _progression_policies_by_slot(slot_contexts)
    replacement_sets = _replacement_sets_by_slot(slot_contexts)

    decision_issues = validate_week_two_adaptation_decision(
        decision,
        context=context,
        previous_week=previous_week,
        weekly_results=weekly_results,
        split=split,
        schedule=schedule,
        candidate_bundle=candidate_bundle,
        slot_contexts=slot_contexts,
        progression_policies=progression_policies,
        replacement_sets=replacement_sets,
    )
    if decision_issues:
        raise ProgramAgentV2AdaptationInputMismatchError(
            "adaptation decision failed validation",
            issues=decision_issues,
        )

    source_fp = fingerprint_reviewed_week(previous_week)
    compiled_fp = fingerprint_compiled_weekly_results(weekly_results)
    schedule_by_id = {w.workout_id: w for w in schedule.workouts}
    decision_by_id = {w.workout_id: w for w in decision.workouts}
    proposal_by_id = {
        w.workout_id: w for w in previous_week.assembled.proposal.week.workouts
    }

    replacements: list[AdaptationReplacementRecord] = []
    retained: list[AdaptationRetainedExerciseRecord] = []
    omitted: list[AdaptationOmittedSlotRecord] = []
    policy_records: list[ProgressionPolicyRecord] = []
    adapted_workouts: list[AdaptedWorkout] = []
    global_review_reasons: list[str] = []

    for skeleton in split.workouts:
        scheduled = schedule_by_id[skeleton.workout_id]
        d_workout = decision_by_id[skeleton.workout_id]
        planned = proposal_by_id[skeleton.workout_id]
        ctx_by_slot = {row.spec.slot_id: row for row in slot_contexts[skeleton.workout_id]}
        exercises: list[AdaptedExercisePrescription] = []
        omitted_optional: list[str] = []
        workout_review_reasons: list[str] = []
        order = 0

        for slot_decision in d_workout.slots:
            sid = slot_decision.slot_id
            ctx = ctx_by_slot[sid]
            if slot_decision.action == SlotAdaptationAction.REMAIN_OMITTED:
                continue
            if slot_decision.action == SlotAdaptationAction.OMIT_OPTIONAL:
                omitted_optional.append(sid)
                omitted.append(
                    AdaptationOmittedSlotRecord(
                        workout_id=skeleton.workout_id,
                        slot_id=sid,
                    )
                )
                continue

            exercise_id = slot_decision.selected_exercise_id
            if exercise_id is None:
                raise ProgramAgentV2AdaptationInputMismatchError(
                    "active slot missing selected_exercise_id",
                    issues=(f"missing exercise: {skeleton.workout_id}/{sid}",),
                )
            try:
                ex = get_v2_exercise(exercise_id)
            except KeyError as exc:
                raise ProgramAgentV2AdaptationCandidateError(
                    "selected exercise is not in the V2 catalog",
                    issues=(f"non-V2 exercise: {skeleton.workout_id}/{sid}/{exercise_id}",),
                ) from exc

            candidate = _find_candidate(
                candidate_bundle,
                workout_id=skeleton.workout_id,
                slot_id=sid,
                role_id=slot_decision.role_id,
                exercise_id=exercise_id,
            )
            if candidate is None:
                pool = replacement_sets.get((skeleton.workout_id, sid), ())
                candidate = next((c for c in pool if c.exercise_id == exercise_id), None)
            if candidate is None:
                raise ProgramAgentV2AdaptationCandidateError(
                    "selected exercise is not in the replacement candidate set",
                    issues=(
                        f"exercise outside candidate set: "
                        f"{skeleton.workout_id}/{sid}/{exercise_id}",
                    ),
                )

            directive = slot_decision.progression_directive
            if directive is None:
                raise ProgramAgentV2AdaptationInputMismatchError(
                    "active slot missing progression_directive",
                    issues=(f"missing progression: {skeleton.workout_id}/{sid}",),
                )

            policy = progression_policies.get((skeleton.workout_id, sid))
            if policy:
                policy_records.append(
                    ProgressionPolicyRecord(
                        workout_id=skeleton.workout_id,
                        slot_id=sid,
                        source_exercise_id=slot_decision.previous_exercise_id or exercise_id,
                        selected_exercise_id=exercise_id,
                        action=slot_decision.action,
                        policy=policy,
                    )
                )

            slot_review: list[str] = []
            requires_slot_review = False
            if candidate.requires_coach_review:
                requires_slot_review = True
                slot_review.append("candidate_requires_coach_review")
            if policy and policy.requires_coach_review:
                requires_slot_review = True
                slot_review.append("progression_requires_coach_review")

            order += 1
            if slot_decision.action == SlotAdaptationAction.REPLACE:
                replacements.append(
                    AdaptationReplacementRecord(
                        workout_id=skeleton.workout_id,
                        slot_id=sid,
                        role_id=slot_decision.role_id,
                        previous_exercise_id=slot_decision.previous_exercise_id or "",
                        selected_exercise_id=exercise_id,
                        candidate_rank=candidate.rank,
                        candidate_score=candidate.score,
                        adaptation_reason=slot_decision.adaptation_reason,
                    )
                )
            else:
                retained.append(
                    AdaptationRetainedExerciseRecord(
                        workout_id=skeleton.workout_id,
                        slot_id=sid,
                        role_id=slot_decision.role_id,
                        exercise_id=exercise_id,
                        progression_directive=directive,
                    )
                )

            exercises.append(
                AdaptedExercisePrescription(
                    slot_id=sid,
                    order=order,
                    role_id=slot_decision.role_id,
                    exercise_id=exercise_id,
                    exercise_name=ex.name,
                    previous_exercise_id=slot_decision.previous_exercise_id or exercise_id,
                    action=slot_decision.action,
                    sets=2,
                    rep_range=role_rep_range(slot_decision.role_id),
                    effort="failure",
                    progression_directive=directive,
                    adaptation_reason=slot_decision.adaptation_reason,
                    evidence_refs=slot_decision.evidence_refs,
                    candidate_rank=candidate.rank,
                    candidate_score=candidate.score,
                    requires_coach_review=requires_slot_review,
                    review_reasons=tuple(slot_review) if requires_slot_review else (),
                )
            )
            if requires_slot_review:
                workout_review_reasons.extend(
                    f"slot_review: {skeleton.workout_id}/{sid}/{reason}"
                    for reason in slot_review
                )

        workout_review = bool(workout_review_reasons)
        global_review_reasons.extend(workout_review_reasons)
        adapted_workouts.append(
            AdaptedWorkout(
                workout_id=skeleton.workout_id,
                day_index=skeleton.day_index,
                preferred_weekday=scheduled.preferred_weekday,
                name=skeleton.name,
                focus=tuple(skeleton.focus),
                estimated_minutes=planned.estimated_minutes,
                rationale=(
                    f"{skeleton.name} adapted from Week 1 in canonical slot order."
                ),
                exercises=tuple(exercises),
                omitted_optional_slot_ids=tuple(omitted_optional),
                requires_coach_review=workout_review,
                review_reasons=tuple(dict.fromkeys(workout_review_reasons))
                if workout_review
                else (),
            )
        )

    findings = _deterministic_findings(
        context=context,
        previous_week=previous_week,
        weekly_results=weekly_results,
        decision=decision,
        slot_contexts=slot_contexts,
        progression_policies=progression_policies,
        replacement_sets=replacement_sets,
    )
    review_findings = [
        f for f in findings if f.severity == AdaptationFindingSeverity.REVIEW
    ]
    review_reasons = list(global_review_reasons)
    for finding in review_findings:
        review_reasons.append(f"{finding.code.value}: {finding.message}")

    review_reasons.extend(previous_week.final_review_reasons)
    review_reasons.extend(weekly_results.review_reasons)
    review_reasons.extend(split_selection.review_reasons)
    review_reasons.extend(schedule.review_reasons)
    review_reasons.extend(candidate_bundle.review_reasons)
    review_reasons.extend(decision.warnings)
    review_reasons = list(dict.fromkeys(review_reasons))

    requires_review = bool(review_reasons or review_findings)
    status = (
        WeeklyAdaptationStatus.NEEDS_REVIEW
        if requires_review
        else WeeklyAdaptationStatus.READY
    )

    proposal = AdaptedWeekTwoProposal(
        status=status,
        source_program_fingerprint=source_fp,
        program_name=decision.program_name,
        adaptation_summary=decision.adaptation_summary,
        split=ProposedSplit(
            split_id=split.split_id,
            reason=split_selection.reason,
        ),
        workouts=tuple(adapted_workouts),
        assumptions=tuple(decision.assumptions),
        warnings=tuple(decision.warnings),
        requires_coach_review=requires_review,
        review_reasons=tuple(review_reasons) if requires_review else (),
    )

    provenance = AdaptationProvenance(
        source_program_fingerprint=source_fp,
        source_compiled_results_fingerprint=compiled_fp,
        adaptation_prompt_version=WEEKLY_ADAPTATION_PROMPT_VERSION,
        selected_replacements=tuple(replacements),
        retained_exercises=tuple(retained),
        omitted_optional_slots=tuple(omitted),
        progression_policy_records=tuple(policy_records),
        model_warnings=tuple(decision.warnings),
        deterministic_findings=findings,
    )

    adapted = AdaptedWeekTwo(
        status=status,
        decision=decision,
        proposal=proposal,
        provenance=provenance,
        findings=findings,
        requires_coach_review=requires_review,
        review_reasons=tuple(review_reasons) if requires_review else (),
    )

    reviewed_after = json.dumps(
        previous_week.model_dump(mode="json"), sort_keys=True, separators=(",", ":")
    )
    results_after = json.dumps(
        compiled_weekly_results_to_dict(weekly_results),
        sort_keys=True,
        separators=(",", ":"),
    )
    if reviewed_after != reviewed_before:
        raise RuntimeError("assemble_week_two_adaptation mutated previous_week input")
    if results_after != results_before:
        raise RuntimeError("assemble_week_two_adaptation mutated weekly_results input")
    return adapted


def assemble_week_two_adaptation(
    *,
    context: ProgramAgentV2Context,
    previous_week: ReviewedInitialWeek,
    weekly_results: CompiledWeeklyResults,
    split_selection: SplitSelection,
    split: SplitSkeleton,
    schedule: InitialWeekSchedule,
    candidate_bundle: SplitCandidateBundle,
    decision: WeekTwoAdaptationDecision,
) -> AdaptedWeekTwo:
    adapted = _assemble_week_two_adaptation_impl(
        context=context,
        previous_week=previous_week,
        weekly_results=weekly_results,
        split_selection=split_selection,
        split=split,
        schedule=schedule,
        candidate_bundle=candidate_bundle,
        decision=decision,
    )
    contract_issues = validate_adapted_week_two(
        adapted,
        context=context,
        previous_week=previous_week,
        weekly_results=weekly_results,
        split_selection=split_selection,
        split=split,
        schedule=schedule,
        candidate_bundle=candidate_bundle,
    )
    if contract_issues:
        raise ProgramAgentV2AdaptationContractError(
            "adapted week failed contract validation",
            issues=contract_issues,
        )
    return adapted


def validate_adapted_week_two(
    adapted: AdaptedWeekTwo,
    *,
    context: ProgramAgentV2Context,
    previous_week: ReviewedInitialWeek,
    weekly_results: CompiledWeeklyResults,
    split_selection: SplitSelection,
    split: SplitSkeleton,
    schedule: InitialWeekSchedule,
    candidate_bundle: SplitCandidateBundle,
) -> list[str]:
    issues: list[str] = []

    fresh = _assemble_week_two_adaptation_impl(
        context=context,
        previous_week=previous_week,
        weekly_results=weekly_results,
        split_selection=split_selection,
        split=split,
        schedule=schedule,
        candidate_bundle=candidate_bundle,
        decision=adapted.decision,
    )

    sections: tuple[tuple[str, Any, Any], ...] = (
        ("status", adapted.status, fresh.status),
        ("requires_coach_review", adapted.requires_coach_review, fresh.requires_coach_review),
        ("review_reasons", adapted.review_reasons, fresh.review_reasons),
        ("decision", adapted.decision, fresh.decision),
        ("proposal", adapted.proposal, fresh.proposal),
        ("proposal.status", adapted.proposal.status, fresh.proposal.status),
        ("proposal.workouts", adapted.proposal.workouts, fresh.proposal.workouts),
        ("findings", adapted.findings, fresh.findings),
        ("provenance", adapted.provenance, fresh.provenance),
    )
    def _canonical(value: Any) -> str:
        if hasattr(value, "model_dump"):
            payload = value.model_dump(mode="json")
        elif isinstance(value, tuple):
            payload = [
                item.model_dump(mode="json") if hasattr(item, "model_dump") else item
                for item in value
            ]
        else:
            payload = value
        return json.dumps(payload, sort_keys=True, separators=(",", ":"))

    for name, left, right in sections:
        if _canonical(left) != _canonical(right):
            issues.append(f"{name} differs from reassembly")

    expected_fp = fingerprint_reviewed_week(previous_week)
    if adapted.decision.source_program_fingerprint != expected_fp:
        issues.append("decision fingerprint mismatch")
    if adapted.proposal.source_program_fingerprint != expected_fp:
        issues.append("proposal fingerprint mismatch")

    expected_compiled_fp = fingerprint_compiled_weekly_results(weekly_results)
    if adapted.provenance.source_compiled_results_fingerprint != expected_compiled_fp:
        issues.append("compiled results fingerprint mismatch")

    if adapted.proposal.week_number != 2:
        issues.append("proposal week_number must be 2")

    for workout in adapted.proposal.workouts:
        for exercise in workout.exercises:
            if exercise.sets != 2:
                issues.append(f"sets must be 2: {workout.workout_id}/{exercise.slot_id}")
            if exercise.effort != "failure":
                issues.append(
                    f"effort must be failure: {workout.workout_id}/{exercise.slot_id}"
                )
            expected_rep = role_rep_range(exercise.role_id)
            if exercise.rep_range != expected_rep:
                issues.append(
                    f"rep_range mismatch: {workout.workout_id}/{exercise.slot_id}"
                )

    blockers = [f for f in adapted.findings if f.severity == AdaptationFindingSeverity.BLOCKER]
    if blockers:
        issues.append("adapted week contains blocker findings")

    return issues


def generate_week_two_adaptation(
    *,
    context: ProgramAgentV2Context,
    previous_week: ReviewedInitialWeek,
    weekly_results: CompiledWeeklyResults,
    split_selection: SplitSelection,
    split: SplitSkeleton,
    schedule: InitialWeekSchedule,
    candidate_bundle: SplitCandidateBundle,
    model_client: InitialWeekPlannerModelClient,
) -> AdaptedWeekTwo | WeeklyAdaptationBlocked:
    prev_issues = _validate_previous_week_source(previous_week)
    source_fp: str | None = None
    try:
        source_fp = fingerprint_reviewed_week(previous_week)
    except Exception:  # noqa: BLE001
        prev_issues = list(dict.fromkeys([*prev_issues, "malformed previous week fingerprint"]))
    if prev_issues:
        return _blocked_from_reasons(
            source_fp=source_fp,
            block_reasons=prev_issues,
        )

    integrity_issues = validate_compiled_weekly_results_source_integrity(
        weekly_results,
        reviewed_week=previous_week,
    )
    if integrity_issues:
        return _blocked_from_reasons(
            source_fp=source_fp,
            block_reasons=["compiled weekly results source integrity failed"],
            conflicts=integrity_issues,
        )

    try:
        slot_contexts = _build_slot_contexts(
            context=context,
            previous_week=previous_week,
            weekly_results=weekly_results,
            split=split,
            schedule=schedule,
            candidate_bundle=candidate_bundle,
        )
    except Exception as exc:  # noqa: BLE001
        return _blocked_from_reasons(
            source_fp=source_fp,
            block_reasons=[f"adaptation context build failed: {exc}"],
        )

    blocked = _pre_model_blockers(
        context=context,
        previous_week=previous_week,
        weekly_results=weekly_results,
        split_selection=split_selection,
        split=split,
        schedule=schedule,
        candidate_bundle=candidate_bundle,
        contexts=slot_contexts,
    )
    if blocked is not None:
        return blocked

    compiled_fp = fingerprint_compiled_weekly_results(weekly_results)
    slot_rows = _slot_rows_for_prompt(slot_contexts)
    prompt_input = build_weekly_adaptation_prompt_input(
        context=context,
        previous_week=previous_week,
        weekly_results=weekly_results,
        split_selection=split_selection,
        split=split,
        schedule=schedule,
        source_program_fingerprint=source_fp or "",
        source_compiled_results_fingerprint=compiled_fp,
        slot_rows_by_workout=slot_rows,
    )
    input_payload = weekly_adaptation_prompt_input_to_dict(prompt_input)
    output_schema = week_two_adaptation_decision_json_schema()
    progression_policies = _progression_policies_by_slot(slot_contexts)
    replacement_sets = _replacement_sets_by_slot(slot_contexts)

    first_raw = _call_model(
        model_client,
        input_payload=input_payload,
        output_schema=output_schema,
        repair_issues=None,
    )
    first, parse_issues = _parse_model_decision(first_raw)
    issues: list[str] = list(parse_issues)
    if first is not None:
        issues = validate_week_two_adaptation_decision(
            first,
            context=context,
            previous_week=previous_week,
            weekly_results=weekly_results,
            split=split,
            schedule=schedule,
            candidate_bundle=candidate_bundle,
            slot_contexts=slot_contexts,
            progression_policies=progression_policies,
            replacement_sets=replacement_sets,
        )
        if not issues:
            return assemble_week_two_adaptation(
                context=context,
                previous_week=previous_week,
                weekly_results=weekly_results,
                split_selection=split_selection,
                split=split,
                schedule=schedule,
                candidate_bundle=candidate_bundle,
                decision=first,
            )

    repaired_raw = _call_model(
        model_client,
        input_payload=input_payload,
        output_schema=output_schema,
        repair_issues=issues,
    )
    repaired, repaired_parse_issues = _parse_model_decision(repaired_raw)
    if repaired is None:
        raise ProgramAgentV2AdaptationValidationError(
            "adaptation decision invalid after one repair attempt",
            issues=repaired_parse_issues or issues,
        )

    repaired_issues = validate_week_two_adaptation_decision(
        repaired,
        context=context,
        previous_week=previous_week,
        weekly_results=weekly_results,
        split=split,
        schedule=schedule,
        candidate_bundle=candidate_bundle,
        slot_contexts=slot_contexts,
        progression_policies=progression_policies,
        replacement_sets=replacement_sets,
    )
    if repaired_issues:
        raise ProgramAgentV2AdaptationValidationError(
            "adaptation decision invalid after one repair attempt",
            issues=repaired_issues,
        )

    return assemble_week_two_adaptation(
        context=context,
        previous_week=previous_week,
        weekly_results=weekly_results,
        split_selection=split_selection,
        split=split,
        schedule=schedule,
        candidate_bundle=candidate_bundle,
        decision=repaired,
    )


__all__ = [
    "MODEL_MUST_RETURN_ADAPTED_ISSUE",
    "ProgramAgentV2AdaptationCandidateError",
    "ProgramAgentV2AdaptationContractError",
    "ProgramAgentV2AdaptationError",
    "ProgramAgentV2AdaptationInputMismatchError",
    "ProgramAgentV2AdaptationTransportError",
    "ProgramAgentV2AdaptationValidationError",
    "adapted_week_two_to_dict",
    "assemble_week_two_adaptation",
    "fingerprint_compiled_weekly_results",
    "generate_week_two_adaptation",
    "validate_adapted_week_two",
    "validate_week_two_adaptation_decision",
    "weekly_adaptation_blocked_to_dict",
]
