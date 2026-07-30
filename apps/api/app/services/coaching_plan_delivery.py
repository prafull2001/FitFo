"""Automated delivery of an intake-led coaching program and nutrition plan.

The training side intentionally starts from FitFo's original 10-week custom
program template (full-body, upper/lower, and PPL variants) rather than asking
an LLM to invent exercises from scratch.  Client data tunes the template and
the LLM is used for the nutrition plan, with a safe deterministic fallback.
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
from datetime import date, datetime, timedelta, timezone
from typing import Any, Dict, Iterable, List, Mapping, Optional

import httpx

from app.services import coaching_programs, llm_json, nutrition_document, openai_retry, supabase_db
from app.services import (
    client_training_profile as ctp,
    coaching_template_adapter as tpl_adapter,
    coaching_template_library as tpl_lib,
    coaching_template_matcher as tpl_matcher,
)
from app.services.coaching_db import get_coaching_supabase

_LOG = logging.getLogger(__name__)

PROGRAM_WEEKS = 10
DEFAULT_SCHEDULE_TIME_MINUTES = 7 * 60
OPENAI_CHAT_URL = "https://api.openai.com/v1/chat/completions"
DEFAULT_NUTRITION_MODEL = "gpt-4.1-mini"
_REVIEW_FLAG_DEFAULT = "1"

_DAY_NUMBERS = {
    "mon": 0,
    "monday": 0,
    "tue": 1,
    "tues": 1,
    "tuesday": 1,
    "wed": 2,
    "wednesday": 2,
    "thu": 3,
    "thur": 3,
    "thurs": 3,
    "thursday": 3,
    "fri": 4,
    "friday": 4,
    "sat": 5,
    "saturday": 5,
    "sun": 6,
    "sunday": 6,
}

# Ported from the original mobile multi-month custom-program engine.  Keeping
# this template on the server lets us create the exact same style of real,
# scheduled workouts for a coached client without asking the client to build it.
# LEGACY: generic frequency-based templates. Retained as the fallback when
# USE_TEMPLATE_FIRST_PROGRAMS is disabled or template-first build fails.
_TEMPLATES: Dict[int, List[Dict[str, Any]]] = {
    2: [
        {
            "label": "Full Body 1",
            "muscles": ["chest", "back", "shoulders", "arms", "legs"],
            "exercises": ["Machine Shoulder Press", "Leg Extensions", "Lat Pulldown", "Pec Deck", "Hammer Curl"],
        },
        {
            "label": "Full Body 2",
            "muscles": ["chest", "back", "shoulders", "arms", "legs"],
            "exercises": ["Hack Squat", "Incline Machine Chest Press", "T-Bar Row", "Reverse Pec Deck", "Cable Tricep Extension"],
        },
    ],
    3: [
        {
            "label": "Full Body",
            "muscles": ["chest", "back", "shoulders", "arms", "legs"],
            "exercises": ["Machine Shoulder Press", "Leg Extensions", "Cable Tricep Extension", "Romanian Deadlift", "Lat Pulldown", "Pec Deck", "Reverse Pec Deck", "Hammer Curl"],
        },
        {
            "label": "Upper",
            "muscles": ["chest", "back", "shoulders", "arms"],
            "exercises": ["Cable Lateral Raises", "Incline Machine Chest Press", "Lat Pulldown", "T-Bar Row", "Cable Tricep Extension", "Preacher Curl"],
        },
        {
            "label": "Lower",
            "muscles": ["legs"],
            "exercises": ["Standing Calf Raises", "Leg Extensions", "Hack Squat", "Adductor Machine", "Seated Hamstring Curls"],
        },
    ],
    4: [
        {
            "label": "Upper 1",
            "muscles": ["chest", "back", "shoulders", "arms"],
            "exercises": ["Cable Lateral Raises", "Pec Deck", "Wide-Grip Lat Pulldown", "T-Bar Row", "Cable Tricep Extension", "Preacher Curl", "Hammer Curl"],
        },
        {
            "label": "Lower 1",
            "muscles": ["legs"],
            "exercises": ["Standing Calf Raises", "Leg Extensions", "Hack Squat", "Adductor Machine", "Seated Hamstring Curls"],
        },
        {
            "label": "Upper 2",
            "muscles": ["chest", "back", "shoulders", "arms"],
            "exercises": ["Machine Shoulder Press", "Pec Deck", "Reverse Pec Deck", "JM Press", "Wide-Grip Lat Pulldown", "Cable Tricep Extension", "Preacher Curl"],
        },
        {
            "label": "Lower 2",
            "muscles": ["legs"],
            "exercises": ["Standing Calf Raises", "Leg Extensions", "Hack Squat", "Adductor Machine", "Seated Hamstring Curls"],
        },
    ],
    5: [
        {
            "label": "Push",
            "muscles": ["chest", "shoulders", "arms"],
            "exercises": ["Flat Press", "Incline Press", "Single-Arm Tricep Extension", "JM Press", "Shoulder Press", "Lateral Raises"],
        },
        {
            "label": "Pull",
            "muscles": ["back", "arms"],
            "exercises": ["Lat Pulldown", "Lat Pullover", "T-Bar Row", "Preacher Curl", "Hammer Curl"],
        },
        {
            "label": "Legs",
            "muscles": ["legs"],
            "exercises": ["Standing Calf Raises", "Leg Extensions", "Hack Squat", "Adductor Machine", "Seated Hamstring Curls"],
        },
        {
            "label": "Upper",
            "muscles": ["chest", "back", "shoulders", "arms"],
            "exercises": ["Cable Lateral Raises", "Pec Deck", "Wide-Grip Lat Pulldown", "T-Bar Row", "Cable Tricep Extension", "Preacher Curl", "Hammer Curl"],
        },
        {
            "label": "Lower",
            "muscles": ["legs"],
            "exercises": ["Standing Calf Raises", "Leg Extensions", "Hack Squat", "Adductor Machine", "Seated Hamstring Curls"],
        },
    ],
    6: [],
}
_TEMPLATES[6] = [_TEMPLATES[5][0], _TEMPLATES[5][1], _TEMPLATES[5][2]] * 2


def _now(now: Optional[datetime] = None) -> datetime:
    value = now or datetime.now(timezone.utc)
    return value if value.tzinfo else value.replace(tzinfo=timezone.utc)


def _as_list(value: Any) -> List[str]:
    raw = value if isinstance(value, list) else [value] if value else []
    return [str(item).strip() for item in raw if str(item).strip()]


def _clean_days(value: Any) -> List[int]:
    out: List[int] = []
    for item in _as_list(value):
        day = _DAY_NUMBERS.get(item.lower())
        if day is not None and day not in out:
            out.append(day)
    return sorted(out)


def _latest_weight(rows: Iterable[Mapping[str, Any]]) -> Optional[float]:
    latest: tuple[datetime, float] | None = None
    for row in rows:
        value = row.get("weight_lbs")
        try:
            weight = float(value)
        except (TypeError, ValueError):
            continue
        raw_date = str(row.get("recorded_at") or row.get("created_at") or "")
        try:
            recorded = datetime.fromisoformat(raw_date.replace("Z", "+00:00"))
            if recorded.tzinfo is None:
                recorded = recorded.replace(tzinfo=timezone.utc)
        except ValueError:
            recorded = datetime.min.replace(tzinfo=timezone.utc)
        if latest is None or recorded >= latest[0]:
            latest = (recorded, weight)
    return latest[1] if latest else None


def build_context_snapshot(
    *,
    profile_id: str,
    client: Mapping[str, Any],
    intake: Mapping[str, Any],
    now: Optional[datetime] = None,
) -> Dict[str, Any]:
    """Collect only the training-relevant account data used by the generator."""
    profile = supabase_db.get_profile_by_id(profile_id) or {}
    onboarding = profile.get("onboarding")
    if not isinstance(onboarding, dict):
        onboarding = supabase_db.get_profile_onboarding(profile_id) or {}
    weights = supabase_db.list_body_weight_entries(profile_id)
    completed = supabase_db.list_completed_workouts(profile_id)
    lifts = supabase_db.fetch_lift_set_logs_latest_snapshot(profile_id)
    cutoff = _now(now) - timedelta(days=28)
    recent_completed = 0
    for row in completed:
        raw = str(row.get("completed_at") or "")
        try:
            when = datetime.fromisoformat(raw.replace("Z", "+00:00"))
            when = when if when.tzinfo else when.replace(tzinfo=timezone.utc)
            if when >= cutoff:
                recent_completed += 1
        except ValueError:
            continue

    public_profile = {
        "name": profile.get("full_name"),
        "username": profile.get("username"),
        "age": onboarding.get("age"),
        "birth_date": onboarding.get("birth_date"),
        "sex": onboarding.get("sex"),
        "height_inches": onboarding.get("height_inches"),
        "onboarding_weight_lbs": onboarding.get("weight_lbs"),
        "current_weight_lbs": _latest_weight(weights),
        "goals": _as_list(onboarding.get("goals")),
        "experience_level": onboarding.get("experience_level"),
        "training_split": onboarding.get("training_split"),
        "custom_split_notes": onboarding.get("custom_split_notes"),
        "days_per_week": onboarding.get("days_per_week"),
        "available_equipment": _as_list(onboarding.get("available_equipment")),
    }
    intake_extra = intake.get("extra") if isinstance(intake.get("extra"), dict) else {}
    intake_snapshot = {
        "primary_goal": intake.get("primary_goal"),
        "goal_detail": intake.get("motivation") or intake_extra.get("goal_detail"),
        "goal_timeframe": intake_extra.get("goal_timeframe"),
        "experience_level": intake.get("experience_level"),
        "training_days": _as_list(intake_extra.get("training_days")),
        "time_per_session": intake.get("time_per_session"),
        "equipment": _as_list(intake.get("equipment")),
        "nutrition_support": intake_extra.get("nutrition_support"),
        "food_restrictions": _as_list(intake.get("food_restrictions"))
        or _as_list(intake_extra.get("food_restrictions")),
        "injuries": intake.get("injuries"),
        "extra_notes": intake_extra.get("extra_notes"),
        # Thread the questionnaire fields through so ClientTrainingProfile can
        # read them; whitelisted so only known keys reach the matcher/adapter.
        "extra": {
            key: intake_extra[key]
            for key in ctp.PROFILE_EXTRA_KEYS
            if key in intake_extra
        },
    }
    return {
        "profile": public_profile,
        "intake": intake_snapshot,
        "activity": {
            "completed_workouts_last_28_days": recent_completed,
            "total_completed_workouts": len(completed),
            "latest_completed_at": completed[0].get("completed_at") if completed else None,
        },
        "lifts": [
            {
                "exercise_name": row.get("exercise_name"),
                "weight_lbs": row.get("weight_lbs"),
                "reps": row.get("reps"),
                "set_position": row.get("set_position") or row.get("set_number"),
                "performed_at": row.get("performed_at") or row.get("created_at"),
            }
            for row in lifts[:40]
        ],
        "client_constraints": {
            "baseline": client.get("baseline") if isinstance(client.get("baseline"), dict) else {},
            "schedule": client.get("schedule") if isinstance(client.get("schedule"), dict) else {},
            "goal_statement": client.get("goal_statement"),
        },
    }


def queue_plan(
    *,
    profile_id: str,
    client: Mapping[str, Any],
    intake: Mapping[str, Any],
    kind: str = "initial",
    change_request: Optional[str] = None,
    revision_of_job_id: Optional[str] = None,
    now: Optional[datetime] = None,
) -> Dict[str, Any]:
    """Persist a job before returning to the client. Delivery is never inline."""
    current = _now(now)
    snapshot = build_context_snapshot(
        profile_id=profile_id, client=client, intake=intake, now=current
    )
    if change_request:
        # It belongs in the model/template context as well as the durable job
        # field; otherwise a revision would be indistinguishable from a retry.
        snapshot["plan_change_request"] = change_request.strip()
    payload: Dict[str, Any] = {
        "client_id": client["id"],
        "coach_id": client["coach_id"],
        "profile_id": profile_id,
        "intake_id": intake.get("id"),
        "kind": kind,
        "status": "queued",
        "deliver_at": current.isoformat(),
        "input_snapshot": snapshot,
    }
    if change_request:
        payload["change_request"] = change_request.strip()
    if revision_of_job_id:
        payload["revision_of_job_id"] = revision_of_job_id
    result = get_coaching_supabase().table("coaching_plan_jobs").insert(payload).execute()
    if not result.data:
        raise RuntimeError("Could not queue coaching plan")
    return result.data[0]


def _frequency(snapshot: Mapping[str, Any]) -> int:
    intake = snapshot.get("intake") if isinstance(snapshot.get("intake"), dict) else {}
    profile = snapshot.get("profile") if isinstance(snapshot.get("profile"), dict) else {}
    days = _clean_days(intake.get("training_days"))
    if days:
        return min(6, max(1, len(days)))
    try:
        preferred = int(profile.get("days_per_week") or 4)
    except (TypeError, ValueError):
        preferred = 4
    return min(6, max(1, preferred))


def _training_days(snapshot: Mapping[str, Any], frequency: int) -> List[int]:
    intake = snapshot.get("intake") if isinstance(snapshot.get("intake"), dict) else {}
    days = _clean_days(intake.get("training_days"))
    if len(days) >= frequency:
        return days[:frequency]
    defaults = {
        1: [0],
        2: [0, 3],
        3: [0, 3, 5],
        4: [0, 1, 3, 5],
        5: [0, 1, 2, 4, 5],
        6: [0, 1, 2, 4, 5, 6],
    }[frequency]
    return days or defaults


def _templates_for_frequency(frequency: int) -> List[Dict[str, Any]]:
    if frequency == 1:
        return [_TEMPLATES[2][0]]
    return _TEMPLATES[min(6, max(2, frequency))]


def _week_style(week: int) -> tuple[int, int, str, str]:
    # Failure protocol: 2 sets on everything, low reps taken to failure, capped at 10.
    if week in (4, 8):
        return 2, 8, "Deload", "Recovery week — hold the load and leave 2-3 reps in reserve on every set."
    if week >= 9:
        return 2, 6, "Performance", "Every set to failure — that failure should land inside the suggested rep range."
    if week >= 5:
        return 2, 8, "Build", "Every set to failure — that failure should land inside the suggested rep range."
    return 2, 8, "Foundation", "Every set to failure — that failure should land inside the suggested rep range."


def _personal_note(snapshot: Mapping[str, Any]) -> str:
    intake = snapshot.get("intake") if isinstance(snapshot.get("intake"), dict) else {}
    activity = snapshot.get("activity") if isinstance(snapshot.get("activity"), dict) else {}
    notes: List[str] = []
    injuries = str(intake.get("injuries") or "").strip()
    if injuries:
        notes.append(f"Respect the stated limitation: {injuries}. Use a pain-free variation and stop if symptoms increase.")
    try:
        completed = int(activity.get("completed_workouts_last_28_days") or 0)
    except (TypeError, ValueError):
        completed = 0
    if completed < 4:
        notes.append("Keep the first two weeks conservative while rebuilding consistency.")
    lifts = snapshot.get("lifts") if isinstance(snapshot.get("lifts"), list) else []
    if lifts:
        notes.append("Use recent FitFo lift history as the starting-load reference; do not force jumps.")
    change_request = str(snapshot.get("plan_change_request") or "").strip()
    if change_request:
        notes.append(f"Plan update requested: {change_request}")
    return " ".join(notes)


def _adapt_exercise_for_equipment(name: str, equipment: List[str]) -> str:
    """Keep the legacy template usable when the intake says no commercial gym."""
    available = {item.lower().replace(" ", "_") for item in equipment}
    has_full_gym = bool(available & {"full_gym", "machine", "barbell", "cable"})
    if has_full_gym or not available:
        return name
    bodyweight_only = available <= {"bodyweight", "body_weight"}
    dumbbells = bool(available & {"dumbbells", "dumbbell", "home_gym"})
    if bodyweight_only:
        return {
            "Machine Shoulder Press": "Pike Push-Up",
            "Leg Extensions": "Tempo Bodyweight Squat",
            "Lat Pulldown": "Prone Y-T-W Raise",
            "Pec Deck": "Push-Up",
            "Hack Squat": "Split Squat",
            "Incline Machine Chest Press": "Elevated Push-Up",
            "T-Bar Row": "Back Extension",
            "Reverse Pec Deck": "Prone Reverse Fly",
            "Cable Tricep Extension": "Close-Grip Push-Up",
            "Standing Calf Raises": "Standing Calf Raise",
            "Seated Hamstring Curls": "Hamstring Walkout",
        }.get(name, name)
    if dumbbells:
        return {
            "Machine Shoulder Press": "Dumbbell Shoulder Press",
            "Leg Extensions": "Dumbbell Split Squat",
            "Lat Pulldown": "Dumbbell Pullover",
            "Pec Deck": "Dumbbell Fly",
            "Hack Squat": "Goblet Squat",
            "Incline Machine Chest Press": "Incline Dumbbell Press",
            "T-Bar Row": "One-Arm Dumbbell Row",
            "Reverse Pec Deck": "Dumbbell Reverse Fly",
            "Cable Tricep Extension": "Dumbbell Tricep Extension",
            "Cable Lateral Raises": "Dumbbell Lateral Raise",
            "Wide-Grip Lat Pulldown": "Dumbbell Pullover",
            "Preacher Curl": "Dumbbell Curl",
        }.get(name, name)
    return name


def build_ten_week_program(snapshot: Mapping[str, Any]) -> Dict[str, Any]:
    """LEGACY fallback. Prefer build_template_first_program(). Rolling mode: week 1 only."""
    frequency = _frequency(snapshot)
    days = _training_days(snapshot, frequency)
    templates = _templates_for_frequency(frequency)
    intake = snapshot.get("intake") if isinstance(snapshot.get("intake"), dict) else {}
    profile = snapshot.get("profile") if isinstance(snapshot.get("profile"), dict) else {}
    equipment = _as_list(intake.get("equipment")) or _as_list(profile.get("available_equipment"))
    duration = intake.get("time_per_session") or 45
    try:
        duration = max(20, min(120, int(duration)))
    except (TypeError, ValueError):
        duration = 45
    personal_note = _personal_note(snapshot)
    low_recent_activity = int((snapshot.get("activity") or {}).get("completed_workouts_last_28_days") or 0) < 4
    weeks: List[Dict[str, Any]] = []
    scheduled: List[Dict[str, Any]] = []
    for week in range(1, PROGRAM_WEEKS + 1):
        if week > 1:
            weeks.append({
                "week": week,
                "label": f"Week {week} — unlocks after check-in",
                "status": "locked",
                "workouts": [],
            })
            continue
        sets, reps, label, progression_note = _week_style(week)
        if low_recent_activity and week <= 2:
            sets = max(2, sets - 1)
        workouts: List[Dict[str, Any]] = []
        for day_index in range(frequency):
            template = templates[day_index % len(templates)]
            adapted_exercises = [
                _adapt_exercise_for_equipment(exercise, equipment)
                for exercise in template["exercises"]
            ]
            exercise_rows = [
                {
                    "name": exercise,
                    "sets": str(sets),
                    "reps": str(reps),
                    "notes": progression_note if index == 0 else personal_note or None,
                }
                for index, exercise in enumerate(adapted_exercises)
            ]
            workouts.append(
                {
                    "day": day_index + 1,
                    "name": template["label"],
                    "duration": duration,
                    "weekday": days[day_index % len(days)],
                    "exercises": exercise_rows,
                }
            )
            scheduled.append(
                {
                    "week": week,
                    "day": day_index + 1,
                    "weekday": days[day_index % len(days)],
                    "label": template["label"],
                    "muscles": template["muscles"],
                    "sets": sets,
                    "reps": reps,
                    "duration": duration,
                    "exercises": adapted_exercises,
                    "note": personal_note,
                }
            )
        weeks.append({"week": week, "label": label, "status": "generated", "workouts": workouts})
    primary_goal = str(intake.get("primary_goal") or "training").replace("_", " ")
    return {
        "name": f"10-Week {primary_goal.title()} Plan",
        "description": "Automatically scheduled from the client’s FitFo history and coaching intake.",
        "weeks": weeks,
        "scheduled_workouts": scheduled,
        "sessions_per_week": frequency,
        "time_per_session": duration,
        "equipment": ", ".join(equipment) if equipment else None,
        "metadata": {
            "source": "automated_10_week_custom_template",
            "training_days": days,
            "generation": {"mode": "rolling", "planned_weeks": PROGRAM_WEEKS, "generated_through": 1},
            "context_summary": {
                "goals": profile.get("goals"),
                "intake_goal": intake.get("primary_goal"),
                "activity": snapshot.get("activity"),
                "injuries": intake.get("injuries"),
            },
        },
    }


def _nutrition_fallback(snapshot: Mapping[str, Any]) -> tuple[Dict[str, Any], str, Dict[str, Any]]:
    from app.services import coaching_nutrition as nutrition

    profile = snapshot.get("profile") if isinstance(snapshot.get("profile"), dict) else {}
    intake = snapshot.get("intake") if isinstance(snapshot.get("intake"), dict) else {}
    extra = intake.get("extra") if isinstance(intake.get("extra"), dict) else {}
    constraints = (
        snapshot.get("client_constraints")
        if isinstance(snapshot.get("client_constraints"), dict)
        else {}
    )

    # Calories + macros: Mifflin-St Jeor × moderate (1.55), cut/maintain/bulk ±500,
    # 1 g protein / lb, 0.3 g fat / lb, carbs fill remainder.
    ctp_profile = ctp.build_client_training_profile(snapshot)
    goal_detail = (
        intake.get("goal_detail")
        or intake.get("motivation")
        or extra.get("goal_detail")
        or constraints.get("goal_statement")
        or ""
    )
    notes = extra.get("notes") or intake.get("notes") or ""
    est = nutrition.estimate_targets_for_profile(
        ctp_profile,
        goal_detail=goal_detail,
        notes=notes,
    )

    try:
        weight_lbs = float((ctp_profile.body_data or {}).get("weight_lbs"))
        if weight_lbs <= 0:
            weight_lbs = 170.0
    except (TypeError, ValueError):
        weight_lbs = 170.0
    calories = est.target_calories
    protein = est.protein_g
    macros = nutrition.macros_for_calorie_target(calories, protein, weight_lbs)
    fat = macros["fat_g"]
    carbs = macros["carbs_g"]
    restrictions = ", ".join(_as_list(intake.get("food_restrictions"))) or "none noted"
    client_name = str(profile.get("name") or "Client").strip() or "Client"
    targets = {
        "calories": calories,
        "protein_g": protein,
        "carbs_g": carbs,
        "fat_g": fat,
        "water_oz": round(max(70, weight_lbs * 0.5)),
        "bmr": est.bmr,
        "maintenance_calories": est.maintenance_calories,
        "activity_multiplier": est.activity_multiplier,
        "goal_tier": est.goal_tier,
        "goal_tier_reason": est.goal_tier_reason,
        "source": "fitfo_safe_fallback",
        "meals_per_day": 3,
    }
    document = nutrition_document.document_from_snapshot(
        snapshot,
        targets,
        client_name=client_name,
    )
    markdown = nutrition_document.render_markdown(document)
    return targets, markdown, document


def _dietary_profile(snapshot: Mapping[str, Any]) -> Dict[str, Any]:
    """The client's diet, pulled up to the top of the LLM payload so the
    generator can't miss it (vegetarian/vegan/pescatarian/halal/kosher plus
    free-text restrictions and allergies from intake)."""
    intake = snapshot.get("intake") if isinstance(snapshot.get("intake"), dict) else {}
    extra = intake.get("extra") if isinstance(intake.get("extra"), dict) else {}

    patterns = extra.get("dietary_restrictions")
    patterns = [str(p).strip() for p in patterns if str(p).strip()] if isinstance(patterns, list) else []

    profile: Dict[str, Any] = {}
    if patterns:
        profile["dietary_pattern"] = patterns
    restrictions = ", ".join(_as_list(intake.get("food_restrictions")))
    if restrictions:
        profile["food_restrictions"] = restrictions
    for key, label in (
        ("diet_notes", "diet_notes"),
        ("allergies", "allergies"),
        ("allergy_notes", "allergy_notes"),
        ("foods_avoid", "foods_to_avoid"),
    ):
        value = extra.get(key)
        if isinstance(value, list):
            value = ", ".join(str(v).strip() for v in value if str(v).strip())
        value = str(value or "").strip()
        if value:
            profile[label] = value
    return profile or {"dietary_pattern": ["no restrictions — eats everything"]}


async def _generate_nutrition_with_llm(snapshot: Mapping[str, Any]) -> tuple[Dict[str, Any], str, Dict[str, Any]]:
    fallback_targets, fallback_markdown, fallback_document = _nutrition_fallback(snapshot)
    profile = snapshot.get("profile") if isinstance(snapshot.get("profile"), dict) else {}
    client_name = str(profile.get("name") or "Client").strip() or "Client"

    raw = await llm_json.chat_json(
        nutrition_document.LLM_SYSTEM_PROMPT,
        {
            "client_context": snapshot,
            "dietary_profile": _dietary_profile(snapshot),
            "starting_macros": fallback_targets,
            "client_name": client_name,
        },
        label="nutrition_plan",
        temperature=0.45,
        max_tokens=4500,
    )
    if raw:
        document = nutrition_document.normalize_document(
            raw,
            targets=fallback_targets,
            fallback_title=f"Nutrition Plan for {client_name}",
        )
        if document["client_snapshot"] or any(section["blocks"] for section in document["sections"]):
            if document.get("shopping_list"):
                try:
                    from app.services import instacart

                    url = await instacart.create_shopping_list_link(
                        title=f"FitFo weekly groceries — {client_name}",
                        items=document["shopping_list"],
                        servings=7,
                    )
                    if url:
                        document["shopping_list_url"] = url
                except Exception as exc:  # noqa: BLE001 — a link must never block the plan
                    _LOG.info("instacart shopping link skipped: %s", exc)
            markdown = nutrition_document.render_markdown(document)
            targets = {**fallback_targets, "source": "llm", "model": llm_json.model()}
            return targets, markdown, document

    return fallback_targets, fallback_markdown, fallback_document


def generate_nutrition_plan(snapshot: Mapping[str, Any]) -> tuple[Dict[str, Any], str, Dict[str, Any]]:
    try:
        return asyncio.run(_generate_nutrition_with_llm(snapshot))
    except Exception as exc:  # noqa: BLE001 - a plan should never fail because LLM is unavailable
        _LOG.info("coaching nutrition using fallback: %s", exc)
        return _nutrition_fallback(snapshot)


def _persist_plan_nutrition(job: Mapping[str, Any]) -> None:
    """Write approved plan macros + recipe week onto the client's nutrition row."""
    client_id = str(job.get("client_id") or "").strip()
    nutrition_plan = job.get("nutrition_plan")
    if not client_id or not isinstance(nutrition_plan, Mapping):
        return
    from app.services import coaching_nutrition_ai as nutrition_ai
    from app.services import coaching_nutrition_service

    patch: Dict[str, Any] = {
        key: nutrition_plan.get(key)
        for key in ("calories", "protein_g", "carbs_g", "fat_g", "water_oz", "steps", "meals_per_day")
        if nutrition_plan.get(key) is not None
    }
    markdown = str(job.get("nutrition_markdown") or "").strip()
    if markdown:
        patch["nutrition_markdown"] = markdown
    meal_plan = job.get("meal_plan")
    if isinstance(meal_plan, Mapping) and isinstance(meal_plan.get("days"), list) and meal_plan.get("days"):
        patch["meal_plan"] = meal_plan
    if not patch:
        return
    try:
        # update_targets normally preserves meal_plan; write meal_plan + dirty-bit via
        # direct update after targets so recipes ship with approve and Client Diet
        # stays coherent post-send.
        coaching_nutrition_service.update_targets(
            client_id, {k: v for k, v in patch.items() if k not in ("meal_plan",)}
        )
        skeleton = job.get("nutrition_skeleton")
        if not isinstance(skeleton, Mapping) or not skeleton.get("days"):
            mpd = 3
            try:
                mpd = int(nutrition_plan.get("meals_per_day") or 3)
            except (TypeError, ValueError):
                mpd = 3
            skeleton = nutrition_ai.default_skeleton(mpd)
        else:
            skeleton = nutrition_ai.normalize_skeleton(
                skeleton, meals_per_day=int(nutrition_plan.get("meals_per_day") or skeleton.get("meals_per_day") or 3)
            )
        fp = job.get("meal_plan_fingerprint")
        if not fp and "meal_plan" in patch:
            fp = nutrition_ai.fingerprint_for(nutrition_plan, skeleton)
        live_update: Dict[str, Any] = {
            "nutrition_skeleton": skeleton,
            "updated_at": _now().isoformat(),
        }
        if "meal_plan" in patch:
            live_update["meal_plan"] = patch["meal_plan"]
            live_update["meal_plan_fingerprint"] = str(fp) if fp else None
        get_coaching_supabase().table("coaching_nutrition_targets").update(live_update).eq(
            "client_id", client_id
        ).execute()
    except Exception as exc:  # noqa: BLE001 - approval must not fail on nutrition write
        _LOG.warning("failed to persist plan nutrition for %s: %s", client_id, exc)


