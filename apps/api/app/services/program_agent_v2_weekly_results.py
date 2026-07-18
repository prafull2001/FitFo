"""Program Agent V2 Step 10 — deterministic completed-week results compilation.

Converts ReviewedInitialWeek + WeeklyExecutionInput into CompiledWeeklyResults.
Pure and deterministic. Does not adapt programs, call models, or persist.
"""

from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass
from typing import Any

from app.services.program_agent_v2_assembler import normalize_pain_trigger_token
from app.services.program_agent_v2_contracts import WeekOnePlanProposal, WeekdaySlug
from app.services.program_agent_v2_exercise_catalog import get_v2_exercise
from app.services.program_agent_v2_performance_rules import (
    classify_execution_confidence,
    classify_performance_band,
    completed_sets,
    credited_completed_sets,
    half_up_percent,
    parse_rep_range_bounds,
    same_load_across_completed_sets,
)
from app.services.program_agent_v2_adaptation_contracts import AdaptedWeekTwo
from app.services.program_agent_v2_quality_contracts import (
    QualityReviewStatus,
    ReviewedInitialWeek,
)
from app.services.program_agent_v2_taxonomy import PAIN_REGION_TAGS, ProgramRoleId, SplitId
from app.services.program_agent_v2_weekly_results_contracts import (
    CompiledExerciseResult,
    CompiledWeeklyResults,
    CompiledWorkoutResult,
    ExerciseExecutionRecord,
    ExerciseExecutionStatus,
    ExercisePerformanceBand,
    ExerciseSentiment,
    ExecutionConfidence,
    FailureEffortConfirmation,
    LoadUnit,
    RequestedExerciseAction,
    WeeklyAdherenceSummary,
    WeeklyClientCheckIn,
    WeeklyClientFeedbackSummary,
    WeeklyExecutionInput,
    WeeklyRecoverySummary,
    WeeklyResultsFinding,
    WeeklyResultsFindingCode,
    WeeklyResultsFindingSeverity,
    WeeklyResultsStatus,
    WorkoutAdherenceStatus,
    WorkoutExecutionRecord,
    WorkoutExecutionStatus,
    compiled_weekly_results_to_dict,
    weekly_execution_input_to_dict,
)

_SUPPORTED_WEEK_NUMBER = 1
_NO_PAIN = frozenset({"none", "no_pain", "no pain"})

_FINDING_ORDER: dict[WeeklyResultsFindingCode, int] = {
    WeeklyResultsFindingCode.REVIEWED_WEEK_NOT_EXECUTABLE: 10,
    WeeklyResultsFindingCode.WEEK_NUMBER_MISMATCH: 20,
    WeeklyResultsFindingCode.DUPLICATE_WORKOUT_RESULT: 30,
    WeeklyResultsFindingCode.DUPLICATE_EXERCISE_RESULT: 31,
    WeeklyResultsFindingCode.AMBIGUOUS_EXECUTION_DATA: 32,
    WeeklyResultsFindingCode.UNKNOWN_WORKOUT: 40,
    WeeklyResultsFindingCode.UNKNOWN_SLOT: 41,
    WeeklyResultsFindingCode.PRESCRIBED_EXERCISE_MISMATCH: 42,
    WeeklyResultsFindingCode.PERFORMED_EXERCISE_NON_V2: 43,
    WeeklyResultsFindingCode.PERFORMED_EXERCISE_ROLE_MISMATCH: 44,
    WeeklyResultsFindingCode.DUPLICATE_SET_NUMBER: 50,
    WeeklyResultsFindingCode.NONCONTIGUOUS_SET_NUMBERS: 51,
    WeeklyResultsFindingCode.INCOMPLETE_SET: 52,
    WeeklyResultsFindingCode.FEWER_THAN_TWO_WORKING_SETS: 53,
    WeeklyResultsFindingCode.MORE_THAN_TWO_WORKING_SETS: 54,
    WeeklyResultsFindingCode.PAIN_REPORTED: 60,
    WeeklyResultsFindingCode.PAIN_TRIGGER_REPORTED: 61,
    WeeklyResultsFindingCode.ACTIVE_PAIN_REQUIRES_REVIEW: 62,
    WeeklyResultsFindingCode.WORKOUT_SKIPPED: 70,
    WeeklyResultsFindingCode.WORKOUT_PARTIAL: 71,
    WeeklyResultsFindingCode.MISSING_WORKOUT_RESULT: 72,
    WeeklyResultsFindingCode.LOW_WORKOUT_ADHERENCE: 73,
    WeeklyResultsFindingCode.MISSING_EXERCISE_RESULT: 80,
    WeeklyResultsFindingCode.LOW_EXERCISE_ADHERENCE: 81,
    WeeklyResultsFindingCode.LOW_SET_ADHERENCE: 82,
    WeeklyResultsFindingCode.FAILURE_EFFORT_NOT_CONFIRMED: 90,
    WeeklyResultsFindingCode.LOAD_UNIT_UNKNOWN: 91,
    WeeklyResultsFindingCode.INCONSISTENT_LOAD_UNIT: 92,
    WeeklyResultsFindingCode.WORKOUT_DURATION_OVER_SCHEDULE: 93,
    WeeklyResultsFindingCode.WORKOUT_DURATION_UNKNOWN: 94,
    WeeklyResultsFindingCode.CHECK_IN_MISSING: 100,
    WeeklyResultsFindingCode.CHECK_IN_INCOMPLETE: 101,
    WeeklyResultsFindingCode.POOR_RECOVERY: 102,
    WeeklyResultsFindingCode.POOR_SLEEP: 103,
    WeeklyResultsFindingCode.HIGH_SORENESS: 104,
    WeeklyResultsFindingCode.LOW_MOTIVATION: 105,
    WeeklyResultsFindingCode.SOURCE_WEEK_REQUIRES_REVIEW: 99,
    WeeklyResultsFindingCode.EXERCISE_SUBSTITUTED: 110,
    WeeklyResultsFindingCode.SUBSTITUTION_REASON_MISSING: 111,
    WeeklyResultsFindingCode.EXERCISE_DISLIKED: 112,
    WeeklyResultsFindingCode.EXERCISE_REPLACE_REQUESTED: 113,
    WeeklyResultsFindingCode.FEEDBACK_EXERCISE_UNKNOWN: 114,
    WeeklyResultsFindingCode.INSUFFICIENT_TRAINING_SIGNAL: 120,
    WeeklyResultsFindingCode.FREE_TEXT_FEEDBACK_PRESENT: 130,
}


@dataclass(frozen=True)
class SourceMeta:
    executable: bool
    status: QualityReviewStatus | None = None
    split_id: SplitId | None = None
    program_name: str | None = None
    fingerprint: str | None = None
    proposal: WeekOnePlanProposal | None = None
    week_number: int | None = None


def _active_pain_regions(regions: tuple[str, ...] | list[str]) -> tuple[str, ...]:
    out: list[str] = []
    for raw in regions:
        token = str(raw).strip().lower().replace("-", "_").replace(" ", "_")
        while "__" in token:
            token = token.replace("__", "_")
        if not token or token in _NO_PAIN:
            continue
        if token in PAIN_REGION_TAGS or token:
            out.append(token)
    return tuple(dict.fromkeys(out))


def _active_pain_triggers(triggers: tuple[str, ...] | list[str]) -> tuple[str, ...]:
    out: list[str] = []
    for raw in triggers:
        canon = normalize_pain_trigger_token(raw)
        if canon:
            out.append(canon)
    return tuple(dict.fromkeys(out))


def _pain_evidence(
    *,
    regions: tuple[str, ...] = (),
    triggers: tuple[str, ...] = (),
    set_numbers: tuple[int, ...] = (),
) -> tuple[str, ...]:
    tokens: list[str] = []
    for region in regions:
        tokens.append(f"region:{region}")
    for trigger in triggers:
        tokens.append(f"trigger:{trigger}")
    for number in set_numbers:
        tokens.append(f"set:{number}:pain_reported")
    return tuple(sorted(tokens))


def _planned_weekday(planned_w) -> WeekdaySlug | None:
    weekday = getattr(planned_w, "preferred_weekday", None)
    if weekday is None:
        return None
    if isinstance(weekday, WeekdaySlug):
        return weekday
    try:
        return WeekdaySlug(str(weekday))
    except ValueError:
        return None


def _planned_role_id(planned) -> ProgramRoleId:
    role = planned.role_id
    if isinstance(role, ProgramRoleId):
        return role
    return ProgramRoleId(str(role))


