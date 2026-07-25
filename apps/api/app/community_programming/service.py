from __future__ import annotations

import copy
from datetime import date, datetime, timedelta, timezone
from typing import Any, Mapping, Sequence

from .contracts import (
    ChangeRequestTooSoonError,
    CheckInTooEarlyError,
    CommunityIntakeInput,
    DuplicateCheckInError,
    IncompleteWorkoutLogError,
    ProgramAlreadyAssignedError,
    ProgressionAction,
    ScheduleChangeInput,
    WeeklyCheckInInput,
    WorkoutCompletionInput,
)
from .repository import CommunityProgrammingRepository
from .rules import (
    SPLIT_LABELS,
    calculate_next_prescription,
    choose_approved_substitution,
    deload_prescription,
    evaluate_weekly_checkin,
    resolve_split,
    resolve_template_family,
    resolve_template_id,
    restriction_targets_exercise,
    schedule_template_days,
)
from .templates import exercise_catalog, get_template


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _parse_datetime(value: Any) -> datetime | None:
    if isinstance(value, datetime):
        return value if value.tzinfo else value.replace(tzinfo=timezone.utc)
    if not value:
        return None
    try:
        parsed = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
        return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)
    except ValueError:
        return None


def _json_intake(intake: CommunityIntakeInput) -> dict[str, Any]:
    return intake.model_dump(mode="json")


def _adjustment_type(action: ProgressionAction) -> str:
    return {
        ProgressionAction.INCREASE_WEIGHT: "weight_increase",
        ProgressionAction.PROGRESS_VARIATION: "weight_increase",
        ProgressionAction.INCREASE_REPS: "rep_increase",
        ProgressionAction.REDUCE_WEIGHT: "weight_reduction",
        ProgressionAction.HOLD: "hold",
        ProgressionAction.WARNING: "hold",
        ProgressionAction.DELOAD_HOLD: "hold",
    }[action]