def _ensure_job_nutrition(job: Mapping[str, Any]) -> Mapping[str, Any]:
    """Generate nutrition for legacy/missing drafts so coaches always see a plan.

    Also refreshes macros when ``goal_tier`` is missing so pending reviews created
    before the cut/maintain/bulk estimator pick up the new math on open.
    """
    from app.services import coaching_nutrition_ai as nutrition_ai

    existing_plan = job.get("nutrition_plan") if isinstance(job.get("nutrition_plan"), dict) else {}
    needs_macros = not (job.get("nutrition_markdown") and existing_plan)
    needs_tier_refresh = bool(existing_plan) and not str(existing_plan.get("goal_tier") or "").strip()
    snapshot = job.get("input_snapshot") if isinstance(job.get("input_snapshot"), dict) else {}
    update: Dict[str, Any] = {}
    if needs_macros or needs_tier_refresh:
        if not snapshot:
            return job
        nutrition_targets, nutrition_markdown, nutrition_document_payload = generate_nutrition_plan(snapshot)
        # Preserve document from prior plan when only refreshing macros.
        prior_doc = existing_plan.get("document") if isinstance(existing_plan.get("document"), dict) else None
        update["nutrition_plan"] = {
            **nutrition_targets,
            "document": nutrition_document_payload or prior_doc,
        }
        update["nutrition_markdown"] = nutrition_markdown
        # Macro change invalidates any prior meal plan fingerprint.
        update["meal_plan"] = None
        update["meal_plan_fingerprint"] = None

    plan = update.get("nutrition_plan") or job.get("nutrition_plan") or {}
    skeleton = job.get("nutrition_skeleton")
    if not isinstance(skeleton, dict) or not skeleton.get("days"):
        mpd = 3
        if isinstance(plan, Mapping) and plan.get("meals_per_day"):
            try:
                mpd = int(plan["meals_per_day"])
            except (TypeError, ValueError):
                mpd = 3
        intake = snapshot.get("intake") if isinstance(snapshot.get("intake"), dict) else {}
        if intake.get("meals_per_day"):
            try:
                mpd = int(intake["meals_per_day"])
            except (TypeError, ValueError):
                pass
        skeleton = nutrition_ai.default_skeleton(mpd)
        update["nutrition_skeleton"] = skeleton
        if isinstance(plan, dict):
            plan = {**plan, "meals_per_day": skeleton["meals_per_day"]}
            update["nutrition_plan"] = plan

    if not update.get("meal_plan_fingerprint") and not job.get("meal_plan_fingerprint") and isinstance(plan, Mapping):
        update["meal_plan_fingerprint"] = nutrition_ai.fingerprint_for(plan, skeleton)

    if not update:
        return job
    result = (
        get_coaching_supabase()
        .table("coaching_plan_jobs")
        .update(update)
        .eq("id", job["id"])
        .execute()
        .data
        or []
    )
    return {**job, **(result[0] if result else update)}


