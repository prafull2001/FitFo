"""Rolling week generation: unlock the next program week after a weekly check-in."""

from __future__ import annotations

import logging
from datetime import datetime, timezone
from typing import Any, Dict, Mapping, Optional, Sequence

from app.services import (
    client_training_profile as ctp,
    coaching_goal_anchors as ga,
    coaching_programs,
    coaching_template_adapter as tpl_adapter,
    coaching_template_library as tpl_lib,
    coaching_weekly_adjustments as wa,
)
from app.services.coaching_db import get_coaching_supabase
from app.services.coaching_program_schedule import schedule_program_week

_LOG = logging.getLogger(__name__)


def _generated_through(weeks: Sequence[Mapping[str, Any]]) -> int:
    highest = 0
    for w in weeks:
        if not isinstance(w, Mapping):
            continue
        status = str(w.get("status") or tpl_adapter.WEEK_STATUS_GENERATED)
        if status == tpl_adapter.WEEK_STATUS_LOCKED:
            continue
        if w.get("workouts"):
            highest = max(highest, int(w.get("week") or 0))
    return highest


def _questionnaire_from_checkin(row: Mapping[str, Any]) -> dict:
    q = row.get("questionnaire")
    return dict(q) if isinstance(q, dict) else {}


def _workout_logs_for_week(
    profile_id: str,
    program_id: str,
    week_number: int,
) -> list[dict]:
    """Best-effort pull of logged sets for the completed week."""
    from app.services import supabase_db

    logs: list[dict] = []
    try:
        rows = supabase_db.fetch_lift_set_logs_latest_snapshot(profile_id)
    except Exception:  # noqa: BLE001
        rows = []
    for row in rows or []:
        if not isinstance(row, Mapping):
            continue
        logs.append({
            "exercise_name": row.get("exercise_name"),
            "exercise_id": row.get("exercise_id"),
            "weight_lbs": row.get("weight_lbs"),
            "reps": row.get("reps"),
            "set_position": row.get("set_position") or row.get("set_number"),
            "performed_at": row.get("performed_at") or row.get("created_at"),
            "week": week_number,
        })
    return logs


def _replacement_requests_from_checkin(checkin: Mapping[str, Any]) -> list[dict[str, str]]:
    """Extract only explicit exercise-level replacement requests.

    General soreness changes recovery/volume, not exercise identity.  A movement
    is eligible for replacement when the client identifies it and reports pain,
    asks to replace it, or clearly dislikes it.
    """
    requests: list[dict[str, str]] = []
    for item in checkin.get("exercise_feedback") or []:
        if not isinstance(item, Mapping):
            continue
        exercise = str(item.get("exercise") or item.get("exercise_name") or "").strip()
        feedback = str(item.get("feedback") or item.get("reason") or "").strip()
        if not exercise or not feedback:
            continue
        normalized = feedback.lower()
        if not any(token in normalized for token in ("pain", "hurt", "replace", "swap", "dislike")):
            continue
        if "pain" in normalized or "hurt" in normalized:
            reason = "pain_reported"
        elif "dislike" in normalized:
            reason = "user_dislikes_exercise"
        else:
            reason = "coach_or_user_requested_replacement"
        requests.append({"exercise_name": exercise, "reason": reason})
    return requests


def _merge_week_into_program(
    program: Mapping[str, Any],
    new_week: Mapping[str, Any],
    scheduled_items: Sequence[Mapping[str, Any]],
) -> tuple[list[dict], list[dict]]:
    weeks = list(program.get("weeks") or [])
    week_num = int(new_week.get("week") or 0)
    replaced = False
    for i, w in enumerate(weeks):
        if int(w.get("week") or 0) == week_num:
            weeks[i] = dict(new_week)
            replaced = True
            break
    if not replaced:
        weeks.append(dict(new_week))
        weeks.sort(key=lambda x: int(x.get("week") or 0))

    meta = dict(program.get("metadata") or {})
    gen = dict(meta.get("generation") or {})
    gen["generated_through"] = max(int(gen.get("generated_through") or 0), week_num)
    gen["mode"] = gen.get("mode") or "rolling"
    meta["generation"] = gen
    return weeks, list(scheduled_items)


