"""Program Agent V2 Step 11 — weekly adaptation prompt version and compact input builder."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.services.program_agent_v2_adaptation_contracts import ProgressionPolicyResult
from app.services.program_agent_v2_candidates import RankedExerciseCandidate
from app.services.program_agent_v2_context import ProgramAgentV2Context
from app.services.program_agent_v2_contracts import WeekdaySlug
from app.services.program_agent_v2_quality_contracts import ReviewedInitialWeek
from app.services.program_agent_v2_schedule import InitialWeekSchedule
from app.services.program_agent_v2_split_selection import SplitSelection
from app.services.program_agent_v2_splits import SplitSkeleton
from app.services.program_agent_v2_taxonomy import ProgramRoleId
from app.services.program_agent_v2_weekly_results_contracts import (
    CompiledExerciseResult,
    CompiledWeeklyResults,
)

WEEKLY_ADAPTATION_PROMPT_VERSION = "program_agent_v2_weekly_adaptation_prompt_v1"

WEEKLY_ADAPTATION_SYSTEM_PROMPT = """You are adapting Week 1 of a hypertrophy program into Week 2.

Follow the supplied split, schedule, workout order, and slot order exactly.

For every required slot that was included in Week 1:
- keep or replace the exercise using the supplied slot actions
- never omit a required slot

For optional slots omitted in Week 1:
- return remain_omitted; do not reintroduce them

For optional slots included in Week 1:
- keep, replace, or omit_optional with a clear reason
- omit_optional only when the supplied optional-slot policy allows it

Exercise selection:
- choose selected_exercise_id only from the replacement_candidates list for that slot
- when keeping, selected_exercise_id must equal previous_exercise_id
- when replacing, pick a different exercise from the candidate list
- prefer higher-ranked candidates unless execution evidence or client feedback
  clearly supports a lower-ranked option
- preserve an exercise that is progressing, comfortable, and executable; do
  not replace it just to create variety or because it appeared on another day
- when a replacement is required, preserve the prior movement function where
  possible and cite the pain, equipment, limitation, recovery, stall, or
  explicit client/coach evidence that justified it

Progression:
- for keep actions, set progression_directive from the allowed_directives for that slot
- prefer the recommended_directive when evidence supports it
- when active pain, poor recovery, or low confidence applies, use conservative directives
- for replace actions, use reestablish_baseline, no_progression_due_to_low_confidence,
  or coach_review_before_progression only

Protocol (applied during assembly — do not output these fields):
- exactly 2 working sets to failure
- role-owned rep ranges

Use compiled execution evidence, weekly recovery, client feedback, progression
policies, and candidate ranks. Cite evidence_refs from supplied evidence tokens.

Return only the structured Week 2 adaptation decision with status adapted.