def update_plan_review_nutrition(
    job_id: str,
    *,
    nutrition_markdown: Optional[str] = None,
    nutrition_plan: Optional[Mapping[str, Any]] = None,
    nutrition_skeleton: Optional[Mapping[str, Any]] = None,
    meal_plan: Optional[Mapping[str, Any]] = None,
    meal_plan_fingerprint: Optional[str] = None,
    clear_meal_plan: bool = False,
) -> None:
    """Persist coach/agent nutrition draft fields on the plan-review job."""
    from app.services import coaching_nutrition_ai as nutrition_ai

    update: Dict[str, Any] = {}
    if nutrition_markdown is not None:
        update["nutrition_markdown"] = nutrition_markdown.strip()
    if nutrition_plan is not None:
        update["nutrition_plan"] = nutrition_ai.normalize_plan(nutrition_plan)
    if nutrition_skeleton is not None:
        mpd = None
        if isinstance(update.get("nutrition_plan"), dict):
            mpd = update["nutrition_plan"].get("meals_per_day")
        elif isinstance(nutrition_plan, Mapping):
            mpd = nutrition_plan.get("meals_per_day")
        update["nutrition_skeleton"] = nutrition_ai.normalize_skeleton(
            nutrition_skeleton, meals_per_day=int(mpd) if mpd else None
        )
    if meal_plan is not None:
        update["meal_plan"] = dict(meal_plan)
    if meal_plan_fingerprint is not None:
        update["meal_plan_fingerprint"] = meal_plan_fingerprint
    if clear_meal_plan:
        update["meal_plan"] = None
        update["meal_plan_fingerprint"] = None

    # Structure edits invalidate recipes unless caller supplies a fresh fingerprint+plan.
    if ("nutrition_plan" in update or "nutrition_skeleton" in update) and meal_plan is None and not clear_meal_plan:
        # Mark dirty by clearing fingerprint while keeping old meal_plan for preview
        # until Generate runs again.
        if "meal_plan_fingerprint" not in update:
            update["meal_plan_fingerprint"] = None

    if not update:
        return
    # Nutrition edits must advance the row version so an in-flight recipe
    # generation cannot commit a result built from the previous targets.
    update["updated_at"] = _now().isoformat()
    get_coaching_supabase().table("coaching_plan_jobs").update(update).eq("id", job_id).execute()


