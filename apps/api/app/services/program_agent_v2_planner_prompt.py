"""Program Agent V2 Step 6 — planner prompt version and compact input builder."""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.services.program_agent_v2_candidates import SplitCandidateBundle
from app.services.program_agent_v2_context import ProgramAgentV2Context
from app.services.program_agent_v2_contracts import WeekdaySlug
from app.services.program_agent_v2_schedule import (
    InitialWeekSchedule,
    eligible_slots_for_workout,
)
from app.services.program_agent_v2_split_selection import SplitSelection
from app.services.program_agent_v2_splits import SplitSkeleton
from app.services.program_agent_v2_taxonomy import ProgramRoleId, SplitId

INITIAL_WEEK_PLANNER_PROMPT_VERSION = "program_agent_v2_planner_v1"

INITIAL_WEEK_PLANNER_SYSTEM_PROMPT = """You are selecting exercises for Week 1 of a consistency-first, progressive-overload hypertrophy program.

Follow the supplied split, schedule, workouts, and slot order exactly.

For every slot:
- include every required slot
- include an optional slot only when its selected role has a supplied candidate
- omit an optional slot when all of its candidate lists are empty, and explain
  that a pain-safe coach substitution is required
- for included slots, use an allowed role and choose one exercise from the
  supplied candidate list for that exact role

Use client goals, weak points, body-focus priorities, exercise preferences,
recent training continuity, pain warnings, and candidate ranks or signals.
Prefer highly ranked candidates unless a lower-ranked valid candidate has a
clear client-specific advantage.

Consistency and progression anchors:
- Select a small group of stable, high-quality exercises the client can
  standardize, track, and progressively overload.
- Reuse the same exercise ID on separate workout days whenever the same muscle
  is trained more than once and that exercise appears in both supplied candidate
  lists. This is intentional, not accidental duplication.
- Prefer repeatable anchor exercises for comparable Push/Upper, Pull/Upper,
  and Legs/Lower functions over a different grip, angle, or implement chosen
  merely for novelty.
- Do not change equipment, grip, angle, or setup just to create variety.
- Keep useful complementary variation only when it serves a distinct movement
  function (for example, a hammer curl alongside a primary supinated curl).

Return only the structured planning decision.

You must not:
- invent exercises, roles, slots, or workouts
- omit a required slot
- change the split or reorder workouts
- add weeks
- choose exercises from another role's candidate list
- treat an exercise used on a different workout day as a duplicate
- choose exercise novelty as the reason for a different selection
- output sets, reps, effort, RIR, RPE, tempo, or rest times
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


class PlannerCandidateView(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    rank: int = Field(ge=1)
    exercise_id: str
    name: str
    score: int
    selection_signals: tuple[str, ...] = ()
    warnings: tuple[str, ...] = ()
    requires_coach_review: bool = False


class PlannerRoleCandidateSetView(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    role_id: ProgramRoleId
    coverage_status: str
    candidates: tuple[PlannerCandidateView, ...]


class PlannerEligibleSlotView(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    slot_id: str
    order: int
    required: bool
    default_role_id: ProgramRoleId
    allowed_role_ids: tuple[ProgramRoleId, ...]
    purpose: str
    role_candidate_sets: tuple[PlannerRoleCandidateSetView, ...]


class PlannerWorkoutView(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    workout_id: str
    day_index: int
    preferred_weekday: WeekdaySlug
    available_minutes: int | None
    focus: tuple[str, ...]
    eligible_slots: tuple[PlannerEligibleSlotView, ...]


class InitialWeekPlannerInput(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    schema_version: Literal["program_agent_v2_planner_input_v1"] = (
        "program_agent_v2_planner_input_v1"
    )
    prompt_version: str = INITIAL_WEEK_PLANNER_PROMPT_VERSION
    client_context: dict[str, Any]
    coach_protocol: dict[str, Any]
    split_selection: SplitSelection
    schedule: InitialWeekSchedule
    workouts: tuple[PlannerWorkoutView, ...]

    @model_validator(mode="after")
    def _nonempty(self) -> InitialWeekPlannerInput:
        if not self.workouts:
            raise ValueError("workouts must be non-empty")
        return self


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
        "pain_notes": client.limitations.pain_notes,
        "equipment": list(client.equipment or []),
        "coach_notes": list(client.coach_notes or []),
        "consecutive_days_ok": client.schedule.consecutive_days_ok,
    }
    return _omit_empty(payload)


def build_initial_week_planner_input(
    context: ProgramAgentV2Context,
    split_selection: SplitSelection,
    schedule: InitialWeekSchedule,
    split: SplitSkeleton,
    candidate_bundle: SplitCandidateBundle,
) -> InitialWeekPlannerInput:
    schedule_by_id = {w.workout_id: w for w in schedule.workouts}
    candidate_by_workout = {w.workout_id: w for w in candidate_bundle.workouts}
    skeleton_by_id = {w.workout_id: w for w in split.workouts}

    workout_views: list[PlannerWorkoutView] = []
    for scheduled in schedule.workouts:
        skeleton = skeleton_by_id[scheduled.workout_id]
        cand_workout = candidate_by_workout[scheduled.workout_id]
        cand_slots = {s.slot_id: s for s in cand_workout.slots}
        eligible = eligible_slots_for_workout(
            skeleton, available_minutes=scheduled.available_minutes
        )
        slot_views: list[PlannerEligibleSlotView] = []
        for slot in eligible:
            bundle_slot = cand_slots[slot.slot_id]
            role_views = []
            for role_set in bundle_slot.role_candidate_sets:
                role_views.append(
                    PlannerRoleCandidateSetView(
                        role_id=role_set.role_id,
                        coverage_status=role_set.coverage.status,
                        candidates=tuple(
                            PlannerCandidateView(
                                rank=c.rank,
                                exercise_id=c.exercise_id,
                                name=c.name,
                                score=c.score,
                                selection_signals=c.selection_signals,
                                warnings=c.warnings,
                                requires_coach_review=c.requires_coach_review,
                            )
                            for c in role_set.candidates
                        ),
                    )
                )
            slot_views.append(
                PlannerEligibleSlotView(
                    slot_id=slot.slot_id,
                    order=slot.order,
                    required=slot.required,
                    default_role_id=slot.default_role_id,
                    allowed_role_ids=tuple(slot.allowed_role_ids),
                    purpose=slot.purpose,
                    role_candidate_sets=tuple(role_views),
                )
            )
        workout_views.append(
            PlannerWorkoutView(
                workout_id=scheduled.workout_id,
                day_index=scheduled.day_index,
                preferred_weekday=scheduled.preferred_weekday,
                available_minutes=scheduled.available_minutes,
                focus=tuple(skeleton.focus),
                eligible_slots=tuple(slot_views),
            )
        )

    return InitialWeekPlannerInput(
        client_context=_client_context_for_prompt(context),
        coach_protocol={
            "coach": context.coach_protocol.coach,
            "summary": (
                "Jacob hypertrophy protocol: two hard working sets to failure; "
                "role-owned rep ranges are applied during plan assembly."
            ),
        },
        split_selection=split_selection,
        schedule=schedule,
        workouts=tuple(workout_views),
    )


def initial_week_planner_input_to_prompt_dict(
    planner_input: InitialWeekPlannerInput,
) -> dict[str, Any]:
    return _omit_empty(planner_input.model_dump(mode="json"))
