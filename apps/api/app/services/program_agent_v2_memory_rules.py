"""Program Agent V2 Step 13 — deterministic memory evidence and promotion rules."""

from __future__ import annotations

import hashlib
import json
from collections import defaultdict
from datetime import datetime
from typing import Any

from app.services.program_agent_v2_adaptation import fingerprint_compiled_weekly_results
from app.services.program_agent_v2_exercise_catalog import get_v2_exercise
from app.services.program_agent_v2_lifecycle_contracts import (
    ProgramLifecycleRecord,
    ProgramWeekArtifactRecord,
    ProgramWeekLifecycleStatus,
    ProgramWeekOrigin,
)
from app.services.program_agent_v2_memory_contracts import (
    MemoryConfidence,
    MemoryConflict,
    MemoryConflictKind,
    MemoryEvidenceObservation,
    MemoryEvidenceType,
    MemoryItem,
    MemoryPolarity,
    MemoryProposal,
    MemoryProposalBundle,
    MemoryProposalStatus,
    MemoryScope,
    MemorySubjectType,
    MemoryType,
    ProgramAgentV2MemoryEvidenceMismatchError,
    ProgramAgentV2MemoryValidationError,
    fingerprint_memory_bundle,
    fingerprint_memory_proposal,
    observation_to_reference,
)
from app.services.program_agent_v2_weekly_results_contracts import (
    CompiledWeeklyResults,
    ExerciseExecutionStatus,
    ExerciseSentiment,
    RequestedExerciseAction,
)

_COMPLETED = frozenset({ProgramWeekLifecycleStatus.COMPLETED})
_IGNORED = frozenset(
    {
        ProgramWeekLifecycleStatus.PENDING_APPROVAL,
        ProgramWeekLifecycleStatus.REJECTED,
        ProgramWeekLifecycleStatus.SUPERSEDED,
    }
)

_COACHING_STYLE_TYPES = frozenset(
    {
        MemoryType.REQUIRES_EXTRA_EXPLANATION,
        MemoryType.PREFERS_MINIMAL_CHANGES,
        MemoryType.PREFERS_EXERCISE_VARIETY,
    }
)

_OPPOSING_PAIRS: frozenset[tuple[MemoryType, MemoryType]] = frozenset(
    {
        (MemoryType.EXERCISE_LIKED, MemoryType.EXERCISE_DISLIKED),
        (MemoryType.EXERCISE_KEEP_PREFERENCE, MemoryType.EXERCISE_REPLACE_PREFERENCE),
        (MemoryType.PREFERRED_TRAINING_DAYS, MemoryType.LOW_SCHEDULE_FIT_PATTERN),
        (MemoryType.OPTIONAL_VOLUME_TOLERANCE, MemoryType.OPTIONAL_VOLUME_INTOLERANCE),
    }
)

_COMPATIBLE_PAIRS: frozenset[tuple[MemoryType, MemoryType]] = frozenset(
    {
        (MemoryType.EXERCISE_LIKED, MemoryType.EXERCISE_KEEP_PREFERENCE),
        (MemoryType.EXERCISE_LIKED, MemoryType.SUCCESSFUL_SUBSTITUTION_PREFERENCE),
        (MemoryType.EXERCISE_KEEP_PREFERENCE, MemoryType.SUCCESSFUL_SUBSTITUTION_PREFERENCE),
    }
)


def _deep_freeze_mapping(value: dict[str, Any]) -> dict[str, Any]:
    return json.loads(json.dumps(value, sort_keys=True, separators=(",", ":")))


def _new_proposal_id(
    *,
    client_id: str,
    memory_type: MemoryType,
    subject_key: str,
    evidence_keys: tuple[str, ...],
) -> str:
    seed = "|".join([client_id, memory_type.value, subject_key, *sorted(evidence_keys)])
    digest = hashlib.sha256(seed.encode("utf-8")).hexdigest()[:24]
    return f"proposal-{digest}"


def _week_map(
    lifecycle: ProgramLifecycleRecord,
    completed_weeks: tuple[ProgramWeekArtifactRecord, ...],
) -> dict[int, ProgramWeekArtifactRecord]:
    by_id = {w.week_revision_id: w for w in completed_weeks}
    out: dict[int, ProgramWeekArtifactRecord] = {}
    seen: set[int] = set()
    for summary in lifecycle.weeks:
        if summary.lifecycle_status not in _COMPLETED:
            continue
        art = by_id.get(summary.week_revision_id)
        if art is None:
            continue
        if art.week_number in seen:
            raise ProgramAgentV2MemoryValidationError(f"duplicate completed week {art.week_number}")
        seen.add(art.week_number)
        out[art.week_number] = art
    return out


def _require_completed_at(artifact: ProgramWeekArtifactRecord) -> datetime:
    if artifact.completed_at is None:
        raise ProgramAgentV2MemoryValidationError(
            f"completed week {artifact.week_number} missing canonical completed_at"
        )
    return artifact.completed_at


def _schedule_structure(compiled: CompiledWeeklyResults) -> dict[str, Any]:
    weekdays: list[str] = []
    durations: list[int] = []
    for workout in compiled.workout_results:
        if workout.preferred_weekday is not None:
            weekdays.append(workout.preferred_weekday.value)
        if workout.scheduled_minutes is not None:
            durations.append(workout.scheduled_minutes)
    payload: dict[str, Any] = {
        "ordered_weekdays": weekdays,
        "days_per_week": len(weekdays),
    }
    if durations:
        payload["duration_min_minutes"] = min(durations)
        payload["duration_max_minutes"] = max(durations)
    return payload


def _schedule_pattern_key(structure: dict[str, Any]) -> str:
    return json.dumps(
        {
            "ordered_weekdays": structure.get("ordered_weekdays"),
            "days_per_week": structure.get("days_per_week"),
        },
        sort_keys=True,
        separators=(",", ":"),
    )


def _duration_range_key(structure: dict[str, Any]) -> str | None:
    lo = structure.get("duration_min_minutes")
    hi = structure.get("duration_max_minutes")
    if lo is None or hi is None:
        return None
    return f"{lo}-{hi}"


def _dedupe_observations(observations: list[MemoryEvidenceObservation]) -> tuple[MemoryEvidenceObservation, ...]:
    by_fp: dict[str, MemoryEvidenceObservation] = {}
    for obs in observations:
        fp = observation_to_reference(obs).evidence_fingerprint
        by_fp[fp] = obs
    return tuple(sorted(by_fp.values(), key=lambda o: (o.week_number, o.evidence_key)))


