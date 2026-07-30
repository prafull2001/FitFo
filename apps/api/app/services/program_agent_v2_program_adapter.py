"""Adapt Program Agent V2 weeks into coach/client program UI shapes."""

from __future__ import annotations

from typing import Any, Mapping, Sequence

from app.services.program_agent_v2_adaptation_contracts import AdaptedWeekTwo
from app.services.program_agent_v2_exercise_catalog import get_v2_exercise
from app.services.program_agent_v2_quality_contracts import ReviewedInitialWeek


def _exercise_display_name(exercise_id: str) -> str:
    try:
        return get_v2_exercise(exercise_id).name
    except Exception:  # noqa: BLE001 — adapter must not fail the editor
        return exercise_id.replace("_", " ").title()


def _rep_range_label(rep_range: Any) -> str:
    raw = getattr(rep_range, "value", rep_range)
    text = str(raw or "").strip()
    if not text:
        return "8-12"
    return text.replace("_", "-")


def _exercise_review_warnings(
    review_reasons: Sequence[str],
) -> dict[tuple[str, str, str], str]:
    """Map selected-exercise pain warnings to coach-editor rows."""
    out: dict[tuple[str, str, str], str] = {}
    prefix = "candidate_warning: "
    marker = "pain_region_overlap:"
    for reason in review_reasons:
        if not isinstance(reason, str) or not reason.startswith(prefix):
            continue
        payload = reason[len(prefix) :]
        if ": " not in payload:
            continue
        location, warning = payload.split(": ", 1)
        if not warning.startswith(marker):
            continue
        parts = location.split("/")
        if len(parts) != 3 or not all(parts):
            continue
        region = warning[len(marker) :].strip().replace("_", " ")
        if not region:
            continue
        out[(parts[0], parts[1], parts[2])] = (
            f"{region.title()} pain needs review for this exercise — "
            "substitute it if it aggravates the client."
        )
    return out


def _append_pain_limited_placeholders(
    workouts: list[dict[str, Any]],
    *,
    reviewed: ReviewedInitialWeek,
    review_reasons: Sequence[str],
    lifecycle_program_id: str,
    week_revision_id: str,
    week_number: int,
) -> None:
    """Add coach-only blank rows for omitted pain-limited slots."""
    role_by_slot: dict[str, str] = {}
    prefix = "pain_limited_role_unavailable: "
    for reason in review_reasons:
        if not isinstance(reason, str) or not reason.startswith(prefix):
            continue
        parts = reason[len(prefix) :].split("/", 1)
        if len(parts) == 2 and all(parts):
            role_by_slot[parts[0]] = parts[1]

    workouts_by_id = {
        str(workout.get("workout_id") or ""): workout for workout in workouts
    }
    for key in reviewed.assembled.provenance.omitted_slot_ids:
        if "/" not in key:
            continue
        workout_id, slot_id = key.split("/", 1)
        role_id = role_by_slot.get(slot_id)
        workout = workouts_by_id.get(workout_id)
        if not role_id or workout is None:
            continue
        workout.setdefault("exercises", []).append(
            {
                "name": "",
                "sets": "",
                "reps": "",
                "notes": "",
                "slot_id": slot_id,
                "role_id": role_id,
                "program_agent_version": 2,
                "lifecycle_program_id": lifecycle_program_id,
                "week_revision_id": week_revision_id,
                "week_number": week_number,
                "workout_id": workout_id,
                "coach_review_warning": (
                    "No pain-safe catalog match for this slot — choose a "
                    "substitute manually or leave it blank."
                ),
            }
        )


