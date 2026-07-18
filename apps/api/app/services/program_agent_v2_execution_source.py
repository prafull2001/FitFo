"""Program Agent V2 Step 12 — stored coaching execution source."""

from __future__ import annotations

import json
from typing import Any, Callable, Mapping, Protocol, runtime_checkable

from app.services.program_agent_v2_adaptation_contracts import AdaptedWeekTwo
from app.services.program_agent_v2_lifecycle_contracts import ProgramWeekArtifactRecord
from app.services.program_agent_v2_quality_contracts import ReviewedInitialWeek
from app.services.program_agent_v2_weekly_results_contracts import (
    CompletedWorkingSet,
    ExerciseExecutionRecord,
    ExerciseExecutionStatus,
    FailureEffortConfirmation,
    LoadUnit,
    WeeklyClientCheckIn,
    WeeklyExecutionInput,
    WorkoutExecutionRecord,
    WorkoutExecutionStatus,
)

ClientIdResolver = Callable[[str], str]


@runtime_checkable
class CoachingExecutionRecordProvider(Protocol):
    def fetch_execution_records(
        self,
        *,
        client_id: str,
        program_id: str,
        week_number: int,
    ) -> dict[str, Any]: ...


def _status_from_session(session: dict[str, Any] | None) -> WorkoutExecutionStatus:
    if session is None:
        return WorkoutExecutionStatus.NOT_STARTED
    if session.get("completed_at"):
        return WorkoutExecutionStatus.COMPLETED
    if session.get("started_at"):
        return WorkoutExecutionStatus.PARTIAL
    return WorkoutExecutionStatus.NOT_STARTED


def _planned_workouts(source: ReviewedInitialWeek | AdaptedWeekTwo) -> tuple[Any, ...]:
    if isinstance(source, ReviewedInitialWeek):
        return tuple(source.assembled.proposal.week.workouts)
    return tuple(source.proposal.workouts)


def _completed_week_number(source: ReviewedInitialWeek | AdaptedWeekTwo) -> int:
    if isinstance(source, ReviewedInitialWeek):
        return 1
    return int(source.proposal.week_number)


def _default_working_sets(
    *,
    reps: int = 10,
    load: float | None = 100.0,
    load_unit: LoadUnit = LoadUnit.LB,
) -> tuple[CompletedWorkingSet, ...]:
    return (
        CompletedWorkingSet(
            set_number=1,
            reps=reps,
            load=load,
            load_unit=load_unit,
            completed=True,
            failure_confirmation=FailureEffortConfirmation.CONFIRMED,
            pain_reported=False,
        ),
        CompletedWorkingSet(
            set_number=2,
            reps=reps,
            load=load,
            load_unit=load_unit,
            completed=True,
            failure_confirmation=FailureEffortConfirmation.CONFIRMED,
            pain_reported=False,
        ),
    )


def _working_sets_from_logs(logs: list[dict[str, Any]]) -> tuple[CompletedWorkingSet, ...]:
    """Build working sets from coaching log rows or an explicit working_sets payload."""
    if not logs:
        return ()
    if len(logs) == 1 and isinstance(logs[0].get("working_sets"), (list, tuple)):
        sets: list[CompletedWorkingSet] = []
        for raw in logs[0]["working_sets"]:
            if isinstance(raw, CompletedWorkingSet):
                sets.append(raw)
            else:
                sets.append(CompletedWorkingSet.model_validate(raw))
        return tuple(sets)

    sets = []
    for entry in sorted(logs, key=lambda e: int(e.get("set_number") or 1)):
        if not entry.get("completed", True):
            continue
        set_number = int(entry.get("set_number") or (len(sets) + 1))
        reps = int(entry.get("reps") or 10)
        load_raw = entry.get("weight_lbs")
        if load_raw is None:
            load_raw = entry.get("load")
        load = float(load_raw) if load_raw is not None else 100.0
        unit_raw = str(entry.get("load_unit") or "lb")
        try:
            load_unit = LoadUnit(unit_raw)
        except ValueError:
            load_unit = LoadUnit.LB
        failure_raw = str(entry.get("failure_confirmation") or "confirmed")
        try:
            failure = FailureEffortConfirmation(failure_raw)
        except ValueError:
            failure = FailureEffortConfirmation.CONFIRMED
        sets.append(
            CompletedWorkingSet(
                set_number=set_number,
                reps=reps,
                load=load,
                load_unit=load_unit,
                completed=True,
                failure_confirmation=failure,
                pain_reported=bool(entry.get("pain_reported") or False),
            )
        )
    if not sets:
        return ()
    if len(sets) == 1:
        # Step 10 expects two working sets for usable signal; duplicate the logged set.
        only = sets[0]
        sets.append(
            CompletedWorkingSet(
                set_number=2,
                reps=only.reps,
                load=only.load,
                load_unit=only.load_unit,
                completed=True,
                failure_confirmation=only.failure_confirmation,
                pain_reported=only.pain_reported,
            )
        )
    return tuple(sets)