def generate_job_meal_plan(job_id: str, *, coach_id: str) -> Dict[str, Any]:
    """Generate a weekly recipe plan onto the plan-review job (Culin / local AI)."""
    from app.services import coaching_nutrition_ai as nutrition_ai
    from app.services import coaching_nutrition_service as nutrition_svc

    rows = (
        get_coaching_supabase().table("coaching_plan_jobs").select("*").eq("id", job_id).limit(1).execute().data
        or []
    )
    if not rows:
        raise LookupError("job_not_found")
    job = rows[0]
    if str(job.get("coach_id")) != str(coach_id):
        raise PermissionError("not_your_job")
    if job.get("status") != "pending_review":
        raise ValueError(f"job_not_pending_review:{job.get('status')}")

    job = _ensure_job_nutrition(job)
    generation_version = str(job.get("updated_at") or "").strip() or None
    plan = job.get("nutrition_plan") if isinstance(job.get("nutrition_plan"), dict) else {}
    skeleton = (
        job.get("nutrition_skeleton")
        if isinstance(job.get("nutrition_skeleton"), dict)
        else nutrition_ai.default_skeleton(int(plan.get("meals_per_day") or 3))
    )
    snapshot = job.get("input_snapshot") if isinstance(job.get("input_snapshot"), dict) else {}
    intake = snapshot.get("intake") if isinstance(snapshot.get("intake"), dict) else {}
    restrictions = [str(x).strip() for x in (intake.get("food_restrictions") or []) if str(x).strip()]
    slots = nutrition_ai.slots_from_skeleton(skeleton)
    client_id = str(job["client_id"])

    meal_plan = nutrition_svc.build_week_meal_plan_payload(
        client_id=client_id,
        targets=plan,
        slots=slots,
        restrictions=restrictions,
    )
    fp = nutrition_ai.fingerprint_for(plan, skeleton)
    update_query = get_coaching_supabase().table("coaching_plan_jobs").update(
        {
            "meal_plan": meal_plan,
            "meal_plan_fingerprint": fp,
            "nutrition_skeleton": skeleton,
            "nutrition_plan": {**plan, "meals_per_day": skeleton.get("meals_per_day") or plan.get("meals_per_day")},
            "updated_at": _now().isoformat(),
        }
    ).eq("id", job_id)
    if generation_version is not None:
        update_query = update_query.eq("updated_at", generation_version)
    # Supabase update builders already return the affected representation.
    # SyncFilterRequestBuilder has no .select() method; calling it here made
    # every mobile recipe generation fail with HTTP 500 in production.
    updated = update_query.execute().data or []
    if not updated:
        return {
            "status": "superseded",
            "meal_plan_dirty": True,
            "source": meal_plan.get("source"),
        }

    return {
        "status": "completed",
        "days": len(meal_plan.get("days") or []),
        "meal_plan": meal_plan,
        "meal_plan_fingerprint": fp,
        "meal_plan_dirty": False,
        "source": meal_plan.get("source"),
    }


def reroll_job_meal(
    job_id: str,
    *,
    coach_id: str,
    day: str,
    meal_id: Optional[str] = None,
    slot: Optional[str] = None,
) -> Dict[str, Any]:
    """Replace one recipe on a pending plan review and keep the draft clean."""
    from app.services import coaching_nutrition_ai as nutrition_ai
    from app.services import meal_plan_ai

    rows = (
        get_coaching_supabase().table("coaching_plan_jobs").select("*").eq("id", job_id).limit(1).execute().data
        or []
    )
    if not rows:
        raise LookupError("job_not_found")
    job = rows[0]
    if str(job.get("coach_id")) != str(coach_id):
        raise PermissionError("not_your_job")
    if job.get("status") != "pending_review":
        raise ValueError(f"job_not_pending_review:{job.get('status')}")

    job = _ensure_job_nutrition(job)
    current_meal_plan = job.get("meal_plan")
    if not isinstance(current_meal_plan, Mapping) or not current_meal_plan.get("days"):
        raise ValueError("meal_plan_missing")
    plan = job.get("nutrition_plan") if isinstance(job.get("nutrition_plan"), dict) else {}
    skeleton = (
        job.get("nutrition_skeleton")
        if isinstance(job.get("nutrition_skeleton"), dict)
        else nutrition_ai.default_skeleton(int(plan.get("meals_per_day") or 3))
    )
    snapshot = job.get("input_snapshot") if isinstance(job.get("input_snapshot"), dict) else {}
    intake = snapshot.get("intake") if isinstance(snapshot.get("intake"), dict) else {}
    restrictions = [str(x).strip() for x in (intake.get("food_restrictions") or []) if str(x).strip()]
    next_meal_plan, next_meal = meal_plan_ai.reroll_week_meal(
        current_meal_plan,
        targets=plan,
        slots=nutrition_ai.slots_from_skeleton(skeleton),
        restrictions=restrictions,
        day=day,
        meal_id=meal_id,
        slot=slot,
    )
    next_meal_plan["generated_at"] = _now().isoformat()
    fp = nutrition_ai.fingerprint_for(plan, skeleton)
    (
        get_coaching_supabase()
        .table("coaching_plan_jobs")
        .update(
            {
                "meal_plan": next_meal_plan,
                "meal_plan_fingerprint": fp,
                "updated_at": _now().isoformat(),
            }
        )
        .eq("id", job_id)
        .execute()
    )
    review = get_plan_review(coach_id, job_id)
    return {
        "status": "completed",
        "meal": next_meal,
        "meal_plan": next_meal_plan,
        "meal_plan_fingerprint": fp,
        "meal_plan_dirty": False,
        "review": review,
    }


def ensure_job_meal_plan_for_approve(job: Mapping[str, Any]) -> Mapping[str, Any]:
    """Before approve: regenerate recipes if missing or dirty. Fail closed."""
    from app.services import coaching_nutrition_ai as nutrition_ai

    job = _ensure_job_nutrition(job)
    plan = job.get("nutrition_plan") if isinstance(job.get("nutrition_plan"), dict) else {}
    skeleton = (
        job.get("nutrition_skeleton")
        if isinstance(job.get("nutrition_skeleton"), dict)
        else nutrition_ai.default_skeleton(3)
    )
    dirty = nutrition_ai.is_meal_plan_dirty(
        plan=plan,
        skeleton=skeleton,
        fingerprint=job.get("meal_plan_fingerprint"),
        meal_plan=job.get("meal_plan") if isinstance(job.get("meal_plan"), dict) else None,
    )
    if not dirty:
        return job
    result = generate_job_meal_plan(str(job["id"]), coach_id=str(job["coach_id"]))
    if result.get("status") != "completed":
        raise RuntimeError("meal_plan_required_before_send")
    rows = (
        get_coaching_supabase().table("coaching_plan_jobs").select("*").eq("id", job["id"]).limit(1).execute().data
        or []
    )
    return rows[0] if rows else job


def _next_scheduled_dates(start: date, weekdays: List[int], count: int) -> List[date]:
    dates: List[date] = []
    cursor = start
    allowed = set(weekdays)
    while len(dates) < count:
        if cursor.weekday() in allowed:
            dates.append(cursor)
        cursor += timedelta(days=1)
    return dates


def _scheduled_workout_plan(item: Mapping[str, Any], goal: str) -> Dict[str, Any]:
    exercises = []
    for ex in item["exercises"]:
        if isinstance(ex, Mapping):
            exercises.append({
                "name": ex.get("name"),
                "exercise_id": ex.get("exercise_id"),
                "sets": ex.get("sets", item.get("sets")),
                "reps": ex.get("reps", item.get("reps")),
                "duration_sec": None,
                "rest_sec": ex.get("rest_sec", 90),
                "notes": ex.get("notes") or item.get("note")
                or "Use controlled reps and progress only when form stays solid.",
            })
        else:
            exercises.append({
                "name": ex,
                "sets": item["sets"],
                "reps": item["reps"],
                "duration_sec": None,
                "rest_sec": 90,
                "notes": item.get("note") or "Use controlled reps and progress only when form stays solid.",
            })
    return {
        "title": f"Fitfo {item['label']}",
        "workout_type": "hypertrophy",
        "estimated_minutes": item["duration"],
        "muscle_groups": item["muscles"],
        "equipment": [],
        "blocks": [{"name": item["label"], "exercises": exercises}],
        "notes": f"Coaching plan · {goal.replace('_', ' ').title()}",
    }


def _create_scheduled_calendar(
    job: Mapping[str, Any],
    snapshot: Mapping[str, Any],
    scheduled_items: List[Dict[str, Any]],
    sessions_per_week: int,
    total_weeks: int,
    *,
    now: datetime,
) -> None:
    """Write a job's scheduled workouts onto the member calendar (idempotent:
    cancels this automation's future sessions first)."""
    intake = snapshot.get("intake") if isinstance(snapshot.get("intake"), dict) else {}
    public_db = supabase_db.get_supabase()
    public_db.table("scheduled_workouts").update({"status": "cancelled"}).eq(
        "user_id", job["profile_id"]
    ).eq("status", "scheduled").not_.is_("coaching_plan_job_id", "null").gte(
        "scheduled_for", now.date().isoformat()
    ).execute()

    dates = _next_scheduled_dates(
        now.date(), _training_days(snapshot, sessions_per_week), len(scheduled_items)
    )
    for item, scheduled_for in zip(scheduled_items, dates):
        plan = _scheduled_workout_plan(item, str(intake.get("primary_goal") or "training"))
        supabase_db.create_scheduled_workout(
            str(job["profile_id"]),
            scheduled_for=scheduled_for.isoformat(),
            scheduled_time_minutes=DEFAULT_SCHEDULE_TIME_MINUTES,
            title=str(plan["title"]),
            description=f"Week {item['week']} of {total_weeks} · {item['label']}",
            meta_left=f"{len(item['exercises'])} exercises",
            meta_right=f"Week {item['week']} of {total_weeks}",
            badge_label="Coaching Plan",
            workout_plan=plan,
            coaching_plan_job_id=str(job["id"]),
        )


def _scheduled_items_from_weeks(weeks: list) -> List[Dict[str, Any]]:
    """Flatten edited program weeks into the scheduled-item shape
    _create_scheduled_calendar / _scheduled_workout_plan expect."""
    items: List[Dict[str, Any]] = []
    for wi, week in enumerate(weeks or [], start=1):
        if not isinstance(week, dict):
            continue
        week_num = int(week.get("week") or wi)
        for di, day in enumerate(week.get("workouts") or [], start=1):
            if not isinstance(day, dict):
                continue
            exercises = [e for e in (day.get("exercises") or []) if isinstance(e, dict) and e.get("name")]
            if not exercises:
                continue
            first = exercises[0]
            items.append(
                {
                    "week": week_num,
                    "day": int(day.get("day") or di),
                    "weekday": None,
                    "label": str(day.get("name") or f"Day {di}"),
                    "muscles": [],
                    "sets": first.get("sets") or "3",
                    "reps": first.get("reps") or "8-12",
                    "duration": 60,
                    "exercises": exercises,
                    "note": "",
                }
            )
    return items


# The spec slot engine (FitFo programming spec: split → slots → families →
# validation) is the primary path. The dynamic builder, template-first, and the
# legacy frequency-template builder remain as fallbacks so generation never
# blocks delivery.
_DYNAMIC_BUILDER_DEFAULT = "1"
_TEMPLATE_FIRST_DEFAULT = "1"
_TRUTHY = {"1", "true", "yes", "on"}


def _use_spec_engine() -> bool:
    from app.services import coaching_spec_program

    return coaching_spec_program.is_enabled()


def _use_dynamic_builder() -> bool:
    return os.environ.get("USE_DYNAMIC_PROGRAM_BUILDER", _DYNAMIC_BUILDER_DEFAULT).strip().lower() in _TRUTHY


def _use_template_first() -> bool:
    return os.environ.get("USE_TEMPLATE_FIRST_PROGRAMS", _TEMPLATE_FIRST_DEFAULT).strip().lower() in _TRUTHY


def _require_review() -> bool:
    return os.environ.get("REQUIRE_COACH_PLAN_REVIEW", _REVIEW_FLAG_DEFAULT).strip().lower() in _TRUTHY


def build_dynamic_program(snapshot: Mapping[str, Any]) -> tuple[Dict[str, Any], Dict[str, Any]]:
    """Build a program dynamically from the client context (primary path).

    Split comes from days/week, the goal applies an overlay, injuries drive
    substitutions and corrective work, and double progression drives week-to-
    week improvement. Returns (program_payload, info) in the exact shape the
    review queue and calendar materialization already consume.
    """
    from app.services import coaching_dynamic_program as dyn

    return dyn.build_dynamic_program(snapshot)


