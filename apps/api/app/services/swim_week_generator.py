"""Reveal the next swim week — the swim half of the rolling week mechanic.

`coaching_week_generator.generate_next_week` dispatches here for swim programs
and never runs the lift template/spec/dynamic engines on them. The lock/unlock
mechanic, the calendar write and the check-in trigger are all shared; only the
week's *content* is built differently.

MVP builds the revealed week from the stored intake using the PRD progression
rules. The end-of-week AI rebuild (Phase 5) replaces `_build_week` with a call
that returns the same validated week shape.
"""

from __future__ import annotations

import logging
from datetime import datetime
from typing import Any, Dict, Mapping, Optional, Sequence

from app.services import coaching_programs, swim_intake, swim_program
from app.services.coaching_program_schedule import schedule_program_week

_LOG = logging.getLogger(__name__)


def _revealed_through(weeks: Sequence[Mapping[str, Any]]) -> int:
    highest = 0
    for w in weeks:
        if not isinstance(w, Mapping):
            continue
        if str(w.get("status") or "") == swim_program.WEEK_STATUS_LOCKED:
            continue
        if w.get("workouts"):
            highest = max(highest, int(w.get("week") or 0))
    return highest


def _intake_for(client_id: str, program: Mapping[str, Any]) -> Dict[str, Any]:
    """Stored swim intake, falling back to what the program metadata retained."""
    try:
        row = swim_intake.get_swim_intake(client_id)
        payload = (row or {}).get("payload")
        if isinstance(payload, Mapping) and payload:
            return dict(payload)
    except Exception:  # noqa: BLE001 — metadata fallback below is enough to build
        _LOG.debug("swim intake unavailable client=%s", client_id, exc_info=True)
    meta = program.get("metadata") if isinstance(program.get("metadata"), Mapping) else {}
    swim_meta = meta.get("swim") if isinstance(meta.get("swim"), Mapping) else {}
    return dict(swim_meta)


def reveal_next_week(
    *,
    client_id: str,
    profile_id: str,
    program: Optional[Mapping[str, Any]] = None,
    now: Optional[datetime] = None,
) -> Optional[Dict[str, Any]]:
    """Fill in the next locked swim week. Returns the updated program row."""
    program = program or coaching_programs._active_program(client_id)
    if not program or not swim_program.is_swim_program(program):
        return None

    weeks = list(program.get("weeks") or [])
    next_week = _revealed_through(weeks) + 1

    meta = program.get("metadata") if isinstance(program.get("metadata"), Mapping) else {}
    gen = meta.get("generation") if isinstance(meta.get("generation"), Mapping) else {}
    planned = int(gen.get("planned_weeks") or len(weeks) or 0)
    if planned and next_week > planned:
        _LOG.info("swim reveal: client=%s already at planned week cap", client_id)
        return None

    target_index = next(
        (i for i, w in enumerate(weeks) if int(w.get("week") or 0) == next_week),
        None,
    )
    if target_index is None:
        _LOG.info("swim reveal: no week %s on program for client=%s", next_week, client_id)
        return None
    if weeks[target_index].get("workouts"):
        _LOG.info("swim reveal: week %s already revealed client=%s", next_week, client_id)
        return None

    intake = _intake_for(client_id, program)
    block_start = int(gen.get("block_start_week") or 1)
    try:
        built = swim_program.build_swim_week(
            intake,
            week_number=next_week,
            week_in_block=swim_program.week_in_block_for(
                next_week, block_start_week=block_start
            ),
            revealed=True,
        )
    except swim_program.SwimWeekValidationError:
        _LOG.exception("swim reveal: week %s failed validation client=%s", next_week, client_id)
        return None

    weeks[target_index] = built
    merged_meta = {**meta}
    merged_gen = {**gen, "generated_through": next_week, "mode": gen.get("mode") or "rolling"}
    merged_meta["generation"] = merged_gen

    updated = coaching_programs.update_program(
        str(program["id"]),
        {"weeks": weeks, "metadata": merged_meta},
    )
    if not updated:
        return None

    try:
        schedule_program_week(
            profile_id=profile_id,
            program=updated,
            week_number=next_week,
            start_date=None,
        )
    except Exception:  # noqa: BLE001 — calendar is best-effort, same as lift
        _LOG.exception(
            "swim reveal: calendar schedule failed client=%s week=%s", client_id, next_week
        )
    return updated
