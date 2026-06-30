from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Mapping, Optional, Sequence


@dataclass
class WeeklyAdjustment:
    progressions: list[dict] = field(default_factory=list)
    flags: list[str] = field(default_factory=list)
    simplify: bool = False
    notes: list[str] = field(default_factory=list)


def recommend_next_week_progressions(workout_logs: Sequence[Mapping[str, Any]]) -> list[dict]:
    recs: list[dict] = []
    for log in workout_logs or []:
        eid = log.get("exercise_id")
        if not eid:
            continue
        missed = int(log.get("missed_target_sessions") or 0)
        if missed >= 3:
            recs.append({"exercise_id": eid, "action": "reduce_load",
                         "reason": "Stalled three+ sessions; drop the load slightly and rebuild."})
        elif missed >= 2:
            recs.append({"exercise_id": eid, "action": "hold",
                         "reason": "Missed the target two sessions in a row; repeat the weight."})
        elif log.get("rep_range_top_hit") and log.get("all_sets_clean"):
            recs.append({"exercise_id": eid, "action": "increase_load",
                         "reason": "Hit the top of the range on all clean sets; add the smallest jump."})
        else:
            recs.append({"exercise_id": eid, "action": "hold",
                         "reason": "Keep building reps before adding load."})
    return recs


def detect_flags(checkin: Optional[Mapping[str, Any]]) -> list[str]:
    flags: list[str] = []
    if not checkin:
        return flags
    for part in checkin.get("pain_this_week") or []:
        if part and part != "none":
            flags.append(f"pain:{part} — pause aggravating movement, substitute, review if sharp/worsening.")
    if str(checkin.get("workout_completion")) in {"missed_2_plus", "skipped_most"}:
        flags.append("adherence:low — simplify next week before adding volume.")
    try:
        fatigue = int(checkin.get("fatigue_level") or 0)
        soreness = int(checkin.get("soreness_level") or 0)
    except (TypeError, ValueError):
        fatigue = soreness = 0
    if fatigue >= 4 or soreness >= 4:
        flags.append("recovery:low — hold or reduce volume on anchor lifts; keep the movement pattern.")
    if str(checkin.get("schedule_changes") or "").strip():
        flags.append(f"schedule:{str(checkin['schedule_changes']).strip()[:120]}")
    return flags


def build_weekly_adjustment(
    client_profile: Optional[Any],
    program: Mapping[str, Any],
    workout_logs: Sequence[Mapping[str, Any]],
    checkin: Optional[Mapping[str, Any]],
) -> WeeklyAdjustment:
    flags = detect_flags(checkin)
    simplify = str((checkin or {}).get("workout_completion")) in {"missed_2_plus", "skipped_most"}
    try:
        fatigue = int((checkin or {}).get("fatigue_level") or 0)
        soreness = int((checkin or {}).get("soreness_level") or 0)
    except (TypeError, ValueError):
        fatigue = soreness = 0
    if fatigue >= 5 or soreness >= 5:
        simplify = True
    notes: list[str] = []
    if simplify:
        notes.append("Low adherence or recovery: hold or simplify before progressing volume.")
    focus = str((checkin or {}).get("next_week_focus") or "").strip()
    if focus:
        notes.append(f"Client focus for next week: {focus[:200]}")
    for item in (checkin or {}).get("exercise_feedback") or []:
        if isinstance(item, dict) and item.get("exercise") and item.get("feedback"):
            notes.append(f"{item['exercise']}: {str(item['feedback'])[:160]}")
    return WeeklyAdjustment(
        progressions=recommend_next_week_progressions(workout_logs),
        flags=flags,
        simplify=simplify,
        notes=notes,
    )