def build_spec_engine_program(snapshot: Mapping[str, Any]) -> tuple[Dict[str, Any], Dict[str, Any]]:
    """Build a program from the FitFo programming spec (primary path).

    Split from the Splits sheet, days from Day Slots, exercises rotated within
    the slot's allowed families, week validated against the Validation rules.
    """
    from app.services import coaching_spec_program as spec_engine

    return spec_engine.build_spec_program(snapshot)


def build_snapshot_for_client(client_id: str) -> Dict[str, Any]:
    """Rebuild the generation snapshot (client row + latest intake) for a client."""
    rows = (
        get_coaching_supabase()
        .table("coaching_clients")
        .select("*")
        .eq("id", client_id)
        .limit(1)
        .execute()
        .data
        or []
    )
    if not rows:
        raise LookupError("client_not_found")
    client = rows[0]
    profile_id = client.get("profile_id")
    if not profile_id:
        raise LookupError("client_not_linked")
    intake = _latest_intake(client_id) or {}
    return build_context_snapshot(profile_id=str(profile_id), client=client, intake=intake)


def build_client_program_context_for_client(client_id: str):
    """Task 1 entry point: normalized program context straight from a client id.

    Loads the client row + latest intake, rebuilds the context snapshot, and
    returns the ClientProgramContext that powers all programming decisions.
    """
    return ctp.build_client_program_context(build_snapshot_for_client(client_id))


def build_template_first_program(
    snapshot: Mapping[str, Any],
    *,
    forced_template_id: Optional[str] = None,
) -> tuple[Dict[str, Any], Dict[str, Any]]:
    """Match a Jacob template, adapt it, and return (program_payload, match_info).

    When ``forced_template_id`` is set — a member picked a coach's standard
    program in the low-tier onboarding quiz — the matcher is restricted to that
    one template so the choice is honored exactly, instead of being re-derived
    from the profile (which would not reliably reproduce, e.g., the 6-day PPL).
    """
    from app.services import coaching_program_validator as validator

    profile = ctp.build_client_training_profile(snapshot)
    intake = snapshot.get("intake") if isinstance(snapshot.get("intake"), dict) else {}
    constraints = snapshot.get("client_constraints") if isinstance(snapshot.get("client_constraints"), dict) else {}
    goal_detail = str(
        intake.get("goal_detail")
        or constraints.get("goal_statement")
        or ""
    )
    templates = None
    if forced_template_id:
        forced = tpl_lib.get_template(forced_template_id)
        if forced is not None:
            templates = (forced,)
    draft, match, val_warnings = validator.build_with_validation(
        profile, templates=templates, goal_detail=goal_detail, top_n=3,
    )
    payload = tpl_adapter.to_program_payload(draft)
    info = {
        "selected_template_id": match.template_id,
        "selected_template_name": match.template_name,
        "match_score": match.score,
        "match_reasons": match.reasons,
        "adaptation_summary": draft.adaptation_summary,
        "personalization_summary": (draft.metadata.get("program_metadata") or {}).get(
            "personalization_summary", []
        ),
        "program_metadata": draft.metadata.get("program_metadata") or {},
        "warnings": list(dict.fromkeys(match.warnings + list(draft.warnings) + val_warnings)),
        "needs_human_review": profile.needs_human_review,
    }
    payload.setdefault("metadata", {})
    payload["metadata"]["match_info"] = info
    return payload, info


# Low-tier onboarding quiz: when a member picks a coach's standard program
# (instead of a custom build), that choice maps to the exact template that
# program is. Forcing the template makes the pick deterministic — the matcher
# alone will not reliably reproduce, e.g., Jacob's 6-day PPL for an
# intermediate lifter.
_STANDARD_PROGRAM_TEMPLATES: dict[str, str] = {
    "jacob": "push_pull_legs_hypertrophy",
    "nuno": "upper_lower_hypertrophy",
}


def _forced_template_id(snapshot: Mapping[str, Any]) -> Optional[str]:
    """Template id a member's ``program_choice`` locks the build to, if any."""
    intake = snapshot.get("intake") if isinstance(snapshot.get("intake"), dict) else {}
    extra = intake.get("extra") if isinstance(intake.get("extra"), dict) else {}
    choice = str(extra.get("program_choice") or "").strip().lower()
    return _STANDARD_PROGRAM_TEMPLATES.get(choice)


def _build_program_payload(snapshot: Mapping[str, Any]) -> tuple[Dict[str, Any], Dict[str, Any]]:
    """Generation chain: spec engine → dynamic builder → template-first → legacy.

    A member who picked a coach's standard program in the onboarding quiz skips
    the chain entirely and gets that exact template (still coach-reviewed).

    Every fallback is logged and surfaced as a warning so the coach review UI
    can see when a program was not produced by the primary path.
    """
    forced_template_id = _forced_template_id(snapshot)
    if forced_template_id:
        try:
            payload, info = build_template_first_program(
                snapshot, forced_template_id=forced_template_id
            )
            info.setdefault("warnings", []).append(
                f"forced standard program from quiz: {forced_template_id}"
            )
            return payload, info
        except Exception as exc:  # noqa: BLE001 - never block delivery; fall back to the chain
            _LOG.exception(
                "forced standard-program build failed; using normal generation chain"
            )

    spec_warning = ""
    if _use_spec_engine():
        try:
            return build_spec_engine_program(snapshot)
        except Exception as exc:  # noqa: BLE001 - never block delivery
            _LOG.exception("spec engine program build failed; falling back")
            spec_warning = f"spec engine failed: {exc}"
    else:
        spec_warning = "spec engine disabled"
    if _use_dynamic_builder():
        try:
            payload, info = build_dynamic_program(snapshot)
            if spec_warning:
                info.setdefault("warnings", []).append(spec_warning)
            return payload, info
        except Exception as exc:  # noqa: BLE001 - never block delivery
            _LOG.exception("dynamic program build failed; falling back")
            fallback_warning = f"{spec_warning}; dynamic builder failed: {exc}".strip("; ")
    else:
        fallback_warning = f"{spec_warning}; dynamic builder disabled".strip("; ")
    if _use_template_first():
        try:
            payload, info = build_template_first_program(snapshot)
            info.setdefault("warnings", []).append(fallback_warning)
            return payload, info
        except Exception as exc:  # noqa: BLE001
            _LOG.exception("template-first program build failed; using legacy template")
            return build_ten_week_program(snapshot), {
                "warnings": [fallback_warning, f"template-first failed: {exc}"],
                "fallback": "legacy_template",
            }
    return build_ten_week_program(snapshot), {
        "warnings": [fallback_warning],
        "fallback": "legacy_template",
    }


def _apply_job(job: Mapping[str, Any], *, now: datetime) -> Dict[str, Any]:
    snapshot = job.get("input_snapshot") if isinstance(job.get("input_snapshot"), dict) else {}
    program_payload, match_info = _build_program_payload(snapshot)
    start = _next_scheduled_dates(now.date(), _training_days(snapshot, program_payload["sessions_per_week"]), 1)[0]
    program = coaching_programs.create_program(
        str(job["coach_id"]),
        client_id=str(job["client_id"]),
        name=program_payload["name"],
        weeks=program_payload["weeks"],
        description=program_payload["description"],
        start_date=start.isoformat(),
        metadata=program_payload["metadata"],
    )
    scheduled_items = program_payload["scheduled_workouts"]
    total_weeks = len(program_payload["weeks"]) or PROGRAM_WEEKS
    _create_scheduled_calendar(
        job,
        snapshot,
        scheduled_items,
        program_payload["sessions_per_week"],
        total_weeks,
        now=now,
    )

    nutrition_targets, nutrition_markdown, nutrition_document_payload = generate_nutrition_plan(snapshot)

    update: Dict[str, Any] = {
        "status": "ready",
        "program_id": program["id"],
        "nutrition_plan": {**nutrition_targets, "document": nutrition_document_payload},
        "nutrition_markdown": nutrition_markdown,
        "delivered_at": now.isoformat(),
        "error_message": None,
    }
    if match_info:
        update["input_snapshot"] = {**snapshot, "template_match": match_info}
    result = get_coaching_supabase().table("coaching_plan_jobs").update(update).eq(
        "id", job["id"]
    ).execute()
    finished = result.data[0] if result.data else {**job, **update}
    try:
        from app.services import coaching_notifications

        coaching_notifications.notify_client_plan_ready(
            profile_id=str(job["profile_id"]), client_id=str(job["client_id"])
        )
    except Exception:  # noqa: BLE001 - plan delivery must not depend on a push token
        pass
    return finished


def _insert_draft_program(job: Mapping[str, Any], payload: Mapping[str, Any]) -> Dict[str, Any]:
    """Insert a draft coaching_programs row WITHOUT materializing the calendar
    or superseding pending jobs (unlike coaching_programs.create_program)."""
    row = {
        "coach_id": str(job["coach_id"]),
        "client_id": str(job["client_id"]),
        "name": payload["name"],
        "description": payload.get("description"),
        "weeks": payload["weeks"],
        "is_template": False,
        "status": "draft",
        "metadata": payload.get("metadata") or {},
        "assigned_at": "now()",
    }
    res = get_coaching_supabase().table("coaching_programs").insert(row).execute()
    if not res.data:
        raise RuntimeError("Failed to create draft program")
    return res.data[0]


def generate_plan_draft(job: Mapping[str, Any], *, now: datetime) -> Dict[str, Any]:
    """Generate the program + nutrition as a DRAFT awaiting coach review.
    Does NOT write the client calendar and does NOT push the client."""
    snapshot = job.get("input_snapshot") if isinstance(job.get("input_snapshot"), dict) else {}
    program_payload, match_info = _build_program_payload(snapshot)

    draft = _insert_draft_program(job, program_payload)

    nutrition_targets, nutrition_markdown, nutrition_document_payload = generate_nutrition_plan(snapshot)

    update: Dict[str, Any] = {
        "status": "pending_review",
        "program_id": draft["id"],
        "nutrition_plan": {**nutrition_targets, "document": nutrition_document_payload},
        "nutrition_markdown": nutrition_markdown,
        "error_message": None,
        "input_snapshot": {**snapshot, "template_match": match_info} if match_info else snapshot,
    }
    result = get_coaching_supabase().table("coaching_plan_jobs").update(update).eq(
        "id", job["id"]
    ).execute()
    finished = result.data[0] if result.data else {**job, **update}

    try:
        from app.services import coaching_notifications

        client_name = _client_name_for(str(job["client_id"]))
        coaching_notifications.notify_coach_plan_needs_review(
            coach_id=str(job["coach_id"]),
            client_id=str(job["client_id"]),
            client_name=client_name,
        )
    except Exception:  # noqa: BLE001
        pass

    # Prefetch meal recipes while the coach reviews the workout.
    try:
        import threading

        coach_id = str(job.get("coach_id") or "")
        job_id = str(job.get("id") or finished.get("id") or "")
        if coach_id and job_id:
            threading.Thread(
                target=prefetch_job_meal_plan,
                args=(job_id, coach_id),
                name=f"meal-prefetch-{job_id[:8]}",
                daemon=True,
            ).start()
    except Exception:  # noqa: BLE001
        _LOG.warning("could not start meal prefetch for job %s", job.get("id"))

    return finished


_JOB_MEAL_PREFETCH_LOCKS: set[str] = set()