def generate_next_week(
    *,
    client_id: str,
    profile_id: str,
    checkin: Optional[Mapping[str, Any]] = None,
    input_snapshot: Optional[Mapping[str, Any]] = None,
    now: Optional[datetime] = None,
) -> Optional[Dict[str, Any]]:
    """Generate the next locked week using intake + check-in questionnaire + logs.

    Returns the updated program row, or None when no generation was needed.
    """
    program = coaching_programs._active_program(client_id)
    if not program:
        return None

    # Swim programs never touch the lift template/spec/dynamic engines below —
    # they share the lock/unlock mechanic, not the content builder. Missing or
    # unknown `sport` is lift, so every existing program falls through.
    from app.services import swim_program

    if swim_program.is_swim_program(program):
        from app.services import swim_week_generator

        return swim_week_generator.reveal_next_week(
            client_id=client_id,
            profile_id=profile_id,
            program=program,
            now=now,
        )

    weeks = program.get("weeks") or []
    generated = _generated_through(weeks)
    next_week = generated + 1
    meta = program.get("metadata") if isinstance(program.get("metadata"), dict) else {}
    gen = meta.get("generation") if isinstance(meta.get("generation"), dict) else {}
    planned = int(gen.get("planned_weeks") or len(weeks) or 0)
    if next_week > planned:
        _LOG.info("generate_next_week: client=%s already at planned week cap", client_id)
        return None

    target = next((w for w in weeks if int(w.get("week") or 0) == next_week), None)
    if target and str(target.get("status")) != tpl_adapter.WEEK_STATUS_LOCKED and target.get("workouts"):
        _LOG.info("generate_next_week: week %s already generated for client=%s", next_week, client_id)
        return None

    snapshot = input_snapshot if isinstance(input_snapshot, dict) else {}
    if not snapshot:
        job_rows = (
            get_coaching_supabase()
            .table("coaching_plan_jobs")
            .select("input_snapshot")
            .eq("client_id", client_id)
            .in_("status", ["ready", "pending_review"])
            .order("created_at", desc=True)
            .limit(1)
            .execute()
            .data
            or []
        )
        if job_rows:
            snapshot = job_rows[0].get("input_snapshot") if isinstance(job_rows[0].get("input_snapshot"), dict) else {}

    # Bring the current program and the latest logged sets into the next-week
    # build.  The spec engine uses these to retain canonical anchors and create
    # an exposure-to-exposure double-progression target.
    snapshot = dict(snapshot)
    profile = ctp.build_client_training_profile(snapshot)
    intake = snapshot.get("intake") if isinstance(snapshot.get("intake"), dict) else {}
    goal_detail = str(intake.get("goal_detail") or snapshot.get("client_constraints", {}).get("goal_statement") or "")

    questionnaire = _questionnaire_from_checkin(checkin or {})
    workout_logs = _workout_logs_for_week(profile_id, str(program["id"]), generated)
    prior_lifts = snapshot.get("lifts") if isinstance(snapshot.get("lifts"), list) else []
    snapshot["lifts"] = [*workout_logs, *prior_lifts]
    snapshot["current_program"] = {
        "id": program.get("id"),
        "weeks": list(program.get("weeks") or []),
    }
    replacement_requests = _replacement_requests_from_checkin(questionnaire)
    if replacement_requests:
        snapshot["exercise_replacements"] = replacement_requests
    adjustment = wa.build_weekly_adjustment(profile, program, workout_logs, questionnaire)

    source = str(meta.get("source") or "")
    if source == "spec_slot_engine_v1":
        # The spec engine retains canonical anchors; repeated weekly exposures
        # share progression history instead of rotating exercises for novelty.
        from app.services import coaching_spec_program as spec_engine

        payload, _info = spec_engine.build_spec_program(
            snapshot,
            rolling=True,
            through_week=next_week,
            simplify_next=adjustment.simplify,
            adjustment_notes=adjustment.notes + adjustment.flags,
        )
        draft_weeks = payload["weeks"]
        draft_scheduled = payload["scheduled_workouts"]
        draft_metadata = payload["metadata"]
    elif source == "dynamic_program_builder":
        # Dynamically generated programs regenerate weeks through the dynamic
        # builder so progression phases and constraints stay consistent.
        from app.services import coaching_dynamic_program as dyn

        payload, _info = dyn.build_dynamic_program(
            snapshot,
            rolling=True,
            through_week=next_week,
            simplify_next=adjustment.simplify,
            adjustment_notes=adjustment.notes + adjustment.flags,
        )
        draft_weeks = payload["weeks"]
        draft_scheduled = payload["scheduled_workouts"]
        draft_metadata = payload["metadata"]
    else:
        template_id = str(gen.get("template_id") or meta.get("template_id") or "foundation_hypertrophy")
        template = tpl_lib.get_template(template_id) or tpl_lib.get_templates()[0]

        draft = tpl_adapter.adapt_template_to_client(
            template,
            profile,
            rolling=True,
            through_week=next_week,
            goal_detail=goal_detail,
            simplify_next=adjustment.simplify,
            adjustment_notes=adjustment.notes + adjustment.flags,
        )
        draft_weeks = draft.weeks
        draft_scheduled = draft.scheduled_workouts
        draft_metadata = draft.metadata

    new_week = next((w for w in draft_weeks if int(w.get("week") or 0) == next_week), None)
    if not new_week:
        return None

    # Verify goal anchors still represented in the generated week.
    all_exercises = [
        ex for wo in (new_week.get("workouts") or []) for ex in (wo.get("exercises") or [])
    ]
    anchors = ga.extract_goal_anchors(
        goal_detail=goal_detail,
        primary_goal=profile.goal,
        current_lifts=profile.current_lifts,
    )
    missing = ga.anchor_patterns_represented(all_exercises, anchors)
    if missing:
        _LOG.warning(
            "generate_next_week: missing anchor patterns %s client=%s week=%s",
            missing,
            client_id,
            next_week,
        )

    week_sched = [s for s in draft_scheduled if int(s.get("week") or 0) == next_week]
    merged_weeks, _ = _merge_week_into_program(program, new_week, week_sched)
    merged_meta = {**meta, **draft_metadata}

    updated = coaching_programs.update_program(
        str(program["id"]),
        {"weeks": merged_weeks, "metadata": merged_meta},
    )
    if not updated:
        return None

    current = now or datetime.now(timezone.utc)
    try:
        schedule_program_week(
            profile_id=profile_id,
            program=updated,
            week_number=next_week,
            start_date=None,
        )
    except Exception:  # noqa: BLE001
        _LOG.exception("generate_next_week: calendar schedule failed client=%s week=%s", client_id, next_week)

    return updated


def maybe_generate_after_checkin(
    *,
    profile_id: str,
    client_id: str,
    checkin_row: Mapping[str, Any],
    is_new_submission: bool = True,
) -> Optional[Dict[str, Any]]:
    """Called after a weekly check-in is saved. Generates the next week once."""
    if not is_new_submission:
        return None
    try:
        return generate_next_week(
            client_id=client_id,
            profile_id=profile_id,
            checkin=checkin_row,
        )
    except Exception:  # noqa: BLE001
        _LOG.exception("maybe_generate_after_checkin failed client=%s", client_id)
        return None