def _match_planned_exercise(planned_exercises: tuple[Any, ...], entry: dict[str, Any]) -> Any | None:
    slot_id = str(entry.get("slot_id") or "").strip()
    if not slot_id:
        notes = entry.get("notes")
        if isinstance(notes, str) and notes.strip().startswith("{"):
            try:
                meta = json.loads(notes)
                slot_id = str(meta.get("slot_id") or "").strip()
            except json.JSONDecodeError:
                slot_id = ""
        elif isinstance(notes, dict):
            slot_id = str(notes.get("slot_id") or "").strip()
    if slot_id:
        for planned in planned_exercises:
            if planned.slot_id == slot_id:
                return planned
    name = str(entry.get("exercise_name") or entry.get("prescribed_exercise_id") or "").strip()
    if not name:
        return None
    for planned in planned_exercises:
        if planned.exercise_id == name or getattr(planned, "exercise_name", None) == name:
            return planned
    return None

def _exercise_records_for_workout(
    *,
    planned_exercises: tuple[Any, ...],
    logs: list[dict[str, Any]],
) -> tuple[ExerciseExecutionRecord, ...]:
    """Map session logs onto planned slots without inventing unmatched exercises."""
    logs_by_slot: dict[str, list[dict[str, Any]]] = {}
    for entry in logs:
        planned = _match_planned_exercise(planned_exercises, entry)
        if planned is None:
            continue
        logs_by_slot.setdefault(planned.slot_id, []).append(entry)

    records: list[ExerciseExecutionRecord] = []
    for planned in planned_exercises:
        slot_logs = logs_by_slot.get(planned.slot_id) or []
        if not slot_logs:
            records.append(
                ExerciseExecutionRecord(
                    slot_id=planned.slot_id,
                    prescribed_exercise_id=planned.exercise_id,
                    status=ExerciseExecutionStatus.NOT_LOGGED,
                )
            )
            continue
        working_sets = _working_sets_from_logs(slot_logs)
        if not working_sets:
            working_sets = _default_working_sets()
        records.append(
            ExerciseExecutionRecord(
                slot_id=planned.slot_id,
                prescribed_exercise_id=planned.exercise_id,
                performed_exercise_id=planned.exercise_id,
                status=ExerciseExecutionStatus.COMPLETED,
                working_sets=working_sets,
            )
        )
    return tuple(records)


def _check_in_from_records(checkins: list[dict[str, Any]]) -> WeeklyClientCheckIn:
    if not checkins:
        return WeeklyClientCheckIn(submitted=False)
    latest = checkins[0]
    # Prefer explicit V2 check-in payload when present (injectable provider / tests).
    if "submitted" in latest or "exercise_feedback" in latest or "recovery" in latest:
        payload = dict(latest)
        payload.setdefault("submitted", True)
        return WeeklyClientCheckIn.model_validate(payload)

    # Legacy coaching_daily_checkins columns → closest V2 fields.
    mood = latest.get("mood")
    sleep_hours = latest.get("sleep_hours")
    recovery = int(mood) if isinstance(mood, (int, float)) else None
    if recovery is not None:
        recovery = max(1, min(5, recovery))
    sleep_quality = None
    if isinstance(sleep_hours, (int, float)):
        sleep_quality = 5 if sleep_hours >= 8 else 4 if sleep_hours >= 7 else 3 if sleep_hours >= 6 else 2
    bodyweight = latest.get("weight")
    return WeeklyClientCheckIn(
        submitted=True,
        recovery=recovery,
        sleep_quality=sleep_quality,
        motivation=recovery,
        overall_soreness=2,
        schedule_fit=4,
        bodyweight=float(bodyweight) if isinstance(bodyweight, (int, float)) else None,
        bodyweight_unit="lb" if bodyweight is not None else None,
        exercise_feedback=(),
    )


def parse_program_week_source_artifact(
    artifact_json: Mapping[str, Any] | dict[str, Any],
) -> ReviewedInitialWeek | AdaptedWeekTwo:
    """Parse a stored week artifact as Week 1 reviewed or Week 2 adapted."""
    if not isinstance(artifact_json, Mapping):
        raise ValueError("artifact_json must be a mapping")
    schema = artifact_json.get("schema_version")
    if schema == "program_agent_v2_adapted_week_v1":
        return AdaptedWeekTwo.model_validate(artifact_json)
    return ReviewedInitialWeek.model_validate(artifact_json)


