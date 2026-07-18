"""Program Agent V2 Step 12 — stored coaching execution source."""

from __future__ import annotations

import json
from typing import Any, Callable, Protocol, runtime_checkable

from app.services.program_agent_v2_lifecycle_contracts import ProgramWeekArtifactRecord
from app.services.program_agent_v2_quality_contracts import ReviewedInitialWeek
from app.services.program_agent_v2_weekly_results_contracts import (
    ExerciseExecutionRecord,
    ExerciseExecutionStatus,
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


def _exercise_records_from_logs(logs: list[dict[str, Any]]) -> tuple[ExerciseExecutionRecord, ...]:
    records: list[ExerciseExecutionRecord] = []
    for entry in logs:
        exercise_name = str(entry.get("exercise_name") or "").strip()
        if not exercise_name:
            continue
        records.append(
            ExerciseExecutionRecord(
                exercise_id=exercise_name,
                exercise_name=exercise_name,
                status=(
                    ExerciseExecutionStatus.COMPLETED
                    if entry.get("completed")
                    else ExerciseExecutionStatus.NOT_LOGGED
                ),
                completed_sets=1 if entry.get("completed") else 0,
                prescribed_sets=1,
            )
        )
    return tuple(records)


def build_weekly_execution_from_records(
    *,
    reviewed: ReviewedInitialWeek,
    sessions: list[dict[str, Any]],
    logs: list[dict[str, Any]],
    checkins: list[dict[str, Any]],
) -> WeeklyExecutionInput:
    """Map stored coaching records to WeeklyExecutionInput without inventing evidence."""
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
        if workout_id:
            sessions_by_workout[str(workout_id)] = session

    workouts: list[WorkoutExecutionRecord] = []
    for workout in reviewed.assembled.proposal.week.workouts:
        session = sessions_by_workout.get(workout.workout_id)
        session_id = str(session.get("id")) if session else ""
        workout_logs = logs_by_session.get(session_id, [])
        workouts.append(
            WorkoutExecutionRecord(
                workout_id=workout.workout_id,
                status=_status_from_session(session),
                exercises=_exercise_records_from_logs(workout_logs),
            )
        )

    check_in = WeeklyClientCheckIn(submitted=False)
    if checkins:
        latest = checkins[0]
        check_in = WeeklyClientCheckIn(
            submitted=True,
            mood=latest.get("mood"),
            sleep_hours=latest.get("sleep_hours"),
            weight=latest.get("weight"),
            workout_completed=latest.get("workout_completed"),
        )

    return WeeklyExecutionInput(
        completed_week_number=1,
        workouts=tuple(workouts),
        check_in=check_in,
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
        reviewed = ReviewedInitialWeek.model_validate(source_week_revision.artifact_json)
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
            reviewed=reviewed,
            sessions=list(bundle.get("sessions") or []),
            logs=list(bundle.get("logs") or []),
            checkins=list(bundle.get("checkins") or []),
        )


__all__ = [
    "CoachingExecutionRecordProvider",
    "StoredCoachingWeeklyExecutionSource",
    "build_weekly_execution_from_records",
]
