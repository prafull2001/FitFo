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
    return flags


def build_weekly_adjustment(
    client_profile: Optional[Any],
    program: Mapping[str, Any],
    workout_logs: Sequence[Mapping[str, Any]],
    checkin: Optional[Mapping[str, Any]],
) -> WeeklyAdjustment:
    flags = detect_flags(checkin)
    simplify = str((checkin or {}).get("workout_completion")) in {"missed_2_plus", "skipped_most"}
    notes: list[str] = []
    if simplify:
        notes.append("Low adherence: hold or simplify the plan before progressing volume.")
    return WeeklyAdjustment(
        progressions=recommend_next_week_progressions(workout_logs),
        flags=flags,
        simplify=simplify,
        notes=notes,
    )
