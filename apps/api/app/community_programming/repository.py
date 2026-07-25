from __future__ import annotations

import copy
import uuid
from datetime import datetime, timezone
from typing import Any, Mapping, Protocol, Sequence

from app.services.coaching_db import get_coaching_supabase

from .templates import template_seed_rows


class CommunityProgrammingRepository(Protocol):
    def seed_templates(self) -> None: ...
    def upsert_intake(self, user_id: str, intake: Mapping[str, Any]) -> dict[str, Any]: ...
    def get_intake(self, user_id: str) -> dict[str, Any] | None: ...
    def get_current_program(self, user_id: str) -> dict[str, Any] | None: ...
    def get_program(self, program_id: str, user_id: str) -> dict[str, Any] | None: ...
    def create_program(
        self,
        program: Mapping[str, Any],
        assignments: Sequence[Mapping[str, Any]],
    ) -> tuple[dict[str, Any], list[dict[str, Any]]]: ...
    def update_program(self, program_id: str, fields: Mapping[str, Any]) -> dict[str, Any]: ...
    def list_assignments(self, program_id: str) -> list[dict[str, Any]]: ...
    def update_assignment(
        self, assignment_id: str, fields: Mapping[str, Any]
    ) -> dict[str, Any]: ...
    def create_workout_logs(
        self, rows: Sequence[Mapping[str, Any]]
    ) -> list[dict[str, Any]]: ...
    def latest_checkin(self, user_id: str) -> dict[str, Any] | None: ...
    def list_checkins(self, user_id: str, limit: int = 10) -> list[dict[str, Any]]: ...
    def create_checkin(self, row: Mapping[str, Any]) -> dict[str, Any]: ...
    def update_checkin(
        self, checkin_id: str, fields: Mapping[str, Any]
    ) -> dict[str, Any]: ...
    def create_adjustment(self, row: Mapping[str, Any]) -> dict[str, Any]: ...
    def list_adjustments(
        self, user_id: str, program_id: str | None = None, limit: int = 50
    ) -> list[dict[str, Any]]: ...
    def create_transition(self, row: Mapping[str, Any]) -> dict[str, Any]: ...
    def create_review_flag(self, row: Mapping[str, Any]) -> dict[str, Any]: ...
    def latest_change_request(self, user_id: str) -> dict[str, Any] | None: ...
    def create_change_request(self, row: Mapping[str, Any]) -> dict[str, Any]: ...
    def update_change_request(
        self, request_id: str, fields: Mapping[str, Any]
    ) -> dict[str, Any]: ...


def _first(rows: Any) -> dict[str, Any] | None:
    data = list(rows or [])
    return dict(data[0]) if data else None