def extract_memory_evidence(
    *,
    lifecycle: ProgramLifecycleRecord,
    completed_weeks: tuple[ProgramWeekArtifactRecord, ...],
    compiled_results: tuple[CompiledWeeklyResults, ...],
) -> tuple[MemoryEvidenceObservation, ...]:
    """Pure deterministic evidence extraction from completed weeks only."""
    week_artifacts = _week_map(lifecycle, completed_weeks)
    compiled_by_week = {c.completed_week_number: c for c in compiled_results}

    if len(compiled_by_week) != len(week_artifacts):
        missing = sorted(set(week_artifacts) - set(compiled_by_week))
        if missing:
            raise ProgramAgentV2MemoryValidationError(f"missing compiled results for weeks {missing}")

    for week_number, artifact in week_artifacts.items():
        compiled = compiled_by_week[week_number]
        expected_fp = fingerprint_compiled_weekly_results(compiled)
        # On weekly-adaptation revisions, source_compiled_results_fingerprint is the
        # prior week's compiled fingerprint (generation input), not this week's.
        if (
            artifact.origin == ProgramWeekOrigin.INITIAL_GENERATION
            and artifact.source_compiled_results_fingerprint
            and artifact.source_compiled_results_fingerprint != expected_fp
        ):
            raise ProgramAgentV2MemoryEvidenceMismatchError(
                f"compiled fingerprint mismatch for week {week_number}"
            )

    observations: list[MemoryEvidenceObservation] = []

    for week_number, artifact in sorted(week_artifacts.items()):
        compiled = compiled_by_week[week_number]
        occurred = _require_completed_at(artifact)
        fp = fingerprint_compiled_weekly_results(compiled)
        schedule = _schedule_structure(compiled)

        for ex_id in compiled.client_feedback.liked_exercise_ids:
            observations.append(
                MemoryEvidenceObservation(
                    evidence_type=MemoryEvidenceType.EXPLICIT_EXERCISE_FEEDBACK,
                    program_id=lifecycle.program_id,
                    week_revision_id=artifact.week_revision_id,
                    week_number=week_number,
                    compiled_results_fingerprint=fp,
                    exercise_id=ex_id,
                    evidence_key=f"liked:{ex_id}:w{week_number}",
                    evidence_json=_deep_freeze_mapping(
                        {"sentiment": ExerciseSentiment.LIKED.value, "exercise_id": ex_id}
                    ),
                    occurred_at=occurred,
                )
            )
        for ex_id in compiled.client_feedback.disliked_exercise_ids:
            observations.append(
                MemoryEvidenceObservation(
                    evidence_type=MemoryEvidenceType.EXPLICIT_EXERCISE_FEEDBACK,
                    program_id=lifecycle.program_id,
                    week_revision_id=artifact.week_revision_id,
                    week_number=week_number,
                    compiled_results_fingerprint=fp,
                    exercise_id=ex_id,
                    evidence_key=f"disliked:{ex_id}:w{week_number}",
                    evidence_json=_deep_freeze_mapping(
                        {"sentiment": ExerciseSentiment.DISLIKED.value, "exercise_id": ex_id}
                    ),
                    occurred_at=occurred,
                )
            )
        for ex_id in compiled.client_feedback.keep_requested_exercise_ids:
            observations.append(
                MemoryEvidenceObservation(
                    evidence_type=MemoryEvidenceType.EXPLICIT_EXERCISE_FEEDBACK,
                    program_id=lifecycle.program_id,
                    week_revision_id=artifact.week_revision_id,
                    week_number=week_number,
                    compiled_results_fingerprint=fp,
                    exercise_id=ex_id,
                    evidence_key=f"keep:{ex_id}:w{week_number}",
                    evidence_json=_deep_freeze_mapping(
                        {"requested_action": RequestedExerciseAction.KEEP.value, "exercise_id": ex_id}
                    ),
                    occurred_at=occurred,
                )
            )
        for ex_id in compiled.client_feedback.replacement_requested_exercise_ids:
            observations.append(
                MemoryEvidenceObservation(
                    evidence_type=MemoryEvidenceType.REPLACEMENT_REQUEST,
                    program_id=lifecycle.program_id,
                    week_revision_id=artifact.week_revision_id,
                    week_number=week_number,
                    compiled_results_fingerprint=fp,
                    exercise_id=ex_id,
                    evidence_key=f"replace:{ex_id}:w{week_number}",
                    evidence_json=_deep_freeze_mapping(
                        {"requested_action": RequestedExerciseAction.REPLACE.value, "exercise_id": ex_id}
                    ),
                    occurred_at=occurred,
                )
            )

        seen_keys = {obs.evidence_key for obs in observations}
        for record in compiled.client_feedback.feedback_records:
            if record.sentiment == ExerciseSentiment.LIKED:
                key = f"liked:{record.exercise_id}:w{week_number}"
                et = MemoryEvidenceType.EXPLICIT_EXERCISE_FEEDBACK
            elif record.sentiment == ExerciseSentiment.DISLIKED:
                key = f"disliked:{record.exercise_id}:w{week_number}"
                et = MemoryEvidenceType.EXPLICIT_EXERCISE_FEEDBACK
            elif record.requested_action == RequestedExerciseAction.KEEP:
                key = f"keep:{record.exercise_id}:w{week_number}"
                et = MemoryEvidenceType.EXPLICIT_EXERCISE_FEEDBACK
            elif record.requested_action == RequestedExerciseAction.REPLACE:
                key = f"replace:{record.exercise_id}:w{week_number}"
                et = MemoryEvidenceType.REPLACEMENT_REQUEST
            else:
                continue
            if key in seen_keys:
                continue
            seen_keys.add(key)
            observations.append(
                MemoryEvidenceObservation(
                    evidence_type=et,
                    program_id=lifecycle.program_id,
                    week_revision_id=artifact.week_revision_id,
                    week_number=week_number,
                    compiled_results_fingerprint=fp,
                    exercise_id=record.exercise_id,
                    evidence_key=key,
                    evidence_json=_deep_freeze_mapping(record.model_dump(mode="json")),
                    occurred_at=occurred,
                )
            )

        for workout in compiled.workout_results:
            for slot in workout.exercise_results:
                if slot.substituted and slot.performed_exercise_id:
                    try:
                        get_v2_exercise(slot.performed_exercise_id)
                    except KeyError:
                        continue
                    if slot.pain_reported:
                        continue
                    if slot.execution_status not in {
                        ExerciseExecutionStatus.COMPLETED,
                        ExerciseExecutionStatus.SUBSTITUTED,
                    }:
                        continue
                    group_key = f"{slot.role_id.value}:{slot.performed_exercise_id}:{slot.prescribed_exercise_id}"
                    observations.append(
                        MemoryEvidenceObservation(
                            evidence_type=MemoryEvidenceType.SUCCESSFUL_SUBSTITUTION,
                            program_id=lifecycle.program_id,
                            week_revision_id=artifact.week_revision_id,
                            week_number=week_number,
                            compiled_results_fingerprint=fp,
                            workout_id=slot.workout_id,
                            slot_id=slot.slot_id,
                            exercise_id=slot.performed_exercise_id,
                            evidence_key=f"substitution:{group_key}:w{week_number}",
                            evidence_json=_deep_freeze_mapping(
                                {
                                    "prescribed_exercise_id": slot.prescribed_exercise_id,
                                    "performed_exercise_id": slot.performed_exercise_id,
                                    "role_id": slot.role_id.value,
                                    "group_key": group_key,
                                }
                            ),
                            occurred_at=occurred,
                        )
                    )
                if slot.pain_reported and slot.pain_triggers:
                    for trigger in slot.pain_triggers:
                        ex = slot.performed_exercise_id or slot.prescribed_exercise_id
                        try:
                            family = get_v2_exercise(ex).movement_family.value
                        except KeyError:
                            family = None
                        observations.append(
                            MemoryEvidenceObservation(
                                evidence_type=MemoryEvidenceType.STRUCTURED_PAIN_REPORT,
                                program_id=lifecycle.program_id,
                                week_revision_id=artifact.week_revision_id,
                                week_number=week_number,
                                compiled_results_fingerprint=fp,
                                workout_id=slot.workout_id,
                                slot_id=slot.slot_id,
                                exercise_id=ex,
                                movement_family=family,
                                pain_trigger=trigger,
                                evidence_key=f"pain_trigger:{ex}:{trigger}:w{week_number}",
                                evidence_json=_deep_freeze_mapping(
                                    {
                                        "exercise_id": ex,
                                        "pain_trigger": trigger,
                                        "pain_regions": list(slot.pain_regions),
                                        "movement_family": family,
                                    }
                                ),
                                occurred_at=occurred,
                            )
                        )
                if slot.pain_reported and slot.pain_regions and not slot.pain_triggers:
                    for region in slot.pain_regions:
                        observations.append(
                            MemoryEvidenceObservation(
                                evidence_type=MemoryEvidenceType.STRUCTURED_PAIN_REPORT,
                                program_id=lifecycle.program_id,
                                week_revision_id=artifact.week_revision_id,
                                week_number=week_number,
                                compiled_results_fingerprint=fp,
                                workout_id=slot.workout_id,
                                slot_id=slot.slot_id,
                                pain_region=region,
                                evidence_key=f"pain_region:{region}:w{week_number}",
                                evidence_json=_deep_freeze_mapping({"pain_region": region}),
                                occurred_at=occurred,
                            )
                        )

        schedule_fit = compiled.recovery.schedule_fit
        schedule_json = _deep_freeze_mapping({**schedule, "schedule_fit": schedule_fit})
        observations.append(
            MemoryEvidenceObservation(
                evidence_type=MemoryEvidenceType.STRUCTURED_SCHEDULE_FEEDBACK,
                program_id=lifecycle.program_id,
                week_revision_id=artifact.week_revision_id,
                week_number=week_number,
                compiled_results_fingerprint=fp,
                schedule_fit=schedule_fit,
                evidence_key=f"schedule:{_schedule_pattern_key(schedule)}:w{week_number}",
                evidence_json=schedule_json,
                occurred_at=occurred,
            )
        )

        duration_key = _duration_range_key(schedule)
        if duration_key is not None:
            observations.append(
                MemoryEvidenceObservation(
                    evidence_type=MemoryEvidenceType.STRUCTURED_SCHEDULE_FEEDBACK,
                    program_id=lifecycle.program_id,
                    week_revision_id=artifact.week_revision_id,
                    week_number=week_number,
                    compiled_results_fingerprint=fp,
                    evidence_key=f"duration:{duration_key}:w{week_number}",
                    evidence_json=_deep_freeze_mapping(
                        {
                            "duration_min_minutes": schedule.get("duration_min_minutes"),
                            "duration_max_minutes": schedule.get("duration_max_minutes"),
                        }
                    ),
                    occurred_at=occurred,
                )
            )

        if compiled.source_split_id is not None:
            observations.append(
                MemoryEvidenceObservation(
                    evidence_type=MemoryEvidenceType.APPROVED_WEEK_ADAPTATION,
                    program_id=lifecycle.program_id,
                    week_revision_id=artifact.week_revision_id,
                    week_number=week_number,
                    compiled_results_fingerprint=fp,
                    evidence_key=f"split:{compiled.source_split_id.value}:w{week_number}",
                    evidence_json=_deep_freeze_mapping({"split_id": compiled.source_split_id.value}),
                    occurred_at=occurred,
                )
            )

        adherence_pct = compiled.adherence.workout_completion_percent
        if compiled.adherence.planned_workout_count:
            observations.append(
                MemoryEvidenceObservation(
                    evidence_type=MemoryEvidenceType.COMPLETED_WEEK_ADHERENCE,
                    program_id=lifecycle.program_id,
                    week_revision_id=artifact.week_revision_id,
                    week_number=week_number,
                    compiled_results_fingerprint=fp,
                    evidence_key=f"adherence:{adherence_pct}:w{week_number}",
                    evidence_json=_deep_freeze_mapping(
                        {
                            "workout_completion_percent": adherence_pct,
                            "planned_workout_count": compiled.adherence.planned_workout_count,
                        }
                    ),
                    occurred_at=occurred,
                )
            )

        for workout in compiled.workout_results:
            for omitted in getattr(workout, "omitted_optional_slot_ids", ()) or ():
                observations.append(
                    MemoryEvidenceObservation(
                        evidence_type=MemoryEvidenceType.APPROVED_WEEK_ADAPTATION,
                        program_id=lifecycle.program_id,
                        week_revision_id=artifact.week_revision_id,
                        week_number=week_number,
                        compiled_results_fingerprint=fp,
                        slot_id=omitted,
                        evidence_key=f"optional_removed:{omitted}:w{week_number}",
                        evidence_json=_deep_freeze_mapping({"optional_slot_removed": omitted}),
                        occurred_at=occurred,
                    )
                )

        for region in compiled.recovery.pain_regions:
            observations.append(
                MemoryEvidenceObservation(
                    evidence_type=MemoryEvidenceType.STRUCTURED_PAIN_REPORT,
                    program_id=lifecycle.program_id,
                    week_revision_id=artifact.week_revision_id,
                    week_number=week_number,
                    compiled_results_fingerprint=fp,
                    pain_region=region,
                    evidence_key=f"checkin_pain_region:{region}:w{week_number}",
                    evidence_json=_deep_freeze_mapping({"pain_region": region, "source": "check_in"}),
                    occurred_at=occurred,
                )
            )

    return _dedupe_observations(observations)


