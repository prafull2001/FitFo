"""AI-personalized FitFo workout score for a single completed session."""

from __future__ import annotations

import json
import logging
from dataclasses import dataclass
from typing import Any, Literal, Optional

from app.services import llm_json

_log = logging.getLogger(__name__)

BreakdownId = Literal[
    "completion",
    "volume_progress",
    "records",
    "intensity",
    "consistency",
    "personalization",
]

_SCORE_SYSTEM = (
    "You are FitFo's workout scoring model. Given structured session metrics and "
    "athlete profile data, return JSON only with keys: "
    "personalization_adjustment (integer -3 to 5), "
    "personalization_note (one short sentence about how goals/body/history shaped the score), "
    "category_notes (object with optional string values for keys: completion, volume_progress, "
    "records, intensity, consistency). "
    "Be encouraging but honest. Most solid gym sessions should imply a small positive or neutral "
    "adjustment. Only suggest negative adjustments for clearly incomplete or very low-effort sessions. "
    "No markdown."
)


@dataclass(frozen=True)
class SessionQualityMetrics:
    quality_index: float
    atrocious: bool
    pr_count: int
    profile_alignment_bonus: float
    completion_rate: float


def _clamp(value: float, low: float, high: float) -> float:
    return max(low, min(high, value))


def _parse_float(value: object) -> Optional[float]:
    if value is None:
        return None
    try:
        parsed = float(value)
    except (TypeError, ValueError):
        return None
    return parsed if parsed == parsed else None


def _count_set_stats(exercises: list[dict[str, Any]]) -> dict[str, Any]:
    completed = 0
    skipped = 0
    rir_values: list[float] = []
    tonnage = 0.0

    for exercise in exercises:
        for set_row in exercise.get("sets") or []:
            if set_row.get("skipped"):
                skipped += 1
                continue
            if not set_row.get("completed"):
                continue
            completed += 1
            if set_row.get("isWarmup"):
                continue
            rir = _parse_float(set_row.get("rir"))
            if rir is not None and rir >= 0:
                rir_values.append(rir)
            weight = _parse_float(set_row.get("loggedWeight"))
            reps = _parse_float(set_row.get("loggedReps"))
            if weight is not None and reps is not None and weight > 0 and reps > 0:
                tonnage += weight * reps

    return {
        "completed": completed,
        "skipped": skipped,
        "rir_values": rir_values,
        "tonnage": tonnage,
        "exercise_count": len(exercises),
    }


def _profile_alignment_bonus(
    *,
    goals: list[str],
    experience_level: Optional[str],
    completion_rate: float,
    duration_min: float,
    volume_delta_pct: Optional[float],
) -> float:
    bonus = 0.0
    goal_set = {str(g).strip().lower() for g in goals if g}

    if completion_rate >= 0.85:
        bonus += 1.0
    if duration_min >= 25:
        bonus += 0.5

    if "build_muscle" in goal_set or "get_stronger" in goal_set:
        if volume_delta_pct is not None and volume_delta_pct >= 0:
            bonus += 1.5
        elif completion_rate >= 0.9:
            bonus += 0.5
    if "lose_fat" in goal_set and duration_min >= 30:
        bonus += 1.0
    if "improve_cardio" in goal_set and duration_min >= 20:
        bonus += 0.5
    if experience_level == "beginner" and completion_rate >= 0.75:
        bonus += 1.0

    return _clamp(bonus, -1.0, 3.0)


def build_session_quality_metrics(
    *,
    exercises: list[dict[str, Any]],
    duration_sec: float,
    prior_tonnage: Optional[float] = None,
    pr_count: int = 0,
    goals: list[str] | None = None,
    experience_level: Optional[str] = None,
) -> SessionQualityMetrics:
    stats = _count_set_stats(exercises)
    completed = int(stats["completed"])
    skipped = int(stats["skipped"])
    total = completed + skipped
    completion_rate = (completed / total) if total > 0 else 0.0
    duration_min = max(0.0, duration_sec / 60.0)
    exercise_count = int(stats["exercise_count"])
    tonnage = float(stats["tonnage"])

    atrocious = (
        completed == 0
        or (completion_rate < 0.35 and skipped >= 2)
        or (duration_min < 6 and completed <= 2 and total > 0)
    )

    volume_delta_pct: Optional[float] = None
    if prior_tonnage and prior_tonnage > 0 and tonnage > 0:
        volume_delta_pct = ((tonnage - prior_tonnage) / prior_tonnage) * 100.0

    quality_index = 0.0
    quality_index += completion_rate * 0.34
    quality_index += _clamp(completed / 24.0, 0.0, 1.0) * 0.18
    quality_index += _clamp(duration_min / 55.0, 0.0, 1.0) * 0.14
    quality_index += _clamp(exercise_count / 6.0, 0.0, 1.0) * 0.1
    if volume_delta_pct is not None:
        if volume_delta_pct >= 8:
            quality_index += 0.12
        elif volume_delta_pct >= 0:
            quality_index += 0.08
        elif volume_delta_pct >= -12:
            quality_index += 0.04
    if pr_count > 0:
        quality_index += min(0.12, pr_count * 0.05)
    rir_values = stats["rir_values"]
    if rir_values:
        avg_rir = sum(rir_values) / len(rir_values)
        quality_index += _clamp(1.0 - abs(avg_rir - 2.0) / 3.0, 0.0, 1.0) * 0.08

    quality_index = _clamp(quality_index, 0.0, 1.0)
    profile_bonus = _profile_alignment_bonus(
        goals=goals or [],
        experience_level=experience_level,
        completion_rate=completion_rate,
        duration_min=duration_min,
        volume_delta_pct=volume_delta_pct,
    )

    return SessionQualityMetrics(
        quality_index=quality_index,
        atrocious=atrocious,
        pr_count=pr_count,
        profile_alignment_bonus=profile_bonus,
        completion_rate=completion_rate,
    )