def fingerprint_reviewed_week(reviewed_week: ReviewedInitialWeek) -> str:
    """SHA-256 of canonical reviewed proposal + quality review (no timing fields)."""
    payload = {
        "proposal": reviewed_week.assembled.proposal.model_dump(mode="json"),
        "quality_review": reviewed_week.quality_review.model_dump(mode="json"),
        "status": reviewed_week.status.value,
        "final_requires_coach_review": reviewed_week.final_requires_coach_review,
        "final_review_reasons": list(reviewed_week.final_review_reasons),
    }
    encoded = json.dumps(payload, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(encoded.encode("utf-8")).hexdigest()


def _safe_fingerprint(reviewed: ReviewedInitialWeek) -> str | None:
    try:
        return fingerprint_reviewed_week(reviewed)
    except Exception:
        return None


def _finding(
    code: WeeklyResultsFindingCode,
    severity: WeeklyResultsFindingSeverity,
    message: str,
    *,
    workout_id: str | None = None,
    slot_id: str | None = None,
    prescribed_exercise_id: str | None = None,
    performed_exercise_id: str | None = None,
    evidence: tuple[str, ...] = (),
) -> WeeklyResultsFinding:
    if severity == WeeklyResultsFindingSeverity.BLOCKER:
        review, block = True, True
    elif severity == WeeklyResultsFindingSeverity.REVIEW:
        review, block = True, False
    else:
        review, block = False, False
    return WeeklyResultsFinding(
        code=code,
        severity=severity,
        message=message,
        workout_id=workout_id,
        slot_id=slot_id,
        prescribed_exercise_id=prescribed_exercise_id,
        performed_exercise_id=performed_exercise_id,
        evidence=tuple(sorted(evidence)) if evidence else (),
        requires_coach_review=review,
        blocks_adaptation=block,
    )


def _finding_key(f: WeeklyResultsFinding) -> tuple:
    return (
        f.code.value,
        f.workout_id,
        f.slot_id,
        f.prescribed_exercise_id,
        f.performed_exercise_id,
    )


def _merge_findings(
    findings: list[WeeklyResultsFinding],
) -> tuple[WeeklyResultsFinding, ...]:
    buckets: dict[tuple, WeeklyResultsFinding] = {}
    for f in findings:
        key = _finding_key(f)
        existing = buckets.get(key)
        if existing is None:
            buckets[key] = f
            continue
        severity_rank = {
            WeeklyResultsFindingSeverity.INFO: 0,
            WeeklyResultsFindingSeverity.REVIEW: 1,
            WeeklyResultsFindingSeverity.BLOCKER: 2,
        }
        keep = (
            f
            if severity_rank[f.severity] > severity_rank[existing.severity]
            else existing
        )
        other = existing if keep is f else f
        evidence = tuple(sorted(set(keep.evidence) | set(other.evidence)))
        buckets[key] = keep.model_copy(update={"evidence": evidence})

    ordered = sorted(
        buckets.values(),
        key=lambda x: (
            _FINDING_ORDER.get(x.code, 999),
            x.code.value,
            x.workout_id or "",
            x.slot_id or "",
            x.prescribed_exercise_id or "",
            x.performed_exercise_id or "",
            x.message,
        ),
    )
    return tuple(ordered)


def _exercise_name(exercise_id: str | None) -> str | None:
    if not exercise_id:
        return None
    try:
        return get_v2_exercise(exercise_id).name
    except KeyError:
        return None


def _is_v2(exercise_id: str | None) -> bool:
    if not exercise_id:
        return False
    try:
        get_v2_exercise(exercise_id)
        return True
    except KeyError:
        return False


def _coerce_proposal(raw: object) -> WeekOnePlanProposal | None:
    if raw is None:
        return None
    if isinstance(raw, WeekOnePlanProposal):
        return raw
    try:
        if hasattr(raw, "model_dump"):
            return WeekOnePlanProposal.model_validate(raw.model_dump(mode="python"))
        if isinstance(raw, dict):
            return WeekOnePlanProposal.model_validate(raw)
    except Exception:
        return None
    return None


def _validate_proposal_structure(
    proposal: WeekOnePlanProposal,
    findings: list[WeeklyResultsFinding],
) -> bool:
    try:
        workouts = proposal.week.workouts
    except Exception:
        findings.append(
            _finding(
                WeeklyResultsFindingCode.REVIEWED_WEEK_NOT_EXECUTABLE,
                WeeklyResultsFindingSeverity.BLOCKER,
                "reviewed week proposal structure is invalid",
            )
        )
        return False

    if not workouts:
        findings.append(
            _finding(
                WeeklyResultsFindingCode.REVIEWED_WEEK_NOT_EXECUTABLE,
                WeeklyResultsFindingSeverity.BLOCKER,
                "reviewed week has no workouts",
            )
        )
        return False

    workout_ids = [w.workout_id for w in workouts]
    if len(workout_ids) != len(set(workout_ids)):
        findings.append(
            _finding(
                WeeklyResultsFindingCode.REVIEWED_WEEK_NOT_EXECUTABLE,
                WeeklyResultsFindingSeverity.BLOCKER,
                "reviewed week proposal has duplicate workout IDs",
            )
        )
        return False

    day_indexes = [w.day_index for w in workouts]
    if len(day_indexes) != len(set(day_indexes)):
        findings.append(
            _finding(
                WeeklyResultsFindingCode.REVIEWED_WEEK_NOT_EXECUTABLE,
                WeeklyResultsFindingSeverity.BLOCKER,
                "reviewed week proposal has duplicate day indexes",
            )
        )
        return False
    if day_indexes != sorted(day_indexes):
        findings.append(
            _finding(
                WeeklyResultsFindingCode.REVIEWED_WEEK_NOT_EXECUTABLE,
                WeeklyResultsFindingSeverity.BLOCKER,
                "reviewed week proposal workouts are not ordered by day_index",
            )
        )
        return False

    for workout in workouts:
        try:
            exercises = workout.exercises
            slot_ids = [slot.slot_id for slot in exercises]
            orders = [slot.order for slot in exercises]
        except Exception:
            findings.append(
                _finding(
                    WeeklyResultsFindingCode.REVIEWED_WEEK_NOT_EXECUTABLE,
                    WeeklyResultsFindingSeverity.BLOCKER,
                    "reviewed week proposal contains invalid exercise slots",
                )
            )
            return False
        if len(slot_ids) != len(set(slot_ids)):
            findings.append(
                _finding(
                    WeeklyResultsFindingCode.REVIEWED_WEEK_NOT_EXECUTABLE,
                    WeeklyResultsFindingSeverity.BLOCKER,
                    "reviewed week proposal contains duplicate slot IDs",
                )
            )
            return False
        expected_orders = list(range(1, len(exercises) + 1))
        if orders != expected_orders:
            findings.append(
                _finding(
                    WeeklyResultsFindingCode.REVIEWED_WEEK_NOT_EXECUTABLE,
                    WeeklyResultsFindingSeverity.BLOCKER,
                    "reviewed week proposal contains invalid exercise slot ordering",
                )
            )
            return False

    return True


def _validate_source_week(
    reviewed: ReviewedInitialWeek,
) -> tuple[bool, list[WeeklyResultsFinding], SourceMeta]:
    findings: list[WeeklyResultsFinding] = []
    meta = SourceMeta(executable=False)

    try:
        status = reviewed.status
        quality_review = reviewed.quality_review
    except Exception:
        findings.append(
            _finding(
                WeeklyResultsFindingCode.REVIEWED_WEEK_NOT_EXECUTABLE,
                WeeklyResultsFindingSeverity.BLOCKER,
                "reviewed week quality review is missing or malformed",
            )
        )
        return False, findings, meta

    meta = SourceMeta(executable=False, status=status)

    try:
        qr_status = quality_review.status
        qr_hard_failures = quality_review.hard_failure_count
        qr_requires_review = quality_review.final_requires_coach_review
        qr_review_reasons = quality_review.final_review_reasons
    except Exception:
        findings.append(
            _finding(
                WeeklyResultsFindingCode.REVIEWED_WEEK_NOT_EXECUTABLE,
                WeeklyResultsFindingSeverity.BLOCKER,
                "reviewed week quality review is malformed",
            )
        )
        return False, findings, meta

    if status != qr_status:
        findings.append(
            _finding(
                WeeklyResultsFindingCode.REVIEWED_WEEK_NOT_EXECUTABLE,
                WeeklyResultsFindingSeverity.BLOCKER,
                "reviewed week status mismatch between envelope and quality review",
            )
        )
        return False, findings, meta

    try:
        if reviewed.final_requires_coach_review != qr_requires_review:
            findings.append(
                _finding(
                    WeeklyResultsFindingCode.REVIEWED_WEEK_NOT_EXECUTABLE,
                    WeeklyResultsFindingSeverity.BLOCKER,
                    "reviewed week final_requires_coach_review mismatch",
                )
            )
            return False, findings, meta
        if reviewed.final_review_reasons != qr_review_reasons:
            findings.append(
                _finding(
                    WeeklyResultsFindingCode.REVIEWED_WEEK_NOT_EXECUTABLE,
                    WeeklyResultsFindingSeverity.BLOCKER,
                    "reviewed week final_review_reasons mismatch",
                )
            )
            return False, findings, meta
    except Exception:
        findings.append(
            _finding(
                WeeklyResultsFindingCode.REVIEWED_WEEK_NOT_EXECUTABLE,
                WeeklyResultsFindingSeverity.BLOCKER,
                "reviewed week final review metadata is malformed",
            )
        )
        return False, findings, meta

    assembled = getattr(reviewed, "assembled", None)
    raw_proposal = getattr(assembled, "proposal", None) if assembled is not None else None
    if raw_proposal is None:
        findings.append(
            _finding(
                WeeklyResultsFindingCode.REVIEWED_WEEK_NOT_EXECUTABLE,
                WeeklyResultsFindingSeverity.BLOCKER,
                "reviewed week lacks a canonical proposal",
            )
        )
        return False, findings, meta

    proposal = _coerce_proposal(raw_proposal)
    if proposal is None:
        findings.append(
            _finding(
                WeeklyResultsFindingCode.REVIEWED_WEEK_NOT_EXECUTABLE,
                WeeklyResultsFindingSeverity.BLOCKER,
                "reviewed week proposal does not validate as WeekOnePlanProposal",
            )
        )
        return False, findings, meta

    fingerprint = _safe_fingerprint(reviewed)
    week_number = getattr(getattr(proposal, "week", None), "week_number", None)
    try:
        split_id = proposal.split.split_id
        program_name = proposal.program_name
    except Exception:
        split_id = None
        program_name = None

    meta = SourceMeta(
        executable=False,
        status=status,
        split_id=split_id,
        program_name=program_name,
        fingerprint=fingerprint,
        proposal=proposal,
        week_number=week_number if isinstance(week_number, int) else None,
    )

    if status == QualityReviewStatus.REJECTED:
        findings.append(
            _finding(
                WeeklyResultsFindingCode.REVIEWED_WEEK_NOT_EXECUTABLE,
                WeeklyResultsFindingSeverity.BLOCKER,
                "rejected reviewed week is not executable evidence",
                evidence=tuple(reviewed.final_review_reasons),
            )
        )
        return False, findings, meta

    if qr_hard_failures > 0:
        findings.append(
            _finding(
                WeeklyResultsFindingCode.REVIEWED_WEEK_NOT_EXECUTABLE,
                WeeklyResultsFindingSeverity.BLOCKER,
                "reviewed week contains hard quality failures",
            )
        )
        return False, findings, meta

    if week_number != _SUPPORTED_WEEK_NUMBER:
        findings.append(
            _finding(
                WeeklyResultsFindingCode.WEEK_NUMBER_MISMATCH,
                WeeklyResultsFindingSeverity.BLOCKER,
                "source proposal is not Week 1",
            )
        )
        return False, findings, meta

    if not _validate_proposal_structure(proposal, findings):
        return False, findings, meta

    meta = SourceMeta(
        executable=True,
        status=status,
        split_id=split_id,
        program_name=program_name,
        fingerprint=fingerprint,
        proposal=proposal,
        week_number=week_number,
    )
    return True, findings, meta


def _execution_week_number(execution: WeeklyExecutionInput) -> int:
    week = getattr(execution, "completed_week_number", _SUPPORTED_WEEK_NUMBER)
    if isinstance(week, bool) or not isinstance(week, int):
        return _SUPPORTED_WEEK_NUMBER
    return week


def _bind_week_number(
    *,
    execution: WeeklyExecutionInput,
    source_meta: SourceMeta,
    findings: list[WeeklyResultsFinding],
) -> int:
    exec_week = _execution_week_number(execution)
    source_week = source_meta.week_number
    mismatch = exec_week != _SUPPORTED_WEEK_NUMBER
    if source_week is not None and source_week != _SUPPORTED_WEEK_NUMBER:
        mismatch = True
    if mismatch:
        findings.append(
            _finding(
                WeeklyResultsFindingCode.WEEK_NUMBER_MISMATCH,
                WeeklyResultsFindingSeverity.BLOCKER,
                "completed week number does not match supported Week 1 source",
                evidence=(
                    f"execution:{exec_week}",
                    f"source:{source_week if source_week is not None else 'unknown'}",
                    f"supported:{_SUPPORTED_WEEK_NUMBER}",
                ),
            )
        )
    return exec_week


def _emit_pain_findings(
    *,
    findings: list[WeeklyResultsFinding],
    regions: tuple[str, ...],
    triggers: tuple[str, ...],
    set_numbers: tuple[int, ...],
    message_prefix: str,
    workout_id: str | None = None,
    slot_id: str | None = None,
    prescribed_exercise_id: str | None = None,
    performed_exercise_id: str | None = None,
) -> bool:
    pain_reported = bool(regions or triggers or set_numbers)
    if not pain_reported:
        return False

    if triggers:
        findings.append(
            _finding(
                WeeklyResultsFindingCode.PAIN_TRIGGER_REPORTED,
                WeeklyResultsFindingSeverity.REVIEW,
                f"{message_prefix} pain trigger reported",
                workout_id=workout_id,
                slot_id=slot_id,
                prescribed_exercise_id=prescribed_exercise_id,
                performed_exercise_id=performed_exercise_id,
                evidence=_pain_evidence(triggers=triggers),
            )
        )

    if regions or set_numbers:
        findings.append(
            _finding(
                WeeklyResultsFindingCode.PAIN_REPORTED,
                WeeklyResultsFindingSeverity.REVIEW,
                f"{message_prefix} pain reported",
                workout_id=workout_id,
                slot_id=slot_id,
                prescribed_exercise_id=prescribed_exercise_id,
                performed_exercise_id=performed_exercise_id,
                evidence=_pain_evidence(
                    regions=regions,
                    triggers=triggers,
                    set_numbers=set_numbers,
                ),
            )
        )
        findings.append(
            _finding(
                WeeklyResultsFindingCode.ACTIVE_PAIN_REQUIRES_REVIEW,
                WeeklyResultsFindingSeverity.REVIEW,
                "active pain requires coach review",
                workout_id=workout_id,
                slot_id=slot_id,
                prescribed_exercise_id=prescribed_exercise_id,
                performed_exercise_id=performed_exercise_id,
            )
        )
    return True


def _compile_ambiguous_duplicate_exercise(
    *,
    workout_id: str,
    day_index: int,
    preferred_weekday: WeekdaySlug | None,
    planned,
) -> CompiledExerciseResult:
    role_id = _planned_role_id(planned)
    rep_min, rep_max = parse_rep_range_bounds(planned.rep_range)
    prescribed_id = planned.exercise_id
    prescribed_name = _exercise_name(prescribed_id) or prescribed_id
    return CompiledExerciseResult(
        workout_id=workout_id,
        day_index=day_index,
        preferred_weekday=preferred_weekday,
        slot_id=planned.slot_id,
        slot_order=planned.order,
        role_id=role_id,
        prescribed_exercise_id=prescribed_id,
        prescribed_exercise_name=prescribed_name,
        performed_exercise_id=None,
        performed_exercise_name=None,
        execution_status=ExerciseExecutionStatus.NOT_LOGGED,
        completed_set_count=0,
        recorded_set_count=0,
        prescribed_rep_min=rep_min,
        prescribed_rep_max=rep_max,
        performance_band=ExercisePerformanceBand.NO_DATA,
        all_completed_sets_at_or_above_lower_bound=False,
        all_completed_sets_at_or_above_upper_bound=False,
        any_completed_set_below_lower_bound=False,
        same_load_across_completed_sets=None,
        pain_reported=False,
        substituted=False,
        confidence=ExecutionConfidence.NONE,
        evidence=("duplicate_exercise_result", "ambiguous_execution_data"),
    )


def _compile_exercise(
    *,
    workout_id: str,
    day_index: int,
    preferred_weekday: WeekdaySlug | None,
    planned,
    record: ExerciseExecutionRecord | None,
    findings: list[WeeklyResultsFinding],
) -> CompiledExerciseResult:
    role_id = _planned_role_id(planned)
    rep_min, rep_max = parse_rep_range_bounds(planned.rep_range)
    prescribed_id = planned.exercise_id
    prescribed_name = _exercise_name(prescribed_id) or prescribed_id

    if record is None:
        findings.append(
            _finding(
                WeeklyResultsFindingCode.MISSING_EXERCISE_RESULT,
                WeeklyResultsFindingSeverity.REVIEW,
                "planned exercise has no execution record",
                workout_id=workout_id,
                slot_id=planned.slot_id,
                prescribed_exercise_id=prescribed_id,
            )
        )
        return CompiledExerciseResult(
            workout_id=workout_id,
            day_index=day_index,
            preferred_weekday=preferred_weekday,
            slot_id=planned.slot_id,
            slot_order=planned.order,
            role_id=role_id,
            prescribed_exercise_id=prescribed_id,
            prescribed_exercise_name=prescribed_name,
            performed_exercise_id=None,
            performed_exercise_name=None,
            execution_status=ExerciseExecutionStatus.NOT_LOGGED,
            completed_set_count=0,
            recorded_set_count=0,
            prescribed_rep_min=rep_min,
            prescribed_rep_max=rep_max,
            performance_band=ExercisePerformanceBand.NO_DATA,
            all_completed_sets_at_or_above_lower_bound=False,
            all_completed_sets_at_or_above_upper_bound=False,
            any_completed_set_below_lower_bound=False,
            same_load_across_completed_sets=None,
            pain_reported=False,
            substituted=False,
            confidence=ExecutionConfidence.NONE,
            evidence=("missing_exercise_result",),
        )

    if record.prescribed_exercise_id != prescribed_id:
        if record.status == ExerciseExecutionStatus.SUBSTITUTED:
            findings.append(
                _finding(
                    WeeklyResultsFindingCode.PRESCRIBED_EXERCISE_MISMATCH,
                    WeeklyResultsFindingSeverity.REVIEW,
                    "prescribed exercise id differs under substitution",
                    workout_id=workout_id,
                    slot_id=planned.slot_id,
                    prescribed_exercise_id=prescribed_id,
                    performed_exercise_id=record.performed_exercise_id,
                    evidence=(record.prescribed_exercise_id,),
                )
            )
        else:
            findings.append(
                _finding(
                    WeeklyResultsFindingCode.PRESCRIBED_EXERCISE_MISMATCH,
                    WeeklyResultsFindingSeverity.BLOCKER,
                    "prescribed exercise mismatch without substitution",
                    workout_id=workout_id,
                    slot_id=planned.slot_id,
                    prescribed_exercise_id=prescribed_id,
                    performed_exercise_id=record.performed_exercise_id,
                    evidence=(record.prescribed_exercise_id,),
                )
            )

    performed_id = record.performed_exercise_id
    performed_v2 = _is_v2(performed_id)
    performed_name = _exercise_name(performed_id)
    if performed_id and not performed_v2:
        findings.append(
            _finding(
                WeeklyResultsFindingCode.PERFORMED_EXERCISE_NON_V2,
                WeeklyResultsFindingSeverity.REVIEW,
                "performed exercise is not in the V2 catalog",
                workout_id=workout_id,
                slot_id=planned.slot_id,
                prescribed_exercise_id=prescribed_id,
                performed_exercise_id=performed_id,
                evidence=(performed_id,),
            )
        )
    elif performed_id and performed_v2:
        try:
            ex = get_v2_exercise(performed_id)
            if role_id not in ex.compatible_roles:
                findings.append(
                    _finding(
                        WeeklyResultsFindingCode.PERFORMED_EXERCISE_ROLE_MISMATCH,
                        WeeklyResultsFindingSeverity.REVIEW,
                        "performed exercise is incompatible with planned role",
                        workout_id=workout_id,
                        slot_id=planned.slot_id,
                        prescribed_exercise_id=prescribed_id,
                        performed_exercise_id=performed_id,
                        evidence=(role_id.value,),
                    )
                )
        except KeyError:
            pass

    substituted = record.status == ExerciseExecutionStatus.SUBSTITUTED
    if substituted:
        findings.append(
            _finding(
                WeeklyResultsFindingCode.EXERCISE_SUBSTITUTED,
                WeeklyResultsFindingSeverity.REVIEW,
                "prescribed exercise was substituted",
                workout_id=workout_id,
                slot_id=planned.slot_id,
                prescribed_exercise_id=prescribed_id,
                performed_exercise_id=performed_id,
                evidence=(record.substitution_reason or "",),
            )
        )
        if not record.substitution_reason:
            findings.append(
                _finding(
                    WeeklyResultsFindingCode.SUBSTITUTION_REASON_MISSING,
                    WeeklyResultsFindingSeverity.REVIEW,
                    "substitution missing reason",
                    workout_id=workout_id,
                    slot_id=planned.slot_id,
                    prescribed_exercise_id=prescribed_id,
                    performed_exercise_id=performed_id,
                )
            )

    working_sets = tuple(record.working_sets)
    incomplete_numbers = tuple(
        sorted(s.set_number for s in working_sets if not s.completed)
    )
    if incomplete_numbers:
        findings.append(
            _finding(
                WeeklyResultsFindingCode.INCOMPLETE_SET,
                WeeklyResultsFindingSeverity.REVIEW,
                "incomplete working set recorded",
                workout_id=workout_id,
                slot_id=planned.slot_id,
                prescribed_exercise_id=prescribed_id,
                performed_exercise_id=performed_id,
                evidence=tuple(f"set:{n}:incomplete" for n in incomplete_numbers),
            )
        )

    done = completed_sets(working_sets)
    set_numbers = [s.set_number for s in working_sets]
    if len(set_numbers) != len(set(set_numbers)):
        findings.append(
            _finding(
                WeeklyResultsFindingCode.DUPLICATE_SET_NUMBER,
                WeeklyResultsFindingSeverity.BLOCKER,
                "duplicate set numbers create ambiguous execution data",
                workout_id=workout_id,
                slot_id=planned.slot_id,
                prescribed_exercise_id=prescribed_id,
                performed_exercise_id=performed_id,
                evidence=tuple(str(n) for n in set_numbers),
            )
        )
    elif working_sets:
        expected = list(range(1, len(working_sets) + 1))
        if sorted(set_numbers) != expected:
            findings.append(
                _finding(
                    WeeklyResultsFindingCode.NONCONTIGUOUS_SET_NUMBERS,
                    WeeklyResultsFindingSeverity.REVIEW,
                    "set numbers are noncontiguous",
                    workout_id=workout_id,
                    slot_id=planned.slot_id,
                    prescribed_exercise_id=prescribed_id,
                    performed_exercise_id=performed_id,
                    evidence=tuple(str(n) for n in set_numbers),
                )
            )

    if record.status in {
        ExerciseExecutionStatus.COMPLETED,
        ExerciseExecutionStatus.PARTIAL,
        ExerciseExecutionStatus.SUBSTITUTED,
    }:
        if len(done) < 2:
            findings.append(
                _finding(
                    WeeklyResultsFindingCode.FEWER_THAN_TWO_WORKING_SETS,
                    WeeklyResultsFindingSeverity.REVIEW,
                    "fewer than two completed working sets",
                    workout_id=workout_id,
                    slot_id=planned.slot_id,
                    prescribed_exercise_id=prescribed_id,
                    performed_exercise_id=performed_id,
                    evidence=(str(len(done)),),
                )
            )
        if len(working_sets) > 2:
            findings.append(
                _finding(
                    WeeklyResultsFindingCode.MORE_THAN_TWO_WORKING_SETS,
                    WeeklyResultsFindingSeverity.REVIEW,
                    "more than two working sets recorded",
                    workout_id=workout_id,
                    slot_id=planned.slot_id,
                    prescribed_exercise_id=prescribed_id,
                    performed_exercise_id=performed_id,
                    evidence=(str(len(working_sets)),),
                )
            )

    for s in done:
        if s.failure_confirmation != FailureEffortConfirmation.CONFIRMED:
            findings.append(
                _finding(
                    WeeklyResultsFindingCode.FAILURE_EFFORT_NOT_CONFIRMED,
                    WeeklyResultsFindingSeverity.REVIEW,
                    "failure effort not confirmed for a completed set",
                    workout_id=workout_id,
                    slot_id=planned.slot_id,
                    prescribed_exercise_id=prescribed_id,
                    performed_exercise_id=performed_id,
                    evidence=(s.failure_confirmation.value,),
                )
            )
            break

    units = [s.load_unit for s in done]
    if any(u == LoadUnit.UNKNOWN for u in units):
        findings.append(
            _finding(
                WeeklyResultsFindingCode.LOAD_UNIT_UNKNOWN,
                WeeklyResultsFindingSeverity.REVIEW,
                "load unit unknown on completed set",
                workout_id=workout_id,
                slot_id=planned.slot_id,
                prescribed_exercise_id=prescribed_id,
                performed_exercise_id=performed_id,
            )
        )
    if len(set(units)) > 1:
        findings.append(
            _finding(
                WeeklyResultsFindingCode.INCONSISTENT_LOAD_UNIT,
                WeeklyResultsFindingSeverity.REVIEW,
                "inconsistent load units across completed sets",
                workout_id=workout_id,
                slot_id=planned.slot_id,
                prescribed_exercise_id=prescribed_id,
                performed_exercise_id=performed_id,
                evidence=tuple(u.value for u in units),
            )
        )

    pain_regions = _active_pain_regions(record.pain_regions)
    pain_triggers = _active_pain_triggers(record.pain_triggers)
    set_pain_numbers = tuple(
        sorted(s.set_number for s in working_sets if s.pain_reported)
    )
    pain_reported = _emit_pain_findings(
        findings=findings,
        regions=pain_regions,
        triggers=pain_triggers,
        set_numbers=set_pain_numbers,
        message_prefix="exercise execution",
        workout_id=workout_id,
        slot_id=planned.slot_id,
        prescribed_exercise_id=prescribed_id,
        performed_exercise_id=performed_id,
    )

    band = classify_performance_band(
        status=record.status,
        working_sets=working_sets,
        prescribed_rep_min=rep_min,
        prescribed_rep_max=rep_max,
    )
    reps = tuple(s.reps for s in done)
    below = any(r < rep_min for r in reps)
    at_or_above_lower = bool(reps) and all(r >= rep_min for r in reps)
    at_or_above_upper = bool(reps) and all(r >= rep_max for r in reps)
    ambiguous = any(
        f.code == WeeklyResultsFindingCode.DUPLICATE_SET_NUMBER
        and f.slot_id == planned.slot_id
        and f.workout_id == workout_id
        for f in findings
    )
    confidence = classify_execution_confidence(
        status=record.status,
        working_sets=working_sets,
        substituted=substituted,
        performed_known_v2=bool(performed_id and performed_v2),
        ambiguous=ambiguous,
    )
    evidence = [
        f"status:{record.status.value}",
        f"band:{band.value}",
        f"completed_sets:{len(done)}",
    ]
    return CompiledExerciseResult(
        workout_id=workout_id,
        day_index=day_index,
        preferred_weekday=preferred_weekday,
        slot_id=planned.slot_id,
        slot_order=planned.order,
        role_id=role_id,
        prescribed_exercise_id=prescribed_id,
        prescribed_exercise_name=prescribed_name,
        performed_exercise_id=performed_id,
        performed_exercise_name=performed_name,
        execution_status=record.status,
        completed_set_count=len(done),
        recorded_set_count=len(working_sets),
        reps_by_set=reps,
        loads_by_set=tuple(s.load for s in done),
        load_units_by_set=tuple(s.load_unit for s in done),
        failure_confirmations=tuple(s.failure_confirmation for s in done),
        prescribed_rep_min=rep_min,
        prescribed_rep_max=rep_max,
        performance_band=band,
        all_completed_sets_at_or_above_lower_bound=at_or_above_lower,
        all_completed_sets_at_or_above_upper_bound=at_or_above_upper,
        any_completed_set_below_lower_bound=below,
        same_load_across_completed_sets=same_load_across_completed_sets(working_sets),
        pain_reported=pain_reported,
        pain_regions=pain_regions,
        pain_triggers=pain_triggers,
        substituted=substituted,
        substitution_reason=record.substitution_reason,
        client_difficulty=record.client_difficulty,
        confidence=confidence,
        evidence=tuple(evidence),
    )


def _workout_adherence_status(
    status: WorkoutExecutionStatus | None,
) -> WorkoutAdherenceStatus:
    if status is None:
        return WorkoutAdherenceStatus.MISSING
    if status == WorkoutExecutionStatus.COMPLETED:
        return WorkoutAdherenceStatus.COMPLETE
    if status == WorkoutExecutionStatus.PARTIAL:
        return WorkoutAdherenceStatus.PARTIAL
    return WorkoutAdherenceStatus.SKIPPED


def _compile_recovery(
    check_in: WeeklyClientCheckIn,
    findings: list[WeeklyResultsFinding],
) -> WeeklyRecoverySummary:
    review_reasons: list[str] = []
    pain_regions = _active_pain_regions(check_in.pain_regions)
    pain_triggers = _active_pain_triggers(check_in.pain_triggers)

    if not check_in.submitted:
        findings.append(
            _finding(
                WeeklyResultsFindingCode.CHECK_IN_MISSING,
                WeeklyResultsFindingSeverity.REVIEW,
                "weekly check-in was not submitted",
            )
        )
        review_reasons.append("check-in missing")
    else:
        rating_fields = (
            check_in.recovery,
            check_in.sleep_quality,
            check_in.motivation,
            check_in.overall_soreness,
            check_in.schedule_fit,
        )
        if all(v is None for v in rating_fields) and not check_in.soreness_by_muscle:
            findings.append(
                _finding(
                    WeeklyResultsFindingCode.CHECK_IN_INCOMPLETE,
                    WeeklyResultsFindingSeverity.REVIEW,
                    "check-in submitted but recovery fields are missing",
                )
            )
            review_reasons.append("check-in incomplete")

    if check_in.recovery is not None and check_in.recovery <= 2:
        findings.append(
            _finding(
                WeeklyResultsFindingCode.POOR_RECOVERY,
                WeeklyResultsFindingSeverity.REVIEW,
                "poor recovery reported",
                evidence=(str(check_in.recovery),),
            )
        )
        review_reasons.append("poor recovery")
    if check_in.sleep_quality is not None and check_in.sleep_quality <= 2:
        findings.append(
            _finding(
                WeeklyResultsFindingCode.POOR_SLEEP,
                WeeklyResultsFindingSeverity.REVIEW,
                "poor sleep quality reported",
                evidence=(str(check_in.sleep_quality),),
            )
        )
        review_reasons.append("poor sleep")
    if check_in.motivation is not None and check_in.motivation <= 2:
        findings.append(
            _finding(
                WeeklyResultsFindingCode.LOW_MOTIVATION,
                WeeklyResultsFindingSeverity.REVIEW,
                "low motivation reported",
                evidence=(str(check_in.motivation),),
            )
        )
        review_reasons.append("low motivation")
    if check_in.overall_soreness is not None and check_in.overall_soreness >= 4:
        findings.append(
            _finding(
                WeeklyResultsFindingCode.HIGH_SORENESS,
                WeeklyResultsFindingSeverity.REVIEW,
                "high overall soreness reported",
                evidence=(str(check_in.overall_soreness),),
            )
        )
        review_reasons.append("high soreness")

    if pain_triggers:
        findings.append(
            _finding(
                WeeklyResultsFindingCode.PAIN_TRIGGER_REPORTED,
                WeeklyResultsFindingSeverity.REVIEW,
                "pain trigger reported in check-in",
                evidence=_pain_evidence(triggers=pain_triggers),
            )
        )
        review_reasons.append("pain triggers")
    if pain_regions:
        findings.append(
            _finding(
                WeeklyResultsFindingCode.PAIN_REPORTED,
                WeeklyResultsFindingSeverity.REVIEW,
                "pain region reported in check-in",
                evidence=_pain_evidence(regions=pain_regions, triggers=pain_triggers),
            )
        )
        findings.append(
            _finding(
                WeeklyResultsFindingCode.ACTIVE_PAIN_REQUIRES_REVIEW,
                WeeklyResultsFindingSeverity.REVIEW,
                "active pain requires coach review",
                evidence=_pain_evidence(regions=pain_regions),
            )
        )
        review_reasons.append("pain regions")

    return WeeklyRecoverySummary(
        check_in_submitted=check_in.submitted,
        recovery=check_in.recovery,
        sleep_quality=check_in.sleep_quality,
        motivation=check_in.motivation,
        overall_soreness=check_in.overall_soreness,
        soreness_by_muscle=dict(check_in.soreness_by_muscle),
        pain_regions=pain_regions,
        pain_triggers=pain_triggers,
        schedule_fit=check_in.schedule_fit,
        bodyweight=check_in.bodyweight,
        bodyweight_unit=check_in.bodyweight_unit,
        requires_coach_review=bool(review_reasons),
        review_reasons=tuple(dict.fromkeys(review_reasons)),
    )


def _compile_feedback(
    check_in: WeeklyClientCheckIn,
    findings: list[WeeklyResultsFinding],
    *,
    proposal_exercise_ids: frozenset[str],
) -> WeeklyClientFeedbackSummary:
    liked: list[str] = []
    disliked: list[str] = []
    keep: list[str] = []
    replace: list[str] = []
    review_reasons: list[str] = []

    for fb in check_in.exercise_feedback:
        known_in_proposal = fb.exercise_id in proposal_exercise_ids
        known_v2 = _is_v2(fb.exercise_id)
        if not known_in_proposal or not known_v2:
            findings.append(
                _finding(
                    WeeklyResultsFindingCode.FEEDBACK_EXERCISE_UNKNOWN,
                    WeeklyResultsFindingSeverity.REVIEW,
                    "check-in feedback references an unknown exercise",
                    prescribed_exercise_id=fb.exercise_id,
                    evidence=(fb.exercise_id,),
                )
            )

        if not known_in_proposal:
            continue

        if fb.sentiment == ExerciseSentiment.LIKED:
            liked.append(fb.exercise_id)
        elif fb.sentiment == ExerciseSentiment.DISLIKED:
            disliked.append(fb.exercise_id)
            findings.append(
                _finding(
                    WeeklyResultsFindingCode.EXERCISE_DISLIKED,
                    WeeklyResultsFindingSeverity.REVIEW,
                    "client disliked an exercise",
                    prescribed_exercise_id=fb.exercise_id,
                    evidence=(fb.reason or "",),
                )
            )
            review_reasons.append(f"disliked:{fb.exercise_id}")
        if fb.requested_action == RequestedExerciseAction.KEEP:
            keep.append(fb.exercise_id)
        elif fb.requested_action == RequestedExerciseAction.REPLACE:
            replace.append(fb.exercise_id)
            findings.append(
                _finding(
                    WeeklyResultsFindingCode.EXERCISE_REPLACE_REQUESTED,
                    WeeklyResultsFindingSeverity.REVIEW,
                    "client requested exercise replacement",
                    prescribed_exercise_id=fb.exercise_id,
                    evidence=(fb.reason or "",),
                )
            )
            review_reasons.append(f"replace:{fb.exercise_id}")

    free_text_present = bool(check_in.free_text)
    if free_text_present:
        findings.append(
            _finding(
                WeeklyResultsFindingCode.FREE_TEXT_FEEDBACK_PRESENT,
                WeeklyResultsFindingSeverity.INFO,
                "free-text check-in feedback present (not interpreted)",
            )
        )

    return WeeklyClientFeedbackSummary(
        liked_exercise_ids=tuple(dict.fromkeys(liked)),
        disliked_exercise_ids=tuple(dict.fromkeys(disliked)),
        keep_requested_exercise_ids=tuple(dict.fromkeys(keep)),
        replacement_requested_exercise_ids=tuple(dict.fromkeys(replace)),
        feedback_records=tuple(check_in.exercise_feedback),
        free_text_present=free_text_present,
        free_text=check_in.free_text,
        requires_coach_review=bool(review_reasons),
        review_reasons=tuple(dict.fromkeys(review_reasons)),
    )


def _proposal_exercise_ids(proposal: WeekOnePlanProposal | None) -> frozenset[str]:
    if proposal is None:
        return frozenset()
    return frozenset(
        slot.exercise_id
        for workout in proposal.week.workouts
        for slot in workout.exercises
    )


def compile_weekly_results(
    *,
    reviewed_week: ReviewedInitialWeek,
    execution: WeeklyExecutionInput,
) -> CompiledWeeklyResults:
    """Compile deterministic adaptation-ready weekly execution evidence."""
    reviewed_before = json.dumps(
        reviewed_week.model_dump(mode="json"), sort_keys=True, separators=(",", ":")
    )
    exec_before = json.dumps(
        weekly_execution_input_to_dict(execution), sort_keys=True, separators=(",", ":")
    )

    findings: list[WeeklyResultsFinding] = []
    executable, source_findings, source_meta = _validate_source_week(reviewed_week)
    findings.extend(source_findings)
    completed_week_number = _bind_week_number(
        execution=execution,
        source_meta=source_meta,
        findings=findings,
    )

    if (
        executable
        and source_meta.status == QualityReviewStatus.NEEDS_REVIEW
        and reviewed_week.final_review_reasons
    ):
        findings.append(
            _finding(
                WeeklyResultsFindingCode.SOURCE_WEEK_REQUIRES_REVIEW,
                WeeklyResultsFindingSeverity.REVIEW,
                "source week requires coach review before adaptation",
                evidence=tuple(reviewed_week.final_review_reasons),
            )
        )

    proposal = source_meta.proposal
    proposal_ids = _proposal_exercise_ids(proposal)
    planned_workouts = list(proposal.week.workouts) if proposal is not None else []
    planned_ids = {w.workout_id for w in planned_workouts}

    exec_by_workout: dict[str, list[WorkoutExecutionRecord]] = {}
    for workout in execution.workouts:
        exec_by_workout.setdefault(workout.workout_id, []).append(workout)

    for wid, records in exec_by_workout.items():
        if executable and wid not in planned_ids:
            findings.append(
                _finding(
                    WeeklyResultsFindingCode.UNKNOWN_WORKOUT,
                    WeeklyResultsFindingSeverity.REVIEW,
                    "execution contains unknown workout_id",
                    workout_id=wid,
                )
            )
        if len(records) > 1:
            findings.append(
                _finding(
                    WeeklyResultsFindingCode.DUPLICATE_WORKOUT_RESULT,
                    WeeklyResultsFindingSeverity.BLOCKER,
                    "duplicate workout execution records",
                    workout_id=wid,
                )
            )

    workout_results: list[CompiledWorkoutResult] = []
    usable_completed = 0

    if executable and proposal is not None:
        for planned_w in planned_workouts:
            wid = planned_w.workout_id
            weekday = _planned_weekday(planned_w)
            records = exec_by_workout.get(wid) or []
            record = records[0] if len(records) == 1 else None

            if not records:
                findings.append(
                    _finding(
                        WeeklyResultsFindingCode.MISSING_WORKOUT_RESULT,
                        WeeklyResultsFindingSeverity.REVIEW,
                        "planned workout has no execution record",
                        workout_id=wid,
                    )
                )
                adherence = WorkoutAdherenceStatus.MISSING
            elif len(records) > 1:
                adherence = WorkoutAdherenceStatus.MISSING
                record = None
            else:
                adherence = _workout_adherence_status(record.status)
                if record.status == WorkoutExecutionStatus.SKIPPED:
                    findings.append(
                        _finding(
                            WeeklyResultsFindingCode.WORKOUT_SKIPPED,
                            WeeklyResultsFindingSeverity.REVIEW,
                            "workout was skipped",
                            workout_id=wid,
                        )
                    )
                elif record.status == WorkoutExecutionStatus.PARTIAL:
                    findings.append(
                        _finding(
                            WeeklyResultsFindingCode.WORKOUT_PARTIAL,
                            WeeklyResultsFindingSeverity.REVIEW,
                            "workout was partial",
                            workout_id=wid,
                        )
                    )

            planned_by_slot = {slot.slot_id: slot for slot in planned_w.exercises}
            exec_by_slot: dict[str, list[ExerciseExecutionRecord]] = {}
            if record is not None:
                for ex in record.exercises:
                    exec_by_slot.setdefault(ex.slot_id, []).append(ex)
                    if ex.slot_id not in planned_by_slot:
                        findings.append(
                            _finding(
                                WeeklyResultsFindingCode.UNKNOWN_SLOT,
                                WeeklyResultsFindingSeverity.REVIEW,
                                "execution contains unknown slot_id",
                                workout_id=wid,
                                slot_id=ex.slot_id,
                                prescribed_exercise_id=ex.prescribed_exercise_id,
                                performed_exercise_id=ex.performed_exercise_id,
                            )
                        )

            exercise_results: list[CompiledExerciseResult] = []
            for planned_ex in planned_w.exercises:
                slot_records = exec_by_slot.get(planned_ex.slot_id) or []
                if len(slot_records) > 1:
                    findings.append(
                        _finding(
                            WeeklyResultsFindingCode.DUPLICATE_EXERCISE_RESULT,
                            WeeklyResultsFindingSeverity.BLOCKER,
                            "duplicate exercise execution records for slot",
                            workout_id=wid,
                            slot_id=planned_ex.slot_id,
                            prescribed_exercise_id=planned_ex.exercise_id,
                            evidence=("duplicate_exercise_result",),
                        )
                    )
                    compiled_ex = _compile_ambiguous_duplicate_exercise(
                        workout_id=wid,
                        day_index=planned_w.day_index,
                        preferred_weekday=weekday,
                        planned=planned_ex,
                    )
                else:
                    ex_record = slot_records[0] if slot_records else None
                    compiled_ex = _compile_exercise(
                        workout_id=wid,
                        day_index=planned_w.day_index,
                        preferred_weekday=weekday,
                        planned=planned_ex,
                        record=ex_record,
                        findings=findings,
                    )
                exercise_results.append(compiled_ex)
                if (
                    compiled_ex.execution_status
                    in {
                        ExerciseExecutionStatus.COMPLETED,
                        ExerciseExecutionStatus.SUBSTITUTED,
                    }
                    and compiled_ex.completed_set_count > 0
                    and compiled_ex.confidence != ExecutionConfidence.NONE
                ):
                    usable_completed += 1

            completed_ex = sum(
                1
                for exercise in exercise_results
                if exercise.execution_status
                in {
                    ExerciseExecutionStatus.COMPLETED,
                    ExerciseExecutionStatus.SUBSTITUTED,
                }
            )
            partial_ex = sum(
                1
                for exercise in exercise_results
                if exercise.execution_status == ExerciseExecutionStatus.PARTIAL
            )
            skipped_ex = sum(
                1
                for exercise in exercise_results
                if exercise.execution_status == ExerciseExecutionStatus.SKIPPED
            )
            missing_ex = sum(
                1
                for exercise in exercise_results
                if exercise.execution_status == ExerciseExecutionStatus.NOT_LOGGED
            )
            completed_sets_n = sum(exercise.completed_set_count for exercise in exercise_results)
            prescribed_sets_n = len(planned_w.exercises) * 2

            scheduled = planned_w.estimated_minutes
            actual = record.duration_minutes if record is not None else None
            duration_diff = None
            if scheduled is not None and actual is not None:
                duration_diff = actual - scheduled
                if duration_diff > 15:
                    findings.append(
                        _finding(
                            WeeklyResultsFindingCode.WORKOUT_DURATION_OVER_SCHEDULE,
                            WeeklyResultsFindingSeverity.REVIEW,
                            "completed workout exceeded scheduled duration by >15 minutes",
                            workout_id=wid,
                            evidence=(str(duration_diff),),
                        )
                    )
            if (
                record is not None
                and record.status == WorkoutExecutionStatus.COMPLETED
                and actual is None
            ):
                findings.append(
                    _finding(
                        WeeklyResultsFindingCode.WORKOUT_DURATION_UNKNOWN,
                        WeeklyResultsFindingSeverity.REVIEW,
                        "completed workout duration is unknown",
                        workout_id=wid,
                    )
                )

            workout_regions = _active_pain_regions(record.pain_regions) if record else ()
            workout_triggers = _active_pain_triggers(record.pain_triggers) if record else ()
            exercise_set_pain = ()
            if record is not None:
                exercise_set_pain = tuple(
                    sorted(
                        s.set_number
                        for ex in record.exercises
                        for s in ex.working_sets
                        if s.pain_reported
                    )
                )
            w_pain = _emit_pain_findings(
                findings=findings,
                regions=workout_regions,
                triggers=workout_triggers,
                set_numbers=exercise_set_pain,
                message_prefix="workout",
                workout_id=wid,
            ) or any(exercise.pain_reported for exercise in exercise_results)

            workout_results.append(
                CompiledWorkoutResult(
                    workout_id=wid,
                    day_index=planned_w.day_index,
                    preferred_weekday=weekday,
                    planned_exercise_count=len(planned_w.exercises),
                    completed_exercise_count=completed_ex,
                    partial_exercise_count=partial_ex,
                    skipped_exercise_count=skipped_ex,
                    missing_exercise_count=missing_ex,
                    completed_set_count=completed_sets_n,
                    prescribed_set_count=prescribed_sets_n,
                    execution_status=adherence,
                    scheduled_minutes=scheduled,
                    actual_duration_minutes=actual,
                    duration_difference_minutes=duration_diff,
                    pain_reported=w_pain,
                    exercise_results=tuple(exercise_results),
                    evidence=(f"status:{adherence.value}",),
                )
            )

    recovery = _compile_recovery(execution.check_in, findings)
    client_feedback = _compile_feedback(
        execution.check_in,
        findings,
        proposal_exercise_ids=proposal_ids,
    )

    planned_w_count = len(planned_workouts) if executable else 0
    completed_w = sum(
        1 for workout in workout_results if workout.execution_status == WorkoutAdherenceStatus.COMPLETE
    )
    partial_w = sum(
        1 for workout in workout_results if workout.execution_status == WorkoutAdherenceStatus.PARTIAL
    )
    skipped_w = sum(
        1 for workout in workout_results if workout.execution_status == WorkoutAdherenceStatus.SKIPPED
    )
    missing_w = sum(
        1 for workout in workout_results if workout.execution_status == WorkoutAdherenceStatus.MISSING
    )
    workout_pct = half_up_percent(completed_w * 2 + partial_w, planned_w_count * 2)

    planned_e = sum(workout.planned_exercise_count for workout in workout_results)
    completed_e_credit = 0
    completed_e_count = 0
    for workout in workout_results:
        for exercise in workout.exercise_results:
            if exercise.execution_status in {
                ExerciseExecutionStatus.COMPLETED,
                ExerciseExecutionStatus.SUBSTITUTED,
            }:
                completed_e_credit += 2
                completed_e_count += 1
            elif exercise.execution_status == ExerciseExecutionStatus.PARTIAL:
                completed_e_credit += 1

    exercise_pct = half_up_percent(completed_e_credit, planned_e * 2)

    prescribed_sets = planned_e * 2
    credited_sets = sum(
        credited_completed_sets(exercise.completed_set_count)
        for workout in workout_results
        for exercise in workout.exercise_results
    )
    set_pct = half_up_percent(credited_sets, prescribed_sets)

    if workout_pct < 60 and planned_w_count:
        findings.append(
            _finding(
                WeeklyResultsFindingCode.LOW_WORKOUT_ADHERENCE,
                WeeklyResultsFindingSeverity.REVIEW,
                "workout completion below 60%",
                evidence=(str(workout_pct),),
            )
        )
    if exercise_pct < 60 and planned_e:
        findings.append(
            _finding(
                WeeklyResultsFindingCode.LOW_EXERCISE_ADHERENCE,
                WeeklyResultsFindingSeverity.REVIEW,
                "exercise completion below 60%",
                evidence=(str(exercise_pct),),
            )
        )
    if set_pct < 60 and prescribed_sets:
        findings.append(
            _finding(
                WeeklyResultsFindingCode.LOW_SET_ADHERENCE,
                WeeklyResultsFindingSeverity.REVIEW,
                "working-set completion below 60%",
                evidence=(str(set_pct),),
            )
        )

    adherence = WeeklyAdherenceSummary(
        planned_workout_count=planned_w_count,
        completed_workout_count=completed_w,
        partial_workout_count=partial_w,
        skipped_workout_count=skipped_w,
        missing_workout_count=missing_w,
        workout_completion_percent=workout_pct,
        planned_exercise_count=planned_e,
        completed_exercise_count=completed_e_count,
        exercise_completion_percent=exercise_pct,
        prescribed_working_set_count=prescribed_sets,
        completed_working_set_count=credited_sets,
        working_set_completion_percent=set_pct,
    )

    has_workouts = bool(execution.workouts)
    has_checkin = execution.check_in.submitted
    actionable_feedback = bool(
        client_feedback.disliked_exercise_ids
        or client_feedback.replacement_requested_exercise_ids
        or client_feedback.liked_exercise_ids
        or client_feedback.keep_requested_exercise_ids
    )
    if not has_workouts and not has_checkin:
        findings.append(
            _finding(
                WeeklyResultsFindingCode.INSUFFICIENT_TRAINING_SIGNAL,
                WeeklyResultsFindingSeverity.BLOCKER,
                "no workout execution data and no submitted check-in",
            )
        )
    elif usable_completed == 0 and not actionable_feedback and executable:
        findings.append(
            _finding(
                WeeklyResultsFindingCode.INSUFFICIENT_TRAINING_SIGNAL,
                WeeklyResultsFindingSeverity.BLOCKER,
                "zero usable completed exercises and no actionable check-in feedback",
            )
        )

    merged = _merge_findings(findings)
    blocker_count = sum(
        1 for finding in merged if finding.severity == WeeklyResultsFindingSeverity.BLOCKER
    )
    review_count = sum(
        1 for finding in merged if finding.severity == WeeklyResultsFindingSeverity.REVIEW
    )
    block_reasons = tuple(
        finding.message
        for finding in merged
        if finding.severity == WeeklyResultsFindingSeverity.BLOCKER
    )
    review_reasons = tuple(
        finding.message
        for finding in merged
        if finding.severity == WeeklyResultsFindingSeverity.REVIEW
    )

    if blocker_count:
        status = WeeklyResultsStatus.BLOCKED
        ready = False
        requires_review = True
    elif review_count:
        status = WeeklyResultsStatus.NEEDS_REVIEW
        ready = True
        requires_review = True
    else:
        status = WeeklyResultsStatus.READY_FOR_ADAPTATION
        ready = True
        requires_review = False

    result = CompiledWeeklyResults(
        status=status,
        completed_week_number=completed_week_number,
        source_review_status=source_meta.status,
        source_split_id=source_meta.split_id,
        source_program_name=source_meta.program_name,
        source_program_fingerprint=source_meta.fingerprint,
        workout_results=tuple(workout_results),
        adherence=adherence,
        recovery=recovery,
        client_feedback=client_feedback,
        findings=merged,
        blocker_count=blocker_count,
        review_finding_count=review_count,
        usable_completed_exercise_count=usable_completed,
        ready_for_adaptation=ready,
        requires_coach_review=requires_review,
        review_reasons=review_reasons if requires_review else (),
        block_reasons=block_reasons,
    )

    reviewed_after = json.dumps(
        reviewed_week.model_dump(mode="json"), sort_keys=True, separators=(",", ":")
    )
    exec_after = json.dumps(
        weekly_execution_input_to_dict(execution), sort_keys=True, separators=(",", ":")
    )
    if reviewed_after != reviewed_before:
        raise RuntimeError("compile_weekly_results mutated reviewed_week input")
    if exec_after != exec_before:
        raise RuntimeError("compile_weekly_results mutated execution input")
    return result


def _compile_adapted_week_results(
    *,
    adapted: AdaptedWeekTwo,
    execution: WeeklyExecutionInput,
) -> CompiledWeeklyResults:
    """Compile Week 2+ adapted proposal + execution using Step 10 exercise rules."""
    findings: list[WeeklyResultsFinding] = []
    proposal = adapted.proposal
    week_number = proposal.week_number
    exec_week = _execution_week_number(execution)
    if exec_week != week_number:
        findings.append(
            _finding(
                WeeklyResultsFindingCode.WEEK_NUMBER_MISMATCH,
                WeeklyResultsFindingSeverity.BLOCKER,
                "execution week number does not match adapted proposal",
                evidence=(f"execution:{exec_week}", f"source:{week_number}"),
            )
        )

    if adapted.status.value == "blocked":
        findings.append(
            _finding(
                WeeklyResultsFindingCode.REVIEWED_WEEK_NOT_EXECUTABLE,
                WeeklyResultsFindingSeverity.BLOCKER,
                "blocked adapted week is not executable evidence",
            )
        )

    planned_workouts = list(proposal.workouts)
    planned_ids = {w.workout_id for w in planned_workouts}
    proposal_ids = frozenset(
        slot.exercise_id for workout in planned_workouts for slot in workout.exercises
    )

    exec_by_workout: dict[str, list[WorkoutExecutionRecord]] = {}
    for workout in execution.workouts:
        exec_by_workout.setdefault(workout.workout_id, []).append(workout)

    workout_results: list[CompiledWorkoutResult] = []
    usable_completed = 0
    executable = adapted.status.value != "blocked" and bool(planned_workouts)

    if executable:
        for planned_w in planned_workouts:
            wid = planned_w.workout_id
            weekday = _planned_weekday(planned_w)
            records = exec_by_workout.get(wid) or []
            record = records[0] if len(records) == 1 else None

            if not records:
                findings.append(
                    _finding(
                        WeeklyResultsFindingCode.MISSING_WORKOUT_RESULT,
                        WeeklyResultsFindingSeverity.REVIEW,
                        "planned workout has no execution record",
                        workout_id=wid,
                    )
                )
                adherence = WorkoutAdherenceStatus.MISSING
            elif len(records) > 1:
                adherence = WorkoutAdherenceStatus.MISSING
                record = None
            else:
                adherence = _workout_adherence_status(record.status)

            planned_by_slot = {slot.slot_id: slot for slot in planned_w.exercises}
            exec_by_slot: dict[str, list[ExerciseExecutionRecord]] = {}
            if record is not None:
                for ex in record.exercises:
                    exec_by_slot.setdefault(ex.slot_id, []).append(ex)

            exercise_results: list[CompiledExerciseResult] = []
            for planned_ex in planned_w.exercises:
                slot_records = exec_by_slot.get(planned_ex.slot_id) or []
                if len(slot_records) > 1:
                    compiled_ex = _compile_ambiguous_duplicate_exercise(
                        workout_id=wid,
                        day_index=planned_w.day_index,
                        preferred_weekday=weekday,
                        planned=planned_ex,
                    )
                else:
                    ex_record = slot_records[0] if slot_records else None
                    compiled_ex = _compile_exercise(
                        workout_id=wid,
                        day_index=planned_w.day_index,
                        preferred_weekday=weekday,
                        planned=planned_ex,
                        record=ex_record,
                        findings=findings,
                    )
                exercise_results.append(compiled_ex)
                if (
                    compiled_ex.execution_status
                    in {ExerciseExecutionStatus.COMPLETED, ExerciseExecutionStatus.SUBSTITUTED}
                    and compiled_ex.completed_set_count > 0
                    and compiled_ex.confidence != ExecutionConfidence.NONE
                ):
                    usable_completed += 1

            completed_ex = sum(
                1
                for exercise in exercise_results
                if exercise.execution_status
                in {ExerciseExecutionStatus.COMPLETED, ExerciseExecutionStatus.SUBSTITUTED}
            )
            partial_ex = sum(
                1 for exercise in exercise_results if exercise.execution_status == ExerciseExecutionStatus.PARTIAL
            )
            skipped_ex = sum(
                1 for exercise in exercise_results if exercise.execution_status == ExerciseExecutionStatus.SKIPPED
            )
            missing_ex = sum(
                1 for exercise in exercise_results if exercise.execution_status == ExerciseExecutionStatus.NOT_LOGGED
            )
            completed_sets_n = sum(exercise.completed_set_count for exercise in exercise_results)
            prescribed_sets_n = len(planned_w.exercises) * 2
            scheduled = planned_w.estimated_minutes
            actual = record.duration_minutes if record is not None else None
            duration_diff = (actual - scheduled) if scheduled is not None and actual is not None else None

            workout_results.append(
                CompiledWorkoutResult(
                    workout_id=wid,
                    day_index=planned_w.day_index,
                    preferred_weekday=weekday,
                    planned_exercise_count=len(planned_w.exercises),
                    completed_exercise_count=completed_ex,
                    partial_exercise_count=partial_ex,
                    skipped_exercise_count=skipped_ex,
                    missing_exercise_count=missing_ex,
                    completed_set_count=completed_sets_n,
                    prescribed_set_count=prescribed_sets_n,
                    execution_status=adherence,
                    scheduled_minutes=scheduled,
                    actual_duration_minutes=actual,
                    duration_difference_minutes=duration_diff,
                    pain_reported=any(exercise.pain_reported for exercise in exercise_results),
                    exercise_results=tuple(exercise_results),
                    evidence=(f"status:{adherence.value}",),
                )
            )

    recovery = _compile_recovery(execution.check_in, findings)
    client_feedback = _compile_feedback(
        execution.check_in,
        findings,
        proposal_exercise_ids=proposal_ids,
    )

    planned_w_count = len(planned_workouts) if executable else 0
    completed_w = sum(
        1 for workout in workout_results if workout.execution_status == WorkoutAdherenceStatus.COMPLETE
    )
    partial_w = sum(
        1 for workout in workout_results if workout.execution_status == WorkoutAdherenceStatus.PARTIAL
    )
    skipped_w = sum(
        1 for workout in workout_results if workout.execution_status == WorkoutAdherenceStatus.SKIPPED
    )
    missing_w = sum(
        1 for workout in workout_results if workout.execution_status == WorkoutAdherenceStatus.MISSING
    )
    workout_pct = half_up_percent(completed_w * 2 + partial_w, planned_w_count * 2)

    planned_e = sum(workout.planned_exercise_count for workout in workout_results)
    completed_e_count = sum(
        1
        for workout in workout_results
        for exercise in workout.exercise_results
        if exercise.execution_status in {ExerciseExecutionStatus.COMPLETED, ExerciseExecutionStatus.SUBSTITUTED}
    )
    exercise_pct = half_up_percent(completed_e_count * 2, planned_e * 2) if planned_e else 0
    prescribed_sets = planned_e * 2
    credited_sets = sum(
        credited_completed_sets(exercise.completed_set_count)
        for workout in workout_results
        for exercise in workout.exercise_results
    )
    set_pct = half_up_percent(credited_sets, prescribed_sets) if prescribed_sets else 0

    adherence = WeeklyAdherenceSummary(
        planned_workout_count=planned_w_count,
        completed_workout_count=completed_w,
        partial_workout_count=partial_w,
        skipped_workout_count=skipped_w,
        missing_workout_count=missing_w,
        workout_completion_percent=workout_pct,
        planned_exercise_count=planned_e,
        completed_exercise_count=completed_e_count,
        exercise_completion_percent=exercise_pct,
        prescribed_working_set_count=prescribed_sets,
        completed_working_set_count=credited_sets,
        working_set_completion_percent=set_pct,
    )

    merged = _merge_findings(findings)
    blocker_count = sum(1 for f in merged if f.severity == WeeklyResultsFindingSeverity.BLOCKER)
    review_count = sum(1 for f in merged if f.severity == WeeklyResultsFindingSeverity.REVIEW)
    block_reasons = tuple(f.message for f in merged if f.severity == WeeklyResultsFindingSeverity.BLOCKER)
    review_reasons = tuple(f.message for f in merged if f.severity == WeeklyResultsFindingSeverity.REVIEW)

    if blocker_count:
        status = WeeklyResultsStatus.BLOCKED
        ready = False
        requires_review = True
    elif review_count:
        status = WeeklyResultsStatus.NEEDS_REVIEW
        ready = True
        requires_review = True
    else:
        status = WeeklyResultsStatus.READY_FOR_ADAPTATION
        ready = True
        requires_review = False

    return CompiledWeeklyResults(
        status=status,
        completed_week_number=exec_week,
        source_review_status=None,
        source_split_id=proposal.split.split_id,
        source_program_name=proposal.program_name,
        source_program_fingerprint=proposal.source_program_fingerprint,
        workout_results=tuple(workout_results),
        adherence=adherence,
        recovery=recovery,
        client_feedback=client_feedback,
        findings=merged,
        blocker_count=blocker_count,
        review_finding_count=review_count,
        usable_completed_exercise_count=usable_completed,
        ready_for_adaptation=ready,
        requires_coach_review=requires_review,
        review_reasons=review_reasons if requires_review else (),
        block_reasons=block_reasons,
    )


def compile_program_week_results(
    *,
    source_artifact: ReviewedInitialWeek | AdaptedWeekTwo,
    execution: WeeklyExecutionInput,
) -> CompiledWeeklyResults:
    """Compile completed-week results for Week 1 (reviewed) or Week 2+ (adapted)."""
    if isinstance(source_artifact, ReviewedInitialWeek):
        return compile_weekly_results(reviewed_week=source_artifact, execution=execution)
    return _compile_adapted_week_results(adapted=source_artifact, execution=execution)


def _canonical_section(data: Any) -> str:
    if hasattr(data, "model_dump"):
        payload = data.model_dump(mode="json")
    elif isinstance(data, tuple):
        payload = [
            item.model_dump(mode="json") if hasattr(item, "model_dump") else item
            for item in data
        ]
    else:
        payload = data
    return json.dumps(payload, sort_keys=True, separators=(",", ":"))


def validate_compiled_weekly_results(
    compiled: CompiledWeeklyResults,
    *,
    reviewed_week: ReviewedInitialWeek,
    execution: WeeklyExecutionInput,
) -> list[str]:
    """Return human-readable issues if compiled results are inconsistent with inputs."""
    issues: list[str] = []

    fresh = compile_weekly_results(reviewed_week=reviewed_week, execution=execution)
    sections: tuple[tuple[str, Any, Any], ...] = (
        ("status", compiled.status, fresh.status),
        ("completed_week_number", compiled.completed_week_number, fresh.completed_week_number),
        ("source_review_status", compiled.source_review_status, fresh.source_review_status),
        ("source_split_id", compiled.source_split_id, fresh.source_split_id),
        ("source_program_name", compiled.source_program_name, fresh.source_program_name),
        (
            "source_program_fingerprint",
            compiled.source_program_fingerprint,
            fresh.source_program_fingerprint,
        ),
        ("workout_results", compiled.workout_results, fresh.workout_results),
        ("adherence", compiled.adherence, fresh.adherence),
        ("recovery", compiled.recovery, fresh.recovery),
        ("client_feedback", compiled.client_feedback, fresh.client_feedback),
        ("findings", compiled.findings, fresh.findings),
        ("blocker_count", compiled.blocker_count, fresh.blocker_count),
        ("review_finding_count", compiled.review_finding_count, fresh.review_finding_count),
        (
            "usable_completed_exercise_count",
            compiled.usable_completed_exercise_count,
            fresh.usable_completed_exercise_count,
        ),
        ("ready_for_adaptation", compiled.ready_for_adaptation, fresh.ready_for_adaptation),
        ("requires_coach_review", compiled.requires_coach_review, fresh.requires_coach_review),
        ("review_reasons", compiled.review_reasons, fresh.review_reasons),
        ("block_reasons", compiled.block_reasons, fresh.block_reasons),
    )
    for name, left, right in sections:
        if _canonical_section(left) != _canonical_section(right):
            issues.append(f"{name} differs from recompile")

    dumped = compiled_weekly_results_to_dict(compiled)
    blob = json.dumps(dumped)
    forbidden = (
        "recommended" + "_next_load",
        "increase" + "_load",
        "decrease" + "_load",
        "select" + "_replacement",
        "next" + "_week_program",
    )
    for needle in forbidden:
        if needle in blob:
            issues.append(f"forbidden field leaked: {needle}")

    split_needle = "split"
    if split_needle in blob and "source_split_id" not in blob:
        issues.append("forbidden field leaked: split")

    if compiled.completed_week_number != _execution_week_number(execution):
        issues.append("completed_week_number mismatch with execution input")

    return issues


def validate_compiled_weekly_results_source_integrity(
    compiled: CompiledWeeklyResults,
    *,
    reviewed_week: ReviewedInitialWeek,
) -> list[str]:
    """Validate compiled results binding to reviewed Week 1 without execution input."""
    issues: list[str] = []

    try:
        expected_fp = fingerprint_reviewed_week(reviewed_week)
    except Exception as exc:  # noqa: BLE001
        return [f"reviewed week fingerprint unavailable: {exc}"]

    if compiled.source_program_fingerprint != expected_fp:
        issues.append("source_program_fingerprint mismatch")

    if compiled.completed_week_number != _SUPPORTED_WEEK_NUMBER:
        issues.append("completed_week_number must be 1")

    proposal = reviewed_week.assembled.proposal
    if compiled.source_split_id is not None and compiled.source_split_id != proposal.split.split_id:
        issues.append("source_split_id mismatch")

    if compiled.status == WeeklyResultsStatus.BLOCKED:
        if compiled.ready_for_adaptation:
            issues.append("blocked status forbids ready_for_adaptation")
        if not compiled.block_reasons:
            issues.append("blocked status requires block_reasons")
        if compiled.blocker_count <= 0:
            issues.append("blocked status requires blocker findings")
    elif compiled.status == WeeklyResultsStatus.NEEDS_REVIEW:
        if not compiled.requires_coach_review:
            issues.append("needs_review status requires requires_coach_review")
        if compiled.blocker_count > 0:
            issues.append("needs_review status forbids blocker findings")
        if not compiled.ready_for_adaptation:
            issues.append("needs_review status requires ready_for_adaptation")
    elif compiled.status == WeeklyResultsStatus.READY_FOR_ADAPTATION:
        if compiled.blocker_count > 0:
            issues.append("ready status forbids blocker findings")
        if compiled.requires_coach_review:
            issues.append("ready status forbids requires_coach_review")
        if not compiled.ready_for_adaptation:
            issues.append("ready status requires ready_for_adaptation")

    if compiled.blocker_count > 0 and compiled.ready_for_adaptation:
        issues.append("blocker findings forbid ready_for_adaptation")

    if compiled.ready_for_adaptation and compiled.status == WeeklyResultsStatus.BLOCKED:
        issues.append("ready_for_adaptation inconsistent with blocked status")

    return issues


def summarize_exercise_performance(
    *,
    reviewed_week: ReviewedInitialWeek,
    execution: WeeklyExecutionInput,
) -> tuple[CompiledExerciseResult, ...]:
    compiled = compile_weekly_results(
        reviewed_week=reviewed_week, execution=execution
    )
    out: list[CompiledExerciseResult] = []
    for workout in compiled.workout_results:
        out.extend(workout.exercise_results)
    return tuple(out)


__all__ = [
    "SourceMeta",
    "compile_program_week_results",
    "compile_weekly_results",
    "compiled_weekly_results_to_dict",
    "fingerprint_reviewed_week",
    "summarize_exercise_performance",
    "validate_compiled_weekly_results",
    "validate_compiled_weekly_results_source_integrity",
    "weekly_execution_input_to_dict",
]