class CommunityProgrammingService:
    def __init__(self, repository: CommunityProgrammingRepository) -> None:
        self.repo = repository

    def save_intake(
        self, user_id: str, intake: CommunityIntakeInput
    ) -> dict[str, Any]:
        if self.repo.get_current_program(user_id):
            raise ProgramAlreadyAssignedError("community_program_already_assigned")
        return self.repo.upsert_intake(user_id, _json_intake(intake))

    def get_intake(self, user_id: str) -> dict[str, Any] | None:
        return self.repo.get_intake(user_id)

    def _assignment_rows(
        self,
        *,
        user_id: str,
        template: Mapping[str, Any],
        intake: Mapping[str, Any],
        previous_assignments: Sequence[Mapping[str, Any]] = (),
    ) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
        catalog = exercise_catalog()
        previous_by_exact_id: dict[str, list[Mapping[str, Any]]] = {}
        previous_by_original_id: dict[str, list[Mapping[str, Any]]] = {}
        for previous in previous_assignments:
            active_id = str(previous.get("active_exercise_id") or "")
            original_id = str(previous.get("original_exercise_id") or "")
            if active_id:
                previous_by_exact_id.setdefault(active_id, []).append(previous)
            if original_id:
                previous_by_original_id.setdefault(original_id, []).append(previous)
        used_previous_ids: set[str] = set()

        def first_unused(
            candidates: Sequence[Mapping[str, Any]],
        ) -> Mapping[str, Any] | None:
            return next(
                (
                    candidate
                    for candidate in candidates
                    if str(candidate.get("id") or "") not in used_previous_ids
                ),
                None,
            )

        rows: list[dict[str, Any]] = []
        initial_events: list[dict[str, Any]] = []
        pain_regions = list(intake.get("pain_regions") or [])
        restriction_notes = intake.get("restriction_notes")
        equipment_level = str(intake["equipment_level"])

        for template_day in template.get("days") or []:
            for template_exercise in template_day.get("exercises") or []:
                original = copy.deepcopy(dict(template_exercise))
                definition = copy.deepcopy(original)
                original_id = str(original["exercise_id"])
                active_id: str | None = original_id
                substitution_reason: str | None = None
                disabled = False
                restriction_decision_applied = False

                if bool(intake.get("has_movement_restrictions")) and restriction_targets_exercise(
                    original, str(restriction_notes) if restriction_notes else None
                ):
                    for pain_region in pain_regions:
                        if pain_region not in set(
                            original.get("contraindicated_pain_regions") or []
                        ):
                            continue
                        restriction_decision_applied = True
                        replacement = choose_approved_substitution(
                            exercise=definition,
                            pain_region=str(pain_region),
                            equipment_level=equipment_level,
                            exercise_catalog=catalog,
                        )
                        if replacement:
                            definition = {
                                **copy.deepcopy(dict(replacement)),
                                "exercise_category": original["exercise_category"],
                                "set_count": 2,
                                "minimum_reps": original["minimum_reps"],
                                "maximum_reps": original["maximum_reps"],
                                "order_index": original["order_index"],
                            }
                            active_id = str(replacement["exercise_id"])
                            substitution_reason = (
                                f"Initial {pain_region} movement restriction"
                            )
                            initial_events.append(
                                {
                                    "type": "substitution",
                                    "original_exercise_id": original_id,
                                    "active_exercise_id": active_id,
                                    "pain_region": pain_region,
                                }
                            )
                        else:
                            active_id = None
                            disabled = True
                            substitution_reason = (
                                f"No approved {pain_region}-compatible substitution"
                            )
                            initial_events.append(
                                {
                                    "type": "disabled",
                                    "original_exercise_id": original_id,
                                    "pain_region": pain_region,
                                }
                            )
                        break

                same_original = first_unused(
                    previous_by_original_id.get(original_id, [])
                )
                if (
                    not restriction_decision_applied
                    and same_original
                    and same_original.get("active_exercise_id")
                    and same_original.get("active_exercise_id") != original_id
                    and not bool(same_original.get("disabled"))
                ):
                    active_id = str(same_original["active_exercise_id"])
                    definition = copy.deepcopy(
                        dict(same_original.get("exercise_definition") or definition)
                    )
                    substitution_reason = str(
                        same_original.get("substitution_reason")
                        or "Preserved approved substitution"
                    )
                elif (
                    not restriction_decision_applied
                    and same_original
                    and bool(same_original.get("disabled"))
                ):
                    active_id = None
                    disabled = True
                    definition = copy.deepcopy(
                        dict(same_original.get("exercise_definition") or definition)
                    )
                    substitution_reason = str(
                        same_original.get("substitution_reason")
                        or "Preserved paused exercise"
                    )

                previous = (
                    same_original
                    if same_original
                    and str(same_original.get("active_exercise_id") or "")
                    == str(active_id or "")
                    else first_unused(
                        previous_by_exact_id.get(str(active_id or ""), [])
                    )
                )
                if previous:
                    used_previous_ids.add(str(previous.get("id") or ""))
                row = {
                    "user_id": user_id,
                    "day_index": int(template_day["day_index"]),
                    "order_index": int(original["order_index"]),
                    "original_exercise_id": original_id,
                    "active_exercise_id": active_id,
                    "exercise_definition": definition,
                    "disabled": disabled,
                    "substitution_reason": substitution_reason,
                    "current_weight": (
                        previous.get("current_weight") if previous else None
                    ),
                    "current_target_reps": (
                        int(previous["current_target_reps"])
                        if previous
                        else int(original["minimum_reps"])
                    ),
                    "consecutive_full_misses": (
                        int(previous.get("consecutive_full_misses") or 0)
                        if previous
                        else 0
                    ),
                    "min_reps": int(original["minimum_reps"]),
                    "max_reps": int(original["maximum_reps"]),
                    "weight_increment": float(
                        definition.get("weight_increment") or 0
                    ),
                    "previous_performance": (
                        copy.deepcopy(previous.get("previous_performance"))
                        if previous
                        else None
                    ),
                }
                rows.append(row)
        return rows, initial_events

    def _create_program(
        self,
        *,
        user_id: str,
        intake: Mapping[str, Any],
        previous_assignments: Sequence[Mapping[str, Any]] = (),
    ) -> tuple[dict[str, Any], list[dict[str, Any]], list[dict[str, Any]]]:
        self.repo.seed_templates()
        template_id = resolve_template_id(intake)
        template = get_template(template_id)
        scheduled_days = schedule_template_days(
            template["days"], list(intake["preferred_training_days"])
        )
        assignments, initial_events = self._assignment_rows(
            user_id=user_id,
            template=template,
            intake=intake,
            previous_assignments=previous_assignments,
        )
        program_row = {
            "user_id": user_id,
            "membership_tier": "low_tier",
            "source_type": "community_30_template",
            "template_id": template_id,
            "template_version": int(template["version"]),
            "template_snapshot": template,
            "split_code": template["split_code"],
            "template_family": template["template_family"],
            "status": "active",
            "start_date": date.today().isoformat(),
            "preferred_training_days": list(intake["preferred_training_days"]),
            "program_days": scheduled_days,
            "current_cycle_number": 1,
            "completed_sessions": 0,
            "deload_active": False,
            "deload_remaining_sessions": 0,
            "poor_recovery_streak": 0,
            "declining_performance_streak": 0,
        }
        program, saved_assignments = self.repo.create_program(
            program_row, assignments
        )

        by_original: dict[str, list[dict[str, Any]]] = {}
        for assignment in saved_assignments:
            by_original.setdefault(
                str(assignment["original_exercise_id"]), []
            ).append(assignment)
        for event in initial_events:
            candidates = by_original.get(str(event["original_exercise_id"]), [])
            assignment = candidates.pop(0) if candidates else None
            if not assignment:
                continue
            if event["type"] == "substitution":
                replacement_name = (
                    assignment.get("exercise_definition") or {}
                ).get("display_name", "a safer alternative")
                explanation = (
                    f"We replaced the movement with {replacement_name} "
                    "to avoid the movement causing discomfort."
                )
                adjustment_type = "exercise_substitution"
            else:
                explanation = (
                    "Stop this movement for now. The coaching team needs to "
                    "review a replacement."
                )
                adjustment_type = "exercise_disabled"
                self.repo.create_review_flag(
                    {
                        "user_id": user_id,
                        "user_program_id": program["id"],
                        "exercise_assignment_id": assignment["id"],
                        "reason_code": "no_safe_initial_substitution",
                        "pain_region": event["pain_region"],
                    }
                )
            self.repo.create_adjustment(
                {
                    "user_id": user_id,
                    "user_program_id": program["id"],
                    "exercise_assignment_id": assignment["id"],
                    "adjustment_type": adjustment_type,
                    "previous_value": {
                        "exercise_id": event["original_exercise_id"]
                    },
                    "new_value": {
                        "exercise_id": event.get("active_exercise_id")
                    },
                    "reason_code": "initial_movement_restriction",
                    "explanation": explanation,
                }
            )
        return program, saved_assignments, initial_events

    def assign_program(self, user_id: str) -> dict[str, Any]:
        if self.repo.get_current_program(user_id):
            raise ProgramAlreadyAssignedError("program_already_assigned")
        intake = self.repo.get_intake(user_id)
        if not intake:
            raise ValueError("community_programming_intake_required")
        program, assignments, _ = self._create_program(
            user_id=user_id, intake=intake
        )
        return self._program_view(
            user_id=user_id, program=program, assignments=assignments
        )

    def _exercise_view(
        self, assignment: Mapping[str, Any], *, deload_active: bool
    ) -> dict[str, Any]:
        definition = copy.deepcopy(dict(assignment.get("exercise_definition") or {}))
        current_weight = assignment.get("current_weight")
        prescribed_weight = current_weight
        target = int(assignment["current_target_reps"])
        explanation = (
            f"Choose a weight you expect to complete for at least "
            f"{assignment['min_reps']} clean reps."
            if current_weight is None
            else f"Stay at this weight and aim for {target} reps."
        )
        if deload_active and current_weight is not None:
            prescription = deload_prescription(
                normal_weight=float(current_weight),
                min_reps=int(assignment["min_reps"]),
                available_increment=max(
                    float(assignment.get("weight_increment") or 0), 1.0
                ),
            )
            prescribed_weight = prescription.next_weight
            target = prescription.next_target_reps
            explanation = prescription.explanation
        return {
            **copy.deepcopy(dict(assignment)),
            "exercise": definition,
            "display_name": definition.get("display_name"),
            "prescribed_weight": prescribed_weight,
            "current_target_reps": target,
            "progression_explanation": explanation,
        }

    def _program_view(
        self,
        *,
        user_id: str,
        program: Mapping[str, Any],
        assignments: Sequence[Mapping[str, Any]] | None = None,
        now: datetime | None = None,
    ) -> dict[str, Any]:
        assignments = list(
            assignments
            if assignments is not None
            else self.repo.list_assignments(str(program["id"]))
        )
        by_day: dict[int, list[dict[str, Any]]] = {}
        for assignment in assignments:
            by_day.setdefault(int(assignment["day_index"]), []).append(
                self._exercise_view(
                    assignment,
                    deload_active=bool(program.get("deload_active")),
                )
            )
        days = []
        for raw_day in program.get("program_days") or []:
            day_copy = copy.deepcopy(dict(raw_day))
            day_copy["exercises"] = by_day.get(int(day_copy["day_index"]), [])
            days.append(day_copy)
        completed_sessions = int(program.get("completed_sessions") or 0)
        next_day_index = completed_sessions % max(len(days), 1)
        latest_checkin = self.repo.latest_checkin(user_id)
        checkin_anchor = _parse_datetime(program.get("created_at"))
        if checkin_anchor is None:
            checkin_anchor = _parse_datetime(program.get("start_date"))
        checkin_due = bool(
            checkin_anchor
            and (now or _utcnow()) - checkin_anchor >= timedelta(days=7)
        )
        if latest_checkin:
            last_submitted = _parse_datetime(latest_checkin.get("submitted_at"))
            if last_submitted:
                checkin_due = (now or _utcnow()) - last_submitted >= timedelta(days=7)
        return {
            **copy.deepcopy(dict(program)),
            "split_name": SPLIT_LABELS[resolve_split(len(days))],
            "days": days,
            "next_day_index": next_day_index,
            "next_workout": days[next_day_index] if days else None,
            "check_in_due": checkin_due,
            "recent_adjustments": self.repo.list_adjustments(
                user_id, str(program["id"]), limit=10
            ),
        }

    def current(self, user_id: str, *, now: datetime | None = None) -> dict[str, Any]:
        intake = self.repo.get_intake(user_id)
        program = self.repo.get_current_program(user_id)
        return {
            "intake": intake,
            "program": (
                self._program_view(user_id=user_id, program=program, now=now)
                if program
                else None
            ),
        }

    def change_request_status(
        self, user_id: str, *, now: datetime | None = None
    ) -> dict[str, Any]:
        if not self.repo.get_current_program(user_id):
            raise LookupError("no_active_community_program")
        current_time = now or _utcnow()
        latest = self.repo.latest_change_request(user_id)
        submitted_at = _parse_datetime(latest.get("created_at")) if latest else None
        next_available_at = (
            submitted_at + timedelta(hours=24) if submitted_at else None
        )
        can_request = not next_available_at or current_time >= next_available_at
        return {
            "can_request": can_request,
            "last_submitted_at": submitted_at.isoformat() if submitted_at else None,
            "next_available_at": (
                next_available_at.isoformat()
                if next_available_at and not can_request
                else None
            ),
        }

    def request_change(
        self,
        user_id: str,
        *,
        message: str,
        photo_urls: Sequence[str] = (),
        now: datetime | None = None,
    ) -> dict[str, Any]:
        clean_message = str(message or "").replace("\r\n", "\n").strip()
        if len(clean_message) < 10:
            raise ValueError("Tell us what you want changed (at least 10 characters).")
        if len(clean_message) > 2000:
            raise ValueError("Keep your change request under 2,000 characters.")
        clean_photos = [
            str(url).strip() for url in photo_urls if str(url).strip()
        ]
        if len(clean_photos) > 4:
            raise ValueError("You can attach up to 4 photos.")

        current_time = now or _utcnow()
        status = self.change_request_status(user_id, now=current_time)
        if not status["can_request"]:
            raise ChangeRequestTooSoonError(
                "You can send one program change request every 24 hours."
            )

        program = self.repo.get_current_program(user_id)
        if not program:
            raise LookupError("no_active_community_program")
        program_view = self._program_view(
            user_id=user_id, program=program, now=current_time
        )
        snapshot = {
            "program_id": str(program_view["id"]),
            "template_id": str(program_view["template_id"]),
            "split_code": str(program_view["split_code"]),
            "split_name": str(program_view["split_name"]),
            "completed_sessions": int(
                program_view.get("completed_sessions") or 0
            ),
            "deload_active": bool(program_view.get("deload_active")),
            "days": [
                {
                    "day_index": int(day["day_index"]),
                    "day_name": str(day["day_name"]),
                    "scheduled_weekday": str(day["scheduled_weekday"]),
                    "exercises": [
                        {
                            "name": str(exercise["display_name"]),
                            "sets": 2,
                            "rep_range": (
                                f"{int(exercise['min_reps'])}-"
                                f"{int(exercise['max_reps'])}"
                            ),
                            "prescribed_weight": exercise.get(
                                "prescribed_weight"
                            ),
                            "disabled": bool(exercise.get("disabled")),
                        }
                        for exercise in day.get("exercises") or []
                    ],
                }
                for day in program_view.get("days") or []
            ],
        }
        request = self.repo.create_change_request(
            {
                "user_id": user_id,
                "user_program_id": program["id"],
                "message": clean_message,
                "photo_urls": clean_photos,
                "program_snapshot": snapshot,
                "email_status": "pending",
                "created_at": current_time.isoformat(),
            }
        )
        return {
            "request": request,
            "program": program_view,
            "next_available_at": (
                current_time + timedelta(hours=24)
            ).isoformat(),
        }

    def mark_change_request_email(
        self,
        request_id: str,
        *,
        sent: bool,
        error: str | None = None,
    ) -> None:
        fields: dict[str, Any] = {
            "email_status": "sent" if sent else "failed",
            "email_error": None if sent else str(error or "")[:500],
        }
        if sent:
            fields["emailed_at"] = _utcnow().isoformat()
        self.repo.update_change_request(request_id, fields)

    def next_workout(self, user_id: str) -> dict[str, Any]:
        program = self.repo.get_current_program(user_id)
        if not program:
            raise LookupError("no_active_community_program")
        view = self._program_view(user_id=user_id, program=program)
        workout = view["next_workout"]
        workout_id = (
            f"{program['id']}:{workout['day_index']}" if workout is not None else None
        )
        return {
            "program_id": program["id"],
            "session_index": int(program.get("completed_sessions") or 0),
            "deload_active": bool(program.get("deload_active")),
            "workout_id": workout_id,
            "workout": workout,
        }

    def _substitute_assignment(
        self,
        *,
        user_id: str,
        program_id: str,
        assignment: Mapping[str, Any],
        pain_region: str,
        reason_code: str,
    ) -> dict[str, Any]:
        intake = self.repo.get_intake(user_id)
        if not intake:
            raise RuntimeError("community_intake_missing")
        definition = dict(assignment.get("exercise_definition") or {})
        replacement = choose_approved_substitution(
            exercise=definition,
            pain_region=pain_region,
            equipment_level=str(intake["equipment_level"]),
            exercise_catalog=exercise_catalog(),
        )
        if replacement:
            replacement_definition = {
                **copy.deepcopy(dict(replacement)),
                "exercise_category": definition.get("exercise_category"),
                "set_count": 2,
                "minimum_reps": int(assignment["min_reps"]),
                "maximum_reps": int(assignment["max_reps"]),
                "order_index": int(assignment["order_index"]),
            }
            updated = self.repo.update_assignment(
                str(assignment["id"]),
                {
                    "active_exercise_id": replacement["exercise_id"],
                    "exercise_definition": replacement_definition,
                    "substitution_reason": f"{pain_region} pain reported",
                    "current_weight": None,
                    "current_target_reps": int(assignment["min_reps"]),
                    "consecutive_full_misses": 0,
                },
            )
            explanation = (
                f"We replaced {definition.get('display_name', 'the exercise')} with "
                f"{replacement['display_name']} to avoid the movement causing discomfort."
            )
            self.repo.create_adjustment(
                {
                    "user_id": user_id,
                    "user_program_id": program_id,
                    "exercise_assignment_id": assignment["id"],
                    "adjustment_type": "exercise_substitution",
                    "previous_value": {
                        "exercise_id": assignment.get("active_exercise_id")
                    },
                    "new_value": {"exercise_id": replacement["exercise_id"]},
                    "reason_code": reason_code,
                    "explanation": explanation,
                }
            )
            return {
                "action": "exercise_substitution",
                "exercise_assignment_id": assignment["id"],
                "replacement_exercise_id": replacement["exercise_id"],
                "explanation": explanation,
                "assignment": updated,
            }

        updated = self.repo.update_assignment(
            str(assignment["id"]),
            {
                "active_exercise_id": None,
                "disabled": True,
                "substitution_reason": f"No safe substitution for {pain_region}",
            },
        )
        explanation = (
            "Stop this movement for now. The coaching team needs to review a replacement."
        )
        self.repo.create_adjustment(
            {
                "user_id": user_id,
                "user_program_id": program_id,
                "exercise_assignment_id": assignment["id"],
                "adjustment_type": "exercise_disabled",
                "previous_value": {
                    "exercise_id": assignment.get("active_exercise_id")
                },
                "new_value": {"exercise_id": None},
                "reason_code": reason_code,
                "explanation": explanation,
            }
        )
        self.repo.create_review_flag(
            {
                "user_id": user_id,
                "user_program_id": program_id,
                "exercise_assignment_id": assignment["id"],
                "reason_code": "no_safe_approved_substitution",
                "pain_region": pain_region,
            }
        )
        return {
            "action": "exercise_disabled",
            "exercise_assignment_id": assignment["id"],
            "replacement_exercise_id": None,
            "explanation": explanation,
            "assignment": updated,
        }

    def complete_workout(
        self, user_id: str, completion: WorkoutCompletionInput
    ) -> dict[str, Any]:
        program = self.repo.get_program(completion.program_id, user_id)
        if not program or program.get("status") not in {"active", "deload"}:
            raise LookupError("active_community_program_not_found")
        session_index = int(program.get("completed_sessions") or 0)
        program_days = list(program.get("program_days") or [])
        if not program_days:
            raise LookupError("community_program_has_no_workouts")
        expected_day_index = int(
            program_days[session_index % len(program_days)]["day_index"]
        )
        if completion.day_index != expected_day_index:
            raise IncompleteWorkoutLogError("workout_not_next_in_sequence")
        assignments = self.repo.list_assignments(completion.program_id)
        expected = [
            assignment
            for assignment in assignments
            if int(assignment["day_index"]) == completion.day_index
            and not bool(assignment.get("disabled"))
        ]
        by_id = {str(assignment["id"]): assignment for assignment in expected}
        log_by_id = {
            log.exercise_assignment_id: log for log in completion.exercises
        }
        if len(log_by_id) != len(completion.exercises):
            raise IncompleteWorkoutLogError("duplicate_exercise_log")
        if set(log_by_id) != set(by_id):
            raise IncompleteWorkoutLogError(
                "Both working sets are required for every active exercise."
            )

        deload_active = bool(program.get("deload_active"))
        saved_log_rows: list[dict[str, Any]] = []
        progression_results: list[dict[str, Any]] = []
        pain_results: list[dict[str, Any]] = []

        for assignment in expected:
            assignment_id = str(assignment["id"])
            log = log_by_id[assignment_id]
            normal_weight = (
                float(assignment["current_weight"])
                if assignment.get("current_weight") is not None
                else float(log.completed_weight)
            )
            if deload_active:
                result = deload_prescription(
                    normal_weight=normal_weight,
                    min_reps=int(assignment["min_reps"]),
                    available_increment=max(
                        float(assignment.get("weight_increment") or 0), 1.0
                    ),
                )
            else:
                definition = assignment.get("exercise_definition") or {}
                result = calculate_next_prescription(
                    min_reps=int(assignment["min_reps"]),
                    max_reps=int(assignment["max_reps"]),
                    current_target_reps=int(assignment["current_target_reps"]),
                    current_weight=float(log.completed_weight),
                    set_1_reps=log.set_1_reps,
                    set_2_reps=log.set_2_reps,
                    consecutive_full_misses=int(
                        assignment.get("consecutive_full_misses") or 0
                    ),
                    weight_increment=float(
                        assignment.get("weight_increment") or 0
                    ),
                    progression_ids=list(definition.get("progression_ids") or []),
                )
                update_fields: dict[str, Any] = {
                    "current_weight": result.next_weight,
                    "current_target_reps": result.next_target_reps,
                    "consecutive_full_misses": result.consecutive_full_misses,
                    "previous_performance": {
                        "weight": log.completed_weight,
                        "set_1_reps": log.set_1_reps,
                        "set_2_reps": log.set_2_reps,
                        "completed_at": _utcnow().isoformat(),
                    },
                }
                if result.next_exercise_id:
                    next_definition = exercise_catalog().get(result.next_exercise_id)
                    if next_definition:
                        update_fields.update(
                            {
                                "active_exercise_id": result.next_exercise_id,
                                "exercise_definition": {
                                    **next_definition,
                                    "exercise_category": definition.get(
                                        "exercise_category"
                                    ),
                                    "set_count": 2,
                                    "minimum_reps": assignment["min_reps"],
                                    "maximum_reps": assignment["max_reps"],
                                    "order_index": assignment["order_index"],
                                },
                                "current_weight": None,
                            }
                        )
                self.repo.update_assignment(assignment_id, update_fields)
                self.repo.create_adjustment(
                    {
                        "user_id": user_id,
                        "user_program_id": completion.program_id,
                        "exercise_assignment_id": assignment_id,
                        "adjustment_type": _adjustment_type(result.action),
                        "previous_value": {
                            "weight": log.completed_weight,
                            "target_reps": assignment["current_target_reps"],
                        },
                        "new_value": {
                            "weight": result.next_weight,
                            "target_reps": result.next_target_reps,
                            "exercise_id": result.next_exercise_id,
                        },
                        "reason_code": result.action.value,
                        "explanation": result.explanation,
                    }
                )

            saved_log_rows.append(
                {
                    "user_id": user_id,
                    "user_program_id": completion.program_id,
                    "session_index": session_index,
                    "program_day_index": completion.day_index,
                    "exercise_assignment_id": assignment_id,
                    "prescribed_weight": (
                        result.next_weight if deload_active else normal_weight
                    ),
                    "prescribed_min_reps": int(assignment["min_reps"]),
                    "prescribed_max_reps": int(assignment["max_reps"]),
                    "completed_weight": log.completed_weight,
                    "set_1_reps": log.set_1_reps,
                    "set_2_reps": log.set_2_reps,
                    "pain_reported": log.pain_reported,
                    "pain_region": log.pain_region,
                    "note": log.note,
                    "progression_action": result.action.value,
                    "progression_explanation": result.explanation,
                }
            )
            progression_results.append(
                {
                    "exercise_assignment_id": assignment_id,
                    **result.model_dump(mode="json"),
                }
            )
            if log.pain_reported and log.pain_region:
                pain_results.append(
                    self._substitute_assignment(
                        user_id=user_id,
                        program_id=completion.program_id,
                        assignment=assignment,
                        pain_region=log.pain_region,
                        reason_code="workout_pain_report",
                    )
                )

        logs = self.repo.create_workout_logs(saved_log_rows)
        program_patch: dict[str, Any] = {"completed_sessions": session_index + 1}
        if deload_active:
            remaining = max(int(program.get("deload_remaining_sessions") or 0) - 1, 0)
            program_patch["deload_remaining_sessions"] = remaining
            if remaining == 0:
                program_patch.update(
                    {
                        "deload_active": False,
                        "deload_start_date": None,
                        "status": "active",
                    }
                )
                self.repo.create_adjustment(
                    {
                        "user_id": user_id,
                        "user_program_id": completion.program_id,
                        "adjustment_type": "deload_complete",
                        "previous_value": {"deload_active": True},
                        "new_value": {"deload_active": False},
                        "reason_code": "scheduled_deload_completed",
                        "explanation": "Your lighter week is complete. Resume your previous working weights.",
                    }
                )
        updated_program = self.repo.update_program(completion.program_id, program_patch)
        return {
            "program": self._program_view(
                user_id=user_id, program=updated_program
            ),
            "logs": logs,
            "progression_results": progression_results,
            "pain_adjustments": pain_results,
        }

    def _change_schedule(
        self,
        *,
        user_id: str,
        change: ScheduleChangeInput,
        reason_code: str,
    ) -> dict[str, Any]:
        intake = self.repo.get_intake(user_id)
        old_program = self.repo.get_current_program(user_id)
        if not intake or not old_program:
            raise LookupError("active_community_program_not_found")
        old_assignments = self.repo.list_assignments(str(old_program["id"]))
        updated_intake = {
            **intake,
            "training_days_per_week": change.training_days_per_week,
            "preferred_training_days": change.preferred_training_days,
        }
        updated_intake.pop("id", None)
        updated_intake.pop("created_at", None)
        updated_intake.pop("updated_at", None)
        updated_intake.pop("user_id", None)
        updated_intake.pop("membership_tier", None)
        self.repo.upsert_intake(user_id, updated_intake)

        old_status = str(old_program["status"])
        self.repo.update_program(str(old_program["id"]), {"status": "replaced"})
        try:
            new_program, new_assignments, _ = self._create_program(
                user_id=user_id,
                intake=updated_intake,
                previous_assignments=old_assignments,
            )
        except Exception:
            self.repo.update_program(str(old_program["id"]), {"status": old_status})
            raise

        carried_state = {
            "poor_recovery_streak": int(
                old_program.get("poor_recovery_streak") or 0
            ),
            "declining_performance_streak": int(
                old_program.get("declining_performance_streak") or 0
            ),
            "current_cycle_number": int(
                old_program.get("current_cycle_number") or 1
            ),
        }
        if bool(old_program.get("deload_active")):
            carried_state.update(
                {
                    "deload_active": True,
                    "deload_start_date": old_program.get("deload_start_date"),
                    "deload_remaining_sessions": change.training_days_per_week,
                    "status": "deload",
                }
            )
        new_program = self.repo.update_program(
            str(new_program["id"]), carried_state
        )

        preserved = [
            str(new_assignment["active_exercise_id"])
            for new_assignment in new_assignments
            if new_assignment.get("current_weight") is not None
        ]
        explanation = (
            f"Your schedule changed, so your next week will use a "
            f"{change.training_days_per_week}-day program."
        )
        self.repo.create_transition(
            {
                "user_id": user_id,
                "previous_program_id": old_program["id"],
                "next_program_id": new_program["id"],
                "previous_split_code": old_program["split_code"],
                "next_split_code": new_program["split_code"],
                "reason_code": reason_code,
                "progression_history_preserved": preserved,
            }
        )
        self.repo.create_adjustment(
            {
                "user_id": user_id,
                "user_program_id": new_program["id"],
                "adjustment_type": "split_change",
                "previous_value": {
                    "split_code": old_program["split_code"],
                    "training_days": len(old_program.get("program_days") or []),
                },
                "new_value": {
                    "split_code": new_program["split_code"],
                    "training_days": change.training_days_per_week,
                },
                "reason_code": reason_code,
                "explanation": explanation,
            }
        )
        return {
            "action": "split_change",
            "explanation": explanation,
            "program": self._program_view(
                user_id=user_id,
                program=new_program,
                assignments=new_assignments,
            ),
        }

    def change_schedule(
        self, user_id: str, change: ScheduleChangeInput
    ) -> dict[str, Any]:
        current = self.repo.get_current_program(user_id)
        if not current:
            raise LookupError("active_community_program_not_found")
        if int(change.training_days_per_week) == len(
            current.get("program_days") or []
        ):
            scheduled = schedule_template_days(
                current.get("program_days") or [],
                change.preferred_training_days,
            )
            updated = self.repo.update_program(
                str(current["id"]),
                {
                    "preferred_training_days": change.preferred_training_days,
                    "program_days": scheduled,
                },
            )
            intake = self.repo.get_intake(user_id)
            if intake:
                payload = {
                    key: value
                    for key, value in intake.items()
                    if key
                    not in {
                        "id",
                        "user_id",
                        "membership_tier",
                        "created_at",
                        "updated_at",
                    }
                }
                payload["preferred_training_days"] = change.preferred_training_days
                self.repo.upsert_intake(user_id, payload)
            return {
                "action": "schedule_updated",
                "explanation": "Your workouts were moved to the selected days.",
                "program": self._program_view(user_id=user_id, program=updated),
            }
        return self._change_schedule(
            user_id=user_id, change=change, reason_code="member_schedule_change"
        )

    def submit_checkin(
        self,
        user_id: str,
        checkin: WeeklyCheckInInput,
        *,
        now: datetime | None = None,
    ) -> dict[str, Any]:
        now = now or _utcnow()
        program = self.repo.get_current_program(user_id)
        if not program:
            raise LookupError("active_community_program_not_found")
        latest = self.repo.latest_checkin(user_id)
        if latest:
            submitted = _parse_datetime(latest.get("submitted_at"))
            if submitted:
                elapsed = now - submitted
                if elapsed < timedelta(hours=1):
                    raise DuplicateCheckInError("duplicate_checkin")
                if elapsed < timedelta(days=7):
                    raise CheckInTooEarlyError("checkin_available_every_seven_days")
        else:
            assigned_at = _parse_datetime(program.get("created_at"))
            if assigned_at is None:
                assigned_at = _parse_datetime(program.get("start_date"))
            if assigned_at and now - assigned_at < timedelta(days=7):
                raise CheckInTooEarlyError("checkin_available_every_seven_days")

        decision = evaluate_weekly_checkin(
            performance_trend=checkin.performance_trend.value,
            recovery_rating=checkin.recovery_rating.value,
            previous_poor_recovery_streak=int(
                program.get("poor_recovery_streak") or 0
            ),
            previous_declining_performance_streak=int(
                program.get("declining_performance_streak") or 0
            ),
        )
        program_patch: dict[str, Any] = {
            "poor_recovery_streak": decision.poor_recovery_streak,
            "declining_performance_streak": decision.declining_performance_streak,
        }
        actions: list[dict[str, Any]] = [
            {"action": decision.action, "explanation": decision.explanation}
        ]
        explanations = [decision.explanation]
        if decision.action == "schedule_deload":
            program_patch.update(
                {
                    "deload_active": True,
                    "deload_start_date": date.today().isoformat(),
                    "deload_remaining_sessions": len(
                        program.get("program_days") or []
                    ),
                    "status": "deload",
                }
            )
            self.repo.create_adjustment(
                {
                    "user_id": user_id,
                    "user_program_id": program["id"],
                    "adjustment_type": "deload",
                    "previous_value": {"deload_active": False},
                    "new_value": {"deload_active": True, "weight_percent": 60},
                    "reason_code": "two_consecutive_poor_recovery_checkins",
                    "explanation": decision.explanation,
                }
            )
        updated_program = self.repo.update_program(str(program["id"]), program_patch)

        assignments = self.repo.list_assignments(str(program["id"]))
        by_assignment_id = {
            str(assignment["id"]): assignment for assignment in assignments
        }
        by_exercise_id = {
            str(assignment.get("active_exercise_id")): assignment
            for assignment in assignments
            if assignment.get("active_exercise_id")
        }
        if checkin.joint_pain_reported:
            pain_region = checkin.pain_regions[0]
            for painful_id in checkin.painful_exercise_ids:
                assignment = by_assignment_id.get(painful_id) or by_exercise_id.get(
                    painful_id
                )
                if not assignment:
                    continue
                pain_result = self._substitute_assignment(
                    user_id=user_id,
                    program_id=str(program["id"]),
                    assignment=assignment,
                    pain_region=pain_region,
                    reason_code="weekly_checkin_pain",
                )
                actions.append(pain_result)
                explanations.append(pain_result["explanation"])

            previous_checkins = self.repo.list_checkins(user_id, limit=2)
            persistent = any(
                pain_region in set(previous.get("pain_regions") or [])
                for previous in previous_checkins
                if previous.get("joint_pain_reported")
            )
            if persistent:
                self.repo.create_review_flag(
                    {
                        "user_id": user_id,
                        "user_program_id": program["id"],
                        "reason_code": "persistent_joint_pain",
                        "pain_region": pain_region,
                    }
                )
                actions.append(
                    {
                        "action": "coach_review",
                        "explanation": (
                            "Repeated discomfort was flagged for the coaching "
                            "team to review."
                        ),
                    }
                )
                explanations.append(actions[-1]["explanation"])

        checkin_row = {
            "user_id": user_id,
            "user_program_id": program["id"],
            "workouts_completed": checkin.workouts_completed,
            "performance_trend": checkin.performance_trend.value,
            "recovery_rating": checkin.recovery_rating.value,
            "joint_pain_reported": checkin.joint_pain_reported,
            "pain_regions": checkin.pain_regions,
            "painful_exercise_ids": checkin.painful_exercise_ids,
            "pain_note": checkin.pain_note,
            "requested_training_days": checkin.requested_training_days,
            "resulting_actions": actions,
            "explanation": " ".join(dict.fromkeys(explanations)),
            "submitted_at": now.isoformat(),
        }
        saved_checkin = self.repo.create_checkin(checkin_row)

        schedule_result = None
        if (
            not checkin.can_train_same_days
            and checkin.requested_training_days
            and checkin.preferred_training_days
        ):
            schedule_result = self._change_schedule(
                user_id=user_id,
                change=ScheduleChangeInput(
                    training_days_per_week=checkin.requested_training_days,
                    preferred_training_days=checkin.preferred_training_days,
                ),
                reason_code="weekly_checkin_schedule_change",
            )
            actions.append(
                {
                    "action": schedule_result["action"],
                    "explanation": schedule_result["explanation"],
                }
            )
            explanations.append(schedule_result["explanation"])
            saved_checkin = self.repo.update_checkin(
                str(saved_checkin["id"]),
                {
                    "resulting_actions": actions,
                    "explanation": " ".join(dict.fromkeys(explanations)),
                },
            )
        return {
            "check_in": saved_checkin,
            "actions": actions,
            "program": (
                schedule_result["program"]
                if schedule_result
                else self._program_view(
                    user_id=user_id, program=updated_program
                )
            ),
        }

    def adjustments(self, user_id: str, limit: int = 50) -> list[dict[str, Any]]:
        return self.repo.list_adjustments(user_id, limit=limit)