def _distinct_weeks(observations: tuple[MemoryEvidenceObservation, ...]) -> set[int]:
    return {o.week_number for o in observations}


def _coach_confirmed(
    observations: tuple[MemoryEvidenceObservation, ...],
    *,
    predicate: Any,
) -> bool:
    return any(o.coach_confirmed and predicate(o) for o in observations)


def _default_scope(memory_type: MemoryType) -> MemoryScope:
    if memory_type in _COACHING_STYLE_TYPES:
        return MemoryScope.CLIENT_COACH_RELATIONSHIP
    return MemoryScope.CLIENT


def _build_proposal(
    *,
    client_id: str,
    coach_id: str | None,
    coaching_relationship_id: str | None,
    memory_type: MemoryType,
    subject_type: MemorySubjectType,
    subject_key: str,
    polarity: MemoryPolarity,
    confidence: MemoryConfidence,
    canonical_value: dict[str, Any],
    summary: str,
    evidence: tuple[MemoryEvidenceObservation, ...],
    proposed_at: datetime,
    needs_review: bool = False,
    conflict_kinds: tuple[MemoryConflictKind, ...] = (),
) -> MemoryProposal:
    refs = tuple(observation_to_reference(o) for o in evidence)
    proposal_id = _new_proposal_id(
        client_id=client_id,
        memory_type=memory_type,
        subject_key=subject_key,
        evidence_keys=tuple(o.evidence_key for o in evidence),
    )
    proposal = MemoryProposal(
        proposal_id=proposal_id,
        client_id=client_id,
        coach_id=coach_id,
        coaching_relationship_id=coaching_relationship_id,
        memory_type=memory_type,
        scope=_default_scope(memory_type),
        subject_type=subject_type,
        subject_key=subject_key,
        polarity=polarity,
        confidence=confidence,
        canonical_value=_deep_freeze_mapping(canonical_value),
        summary=summary,
        evidence=refs,
        proposal_fingerprint="0" * 64,
        proposed_at=proposed_at,
        needs_review=needs_review,
        conflict_kinds=conflict_kinds,
    )
    return proposal.model_copy(update={"proposal_fingerprint": fingerprint_memory_proposal(proposal)})