class SupabaseCommunityProgrammingRepository:
    def __init__(self) -> None:
        self._db = get_coaching_supabase()

    def seed_templates(self) -> None:
        self._db.table("community_program_templates").upsert(
            template_seed_rows(), on_conflict="id"
        ).execute()

    def upsert_intake(self, user_id: str, intake: Mapping[str, Any]) -> dict[str, Any]:
        row = {"user_id": user_id, "membership_tier": "low_tier", **dict(intake)}
        result = (
            self._db.table("community_programming_intakes")
            .upsert(row, on_conflict="user_id")
            .execute()
        )
        saved = _first(result.data)
        if not saved:
            raise RuntimeError("community_intake_save_failed")
        return saved

    def get_intake(self, user_id: str) -> dict[str, Any] | None:
        result = (
            self._db.table("community_programming_intakes")
            .select("*")
            .eq("user_id", user_id)
            .limit(1)
            .execute()
        )
        return _first(result.data)

    def get_current_program(self, user_id: str) -> dict[str, Any] | None:
        result = (
            self._db.table("community_user_programs")
            .select("*")
            .eq("user_id", user_id)
            .in_("status", ["active", "deload"])
            .order("created_at", desc=True)
            .limit(1)
            .execute()
        )
        return _first(result.data)

    def get_program(self, program_id: str, user_id: str) -> dict[str, Any] | None:
        result = (
            self._db.table("community_user_programs")
            .select("*")
            .eq("id", program_id)
            .eq("user_id", user_id)
            .limit(1)
            .execute()
        )
        return _first(result.data)

    def create_program(
        self,
        program: Mapping[str, Any],
        assignments: Sequence[Mapping[str, Any]],
    ) -> tuple[dict[str, Any], list[dict[str, Any]]]:
        result = self._db.table("community_user_programs").insert(dict(program)).execute()
        created = _first(result.data)
        if not created:
            raise RuntimeError("community_program_create_failed")
        program_id = str(created["id"])
        exercise_rows = [
            {**dict(assignment), "user_program_id": program_id}
            for assignment in assignments
        ]
        exercise_result = (
            self._db.table("community_user_program_exercises")
            .insert(exercise_rows)
            .execute()
        )
        saved_assignments = [dict(row) for row in exercise_result.data or []]
        if len(saved_assignments) != len(exercise_rows):
            raise RuntimeError("community_program_exercise_create_failed")
        return created, saved_assignments

    def update_program(self, program_id: str, fields: Mapping[str, Any]) -> dict[str, Any]:
        result = (
            self._db.table("community_user_programs")
            .update(dict(fields))
            .eq("id", program_id)
            .execute()
        )
        updated = _first(result.data)
        if not updated:
            raise RuntimeError("community_program_update_failed")
        return updated

    def list_assignments(self, program_id: str) -> list[dict[str, Any]]:
        result = (
            self._db.table("community_user_program_exercises")
            .select("*")
            .eq("user_program_id", program_id)
            .order("day_index")
            .order("order_index")
            .execute()
        )
        return [dict(row) for row in result.data or []]

    def update_assignment(
        self, assignment_id: str, fields: Mapping[str, Any]
    ) -> dict[str, Any]:
        result = (
            self._db.table("community_user_program_exercises")
            .update(dict(fields))
            .eq("id", assignment_id)
            .execute()
        )
        updated = _first(result.data)
        if not updated:
            raise RuntimeError("community_program_exercise_update_failed")
        return updated

    def create_workout_logs(
        self, rows: Sequence[Mapping[str, Any]]
    ) -> list[dict[str, Any]]:
        result = (
            self._db.table("community_workout_logs")
            .insert([dict(row) for row in rows])
            .execute()
        )
        return [dict(row) for row in result.data or []]

    def latest_checkin(self, user_id: str) -> dict[str, Any] | None:
        result = (
            self._db.table("community_weekly_checkins")
            .select("*")
            .eq("user_id", user_id)
            .order("submitted_at", desc=True)
            .limit(1)
            .execute()
        )
        return _first(result.data)

    def list_checkins(self, user_id: str, limit: int = 10) -> list[dict[str, Any]]:
        result = (
            self._db.table("community_weekly_checkins")
            .select("*")
            .eq("user_id", user_id)
            .order("submitted_at", desc=True)
            .limit(limit)
            .execute()
        )
        return [dict(row) for row in result.data or []]

    def create_checkin(self, row: Mapping[str, Any]) -> dict[str, Any]:
        result = self._db.table("community_weekly_checkins").insert(dict(row)).execute()
        saved = _first(result.data)
        if not saved:
            raise RuntimeError("community_checkin_create_failed")
        return saved

    def update_checkin(
        self, checkin_id: str, fields: Mapping[str, Any]
    ) -> dict[str, Any]:
        result = (
            self._db.table("community_weekly_checkins")
            .update(dict(fields))
            .eq("id", checkin_id)
            .execute()
        )
        updated = _first(result.data)
        if not updated:
            raise RuntimeError("community_checkin_update_failed")
        return updated

    def create_adjustment(self, row: Mapping[str, Any]) -> dict[str, Any]:
        result = (
            self._db.table("community_program_adjustments").insert(dict(row)).execute()
        )
        saved = _first(result.data)
        if not saved:
            raise RuntimeError("community_adjustment_create_failed")
        return saved

    def list_adjustments(
        self, user_id: str, program_id: str | None = None, limit: int = 50
    ) -> list[dict[str, Any]]:
        query = (
            self._db.table("community_program_adjustments")
            .select("*")
            .eq("user_id", user_id)
        )
        if program_id:
            query = query.eq("user_program_id", program_id)
        result = query.order("created_at", desc=True).limit(limit).execute()
        return [dict(row) for row in result.data or []]

    def create_transition(self, row: Mapping[str, Any]) -> dict[str, Any]:
        result = (
            self._db.table("community_program_transitions").insert(dict(row)).execute()
        )
        saved = _first(result.data)
        if not saved:
            raise RuntimeError("community_transition_create_failed")
        return saved

    def create_review_flag(self, row: Mapping[str, Any]) -> dict[str, Any]:
        result = (
            self._db.table("community_program_review_flags").insert(dict(row)).execute()
        )
        saved = _first(result.data)
        if not saved:
            raise RuntimeError("community_review_flag_create_failed")
        return saved

    def latest_change_request(self, user_id: str) -> dict[str, Any] | None:
        result = (
            self._db.table("community_program_change_requests")
            .select("*")
            .eq("user_id", user_id)
            .order("created_at", desc=True)
            .limit(1)
            .execute()
        )
        return _first(result.data)

    def create_change_request(self, row: Mapping[str, Any]) -> dict[str, Any]:
        result = (
            self._db.table("community_program_change_requests")
            .insert(dict(row))
            .execute()
        )
        saved = _first(result.data)
        if not saved:
            raise RuntimeError("community_change_request_create_failed")
        return saved

    def update_change_request(
        self, request_id: str, fields: Mapping[str, Any]
    ) -> dict[str, Any]:
        result = (
            self._db.table("community_program_change_requests")
            .update(dict(fields))
            .eq("id", request_id)
            .execute()
        )
        updated = _first(result.data)
        if not updated:
            raise RuntimeError("community_change_request_update_failed")
        return updated