def calibrate_fitfo_score(
    raw_score: float,
    metrics: SessionQualityMetrics,
    *,
    ai_adjustment: float = 0.0,
) -> int:
    if metrics.atrocious:
        score = 20.0 + metrics.quality_index * 16.0 + raw_score * 0.05 + ai_adjustment
        return int(round(_clamp(score, 15.0, 39.0)))

    sweet_spot = 75.0 + metrics.quality_index * 14.0
    raw_nudge = (raw_score - 55.0) * 0.06
    pr_bonus = min(3.0, float(metrics.pr_count))
    total = (
        sweet_spot
        + raw_nudge
        + pr_bonus
        + metrics.profile_alignment_bonus
        + ai_adjustment
    )
    return int(round(_clamp(total, 40.0, 97.0)))


def _scale_breakdown(
    breakdown: list[dict[str, Any]], target_total: int
) -> list[dict[str, Any]]:
    raw_total = sum(int(item.get("points") or 0) for item in breakdown)
    if raw_total <= 0:
        return breakdown
    scale = target_total / raw_total
    scaled: list[dict[str, Any]] = []
    running = 0
    for index, item in enumerate(breakdown):
        points = int(item.get("points") or 0)
        if index == len(breakdown) - 1:
            next_points = max(0, target_total - running)
        else:
            next_points = max(0, int(round(points * scale)))
            running += next_points
        scaled.append({**item, "points": next_points})
    return scaled


def _baseline_breakdown(
    *,
    stats: dict[str, Any],
    duration_sec: float,
    volume_delta_pct: Optional[float],
    pr_count: int,
    personalization_note: str,
    personalization_points: int,
) -> list[dict[str, Any]]:
    completed = int(stats["completed"])
    skipped = int(stats["skipped"])
    total = completed + skipped
    completion_rate = (completed / total) if total > 0 else 0.0
    duration_min = max(1, int(round(duration_sec / 60)))

    completion_points = int(
        round(_clamp(completion_rate * 20 - min(8, skipped * 2), 0, 20))
    )
    if volume_delta_pct is None:
        volume_points = 12
        volume_desc = "Building your comparison baseline."
    elif volume_delta_pct >= 12:
        volume_points = 20
        volume_desc = f"Tonnage up {abs(volume_delta_pct):.0f}% vs your last similar session."
    elif volume_delta_pct >= 0:
        volume_points = 16
        volume_desc = "Held or improved training volume."
    elif volume_delta_pct >= -12:
        volume_points = 12
        volume_desc = "Slightly lighter than last time — still productive."
    else:
        volume_points = 8
        volume_desc = "Volume dipped versus recent sessions."

    records_points = 8 if pr_count <= 0 else int(_clamp(8 + pr_count * 5, 8, 20))
    records_desc = (
        "No new PRs logged."
        if pr_count <= 0
        else f"{pr_count} new PR{'s' if pr_count != 1 else ''} logged."
    )

    rir_values = stats["rir_values"]
    if not rir_values:
        intensity_points = 10
        intensity_desc = "Effort inferred from completed work."
    else:
        avg_rir = sum(rir_values) / len(rir_values)
        intensity_points = int(
            round(_clamp(20 - abs(avg_rir - 2.0) * 3.5, 6, 20))
        )
        intensity_desc = f"Avg RIR {avg_rir:.1f}."

    consistency_points = 10
    if duration_min >= 20 and completed >= 8:
        consistency_points += 3
    elif duration_min >= 12 and completed >= 5:
        consistency_points += 2
    consistency_desc = (
        f"{stats['exercise_count']} exercises, {completed} sets, {duration_min} min."
    )

    return [
        {
            "id": "completion",
            "label": "Set completion",
            "description": f"{completed} done, {skipped} skipped."
            if skipped
            else f"{completed} sets logged.",
            "points": completion_points,
            "maxPoints": 20,
        },
        {
            "id": "volume_progress",
            "label": "Volume progress",
            "description": volume_desc,
            "points": volume_points,
            "maxPoints": 25,
        },
        {
            "id": "records",
            "label": "Personal records",
            "description": records_desc,
            "points": records_points,
            "maxPoints": 20,
        },
        {
            "id": "intensity",
            "label": "Training intensity",
            "description": intensity_desc,
            "points": intensity_points,
            "maxPoints": 20,
        },
        {
            "id": "consistency",
            "label": "Session consistency",
            "description": consistency_desc,
            "points": int(_clamp(consistency_points, 0, 15)),
            "maxPoints": 15,
        },
        {
            "id": "personalization",
            "label": "AI personalization",
            "description": personalization_note,
            "points": personalization_points,
            "maxPoints": 8,
        },
    ]