def _merge_evidence(*groups: tuple[MemoryEvidenceObservation, ...]) -> tuple[MemoryEvidenceObservation, ...]:
    merged: list[MemoryEvidenceObservation] = []
    for group in groups:
        merged.extend(group)
    return _dedupe_observations(merged)


def propose_memory_updates(
    *,
    client_id: str,
    coach_id: str | None = None,
    coaching_relationship_id: str | None = None,
    through_week_number: int,
    source_week_revision_ids: tuple[str, ...],
    existing_memories: tuple[MemoryItem, ...],
    evidence: tuple[MemoryEvidenceObservation, ...],
) -> MemoryProposalBundle:
    if not evidence:
        proposed_at = datetime.fromisoformat("1970-01-01T00:00:00+00:00")
    else:
        proposed_at = max(o.occurred_at for o in evidence)

    proposals: list[MemoryProposal] = []
    no_change: list[str] = []

    active_keys = {
        (m.memory_type, m.scope, m.subject_type, m.subject_key)
        for m in existing_memories
        if m.is_current and m.status in {MemoryProposalStatus.PROPOSED, MemoryProposalStatus.APPROVED}
    }

    def _skip_if_exists(key: tuple[Any, ...]) -> bool:
        return key in active_keys

    by_exercise_liked: dict[str, list[MemoryEvidenceObservation]] = defaultdict(list)
    by_exercise_disliked: dict[str, list[MemoryEvidenceObservation]] = defaultdict(list)
    by_exercise_keep: dict[str, list[MemoryEvidenceObservation]] = defaultdict(list)
    by_exercise_replace: dict[str, list[MemoryEvidenceObservation]] = defaultdict(list)
    by_pain_trigger: dict[str, list[MemoryEvidenceObservation]] = defaultdict(list)
    by_pain_region: dict[str, list[MemoryEvidenceObservation]] = defaultdict(list)
    by_substitution_group: dict[str, list[MemoryEvidenceObservation]] = defaultdict(list)
    by_schedule_pattern: dict[str, list[MemoryEvidenceObservation]] = defaultdict(list)
    by_low_schedule: dict[str, list[MemoryEvidenceObservation]] = defaultdict(list)
    by_duration: dict[str, list[MemoryEvidenceObservation]] = defaultdict(list)
    by_split: dict[str, list[MemoryEvidenceObservation]] = defaultdict(list)
    by_adherence: list[MemoryEvidenceObservation] = []
    by_optional_removal: list[MemoryEvidenceObservation] = []
    by_movement_family: dict[str, list[MemoryEvidenceObservation]] = defaultdict(list)
    coach_instructions: list[MemoryEvidenceObservation] = []

    for obs in evidence:
        if obs.evidence_type == MemoryEvidenceType.COACH_EXPLICIT_INSTRUCTION:
            coach_instructions.append(obs)
        if obs.evidence_key.startswith("liked:"):
            by_exercise_liked[obs.exercise_id or ""].append(obs)
        elif obs.evidence_key.startswith("disliked:"):
            by_exercise_disliked[obs.exercise_id or ""].append(obs)
        elif obs.evidence_key.startswith("keep:"):
            by_exercise_keep[obs.exercise_id or ""].append(obs)
        elif obs.evidence_key.startswith("replace:"):
            by_exercise_replace[obs.exercise_id or ""].append(obs)
        elif obs.evidence_key.startswith("pain_trigger:"):
            by_pain_trigger[f"{obs.exercise_id}:{obs.pain_trigger}"].append(obs)
            if obs.movement_family:
                by_movement_family[obs.movement_family].append(obs)
        elif obs.evidence_key.startswith("pain_region:") or obs.evidence_key.startswith("checkin_pain_region:"):
            by_pain_region[obs.pain_region or ""].append(obs)
        elif obs.evidence_key.startswith("substitution:"):
            group = obs.evidence_json.get("group_key") or obs.evidence_key
            by_substitution_group[str(group)].append(obs)
        elif obs.evidence_key.startswith("schedule:"):
            pattern = _schedule_pattern_key(obs.evidence_json)
            by_schedule_pattern[pattern].append(obs)
            if obs.schedule_fit is not None and obs.schedule_fit <= 2:
                by_low_schedule[pattern].append(obs)
        elif obs.evidence_key.startswith("duration:"):
            by_duration[obs.evidence_key.split(":", 1)[1].split(":w")[0]].append(obs)
        elif obs.evidence_key.startswith("split:"):
            split_id = obs.evidence_json.get("split_id", "")
            by_split[str(split_id)].append(obs)
        elif obs.evidence_key.startswith("adherence:"):
            by_adherence.append(obs)
        elif obs.evidence_key.startswith("optional_removed:"):
            by_optional_removal.append(obs)

    for ex_id, obs_list in sorted(by_exercise_liked.items()):
        if not ex_id:
            continue
        weeks = _distinct_weeks(tuple(obs_list))
        coach_ok = _coach_confirmed(tuple(obs_list), predicate=lambda o: True)
        if len(weeks) < 2 and not coach_ok:
            continue
        key = (MemoryType.EXERCISE_LIKED, MemoryScope.CLIENT, MemorySubjectType.EXERCISE, ex_id)
        if _skip_if_exists(key):
            continue
        conf = MemoryConfidence.HIGH if len(weeks) >= 3 or coach_ok else MemoryConfidence.MEDIUM
        proposals.append(
            _build_proposal(
                client_id=client_id,
                coach_id=coach_id,
                coaching_relationship_id=coaching_relationship_id,
                memory_type=MemoryType.EXERCISE_LIKED,
                subject_type=MemorySubjectType.EXERCISE,
                subject_key=ex_id,
                polarity=MemoryPolarity.POSITIVE,
                confidence=conf,
                canonical_value={"exercise_id": ex_id},
                summary=f"Client liked {ex_id} across {len(weeks)} completed week(s)",
                evidence=tuple(sorted(obs_list, key=lambda o: o.evidence_key)),
                proposed_at=proposed_at,
            )
        )

    for ex_id, obs_list in sorted(by_exercise_disliked.items()):
        if not ex_id:
            continue
        weeks = _distinct_weeks(tuple(obs_list))
        coach_ok = _coach_confirmed(tuple(obs_list), predicate=lambda o: True)
        if len(weeks) < 2 and not coach_ok:
            continue
        key = (MemoryType.EXERCISE_DISLIKED, MemoryScope.CLIENT, MemorySubjectType.EXERCISE, ex_id)
        if _skip_if_exists(key):
            continue
        conf = MemoryConfidence.HIGH if coach_ok else MemoryConfidence.MEDIUM
        proposals.append(
            _build_proposal(
                client_id=client_id,
                coach_id=coach_id,
                coaching_relationship_id=coaching_relationship_id,
                memory_type=MemoryType.EXERCISE_DISLIKED,
                subject_type=MemorySubjectType.EXERCISE,
                subject_key=ex_id,
                polarity=MemoryPolarity.NEGATIVE,
                confidence=conf,
                canonical_value={"exercise_id": ex_id},
                summary=f"Client disliked {ex_id} across {len(weeks)} completed week(s)",
                evidence=tuple(sorted(obs_list, key=lambda o: o.evidence_key)),
                proposed_at=proposed_at,
            )
        )

    for ex_id, obs_list in sorted(by_exercise_keep.items()):
        if not ex_id:
            continue
        weeks = _distinct_weeks(tuple(obs_list))
        coach_ok = _coach_confirmed(tuple(obs_list), predicate=lambda o: True)
        if len(weeks) < 2 and not coach_ok:
            continue
        key = (MemoryType.EXERCISE_KEEP_PREFERENCE, MemoryScope.CLIENT, MemorySubjectType.EXERCISE, ex_id)
        if _skip_if_exists(key):
            continue
        proposals.append(
            _build_proposal(
                client_id=client_id,
                coach_id=coach_id,
                coaching_relationship_id=coaching_relationship_id,
                memory_type=MemoryType.EXERCISE_KEEP_PREFERENCE,
                subject_type=MemorySubjectType.EXERCISE,
                subject_key=ex_id,
                polarity=MemoryPolarity.POSITIVE,
                confidence=MemoryConfidence.HIGH if coach_ok else MemoryConfidence.MEDIUM,
                canonical_value={"exercise_id": ex_id},
                summary=f"Client requested keeping {ex_id}",
                evidence=tuple(sorted(obs_list, key=lambda o: o.evidence_key)),
                proposed_at=proposed_at,
            )
        )

    for ex_id, obs_list in sorted(by_exercise_replace.items()):
        if not ex_id:
            continue
        weeks = _distinct_weeks(tuple(obs_list))
        coach_ok = _coach_confirmed(tuple(obs_list), predicate=lambda o: True)
        if len(weeks) < 2 and not coach_ok:
            continue
        key = (MemoryType.EXERCISE_REPLACE_PREFERENCE, MemoryScope.CLIENT, MemorySubjectType.EXERCISE, ex_id)
        if _skip_if_exists(key):
            continue
        proposals.append(
            _build_proposal(
                client_id=client_id,
                coach_id=coach_id,
                coaching_relationship_id=coaching_relationship_id,
                memory_type=MemoryType.EXERCISE_REPLACE_PREFERENCE,
                subject_type=MemorySubjectType.EXERCISE,
                subject_key=ex_id,
                polarity=MemoryPolarity.NEGATIVE,
                confidence=MemoryConfidence.HIGH if coach_ok else MemoryConfidence.MEDIUM,
                canonical_value={"exercise_id": ex_id},
                summary=f"Client requested replacing {ex_id}",
                evidence=tuple(sorted(obs_list, key=lambda o: o.evidence_key)),
                proposed_at=proposed_at,
            )
        )

    for trigger_key, obs_list in sorted(by_pain_trigger.items()):
        weeks = _distinct_weeks(tuple(obs_list))
        coach_ok = _coach_confirmed(tuple(obs_list), predicate=lambda o: True)
        if len(weeks) < 2 and not coach_ok:
            continue
        ex_id, trigger = trigger_key.split(":", 1)
        key = (MemoryType.EXERCISE_PAIN_TRIGGER, MemoryScope.CLIENT, MemorySubjectType.EXERCISE, f"{ex_id}:{trigger}")
        if _skip_if_exists(key):
            continue
        proposals.append(
            _build_proposal(
                client_id=client_id,
                coach_id=coach_id,
                coaching_relationship_id=coaching_relationship_id,
                memory_type=MemoryType.EXERCISE_PAIN_TRIGGER,
                subject_type=MemorySubjectType.EXERCISE,
                subject_key=f"{ex_id}:{trigger}",
                polarity=MemoryPolarity.CAUTION,
                confidence=MemoryConfidence.HIGH if coach_ok else MemoryConfidence.MEDIUM,
                canonical_value={"exercise_id": ex_id, "pain_trigger": trigger},
                summary=f"Structured pain trigger {trigger} for {ex_id}",
                evidence=tuple(sorted(obs_list, key=lambda o: o.evidence_key)),
                proposed_at=proposed_at,
            )
        )

    for family, obs_list in sorted(by_movement_family.items()):
        exercises = {o.exercise_id for o in obs_list if o.exercise_id}
        weeks = _distinct_weeks(tuple(obs_list))
        coach_ok = _coach_confirmed(tuple(obs_list), predicate=lambda o: True)
        if len(exercises) < 2 or len(weeks) < 2 or not coach_ok:
            continue
        key = (
            MemoryType.MOVEMENT_FAMILY_PAIN_TRIGGER,
            MemoryScope.CLIENT,
            MemorySubjectType.MOVEMENT_FAMILY,
            family,
        )
        if _skip_if_exists(key):
            continue
        proposals.append(
            _build_proposal(
                client_id=client_id,
                coach_id=coach_id,
                coaching_relationship_id=coaching_relationship_id,
                memory_type=MemoryType.MOVEMENT_FAMILY_PAIN_TRIGGER,
                subject_type=MemorySubjectType.MOVEMENT_FAMILY,
                subject_key=family,
                polarity=MemoryPolarity.CAUTION,
                confidence=MemoryConfidence.HIGH,
                canonical_value={"movement_family": family},
                summary=f"Coach-confirmed movement family pain trigger for {family}",
                evidence=tuple(sorted(obs_list, key=lambda o: o.evidence_key)),
                proposed_at=proposed_at,
            )
        )

    for region, obs_list in sorted(by_pain_region.items()):
        if not region:
            continue
        weeks = _distinct_weeks(tuple(obs_list))
        if len(weeks) < 2:
            continue
        key = (MemoryType.PAIN_REGION_CAUTION, MemoryScope.CLIENT, MemorySubjectType.PAIN_REGION, region)
        if _skip_if_exists(key):
            continue
        proposals.append(
            _build_proposal(
                client_id=client_id,
                coach_id=coach_id,
                coaching_relationship_id=coaching_relationship_id,
                memory_type=MemoryType.PAIN_REGION_CAUTION,
                subject_type=MemorySubjectType.PAIN_REGION,
                subject_key=region,
                polarity=MemoryPolarity.CAUTION,
                confidence=MemoryConfidence.MEDIUM,
                canonical_value={"pain_region": region},
                summary=f"Repeated pain region caution for {region}",
                evidence=tuple(sorted(obs_list, key=lambda o: o.evidence_key)),
                proposed_at=proposed_at,
            )
        )

    for pattern, obs_list in sorted(by_low_schedule.items()):
        weeks = _distinct_weeks(tuple(obs_list))
        if len(weeks) < 2:
            continue
        key = (
            MemoryType.LOW_SCHEDULE_FIT_PATTERN,
            MemoryScope.CLIENT,
            MemorySubjectType.SCHEDULE,
            pattern,
        )
        if _skip_if_exists(key):
            continue
        proposals.append(
            _build_proposal(
                client_id=client_id,
                coach_id=coach_id,
                coaching_relationship_id=coaching_relationship_id,
                memory_type=MemoryType.LOW_SCHEDULE_FIT_PATTERN,
                subject_type=MemorySubjectType.SCHEDULE,
                subject_key=pattern,
                polarity=MemoryPolarity.CAUTION,
                confidence=MemoryConfidence.MEDIUM,
                canonical_value={"schedule_pattern": json.loads(pattern)},
                summary="Repeated low schedule-fit with same schedule structure",
                evidence=tuple(sorted(obs_list, key=lambda o: o.evidence_key)),
                proposed_at=proposed_at,
            )
        )

    for pattern, obs_list in sorted(by_schedule_pattern.items()):
        weeks = _distinct_weeks(tuple(obs_list))
        positive = [o for o in obs_list if o.schedule_fit is not None and o.schedule_fit >= 4]
        if len(_distinct_weeks(tuple(positive))) < 2:
            continue
        key = (
            MemoryType.PREFERRED_TRAINING_DAYS,
            MemoryScope.CLIENT,
            MemorySubjectType.SCHEDULE,
            pattern,
        )
        if _skip_if_exists(key):
            continue
        proposals.append(
            _build_proposal(
                client_id=client_id,
                coach_id=coach_id,
                coaching_relationship_id=coaching_relationship_id,
                memory_type=MemoryType.PREFERRED_TRAINING_DAYS,
                subject_type=MemorySubjectType.SCHEDULE,
                subject_key=pattern,
                polarity=MemoryPolarity.POSITIVE,
                confidence=MemoryConfidence.MEDIUM,
                canonical_value={"schedule_pattern": json.loads(pattern)},
                summary="Confirmed preferred training-day pattern across completed weeks",
                evidence=tuple(sorted(positive, key=lambda o: o.evidence_key)),
                proposed_at=proposed_at,
            )
        )

    for duration_key, obs_list in sorted(by_duration.items()):
        weeks = _distinct_weeks(tuple(obs_list))
        if len(weeks) < 2:
            continue
        key = (
            MemoryType.SESSION_DURATION_PREFERENCE,
            MemoryScope.CLIENT,
            MemorySubjectType.SCHEDULE,
            duration_key,
        )
        if _skip_if_exists(key):
            continue
        lo, hi = duration_key.split("-", 1)
        proposals.append(
            _build_proposal(
                client_id=client_id,
                coach_id=coach_id,
                coaching_relationship_id=coaching_relationship_id,
                memory_type=MemoryType.SESSION_DURATION_PREFERENCE,
                subject_type=MemorySubjectType.SCHEDULE,
                subject_key=duration_key,
                polarity=MemoryPolarity.NEUTRAL,
                confidence=MemoryConfidence.MEDIUM,
                canonical_value={"duration_min_minutes": int(lo), "duration_max_minutes": int(hi)},
                summary=f"Repeated session duration preference {duration_key} minutes",
                evidence=tuple(sorted(obs_list, key=lambda o: o.evidence_key)),
                proposed_at=proposed_at,
            )
        )

    tol_weeks = {o.week_number for o in by_adherence if o.evidence_json.get("workout_completion_percent", 0) >= 80}
    if len(tol_weeks) >= 3:
        key = (MemoryType.OPTIONAL_VOLUME_TOLERANCE, MemoryScope.CLIENT, MemorySubjectType.VOLUME, "optional_volume")
        if not _skip_if_exists(key):
            proposals.append(
                _build_proposal(
                    client_id=client_id,
                    coach_id=coach_id,
                    coaching_relationship_id=coaching_relationship_id,
                    memory_type=MemoryType.OPTIONAL_VOLUME_TOLERANCE,
                    subject_type=MemorySubjectType.VOLUME,
                    subject_key="optional_volume",
                    polarity=MemoryPolarity.POSITIVE,
                    confidence=MemoryConfidence.MEDIUM,
                    canonical_value={"pattern": "optional_volume_tolerance"},
                    summary="Optional volume tolerance across 3 weeks with >=80% adherence",
                    evidence=tuple(sorted(by_adherence, key=lambda o: o.evidence_key)),
                    proposed_at=proposed_at,
                )
            )

    removal_weeks = _distinct_weeks(tuple(by_optional_removal))
    if len(removal_weeks) >= 2:
        key = (
            MemoryType.OPTIONAL_VOLUME_INTOLERANCE,
            MemoryScope.CLIENT,
            MemorySubjectType.VOLUME,
            "optional_volume",
        )
        if not _skip_if_exists(key):
            proposals.append(
                _build_proposal(
                    client_id=client_id,
                    coach_id=coach_id,
                    coaching_relationship_id=coaching_relationship_id,
                    memory_type=MemoryType.OPTIONAL_VOLUME_INTOLERANCE,
                    subject_type=MemorySubjectType.VOLUME,
                    subject_key="optional_volume",
                    polarity=MemoryPolarity.NEGATIVE,
                    confidence=MemoryConfidence.MEDIUM,
                    canonical_value={"pattern": "optional_volume_intolerance"},
                    summary="Optional volume intolerance from repeated approved removals",
                    evidence=tuple(sorted(by_optional_removal, key=lambda o: o.evidence_key)),
                    proposed_at=proposed_at,
                )
            )

    for split_id, obs_list in sorted(by_split.items()):
        weeks = _distinct_weeks(tuple(obs_list))
        if len(weeks) < 2 or not split_id:
            continue
        key = (MemoryType.SPLIT_PREFERENCE_CONFIRMED, MemoryScope.CLIENT, MemorySubjectType.SPLIT, split_id)
        if _skip_if_exists(key):
            continue
        proposals.append(
            _build_proposal(
                client_id=client_id,
                coach_id=coach_id,
                coaching_relationship_id=coaching_relationship_id,
                memory_type=MemoryType.SPLIT_PREFERENCE_CONFIRMED,
                subject_type=MemorySubjectType.SPLIT,
                subject_key=split_id,
                polarity=MemoryPolarity.POSITIVE,
                confidence=MemoryConfidence.MEDIUM,
                canonical_value={"split_id": split_id},
                summary=f"Confirmed split preference {split_id}",
                evidence=tuple(sorted(obs_list, key=lambda o: o.evidence_key)),
                proposed_at=proposed_at,
            )
        )

    for group_key, obs_list in sorted(by_substitution_group.items()):
        weeks = _distinct_weeks(tuple(obs_list))
        if len(weeks) < 2:
            continue
        performed = obs_list[0].exercise_id
        if not performed:
            continue
        like_signals = by_exercise_liked.get(performed, []) + by_exercise_keep.get(performed, [])
        if not like_signals:
            continue
        try:
            ex_def = get_v2_exercise(performed)
            role = obs_list[0].evidence_json.get("role_id")
            if role and role not in {r.value for r in ex_def.compatible_roles}:
                continue
        except KeyError:
            continue
        key = (
            MemoryType.SUCCESSFUL_SUBSTITUTION_PREFERENCE,
            MemoryScope.CLIENT,
            MemorySubjectType.EXERCISE,
            performed,
        )
        if _skip_if_exists(key):
            continue
        merged = _merge_evidence(tuple(obs_list), tuple(like_signals))
        proposals.append(
            _build_proposal(
                client_id=client_id,
                coach_id=coach_id,
                coaching_relationship_id=coaching_relationship_id,
                memory_type=MemoryType.SUCCESSFUL_SUBSTITUTION_PREFERENCE,
                subject_type=MemorySubjectType.EXERCISE,
                subject_key=performed,
                polarity=MemoryPolarity.POSITIVE,
                confidence=MemoryConfidence.MEDIUM,
                canonical_value={"exercise_id": performed, "substitution_group": group_key},
                summary=f"Successful substitution preference for {performed}",
                evidence=merged,
                proposed_at=proposed_at,
            )
        )

    for obs in coach_instructions:
        style = obs.evidence_json.get("coaching_style")
        if style == "requires_extra_explanation":
            mtype = MemoryType.REQUIRES_EXTRA_EXPLANATION
        elif style == "prefers_minimal_changes":
            mtype = MemoryType.PREFERS_MINIMAL_CHANGES
        elif style == "prefers_exercise_variety":
            mtype = MemoryType.PREFERS_EXERCISE_VARIETY
        else:
            continue
        key = (mtype, MemoryScope.CLIENT_COACH_RELATIONSHIP, MemorySubjectType.COACHING_STYLE, style)
        if _skip_if_exists(key):
            continue
        proposals.append(
            _build_proposal(
                client_id=client_id,
                coach_id=coach_id,
                coaching_relationship_id=coaching_relationship_id,
                memory_type=mtype,
                subject_type=MemorySubjectType.COACHING_STYLE,
                subject_key=style,
                polarity=MemoryPolarity.NEUTRAL,
                confidence=MemoryConfidence.HIGH,
                canonical_value={"coaching_style": style},
                summary=f"Coach instruction: {style}",
                evidence=(obs,),
                proposed_at=proposed_at,
            )
        )

    proposals.sort(key=lambda p: (p.memory_type.value, p.subject_key, p.proposal_id))
    conflicts = detect_memory_conflicts(tuple(proposals), existing_memories)
    conflict_ids = {pid for c in conflicts for pid in c.proposal_ids}
    marked: list[MemoryProposal] = []
    for p in proposals:
        if p.proposal_id in conflict_ids:
            kinds = tuple(dict.fromkeys(c.kind for c in conflicts if p.proposal_id in c.proposal_ids))
            rep = p.model_copy(update={"needs_review": True, "conflict_kinds": kinds})
            marked.append(
                rep.model_copy(update={"proposal_fingerprint": fingerprint_memory_proposal(rep)})
            )
        else:
            marked.append(p)

    if not marked:
        no_change.append("insufficient_evidence_for_new_proposals")

    bundle = MemoryProposalBundle(
        client_id=client_id,
        through_week_number=through_week_number,
        source_week_revision_ids=source_week_revision_ids,
        proposals=tuple(marked),
        conflicts=conflicts,
        no_change_reasons=tuple(no_change),
        proposal_count=len(marked),
        conflict_count=len(conflicts),
        requires_coach_review=bool(marked) or bool(conflicts),
        bundle_fingerprint="0" * 64,
    )
    return bundle.model_copy(update={"bundle_fingerprint": fingerprint_memory_bundle(bundle)})