class InMemoryCommunityProgrammingRepository:
    """Test repository with the same behavior and no external services."""

    def __init__(self) -> None:
        self.templates: dict[str, dict[str, Any]] = {}
        self.intakes: dict[str, dict[str, Any]] = {}
        self.programs: dict[str, dict[str, Any]] = {}
        self.assignments: dict[str, dict[str, Any]] = {}
        self.workout_logs: list[dict[str, Any]] = []
        self.checkins: list[dict[str, Any]] = []
        self.adjustments: list[dict[str, Any]] = []
        self.transitions: list[dict[str, Any]] = []
        self.review_flags: list[dict[str, Any]] = []
        self.change_requests: list[dict[str, Any]] = []

    @staticmethod
    def _row(payload: Mapping[str, Any]) -> dict[str, Any]:
        now = datetime.now(timezone.utc).isoformat()
        return {
            "id": str(payload.get("id") or uuid.uuid4()),
            "created_at": payload.get("created_at") or now,
            "updated_at": payload.get("updated_at") or now,
            **copy.deepcopy(dict(payload)),
        }

    def seed_templates(self) -> None:
        for row in template_seed_rows():
            self.templates[str(row["id"])] = self._row(row)

    def upsert_intake(self, user_id: str, intake: Mapping[str, Any]) -> dict[str, Any]:
        existing = self.intakes.get(user_id, {})
        row = self._row(
            {
                **existing,
                "user_id": user_id,
                "membership_tier": "low_tier",
                **dict(intake),
            }
        )
        self.intakes[user_id] = row
        return copy.deepcopy(row)

    def get_intake(self, user_id: str) -> dict[str, Any] | None:
        row = self.intakes.get(user_id)
        return copy.deepcopy(row) if row else None

    def get_current_program(self, user_id: str) -> dict[str, Any] | None:
        rows = [
            row
            for row in self.programs.values()
            if row["user_id"] == user_id and row["status"] in {"active", "deload"}
        ]
        rows.sort(key=lambda row: str(row.get("created_at") or ""), reverse=True)
        return copy.deepcopy(rows[0]) if rows else None

    def get_program(self, program_id: str, user_id: str) -> dict[str, Any] | None:
        row = self.programs.get(program_id)
        if not row or row.get("user_id") != user_id:
            return None
        return copy.deepcopy(row)

    def create_program(
        self,
        program: Mapping[str, Any],
        assignments: Sequence[Mapping[str, Any]],
    ) -> tuple[dict[str, Any], list[dict[str, Any]]]:
        created = self._row(program)
        self.programs[created["id"]] = created
        saved: list[dict[str, Any]] = []
        for assignment in assignments:
            row = self._row(
                {**dict(assignment), "user_program_id": created["id"]}
            )
            self.assignments[row["id"]] = row
            saved.append(row)
        return copy.deepcopy(created), copy.deepcopy(saved)

    def update_program(self, program_id: str, fields: Mapping[str, Any]) -> dict[str, Any]:
        row = self.programs[program_id]
        row.update(copy.deepcopy(dict(fields)))
        row["updated_at"] = datetime.now(timezone.utc).isoformat()
        return copy.deepcopy(row)

    def list_assignments(self, program_id: str) -> list[dict[str, Any]]:
        rows = [
            row for row in self.assignments.values() if row["user_program_id"] == program_id
        ]
        rows.sort(key=lambda row: (int(row["day_index"]), int(row["order_index"])))
        return copy.deepcopy(rows)

    def update_assignment(
        self, assignment_id: str, fields: Mapping[str, Any]
    ) -> dict[str, Any]:
        row = self.assignments[assignment_id]
        row.update(copy.deepcopy(dict(fields)))
        row["updated_at"] = datetime.now(timezone.utc).isoformat()
        return copy.deepcopy(row)

    def create_workout_logs(
        self, rows: Sequence[Mapping[str, Any]]
    ) -> list[dict[str, Any]]:
        created = [self._row(row) for row in rows]
        self.workout_logs.extend(created)
        return copy.deepcopy(created)

    def latest_checkin(self, user_id: str) -> dict[str, Any] | None:
        rows = [row for row in self.checkins if row["user_id"] == user_id]
        rows.sort(key=lambda row: str(row.get("submitted_at") or ""), reverse=True)
        return copy.deepcopy(rows[0]) if rows else None

    def list_checkins(self, user_id: str, limit: int = 10) -> list[dict[str, Any]]:
        rows = [row for row in self.checkins if row["user_id"] == user_id]
        rows.sort(key=lambda row: str(row.get("submitted_at") or ""), reverse=True)
        return copy.deepcopy(rows[:limit])

    def create_checkin(self, row: Mapping[str, Any]) -> dict[str, Any]:
        saved = self._row(row)
        self.checkins.append(saved)
        return copy.deepcopy(saved)

    def update_checkin(
        self, checkin_id: str, fields: Mapping[str, Any]
    ) -> dict[str, Any]:
        for row in self.checkins:
            if row["id"] != checkin_id:
                continue
            row.update(copy.deepcopy(dict(fields)))
            row["updated_at"] = datetime.now(timezone.utc).isoformat()
            return copy.deepcopy(row)
        raise KeyError(checkin_id)

    def create_adjustment(self, row: Mapping[str, Any]) -> dict[str, Any]:
        saved = self._row(row)
        self.adjustments.append(saved)
        return copy.deepcopy(saved)

    def list_adjustments(
        self, user_id: str, program_id: str | None = None, limit: int = 50
    ) -> list[dict[str, Any]]:
        rows = [row for row in self.adjustments if row["user_id"] == user_id]
        if program_id:
            rows = [row for row in rows if row["user_program_id"] == program_id]
        rows.sort(key=lambda row: str(row.get("created_at") or ""), reverse=True)
        return copy.deepcopy(rows[:limit])

    def create_transition(self, row: Mapping[str, Any]) -> dict[str, Any]:
        saved = self._row(row)
        self.transitions.append(saved)
        return copy.deepcopy(saved)

    def create_review_flag(self, row: Mapping[str, Any]) -> dict[str, Any]:
        saved = self._row(row)
        self.review_flags.append(saved)
        return copy.deepcopy(saved)

    def latest_change_request(self, user_id: str) -> dict[str, Any] | None:
        rows = [
            row for row in self.change_requests if row.get("user_id") == user_id
        ]
        rows.sort(key=lambda row: str(row.get("created_at") or ""), reverse=True)
        return copy.deepcopy(rows[0]) if rows else None

    def create_change_request(self, row: Mapping[str, Any]) -> dict[str, Any]:
        saved = self._row(row)
        self.change_requests.append(saved)
        return copy.deepcopy(saved)

    def update_change_request(
        self, request_id: str, fields: Mapping[str, Any]
    ) -> dict[str, Any]:
        for row in self.change_requests:
            if row["id"] != request_id:
                continue
            row.update(copy.deepcopy(dict(fields)))
            row["updated_at"] = datetime.now(timezone.utc).isoformat()
            return copy.deepcopy(row)
        raise KeyError(request_id)