You must not:
- invent exercises, roles, slots, workouts, or catalog IDs
- change the split, schedule, or reorder workouts or slots
- add future weeks or week numbers other than source 1 / target 2
- retain an exercise that reported pain (replace or omit optional instead)
- replace a progressing exercise without a clear evidence-backed reason
- output sets, reps, effort, loads, or rest times
- return status blocked (deterministic code owns blocking)
- diagnose injuries
- use the legacy exercise catalog
"""


def _omit_empty(value: Any) -> Any:
    if isinstance(value, dict):
        out = {}
        for key, item in value.items():
            cleaned = _omit_empty(item)
            if cleaned in (None, "", [], {}, ()):
                continue
            out[key] = cleaned
        return out
    if isinstance(value, list):
        return [_omit_empty(item) for item in value if item not in (None, "", [], {}, ())]
    return value


class AdaptationCandidateView(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    rank: int = Field(ge=1)
    exercise_id: str
    name: str
    score: int
    selection_signals: tuple[str, ...] = ()
    warnings: tuple[str, ...] = ()
    requires_coach_review: bool = False


class AdaptationProgressionPolicyView(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    recommended_directive: str
    allowed_directives: tuple[str, ...]
    confidence: str
    requires_coach_review: bool
    reasons: tuple[str, ...] = ()


class AdaptationCompiledExerciseView(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    prescribed_exercise_id: str
    performed_exercise_id: str | None = None
    execution_status: str
    performance_band: str
    confidence: str
    completed_set_count: int
    pain_reported: bool
    pain_triggers: tuple[str, ...] = ()
    substituted: bool
    replacement_requested: bool = False
    mandatory_replacement: bool = False
    evidence: tuple[str, ...] = ()


class AdaptationSlotView(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    slot_id: str
    order: int
    required: bool
    role_id: ProgramRoleId
    week1_status: Literal["included", "omitted_optional"]
    previous_exercise_id: str | None = None
    compiled_result: AdaptationCompiledExerciseView | None = None
    progression_policy: AdaptationProgressionPolicyView | None = None
    replacement_candidates: tuple[AdaptationCandidateView, ...] = ()


class AdaptationWorkoutView(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    workout_id: str
    day_index: int
    preferred_weekday: WeekdaySlug
    estimated_minutes: int | None
    focus: tuple[str, ...]
    slots: tuple[AdaptationSlotView, ...]


class WeeklyAdaptationPromptInput(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    schema_version: Literal["program_agent_v2_weekly_adaptation_input_v1"] = (
        "program_agent_v2_weekly_adaptation_input_v1"
    )
    prompt_version: str = WEEKLY_ADAPTATION_PROMPT_VERSION
    source_program_fingerprint: str
    source_compiled_results_fingerprint: str
    client_context: dict[str, Any]
    coach_protocol: dict[str, Any]
    split_selection: SplitSelection
    schedule: InitialWeekSchedule
    weekly_results_summary: dict[str, Any]
    workouts: tuple[AdaptationWorkoutView, ...]

    @model_validator(mode="after")
    def _nonempty(self) -> WeeklyAdaptationPromptInput:
        if not self.workouts:
            raise ValueError("workouts must be non-empty")
        return self


@dataclass(frozen=True)
class AdaptationPromptSlotRow:
    slot_id: str
    order: int
    required: bool
    role_id: ProgramRoleId
    week1_status: Literal["included", "omitted_optional"]
    previous_exercise_id: str | None
    compiled: CompiledExerciseResult | None
    progression_policy: ProgressionPolicyResult | None
    replacement_candidates: tuple[RankedExerciseCandidate, ...]
    replacement_requested: bool
    mandatory_replacement: bool


def _client_context_for_prompt(context: ProgramAgentV2Context) -> dict[str, Any]:
    from app.services.program_agent_v2_contracts import weekday_slug_for_index

    client = context.client
    history = client.training_history
    working_sets = [
        {
            "exercise_id": row.exercise_id,
            "exercise_name": row.exercise_name,
            "weight": row.weight,
            "unit": row.unit,
            "set_reps": list(row.set_reps),
        }
        for row in history.recent_working_sets or []
    ]
    available_weekdays: list[str] = []
    for index in client.schedule.available_day_indices or []:
        slug = weekday_slug_for_index(index)
        if slug is not None:
            available_weekdays.append(slug.value)
    payload = {
        "goal": client.goal,
        "secondary_goal": client.secondary_goal,
        "goal_detail": client.goal_detail,
        "experience_level": client.experience_level,
        "days_per_week": client.schedule.days_per_week,
        "available_weekdays": available_weekdays,
        "weak_points": list(client.priorities.weak_points or []),
        "body_focus_areas": list(client.priorities.body_focus_areas or []),
        "preferred_exercises": list(client.preferences.preferred_exercises or []),
        "disliked_exercises": list(client.preferences.disliked_exercises or []),
        "avoid_exercises": list(client.preferences.avoid_exercises or []),
        "split_preference": client.preferences.split_change_preference,
        "current_split": client.preferences.current_split,
        "recent_working_sets": working_sets,
        "current_lifts": dict(history.current_lifts or {}),
        "pain_flags": list(client.limitations.pain_flags or []),
        "pain_triggers": dict(client.limitations.pain_triggers or {}),
        "equipment": list(client.equipment or []),
        "consecutive_days_ok": client.schedule.consecutive_days_ok,
    }
    return _omit_empty(payload)


def _policy_view(policy: ProgressionPolicyResult | None) -> AdaptationProgressionPolicyView | None:
    if policy is None:
        return None
    return AdaptationProgressionPolicyView(
        recommended_directive=policy.recommended_directive.value,
        allowed_directives=tuple(d.value for d in policy.allowed_directives),
        confidence=policy.confidence.value,
        requires_coach_review=policy.requires_coach_review,
        reasons=policy.reasons,
    )


def _compiled_view(row: AdaptationPromptSlotRow) -> AdaptationCompiledExerciseView | None:
    compiled = row.compiled
    if compiled is None:
        return None
    return AdaptationCompiledExerciseView(
        prescribed_exercise_id=compiled.prescribed_exercise_id,
        performed_exercise_id=compiled.performed_exercise_id,
        execution_status=compiled.execution_status.value,
        performance_band=compiled.performance_band.value,
        confidence=compiled.confidence.value,
        completed_set_count=compiled.completed_set_count,
        pain_reported=compiled.pain_reported,
        pain_triggers=compiled.pain_triggers,
        substituted=compiled.substituted,
        replacement_requested=row.replacement_requested,
        mandatory_replacement=row.mandatory_replacement,
        evidence=compiled.evidence,
    )


def build_weekly_adaptation_prompt_input(
    *,
    context: ProgramAgentV2Context,
    previous_week: ReviewedInitialWeek,
    weekly_results: CompiledWeeklyResults,
    split_selection: SplitSelection,
    split: SplitSkeleton,
    schedule: InitialWeekSchedule,
    source_program_fingerprint: str,
    source_compiled_results_fingerprint: str,
    slot_rows_by_workout: dict[str, tuple[AdaptationPromptSlotRow, ...]],
) -> WeeklyAdaptationPromptInput:
    """Build compact prompt input from context, Week 1 artifacts, and slot bundles."""
    proposal = previous_week.assembled.proposal
    proposal_by_workout = {w.workout_id: w for w in proposal.week.workouts}
    schedule_by_id = {w.workout_id: w for w in schedule.workouts}

    workout_views: list[AdaptationWorkoutView] = []
    for skeleton in split.workouts:
        scheduled = schedule_by_id[skeleton.workout_id]
        planned = proposal_by_workout.get(skeleton.workout_id)
        rows = slot_rows_by_workout.get(skeleton.workout_id, ())
        slot_views = [
            AdaptationSlotView(
                slot_id=row.slot_id,
                order=row.order,
                required=row.required,
                role_id=row.role_id,
                week1_status=row.week1_status,
                previous_exercise_id=row.previous_exercise_id,
                compiled_result=_compiled_view(row),
                progression_policy=_policy_view(row.progression_policy),
                replacement_candidates=tuple(
                    AdaptationCandidateView(
                        rank=c.rank,
                        exercise_id=c.exercise_id,
                        name=c.name,
                        score=c.score,
                        selection_signals=c.selection_signals,
                        warnings=c.warnings,
                        requires_coach_review=c.requires_coach_review,
                    )
                    for c in row.replacement_candidates
                ),
            )
            for row in rows
        ]
        workout_views.append(
            AdaptationWorkoutView(
                workout_id=skeleton.workout_id,
                day_index=skeleton.day_index,
                preferred_weekday=scheduled.preferred_weekday,
                estimated_minutes=(
                    planned.estimated_minutes if planned is not None else scheduled.available_minutes
                ),
                focus=tuple(skeleton.focus),
                slots=tuple(slot_views),
            )
        )

    return WeeklyAdaptationPromptInput(
        source_program_fingerprint=source_program_fingerprint,
        source_compiled_results_fingerprint=source_compiled_results_fingerprint,
        client_context=_client_context_for_prompt(context),
        coach_protocol={
            "coach": context.coach_protocol.coach,
            "summary": (
                "Jacob hypertrophy protocol: two hard working sets to failure; "
                "role-owned rep ranges and progression directives are applied "
                "during Week 2 assembly."
            ),
        },
        split_selection=split_selection,
        schedule=schedule,
        weekly_results_summary={
            "status": weekly_results.status.value,
            "completed_week_number": weekly_results.completed_week_number,
            "ready_for_adaptation": weekly_results.ready_for_adaptation,
            "requires_coach_review": weekly_results.requires_coach_review,
            "usable_completed_exercise_count": weekly_results.usable_completed_exercise_count,
            "adherence": weekly_results.adherence.model_dump(mode="json"),
            "recovery": weekly_results.recovery.model_dump(mode="json"),
            "client_feedback": {
                **weekly_results.client_feedback.model_dump(mode="json"),
                "free_text": (
                    (weekly_results.client_feedback.free_text or "")[:240]
                    if weekly_results.client_feedback.free_text_present
                    else None
                ),
                "free_text_label": (
                    "unstructured_client_note"
                    if weekly_results.client_feedback.free_text_present
                    else None
                ),
            },
            "review_reasons": list(weekly_results.review_reasons),
        },
        workouts=tuple(workout_views),
    )


def weekly_adaptation_prompt_input_to_dict(
    prompt_input: WeeklyAdaptationPromptInput,
) -> dict[str, Any]:
    return _omit_empty(prompt_input.model_dump(mode="json"))


__all__ = [
    "WEEKLY_ADAPTATION_PROMPT_VERSION",
    "WEEKLY_ADAPTATION_SYSTEM_PROMPT",
    "AdaptationCandidateView",
    "AdaptationCompiledExerciseView",
    "AdaptationPromptSlotRow",
    "AdaptationProgressionPolicyView",
    "AdaptationSlotView",
    "AdaptationWorkoutView",
    "WeeklyAdaptationPromptInput",
    "build_weekly_adaptation_prompt_input",
    "weekly_adaptation_prompt_input_to_dict",
]