def detect_memory_conflicts(
    proposals: tuple[MemoryProposal, ...],
    approved_memories: tuple[MemoryItem, ...],
) -> tuple[MemoryConflict, ...]:
    conflicts: list[MemoryConflict] = []
    approved = [m for m in approved_memories if m.is_current and m.status == MemoryProposalStatus.APPROVED]

    by_exercise: dict[str, list[MemoryProposal]] = defaultdict(list)
    for p in proposals:
        if p.subject_type == MemorySubjectType.EXERCISE:
            ex = p.canonical_value.get("exercise_id") or p.subject_key.split(":")[0]
            by_exercise[ex].append(p)

    for ex_id, group in sorted(by_exercise.items()):
        types = {p.memory_type for p in group}
        if MemoryType.EXERCISE_LIKED in types and MemoryType.EXERCISE_DISLIKED in types:
            conflicts.append(
                MemoryConflict(
                    kind=MemoryConflictKind.LIKED_DISLIKED,
                    subject_type=MemorySubjectType.EXERCISE,
                    subject_key=ex_id,
                    proposal_ids=tuple(
                        p.proposal_id
                        for p in group
                        if p.memory_type in {MemoryType.EXERCISE_LIKED, MemoryType.EXERCISE_DISLIKED}
                    ),
                    message=f"Conflicting liked/disliked signals for {ex_id}",
                )
            )
        if MemoryType.EXERCISE_KEEP_PREFERENCE in types and MemoryType.EXERCISE_REPLACE_PREFERENCE in types:
            conflicts.append(
                MemoryConflict(
                    kind=MemoryConflictKind.KEEP_REPLACE,
                    subject_type=MemorySubjectType.EXERCISE,
                    subject_key=ex_id,
                    proposal_ids=tuple(
                        p.proposal_id
                        for p in group
                        if p.memory_type
                        in {MemoryType.EXERCISE_KEEP_PREFERENCE, MemoryType.EXERCISE_REPLACE_PREFERENCE}
                    ),
                    message=f"Conflicting keep/replace signals for {ex_id}",
                )
            )
        liked = [p for p in group if p.memory_type == MemoryType.EXERCISE_LIKED]
        pain = [p for p in group if p.memory_type == MemoryType.EXERCISE_PAIN_TRIGGER and ex_id in p.subject_key]
        if liked and pain:
            conflicts.append(
                MemoryConflict(
                    kind=MemoryConflictKind.PREFERENCE_PAIN,
                    subject_type=MemorySubjectType.EXERCISE,
                    subject_key=ex_id,
                    proposal_ids=tuple(p.proposal_id for p in liked + pain),
                    message=f"Positive preference conflicts with pain trigger for {ex_id}",
                )
            )

    schedule_types = {MemoryType.PREFERRED_TRAINING_DAYS, MemoryType.LOW_SCHEDULE_FIT_PATTERN}
    schedule_props = [p for p in proposals if p.memory_type in schedule_types]
    if len({p.memory_type for p in schedule_props}) > 1:
        conflicts.append(
            MemoryConflict(
                kind=MemoryConflictKind.SCHEDULE,
                subject_type=MemorySubjectType.SCHEDULE,
                subject_key="schedule",
                proposal_ids=tuple(p.proposal_id for p in schedule_props),
                message="Conflicting schedule preference signals",
            )
        )

    tol = [p for p in proposals if p.memory_type == MemoryType.OPTIONAL_VOLUME_TOLERANCE]
    intol = [p for p in proposals if p.memory_type == MemoryType.OPTIONAL_VOLUME_INTOLERANCE]
    if tol and intol:
        conflicts.append(
            MemoryConflict(
                kind=MemoryConflictKind.VOLUME_TOLERANCE,
                subject_type=MemorySubjectType.VOLUME,
                subject_key="optional_volume",
                proposal_ids=tuple(p.proposal_id for p in tol + intol),
                message="Optional volume tolerance conflicts with intolerance",
            )
        )

    split_ids = {p.subject_key for p in proposals if p.memory_type == MemoryType.SPLIT_PREFERENCE_CONFIRMED}
    if len(split_ids) > 1:
        conflicts.append(
            MemoryConflict(
                kind=MemoryConflictKind.SPLIT,
                subject_type=MemorySubjectType.SPLIT,
                subject_key="split",
                proposal_ids=tuple(
                    p.proposal_id for p in proposals if p.memory_type == MemoryType.SPLIT_PREFERENCE_CONFIRMED
                ),
                message="Conflicting split preference signals",
            )
        )

    for p in proposals:
        for a in approved:
            if p.memory_type == a.memory_type and p.subject_key == a.subject_key:
                continue
            pair = (p.memory_type, a.memory_type)
            rev = (a.memory_type, p.memory_type)
            if pair in _COMPATIBLE_PAIRS or rev in _COMPATIBLE_PAIRS:
                continue
            if pair in _OPPOSING_PAIRS or rev in _OPPOSING_PAIRS:
                conflicts.append(
                    MemoryConflict(
                        kind=MemoryConflictKind.APPROVED_CONTRADICTION,
                        subject_type=p.subject_type,
                        subject_key=p.subject_key,
                        proposal_ids=(p.proposal_id,),
                        approved_memory_ids=(a.memory_id,),
                        message=f"Proposal contradicts approved memory {a.memory_id}",
                    )
                )
            elif (
                p.subject_type == MemorySubjectType.EXERCISE
                and a.subject_type == MemorySubjectType.EXERCISE
                and p.subject_key.split(":")[0] == a.subject_key.split(":")[0]
                and p.memory_type != a.memory_type
            ):
                conflicts.append(
                    MemoryConflict(
                        kind=MemoryConflictKind.APPROVED_CONTRADICTION,
                        subject_type=p.subject_type,
                        subject_key=p.subject_key,
                        proposal_ids=(p.proposal_id,),
                        approved_memory_ids=(a.memory_id,),
                        message=f"Proposal contradicts approved memory {a.memory_id}",
                    )
                )

    return tuple(sorted(conflicts, key=lambda c: (c.kind.value, c.subject_key)))


__all__ = [
    "detect_memory_conflicts",
    "extract_memory_evidence",
    "propose_memory_updates",
]