def _slot_to_exercise(
    slot: Any,
    *,
    workout_id: str,
    lifecycle_program_id: str,
    week_revision_id: str,
    week_number: int,
    client_safe: bool,
    coach_review_warning: str | None = None,
) -> dict[str, Any]:
    exercise_id = str(slot.exercise_id)
    role_id = getattr(slot.role_id, "value", slot.role_id)
    row: dict[str, Any] = {
        "name": _exercise_display_name(exercise_id),
        "sets": str(int(slot.sets)),
        "reps": _rep_range_label(slot.rep_range),
        "notes": "Work to failure on working sets." if not client_safe else "",
        "exercise_id": exercise_id,
        "slot_id": str(slot.slot_id),
        "role_id": str(role_id),
        "program_agent_version": 2,
        "lifecycle_program_id": lifecycle_program_id,
        "week_revision_id": week_revision_id,
        "week_number": week_number,
        "workout_id": workout_id,
    }
    if not client_safe:
        reason = getattr(slot, "selection_reason", None) or getattr(slot, "rationale", None)
        if reason:
            row["selection_reason"] = str(reason)
        if coach_review_warning:
            row["coach_review_warning"] = coach_review_warning
    return row


def _workout_to_view(
    workout: Any,
    *,
    lifecycle_program_id: str,
    week_revision_id: str,
    week_number: int,
    client_safe: bool,
    exercise_review_warnings: Mapping[tuple[str, str, str], str] | None = None,
) -> dict[str, Any]:
    workout_id = str(workout.workout_id)
    exercises = tuple(getattr(workout, "exercises", ()) or ())
    return {
        "day": int(workout.day_index),
        "name": str(workout.name),
        # Workout note stays empty — it's the coach's field, not a place for
        # internal assembly provenance (the rationale lives on the artifact).
        "note": None,
        "workout_id": workout_id,
        "program_agent_version": 2,
        "lifecycle_program_id": lifecycle_program_id,
        "week_revision_id": week_revision_id,
        "week_number": week_number,
        "exercises": [
            _slot_to_exercise(
                slot,
                workout_id=workout_id,
                lifecycle_program_id=lifecycle_program_id,
                week_revision_id=week_revision_id,
                week_number=week_number,
                client_safe=client_safe,
                coach_review_warning=(
                    (exercise_review_warnings or {}).get(
                        (
                            workout_id,
                            str(slot.slot_id),
                            str(slot.exercise_id),
                        )
                    )
                ),
            )
            for slot in exercises
        ],
    }


def reviewed_week_to_coach_program_view(
    reviewed: ReviewedInitialWeek,
    *,
    lifecycle_program_id: str,
    week_revision_id: str,
    requires_coach_review: bool = False,
    review_reasons: tuple[str, ...] = (),
    lifecycle_status: str = "pending_approval",
) -> dict[str, Any]:
    proposal = reviewed.assembled.proposal
    week_number = 1
    exercise_warnings = _exercise_review_warnings(review_reasons)
    workouts = [
        _workout_to_view(
            w,
            lifecycle_program_id=lifecycle_program_id,
            week_revision_id=week_revision_id,
            week_number=week_number,
            client_safe=False,
            exercise_review_warnings=exercise_warnings,
        )
        for w in proposal.week.workouts
    ]
    _append_pain_limited_placeholders(
        workouts,
        reviewed=reviewed,
        review_reasons=review_reasons,
        lifecycle_program_id=lifecycle_program_id,
        week_revision_id=week_revision_id,
        week_number=week_number,
    )
    warnings = list(proposal.warnings or ())
    if requires_coach_review:
        warnings.extend(review_reasons)
    return {
        "name": str(proposal.program_name),
        "description": "Program Agent V2 Week 1 — pending coach publish.",
        "coach_notes": "; ".join(review_reasons) if review_reasons else "",
        "weeks": [
            {
                "week": week_number,
                "label": "Week 1",
                "status": lifecycle_status,
                "workouts": workouts,
            }
        ],
        "warnings": warnings,
        "model": "program_agent_v2",
        "program_agent_version": 2,
        "lifecycle_program_id": lifecycle_program_id,
        "week_revision_id": week_revision_id,
        "week_number": week_number,
        "lifecycle_status": lifecycle_status,
        "requires_coach_review": bool(requires_coach_review),
        "review_reasons": list(review_reasons),
    }