def _score_to_letter(score: int) -> str:
    if score >= 93:
        return "S"
    if score >= 85:
        return "A"
    if score >= 77:
        return "B"
    if score >= 69:
        return "C"
    if score >= 61:
        return "D"
    if score >= 53:
        return "E"
    return "F"


async def score_workout_session(
    *,
    exercises: list[dict[str, Any]],
    duration_sec: float,
    title: str,
    workout_type: Optional[str],
    prior_workout_count: int,
    prior_tonnage: Optional[float],
    pr_count: int,
    athlete: dict[str, Any],
) -> dict[str, Any]:
    stats = _count_set_stats(exercises)
    metrics = build_session_quality_metrics(
        exercises=exercises,
        duration_sec=duration_sec,
        prior_tonnage=prior_tonnage,
        pr_count=pr_count,
        goals=list(athlete.get("goals") or []),
        experience_level=athlete.get("experience_level"),
    )

    volume_delta_pct: Optional[float] = None
    tonnage = float(stats["tonnage"])
    if prior_tonnage and prior_tonnage > 0 and tonnage > 0:
        volume_delta_pct = ((tonnage - prior_tonnage) / prior_tonnage) * 100.0

    baseline_breakdown = _baseline_breakdown(
        stats=stats,
        duration_sec=duration_sec,
        volume_delta_pct=volume_delta_pct,
        pr_count=pr_count,
        personalization_note="Tailored to your profile and recent training.",
        personalization_points=4,
    )
    raw_score = float(sum(int(item["points"]) for item in baseline_breakdown))

    llm_payload = {
        "workout_title": title,
        "workout_type": workout_type,
        "duration_minutes": round(duration_sec / 60),
        "completed_sets": stats["completed"],
        "skipped_sets": stats["skipped"],
        "tonnage": round(tonnage, 1),
        "volume_delta_pct": round(volume_delta_pct, 1) if volume_delta_pct is not None else None,
        "prior_workout_count": prior_workout_count,
        "pr_count": pr_count,
        "quality_index": round(metrics.quality_index, 3),
        "athlete": athlete,
        "baseline_raw_score": raw_score,
    }

    llm_result = await llm_json.chat_json(
        _SCORE_SYSTEM,
        llm_payload,
        label="fitfo_workout_score",
        temperature=0.35,
        max_tokens=700,
    )

    ai_adjustment = 0.0
    personalization_note = "Tailored to your profile and recent training."
    category_notes = llm_result.get("category_notes") if isinstance(llm_result, dict) else None

    if isinstance(llm_result, dict) and llm_result:
        try:
            ai_adjustment = float(llm_result.get("personalization_adjustment") or 0)
        except (TypeError, ValueError):
            ai_adjustment = 0.0
        ai_adjustment = _clamp(ai_adjustment, -3.0, 5.0)
        note = str(llm_result.get("personalization_note") or "").strip()
        if note:
            personalization_note = note[:220]

    calibrated = calibrate_fitfo_score(
        raw_score,
        metrics,
        ai_adjustment=ai_adjustment,
    )

    breakdown = _baseline_breakdown(
        stats=stats,
        duration_sec=duration_sec,
        volume_delta_pct=volume_delta_pct,
        pr_count=pr_count,
        personalization_note=personalization_note,
        personalization_points=int(round(_clamp(4 + ai_adjustment, 0, 8))),
    )

    if isinstance(category_notes, dict):
        for item in breakdown:
            note = category_notes.get(item["id"])
            if isinstance(note, str) and note.strip():
                item["description"] = note.strip()[:220]

    breakdown = _scale_breakdown(breakdown, calibrated)

    return {
        "score": calibrated,
        "letter_grade": _score_to_letter(calibrated),
        "breakdown": breakdown,
        "disclaimer": (
            "FitFo Score uses AI to personalize your session rating based on your goals, "
            "body profile, and training history. It is an estimate, not medical advice."
        ),
        "ai_powered": bool(llm_result),
    }