def prefetch_job_meal_plan(job_id: str, coach_id: str) -> None:
    """Background entry: generate recipes onto a pending-review job if still dirty."""
    if job_id in _JOB_MEAL_PREFETCH_LOCKS:
        return
    _JOB_MEAL_PREFETCH_LOCKS.add(job_id)
    try:
        from app.services import coaching_nutrition_ai as nutrition_ai

        rows = (
            get_coaching_supabase()
            .table("coaching_plan_jobs")
            .select("*")
            .eq("id", job_id)
            .limit(1)
            .execute()
            .data
            or []
        )
        if not rows:
            return
        job = rows[0]
        if job.get("status") != "pending_review":
            return
        plan = job.get("nutrition_plan") if isinstance(job.get("nutrition_plan"), dict) else {}
        if not plan.get("calories"):
            return
        skeleton = (
            job.get("nutrition_skeleton")
            if isinstance(job.get("nutrition_skeleton"), dict)
            else nutrition_ai.default_skeleton(int(plan.get("meals_per_day") or 3))
        )
        dirty = nutrition_ai.is_meal_plan_dirty(
            plan=plan,
            skeleton=skeleton,
            fingerprint=job.get("meal_plan_fingerprint"),
            meal_plan=job.get("meal_plan") if isinstance(job.get("meal_plan"), dict) else None,
        )
        if not dirty:
            return
        generate_job_meal_plan(job_id, coach_id=coach_id)
    except Exception as exc:  # noqa: BLE001
        _LOG.warning("plan-review meal prefetch failed for %s: %s", job_id, exc)
    finally:
        _JOB_MEAL_PREFETCH_LOCKS.discard(job_id)


def release_pending_reviews_for_activated_program(
    program: Mapping[str, Any], *, now: Optional[datetime] = None
) -> int:
    """Clear Needs-review queue entries when a draft is activated outside approve_plan_job.

    Callers like ``update_program(status=active)`` already sync the client calendar, so
    this only flips this program's pending jobs to ``ready``. Client push and 2:1
    sibling release stay on the explicit approve path.
    """
    program_id = program.get("id")
    if not program_id or program.get("is_template"):
        return 0
    current = _now(now)
    supa = get_coaching_supabase()
    jobs = (
        supa.table("coaching_plan_jobs")
        .select("id, coach_id, client_id")
        .eq("program_id", program_id)
        .eq("status", "pending_review")
        .execute()
        .data
        or []
    )
    if not jobs:
        return 0

    released = 0
    for job in jobs:
        coach_id = str(job.get("coach_id") or program.get("coach_id") or "") or None
        update = {
            "status": "ready",
            "delivered_at": current.isoformat(),
            "reviewed_at": current.isoformat(),
            "approved_by": coach_id,
            "error_message": None,
        }
        supa.table("coaching_plan_jobs").update(update).eq("id", job["id"]).execute()
        released += 1
        client_id = job.get("client_id") or program.get("client_id")
        if coach_id and client_id:
            try:
                from app.services import coaching_notifications

                coaching_notifications.mark_plan_needs_review_read(
                    coach_id=coach_id, client_id=str(client_id)
                )
            except Exception:  # noqa: BLE001
                pass
    return released


def approve_plan_job(job_id: str, *, coach_id: str, now: Optional[datetime] = None) -> Dict[str, Any]:
    """Coach approval: materialize the calendar from the (edited) draft program,
    activate it, and push the client. Idempotent-guarded on status."""
    current = _now(now)
    supa = get_coaching_supabase()
    rows = supa.table("coaching_plan_jobs").select("*").eq("id", job_id).limit(1).execute().data or []
    if not rows:
        raise LookupError("job_not_found")
    job = rows[0]
    if str(job.get("coach_id")) != str(coach_id):
        raise PermissionError("not_your_job")
    if job.get("status") != "pending_review":
        raise ValueError(f"job_not_pending_review:{job.get('status')}")

    program = coaching_programs.get_program(str(job["program_id"]))
    if not program:
        raise LookupError("draft_program_not_found")

    snapshot = job.get("input_snapshot") if isinstance(job.get("input_snapshot"), dict) else {}
    weeks = program.get("weeks") or []
    scheduled_items = _scheduled_items_from_weeks(weeks)
    total_weeks = len(weeks) or PROGRAM_WEEKS
    # Reflect the coach-edited weekly structure instead of assuming week 1's day pattern.
    sessions_per_week = max(
        (len(w.get("workouts") or []) for w in weeks if isinstance(w, dict)),
        default=3,
    )

    # Recipes must ship with Send. Regenerate if missing/dirty; fail closed.
    # Do this before calendar/program mutations so a generation failure leaves
    # the review safely retryable instead of partially activating the plan.
    try:
        job = ensure_job_meal_plan_for_approve(job)
    except Exception as exc:  # noqa: BLE001
        _LOG.warning("meal plan required before approve failed job=%s: %s", job_id, exc)
        raise ValueError("meal_plan_required_before_send") from exc

    _create_scheduled_calendar(job, snapshot, scheduled_items, sessions_per_week, total_weeks, now=current)

    start = _next_scheduled_dates(current.date(), _training_days(snapshot, sessions_per_week), 1)[0]
    coaching_programs.update_program(
        str(job["program_id"]), {"status": "active", "start_date": start.isoformat()}
    )

    _persist_plan_nutrition(job)

    update = {
        "status": "ready",
        "delivered_at": current.isoformat(),
        "reviewed_at": current.isoformat(),
        "approved_by": coach_id,
        "error_message": None,
    }
    result = supa.table("coaching_plan_jobs").update(update).eq("id", job_id).execute()
    finished = result.data[0] if result.data else {**job, **update}

    try:
        _mirror_approval_to_2on1_siblings(
            job, program, coach_id=coach_id, start_date=start.isoformat(), now=current
        )
    except Exception:  # noqa: BLE001 - sibling release must not undo the approval
        _LOG.exception("2:1 sibling plan release failed job=%s", job_id)

    try:
        from app.services import coaching_notifications

        coaching_notifications.mark_plan_needs_review_read(
            coach_id=str(coach_id), client_id=str(job["client_id"])
        )
        coaching_notifications.notify_client_plan_ready(
            profile_id=str(job["profile_id"]), client_id=str(job["client_id"])
        )
    except Exception:  # noqa: BLE001
        pass
    return finished


def _mirror_approval_to_2on1_siblings(
    job: Mapping[str, Any],
    program: Mapping[str, Any],
    *,
    coach_id: str,
    start_date: str,
    now: datetime,
) -> None:
    """2:1 coaching (shared Jacob & Nuno roster): the same member has a roster
    row — and therefore a pending plan job — under each coach. Either coach's
    approval releases the reviewed program on the sibling row too, so the
    client hub never stays stuck on "waiting for coach approval"."""
    from app.services import coaching_cohort

    pair = coaching_cohort._jacob_nuno_coach_ids()
    if str(job.get("coach_id")) not in pair or not job.get("profile_id"):
        return
    supa = get_coaching_supabase()
    siblings = (
        supa.table("coaching_plan_jobs")
        .select("*")
        .eq("profile_id", job["profile_id"])
        .eq("status", "pending_review")
        .execute()
        .data
        or []
    )
    for sibling in siblings:
        if str(sibling.get("id")) == str(job.get("id")):
            continue
        if str(sibling.get("coach_id")) not in pair:
            continue
        if sibling.get("program_id"):
            # The approving coach's (possibly edited) program is canonical for
            # the pair; the member calendar was already written by the primary
            # approval, so only the program content/status needs mirroring.
            coaching_programs.update_program(
                str(sibling["program_id"]),
                {
                    "name": program.get("name"),
                    "description": program.get("description"),
                    "weeks": program.get("weeks"),
                    "metadata": program.get("metadata") or {},
                    "status": "active",
                    "start_date": start_date,
                },
            )
        supa.table("coaching_plan_jobs").update(
            {
                "status": "ready",
                "delivered_at": now.isoformat(),
                "reviewed_at": now.isoformat(),
                "approved_by": coach_id,
                "error_message": None,
            }
        ).eq("id", sibling["id"]).execute()


def regenerate_plan_draft(
    job_id: str, *, overrides: Optional[Mapping[str, Any]] = None, now: Optional[datetime] = None
) -> Dict[str, Any]:
    """Archive the current draft and re-run generation, staying in pending_review."""
    current = _now(now)
    supa = get_coaching_supabase()
    rows = supa.table("coaching_plan_jobs").select("*").eq("id", job_id).limit(1).execute().data or []
    if not rows:
        raise LookupError("job_not_found")
    job = rows[0]
    if job.get("status") != "pending_review":
        raise ValueError(f"job_not_pending_review:{job.get('status')}")
    if job.get("program_id"):
        supa.table("coaching_programs").update({"status": "archived"}).eq("id", job["program_id"]).execute()
    snapshot = job.get("input_snapshot") if isinstance(job.get("input_snapshot"), dict) else {}
    merged = {**snapshot, **(overrides or {})}
    # Bump the variation counter so the (deterministic) spec engine rotates to a
    # different exercise selection instead of reproducing the same draft. The
    # bumped snapshot is persisted onto the job by generate_plan_draft, so
    # later rolling weeks stay seeded consistently with the approved draft.
    try:
        merged["generation_variant"] = int(merged.get("generation_variant") or 0) + 1
    except (TypeError, ValueError):
        merged["generation_variant"] = 1
    return generate_plan_draft({**job, "input_snapshot": merged}, now=current)


def dismiss_plan_review(
    coach_id: str,
    job_id: str,
    *,
    skip_program_archive: bool = False,
    now: Optional[datetime] = None,
) -> None:
    """Remove a pending-review plan from the coach queue without sending it."""
    current = _now(now)
    supa = get_coaching_supabase()
    rows = (
        supa.table("coaching_plan_jobs")
        .select("id, coach_id, program_id, status")
        .eq("id", job_id)
        .limit(1)
        .execute()
        .data
        or []
    )
    if not rows:
        raise LookupError("job_not_found")
    job = rows[0]
    if str(job.get("coach_id")) != str(coach_id):
        raise PermissionError("not_your_job")
    if job.get("status") != "pending_review":
        raise ValueError(f"job_not_pending_review:{job.get('status')}")

    program_id = job.get("program_id")
    if program_id and not skip_program_archive:
        supa.table("coaching_programs").update({"status": "archived"}).eq(
            "id", program_id
        ).execute()

    supa.table("coaching_plan_jobs").update(
        {
            "status": "failed",
            "error_message": "dismissed_by_coach",
            "delivered_at": current.isoformat(),
        }
    ).eq("id", job_id).execute()


def _is_phone_like_label(value: str) -> bool:
    text = (value or "").strip()
    if not text:
        return False
    digits = "".join(ch for ch in text if ch.isdigit())
    if len(digits) < 7 or len(digits) > 15:
        return False
    compact = "".join(ch for ch in text if ch not in " ()-+.")
    return compact.isdigit() and (len(digits) / max(1, len(text.replace(" ", "")))) >= 0.7


def _client_name_for(client_id: str) -> str:
    rows = (
        get_coaching_supabase().table("coaching_clients")
        .select("name, preferred_name, email").eq("id", client_id).limit(1)
        .execute().data or []
    )
    if not rows:
        return "Client"
    c = rows[0]
    for key in ("preferred_name", "name"):
        value = str(c.get(key) or "").strip()
        if (
            value
            and not _is_phone_like_label(value)
            and not coaching_programs._is_generic_client_name(value)
        ):
            return value
    email = str(c.get("email") or "").strip()
    if email:
        local = email.split("@", 1)[0].strip()
        if (
            local
            and not _is_phone_like_label(local)
            and not coaching_programs._is_generic_client_name(local)
        ):
            return local.replace(".", " ").replace("_", " ").replace("+", " ")
        return email
    return "Client"


def _program_counts(program: Mapping[str, Any]) -> tuple[int, int, int]:
    weeks = _weeks_for_coach_review(program.get("weeks") or [])
    workouts = exercises = 0
    for w in weeks:
        for d in (w.get("workouts") or []):
            workouts += 1
            exercises += len([e for e in (d.get("exercises") or []) if isinstance(e, dict) and e.get("name")])
    meta = program.get("metadata") if isinstance(program.get("metadata"), dict) else {}
    gen = meta.get("generation") if isinstance(meta.get("generation"), dict) else {}
    planned = int(gen.get("planned_weeks") or 0)
    week_count = planned or len(weeks)
    return week_count, workouts, exercises