def adapted_week_to_coach_program_view(
    adapted: AdaptedWeekTwo,
    *,
    lifecycle_program_id: str,
    week_revision_id: str,
    requires_coach_review: bool = False,
    review_reasons: tuple[str, ...] = (),
    lifecycle_status: str = "pending_approval",
) -> dict[str, Any]:
    proposal = adapted.proposal
    week_number = int(proposal.week_number)
    exercise_warnings = _exercise_review_warnings(review_reasons)
    workouts = [
        _workout_to_view(
            w,
            lifecycle_program_id=lifecycle_program_id,
            week_revision_id=week_revision_id,
            week_number=week_number,
            client_safe=False,
            exercise_review_warnings=exercise_warnings,
        )
        for w in proposal.workouts
    ]
    warnings = list(proposal.warnings or ())
    if requires_coach_review:
        warnings.extend(review_reasons)
    return {
        "name": str(proposal.program_name),
        "description": f"Program Agent V2 Week {week_number} — pending coach publish.",
        "coach_notes": str(proposal.adaptation_summary or ""),
        "weeks": [
            {
                "week": week_number,
                "label": str(proposal.label),
                "status": lifecycle_status,
                "workouts": workouts,
            }
        ],
        "warnings": warnings,
        "model": "program_agent_v2",
        "program_agent_version": 2,
        "lifecycle_program_id": lifecycle_program_id,
        "week_revision_id": week_revision_id,
        "week_number": week_number,
        "lifecycle_status": lifecycle_status,
        "requires_coach_review": bool(requires_coach_review),
        "review_reasons": list(review_reasons),
    }


def active_v2_week_to_client_program_view(
    *,
    source: ReviewedInitialWeek | AdaptedWeekTwo,
    lifecycle_program_id: str,
    week_revision_id: str,
    program_name: str | None = None,
) -> dict[str, Any]:
    if isinstance(source, ReviewedInitialWeek):
        proposal = source.assembled.proposal
        week_number = 1
        label = "Week 1"
        workouts_src = proposal.week.workouts
        name = program_name or str(proposal.program_name)
    else:
        proposal = source.proposal
        week_number = int(proposal.week_number)
        label = str(proposal.label)
        workouts_src = proposal.workouts
        name = program_name or str(proposal.program_name)

    workouts = [
        _workout_to_view(
            w,
            lifecycle_program_id=lifecycle_program_id,
            week_revision_id=week_revision_id,
            week_number=week_number,
            client_safe=True,
        )
        for w in workouts_src
    ]
    return {
        "id": f"v2:{lifecycle_program_id}:w{week_number}",
        "name": name,
        "description": None,
        "status": "active",
        "is_template": False,
        "program_agent_version": 2,
        "lifecycle_program_id": lifecycle_program_id,
        "week_revision_id": week_revision_id,
        "week_number": week_number,
        "weeks": [
            {
                "week": week_number,
                "label": label,
                "status": "active",
                "workouts": workouts,
            }
        ],
    }


def strip_internal_fields(view: Mapping[str, Any]) -> dict[str, Any]:
    """Defensive client strip for accidental coach fields."""
    blocked = {
        "model_decision",
        "quality_diagnostics",
        "candidate_bundle",
        "adaptation_provenance",
        "compiled_results",
        "source_context",
        "selection_reason",
        "coach_review_warning",
    }
    out = {k: v for k, v in dict(view).items() if k not in blocked}
    weeks = []
    for week in out.get("weeks") or []:
        if not isinstance(week, dict):
            continue
        workouts = []
        for workout in week.get("workouts") or []:
            if not isinstance(workout, dict):
                continue
            exercises = []
            for ex in workout.get("exercises") or []:
                if not isinstance(ex, dict):
                    continue
                if not str(ex.get("name") or "").strip() and ex.get(
                    "coach_review_warning"
                ):
                    continue
                exercises.append({k: v for k, v in ex.items() if k not in blocked})
            workouts.append({**workout, "exercises": exercises, "note": None})
        weeks.append({**week, "workouts": workouts})
    out["weeks"] = weeks
    out.pop("coach_notes", None)
    out.pop("review_reasons", None)
    return out


__all__ = [
    "active_v2_week_to_client_program_view",
    "adapted_week_to_coach_program_view",
    "reviewed_week_to_coach_program_view",
    "strip_internal_fields",
]