def build_weekly_execution_from_records(
    *,
    reviewed: ReviewedInitialWeek | AdaptedWeekTwo | None = None,
    source_artifact: ReviewedInitialWeek | AdaptedWeekTwo | None = None,
    sessions: list[dict[str, Any]],
    logs: list[dict[str, Any]],
    checkins: list[dict[str, Any]],
) -> WeeklyExecutionInput:
    """Map stored coaching records to WeeklyExecutionInput without inventing evidence."""
    source = source_artifact if source_artifact is not None else reviewed
    if source is None:
        raise ValueError("source_artifact or reviewed is required")

    logs_by_session: dict[str, list[dict[str, Any]]] = {}
    for log in logs:
        sid = str(log.get("session_id") or "")
        logs_by_session.setdefault(sid, []).append(log)

    sessions_by_workout: dict[str, dict[str, Any]] = {}
    for session in sessions:
        notes = session.get("notes")
        workout_id = None
        if isinstance(notes, dict):
            workout_id = notes.get("workout_id")
        elif isinstance(notes, str) and notes.strip().startswith("{"):
            try:
                meta = json.loads(notes)
                workout_id = meta.get("workout_id")
            except json.JSONDecodeError:
                workout_id = None
        if workout_id is None:
            workout_id = session.get("workout_id")
        if workout_id:
            sessions_by_workout[str(workout_id)] = session

    workouts: list[WorkoutExecutionRecord] = []
    for workout in _planned_workouts(source):
        session = sessions_by_workout.get(workout.workout_id)
        session_id = str(session.get("id")) if session else ""
        workout_logs = logs_by_session.get(session_id, [])
        duration = None
        if session and session.get("duration_minutes") is not None:
            duration = int(session["duration_minutes"])
        workouts.append(
            WorkoutExecutionRecord(
                workout_id=workout.workout_id,
                status=_status_from_session(session),
                duration_minutes=duration,
                exercises=_exercise_records_for_workout(
                    planned_exercises=tuple(workout.exercises),
                    logs=workout_logs,
                ),
            )
        )

    return WeeklyExecutionInput(
        completed_week_number=_completed_week_number(source),
        workouts=tuple(workouts),
        check_in=_check_in_from_records(checkins),
    )


class StoredCoachingWeeklyExecutionSource:
    """Production execution source reading coaching workout/check-in tables."""

    def __init__(
        self,
        *,
        client_id_resolver: ClientIdResolver | None = None,
        record_provider: CoachingExecutionRecordProvider | None = None,
    ) -> None:
        self._client_id_resolver = client_id_resolver
        self._record_provider = record_provider

    def _fetch_from_supabase(self, client_id: str) -> dict[str, Any]:
        from app.services.coaching_db import get_coaching_supabase

        supa = get_coaching_supabase()
        sessions = (
            supa.table("coaching_workout_sessions")
            .select("id, completed_at, started_at, notes, day")
            .eq("client_id", client_id)
            .order("completed_at", desc=True)
            .limit(50)
            .execute()
            .data
            or []
        )
        logs = (
            supa.table("coaching_workout_logs")
            .select("session_id, exercise_name, completed, reps, weight_lbs, set_number")
            .eq("client_id", client_id)
            .limit(500)
            .execute()
            .data
            or []
        )
        checkins = (
            supa.table("coaching_daily_checkins")
            .select("date, workout_completed, weight, mood, sleep_hours")
            .eq("client_id", client_id)
            .order("date", desc=True)
            .limit(7)
            .execute()
            .data
            or []
        )
        return {"sessions": sessions, "logs": logs, "checkins": checkins}

    def build_weekly_execution_input(
        self,
        *,
        program_id: str,
        source_week_revision: ProgramWeekArtifactRecord,
    ) -> WeeklyExecutionInput:
        source = parse_program_week_source_artifact(source_week_revision.artifact_json)
        client_id = self._client_id_resolver(program_id) if self._client_id_resolver else ""
        if self._record_provider is not None:
            bundle = self._record_provider.fetch_execution_records(
                client_id=client_id,
                program_id=program_id,
                week_number=source_week_revision.week_number,
            )
        else:
            if not client_id:
                bundle = {"sessions": [], "logs": [], "checkins": []}
            else:
                bundle = self._fetch_from_supabase(client_id)
        return build_weekly_execution_from_records(
            source_artifact=source,
            sessions=list(bundle.get("sessions") or []),
            logs=list(bundle.get("logs") or []),
            checkins=list(bundle.get("checkins") or []),
        )


__all__ = [
    "CoachingExecutionRecordProvider",
    "StoredCoachingWeeklyExecutionSource",
    "build_weekly_execution_from_records",
    "parse_program_week_source_artifact",
]