def _weeks_for_coach_review(weeks: list) -> list:
    """Coach review UI only needs generated weeks — hide locked placeholders."""
    out: list = []
    for w in weeks or []:
        if not isinstance(w, dict):
            continue
        if str(w.get("status") or "") == "locked":
            continue
        if not w.get("workouts"):
            continue
        out.append(w)
    return out


def merge_review_week_edits(original: list, edited: list) -> list:
    """Apply coach edits to the first generated week(s) without dropping locked future weeks."""
    if not original:
        return edited
    base = list(original)
    for i, ew in enumerate(edited or []):
        if not isinstance(ew, dict):
            continue
        if i < len(base):
            merged = {**base[i], **ew}
            merged["week"] = base[i].get("week") or ew.get("week") or i + 1
            base[i] = merged
        else:
            base.append(ew)
    return base


_ROSTER_ACTIVE_STATUSES = ("waitlist", "active", "paused")


def _coach_community_client_ids(coach_id: str, client_ids: Iterable[str]) -> set[str]:
    """Subset of ``client_ids`` eligible for this coach's plan review queue.

    A plan job stays keyed to the coach that generated it, but the client may
    later be removed, cancelled, or reassigned to another coach. Those stale
    jobs must not resurface in the review queue, so we intersect the job's
    clients with the coach's live roster (active / waitlist / paused members)
    who have completed intake. Synthetic / auto-queued drafts for members who
    never submitted the survey stay hidden.
    Jacob & Nuno share one launch community, so either coach's roster counts.
    """
    ids = sorted({str(cid).strip() for cid in client_ids if str(cid).strip()})
    if not ids:
        return set()

    coach_ids = [str(coach_id)]
    try:
        from app.services import coaching_cohort

        jn_ids = coaching_cohort._jacob_nuno_coach_ids()
        if str(coach_id) in jn_ids:
            coach_ids = sorted(jn_ids)
    except Exception:  # noqa: BLE001
        coach_ids = [str(coach_id)]

    valid: set[str] = set()
    try:
        rows = (
            get_coaching_supabase()
            .table("coaching_clients")
            .select("id, coach_id, status, intake_completed_at")
            .in_("id", ids)
            .in_("coach_id", coach_ids)
            .in_("status", list(_ROSTER_ACTIVE_STATUSES))
            .execute()
            .data
            or []
        )
    except Exception:  # noqa: BLE001
        return set()
    for row in rows:
        if not row.get("intake_completed_at"):
            continue
        cid = str(row.get("id") or "").strip()
        if cid:
            valid.add(cid)
    return valid


def profile_has_active_plan(profile_id: str) -> bool:
    """True when this member already has a live program on any coach roster row."""
    pid = str(profile_id or "").strip()
    return bool(pid and _active_program_by_profile([pid]))


def _active_programs_for_clients(
    client_ids: Iterable[str],
) -> Dict[str, Dict[str, Any]]:
    """Map client_id → active non-template program (at most one per client)."""
    ids = sorted({str(cid).strip() for cid in client_ids if str(cid or "").strip()})
    if not ids:
        return {}
    programs = (
        get_coaching_supabase()
        .table("coaching_programs")
        .select("id, client_id, name, coach_id, status")
        .in_("client_id", ids)
        .eq("status", "active")
        .eq("is_template", False)
        .execute()
        .data
        or []
    )
    out: Dict[str, Dict[str, Any]] = {}
    for program in programs:
        cid = str(program.get("client_id") or "").strip()
        if cid and cid not in out:
            out[cid] = program
    return out


def _active_program_by_profile(
    profile_ids: Iterable[str],
) -> Dict[str, Dict[str, Any]]:
    """Map profile_id → one active coaching_programs row across any roster client.

    Used for 2:1 (Jacob & Nuno): the same member has two coaching_clients rows,
    so a plan sent by one coach must clear Needs-review for the other.
    """
    ids = sorted({str(pid).strip() for pid in profile_ids if str(pid or "").strip()})
    if not ids:
        return {}
    clients = (
        get_coaching_supabase()
        .table("coaching_clients")
        .select("id, profile_id")
        .in_("profile_id", ids)
        .execute()
        .data
        or []
    )
    client_to_profile: Dict[str, str] = {}
    for row in clients:
        cid = str(row.get("id") or "").strip()
        pid = str(row.get("profile_id") or "").strip()
        if cid and pid:
            client_to_profile[cid] = pid
    if not client_to_profile:
        return {}
    active_by_client = _active_programs_for_clients(client_to_profile.keys())
    out: Dict[str, Dict[str, Any]] = {}
    for client_id, program in active_by_client.items():
        pid = client_to_profile.get(client_id)
        if pid and pid not in out:
            out[pid] = program
    return out


def _clear_pending_review_already_live(
    job: Mapping[str, Any],
    *,
    coach_id: str,
    reason: str = "already_has_active_plan",
    now: Optional[datetime] = None,
) -> None:
    """Archive an unused draft and drop it from Needs review — member already trains."""
    current = _now(now)
    supa = get_coaching_supabase()
    job_id = str(job.get("id") or "")
    if not job_id:
        return
    program_id = job.get("program_id")
    if program_id:
        try:
            supa.table("coaching_programs").update({"status": "archived"}).eq(
                "id", program_id
            ).eq("status", "draft").execute()
        except Exception:  # noqa: BLE001
            _LOG.exception("failed to archive duplicate draft program=%s", program_id)
    supa.table("coaching_plan_jobs").update(
        {
            "status": "failed",
            "error_message": reason,
            "delivered_at": current.isoformat(),
        }
    ).eq("id", job_id).eq("status", "pending_review").execute()
    client_id = job.get("client_id")
    if coach_id and client_id:
        try:
            from app.services import coaching_notifications

            coaching_notifications.mark_plan_needs_review_read(
                coach_id=coach_id, client_id=str(client_id)
            )
        except Exception:  # noqa: BLE001
            pass


def list_plan_reviews(coach_id: str) -> List[Dict[str, Any]]:
    from app.services import coaching_programs

    jobs = (
        get_coaching_supabase().table("coaching_plan_jobs")
        .select("id, client_id, profile_id, program_id, created_at, input_snapshot")
        .eq("coach_id", coach_id).eq("status", "pending_review")
        .order("created_at", desc=True).execute().data or []
    )
    # Only surface plans for clients still in this coach's community who have
    # completed intake. Removed/cancelled/reassigned clients and synthetic
    # drafts for non-intake members leave stale pending_review jobs behind.
    community_ids = _coach_community_client_ids(
        coach_id, (job.get("client_id") for job in jobs)
    )
    community_jobs = [
        job for job in jobs if str(job.get("client_id") or "") in community_ids
    ]
    profile_ids = [
        str(job.get("profile_id") or "").strip()
        for job in community_jobs
        if str(job.get("profile_id") or "").strip()
    ]
    active_by_profile = _active_program_by_profile(profile_ids)
    active_by_client = _active_programs_for_clients(
        str(job.get("client_id") or "") for job in community_jobs
    )

    out: List[Dict[str, Any]] = []
    seen_clients: set[str] = set()
    for job in jobs:
        client_id = str(job["client_id"])
        if client_id not in community_ids:
            continue
        if client_id in seen_clients:
            continue
        program = coaching_programs.get_program(str(job["program_id"])) if job.get("program_id") else None
        if not program:
            continue
        # Heal inconsistent state: program already live but job never left pending_review
        # (coach used "Save changes" instead of Approve). Drop it from the queue.
        if (program.get("status") or "").lower() == "active":
            try:
                release_pending_reviews_for_activated_program(program)
            except Exception:  # noqa: BLE001
                _LOG.exception(
                    "failed to release stale pending_review for active program=%s",
                    program.get("id"),
                )
            continue

        profile_id = str(job.get("profile_id") or "").strip()
        live = active_by_profile.get(profile_id) if profile_id else None
        if not live:
            # Same roster row may already have a different active program
            # (manual assign) even when profile_id is missing on older jobs.
            live = active_by_client.get(client_id)
        if live and str(live.get("id") or "") != str(program.get("id") or ""):
            partner_sent = str(live.get("coach_id") or "") not in ("", str(coach_id))
            reason = (
                "already_sent_by_partner" if partner_sent else "already_has_active_plan"
            )
            try:
                _clear_pending_review_already_live(
                    job, coach_id=coach_id, reason=reason
                )
            except Exception:  # noqa: BLE001
                _LOG.exception(
                    "failed to clear pending_review already-live job=%s",
                    job.get("id"),
                )
            continue

        seen_clients.add(client_id)
        weeks, workouts, exercises = _program_counts(program)
        match = (job.get("input_snapshot") or {}).get("template_match") or {}
        out.append({
            "job_id": str(job["id"]),
            "client_id": client_id,
            "client_name": _client_name_for(client_id),
            "program_id": str(program["id"]),
            "program_name": program.get("name"),
            "weeks": weeks,
            "workouts": workouts,
            "exercises": exercises,
            "match_reasons": match.get("match_reasons") or [],
            "adaptation_summary": match.get("adaptation_summary") or [],
            "warnings": match.get("warnings") or [],
            "needs_human_review": bool(match.get("needs_human_review")),
            "created_at": job.get("created_at"),
        })
    return out


def _job_meal_plan_dirty(job: Mapping[str, Any]) -> bool:
    from app.services import coaching_nutrition_ai as nutrition_ai

    plan = job.get("nutrition_plan") if isinstance(job.get("nutrition_plan"), dict) else {}
    skeleton = (
        job.get("nutrition_skeleton")
        if isinstance(job.get("nutrition_skeleton"), dict)
        else nutrition_ai.default_skeleton(int(plan.get("meals_per_day") or 3))
    )
    return nutrition_ai.is_meal_plan_dirty(
        plan=plan,
        skeleton=skeleton,
        fingerprint=job.get("meal_plan_fingerprint"),
        meal_plan=job.get("meal_plan") if isinstance(job.get("meal_plan"), dict) else None,
    )


def get_plan_review(coach_id: str, job_id: str) -> Dict[str, Any]:
    from app.services import coaching_programs

    rows = (
        get_coaching_supabase().table("coaching_plan_jobs").select("*")
        .eq("id", job_id).limit(1).execute().data or []
    )
    if not rows:
        raise LookupError("job_not_found")
    job = rows[0]
    if str(job.get("coach_id")) != str(coach_id):
        raise PermissionError("not_your_job")
    program = coaching_programs.get_program(str(job["program_id"])) if job.get("program_id") else None
    if not program:
        raise LookupError("draft_program_not_found")
    if job.get("status") == "pending_review":
        job = _ensure_job_nutrition(job)
    from app.services.client_training_profile import build_client_program_context

    snapshot = job.get("input_snapshot") if isinstance(job.get("input_snapshot"), dict) else {}
    ctx = build_client_program_context(snapshot)
    match = snapshot.get("template_match") or {}
    metadata = program.get("metadata") if isinstance(program.get("metadata"), dict) else {}
    program_meta = metadata.get("program_metadata") or match.get("program_metadata") or {}
    return {
        "job_id": str(job["id"]),
        "client_id": str(job["client_id"]),
        "client_name": _client_name_for(str(job["client_id"])),
        "status": job.get("status"),
        "program": {
            "id": str(program["id"]),
            "name": program.get("name"),
            "description": program.get("description"),
            "weeks": _weeks_for_coach_review(program.get("weeks") or []),
            "metadata": metadata,
        },
        "nutrition_markdown": job.get("nutrition_markdown"),
        "nutrition_plan": job.get("nutrition_plan"),
        "nutrition_skeleton": job.get("nutrition_skeleton"),
        "meal_plan": job.get("meal_plan"),
        "meal_plan_fingerprint": job.get("meal_plan_fingerprint"),
        "meal_plan_dirty": _job_meal_plan_dirty(job),
        "match_info": match,
        "client_context": ctx.to_review_dict(),
        "program_logic": {
            "generation_mode": program_meta.get("generation_mode") or match.get("generation_mode"),
            "base_template_id": program_meta.get("base_template_id") or match.get("selected_template_id"),
            "base_template_name": program_meta.get("base_template_name") or match.get("selected_template_name"),
            "selected_split": program_meta.get("selected_split"),
            "selected_split_label": program_meta.get("selected_split_label"),
            "goal_overlay": program_meta.get("goal_overlay"),
            "goal_overlay_label": program_meta.get("goal_overlay_label"),
            "why_this_split": program_meta.get("why_this_split"),
            "match_reason": program_meta.get("match_reason"),
            "progression_model": program_meta.get("progression_model")
            or (metadata.get("progression_rules") or {}).get("method"),
            "cardio_guidance_summary": program_meta.get("cardio_guidance_summary"),
            "nutrition_pairing_summary": program_meta.get("nutrition_pairing_summary"),
            "deload_strategy": program_meta.get("deload_strategy")
            or (metadata.get("deload_rules") or {}).get("note"),
            "injury_modifications": program_meta.get("injury_modifications") or [],
            "substitutions": program_meta.get("substitutions") or [],
            "native_template_days": program_meta.get("native_template_days"),
            "adapted_days": program_meta.get("adapted_days"),
            "adaptation_summary": program_meta.get("adaptation_summary") or match.get("adaptation_summary") or [],
            "personalization_summary": program_meta.get("personalization_summary") or match.get("personalization_summary") or [],
            "warnings": program_meta.get("warnings") or match.get("warnings") or [],
        },
    }


def has_open_plan_job(client_id: str) -> bool:
    """True when a plan is queued, generating, or awaiting coach review."""
    rows = (
        get_coaching_supabase()
        .table("coaching_plan_jobs")
        .select("id")
        .eq("client_id", client_id)
        .in_("status", ["queued", "generating", "pending_review"])
        .limit(1)
        .execute()
        .data
        or []
    )
    return bool(rows)


def _claim_and_run_plan_job(job: Mapping[str, Any], *, now: datetime) -> None:
    supa = get_coaching_supabase()
    claimed = (
        supa.table("coaching_plan_jobs")
        .update({"status": "generating", "started_at": now.isoformat()})
        .eq("id", job["id"])
        .eq("status", "queued")
        .execute()
        .data
        or []
    )
    if not claimed:
        return
    claimed_job = {**job, **claimed[0]}
    if _require_review():
        generate_plan_draft(claimed_job, now=now)
    else:
        _apply_job(claimed_job, now=now)


def process_queued_jobs_for_client(
    client_id: str,
    *,
    now: Optional[datetime] = None,
    limit: int = 3,
) -> int:
    """Run queued plan jobs for one client (e.g. right after intake submit)."""
    current = _now(now)
    supa = get_coaching_supabase()
    rows = (
        supa.table("coaching_plan_jobs")
        .select("*")
        .eq("client_id", client_id)
        .eq("status", "queued")
        .lte("deliver_at", current.isoformat())
        .order("deliver_at", desc=False)
        .limit(max(1, min(limit, 10)))
        .execute()
        .data
        or []
    )
    completed = 0
    for job in rows:
        try:
            _claim_and_run_plan_job(job, now=current)
            completed += 1
        except Exception as exc:  # noqa: BLE001
            _LOG.exception("automated coaching plan failed job=%s", job.get("id"))
            supa.table("coaching_plan_jobs").update(
                {"status": "failed", "error_message": str(exc)[:1000]}
            ).eq("id", job["id"]).execute()
    return completed


def coach_generate_program_from_intake(coach_id: str, client_id: str) -> Dict[str, Any]:
    """Rebuild workout + nutrition draft from latest intake; lands in plan review."""
    from app.services import coaching_programs

    supa = get_coaching_supabase()
    rows = (
        supa.table("coaching_clients")
        .select("*")
        .eq("id", client_id)
        .eq("coach_id", coach_id)
        .limit(1)
        .execute()
        .data
        or []
    )
    if not rows:
        raise LookupError("client_not_found")
    client = rows[0]
    if not client.get("intake_completed_at"):
        raise ValueError("intake_required")
    intake = _latest_intake(client_id)
    if not intake:
        raise ValueError("intake_required")

    profile_id = str(client["profile_id"])
    active = coaching_programs._active_program(client_id)
    supersede_pending_plan_jobs(client_id)
    job = queue_plan(
        profile_id=profile_id,
        client=client,
        intake=intake,
        kind="revision" if active else "initial",
        revision_of_job_id=latest_ready_job_id(client_id) if active else None,
    )
    process_queued_jobs_for_client(client_id, limit=1)
    refreshed = (
        supa.table("coaching_plan_jobs")
        .select("id, status, error_message")
        .eq("id", job["id"])
        .limit(1)
        .execute()
        .data
        or [job]
    )
    row = refreshed[0]
    if row.get("status") == "failed":
        raise RuntimeError(str(row.get("error_message") or "plan_generation_failed"))
    review = get_plan_review(coach_id, str(job["id"]))
    return {"job_id": str(job["id"]), "status": row.get("status"), "review": review}


def process_due_plan_jobs(*, now: Optional[datetime] = None, limit: int = 10) -> int:
    """Generate every due plan. Safe to call repeatedly from the scheduler."""
    current = _now(now)
    supa = get_coaching_supabase()
    rows = (
        supa.table("coaching_plan_jobs")
        .select("*")
        .eq("status", "queued")
        .lte("deliver_at", current.isoformat())
        .order("deliver_at", desc=False)
        .limit(max(1, min(limit, 50)))
        .execute()
        .data
        or []
    )
    completed = 0
    for job in rows:
        try:
            _claim_and_run_plan_job(job, now=current)
            completed += 1
        except Exception as exc:  # noqa: BLE001 - keep the queue moving
            _LOG.exception("automated coaching plan failed job=%s", job.get("id"))
            supa.table("coaching_plan_jobs").update(
                {"status": "failed", "error_message": str(exc)[:1000]}
            ).eq("id", job["id"]).execute()
    return completed


def _latest_intake(client_id: str) -> Optional[Dict[str, Any]]:
    rows = (
        get_coaching_supabase()
        .table("coaching_intake_responses")
        .select("*")
        .eq("client_id", client_id)
        .order("completed_at", desc=True)
        .limit(1)
        .execute()
        .data
        or []
    )
    return rows[0] if rows else None


def latest_ready_job_id(client_id: str) -> Optional[str]:
    rows = (
        get_coaching_supabase()
        .table("coaching_plan_jobs")
        .select("id")
        .eq("client_id", client_id)
        .eq("status", "ready")
        .order("delivered_at", desc=True)
        .limit(1)
        .execute()
        .data
        or []
    )
    return str(rows[0]["id"]) if rows else None


def request_plan_change(profile_id: str, *, request: str) -> Dict[str, Any]:
    client_rows = (
        get_coaching_supabase()
        .table("coaching_clients")
        .select("*")
        .eq("profile_id", profile_id)
        .limit(1)
        .execute()
        .data
        or []
    )
    if not client_rows:
        raise PermissionError("not_linked")
    client = client_rows[0]
    client_id = str(client["id"])
    intake = _latest_intake(client_id)
    if not intake:
        raise LookupError("intake_not_found")
    supersede_pending_plan_jobs(client_id)
    return queue_plan(
        profile_id=profile_id,
        client=client,
        intake=intake,
        kind="revision",
        change_request=request,
        revision_of_job_id=latest_ready_job_id(client_id),
    )


def supersede_pending_plan_jobs(client_id: str) -> None:
    """Coach-assigned programs replace stale automated jobs (queued/generating/pending_review)."""
    supa = get_coaching_supabase()
    stale = (
        supa.table("coaching_plan_jobs")
        .select("id, program_id, status")
        .eq("client_id", client_id)
        .in_("status", ["queued", "generating", "pending_review"])
        .execute()
        .data
        or []
    )
    for job in stale:
        if job.get("program_id"):
            supa.table("coaching_programs").update({"status": "archived"}).eq("id", job["program_id"]).execute()
    supa.table("coaching_plan_jobs").update(
        {"status": "failed", "error_message": "superseded", "delivered_at": _now().isoformat()}
    ).eq("client_id", client_id).in_("status", ["queued", "generating", "pending_review"]).execute()


def get_plan_delivery(client_id: str) -> Optional[Dict[str, Any]]:
    from app.services import coaching_nutrition_service, coaching_programs

    rows = (
        get_coaching_supabase()
        .table("coaching_plan_jobs")
        .select(
            "id, kind, status, deliver_at, delivered_at, nutrition_plan, "
            "nutrition_markdown, change_request, created_at"
        )
        .eq("client_id", client_id)
        .order("created_at", desc=True)
        .limit(10)
        .execute()
        .data
        or []
    )
    if not rows:
        try:
            coach_plan = coaching_nutrition_service.get_client_nutrition_plan(client_id)
        except LookupError:
            return None
        if coach_plan["status"]["status"] == "none":
            return None
        return {
            "id": None,
            "status": "ready",
            "kind": "nutrition",
            "deliver_at": None,
            "delivered_at": None,
            "nutrition_plan": coach_plan.get("nutrition_plan"),
            "nutrition_markdown": coach_plan.get("nutrition_markdown"),
            "change_pending": False,
            "change_request": None,
        }
    ready = next((row for row in rows if row.get("status") == "ready"), None)
    pending = next(
        (row for row in rows if row.get("status") in {"queued", "generating", "pending_review"}), None
    )
    active_program = coaching_programs._active_program(client_id)
    has_program = bool(active_program and (active_program.get("weeks") or []))
    if pending and has_program and pending.get("kind") != "revision":
        pending = None
    current = ready or pending or rows[0]
    delivery = {
        "id": current.get("id"),
        "status": current.get("status"),
        "kind": current.get("kind"),
        "deliver_at": pending.get("deliver_at") if pending else current.get("deliver_at"),
        "delivered_at": ready.get("delivered_at") if ready else current.get("delivered_at"),
        "nutrition_plan": ready.get("nutrition_plan") if ready else None,
        "nutrition_markdown": ready.get("nutrition_markdown") if ready else None,
        "change_pending": bool(pending and ready),
        "change_request": pending.get("change_request") if pending else None,
    }
    # Live coach edits write coaching_nutrition_targets. Prefer those over a
    # stale ready plan job so client POV updates immediately after coach save.
    try:
        coach_plan = coaching_nutrition_service.get_client_nutrition_plan(client_id)
    except LookupError:
        coach_plan = None
    if coach_plan and coach_plan.get("status", {}).get("status") != "none":
        markdown = coach_plan.get("nutrition_markdown")
        if markdown:
            delivery["nutrition_markdown"] = markdown
        plan = coach_plan.get("nutrition_plan")
        if plan:
            delivery["nutrition_plan"] = plan
        if delivery.get("status") in {None, "failed", "superseded"}:
            delivery["status"] = "ready"
    return delivery


def nutrition_download(client_id: str) -> Optional[str]:
    delivery = get_plan_delivery(client_id)
    if delivery and delivery.get("nutrition_markdown"):
        return str(delivery["nutrition_markdown"])
    from app.services import coaching_nutrition_service

    try:
        plan = coaching_nutrition_service.get_client_nutrition_plan(client_id)
    except LookupError:
        return None
    markdown = plan.get("nutrition_markdown")
    return str(markdown) if markdown else None
