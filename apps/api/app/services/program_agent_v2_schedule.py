"""Program Agent V2 Step 6 — deterministic Week 1 workout scheduling."""

from __future__ import annotations

from itertools import combinations

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.services.program_agent_v2_context import ProgramAgentV2Context
from app.services.program_agent_v2_contracts import (
    WEEKDAY_INDEX_TO_SLUG,
    WEEKDAY_SLUG_TO_INDEX,
    WEEKDAY_SLUGS_ORDERED,
    WeekdaySlug,
    weekday_slug_for_index,
)

# Re-export shared weekday helpers for schedule consumers.
from app.services.program_agent_v2_splits import RoleSlotSpec, SplitSkeleton, WorkoutRoleSkeleton
from app.services.program_agent_v2_taxonomy import SplitId


def _require_str(value: object, *, field_name: str) -> str:
    if not isinstance(value, str) or not value.strip():
        raise ValueError(f"{field_name} must be a non-empty string")
    return value.strip()


class ScheduledWorkout(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    workout_id: str
    day_index: int = Field(ge=1, le=7)
    preferred_weekday: WeekdaySlug
    available_minutes: int | None = None
    scheduling_reason: str = Field(min_length=1)

    @field_validator("workout_id", "scheduling_reason")
    @classmethod
    def _text(cls, v: object, info) -> str:
        return _require_str(v, field_name=info.field_name)

    @field_validator("available_minutes", mode="before")
    @classmethod
    def _minutes(cls, v: object) -> int | None:
        if v is None:
            return None
        if isinstance(v, bool) or not isinstance(v, int):
            raise ValueError("available_minutes must be null or an integer 15–150")
        if not 15 <= v <= 150:
            raise ValueError("available_minutes must be null or an integer 15–150")
        return v


class InitialWeekSchedule(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    split_id: SplitId
    workouts: tuple[ScheduledWorkout, ...] = Field(min_length=1)
    requires_coach_review: bool = False
    review_reasons: tuple[str, ...] = ()

    @field_validator("review_reasons", mode="before")
    @classmethod
    def _reviews(cls, v: object) -> tuple[str, ...]:
        if v is None:
            return ()
        if not isinstance(v, (list, tuple)):
            raise ValueError("review_reasons must be a list of strings")
        out: list[str] = []
        seen: set[str] = set()
        for item in v:
            if not isinstance(item, str):
                raise ValueError("review_reasons must contain only strings")
            text = item.strip()
            if text and text not in seen:
                seen.add(text)
                out.append(text)
        return tuple(out)

    @model_validator(mode="after")
    def _structure(self) -> InitialWeekSchedule:
        ids = [w.workout_id for w in self.workouts]
        days = [w.day_index for w in self.workouts]
        weekdays = [w.preferred_weekday for w in self.workouts]
        if len(ids) != len(set(ids)):
            raise ValueError("workout_id values must be unique")
        if len(days) != len(set(days)):
            raise ValueError("day_index values must be unique")
        if len(weekdays) != len(set(weekdays)):
            raise ValueError("preferred_weekday values must be unique")
        if days != list(range(1, len(self.workouts) + 1)):
            raise ValueError("day indexes must be contiguous starting at 1")
        if self.requires_coach_review and not self.review_reasons:
            raise ValueError("requires_coach_review=true requires review_reasons")
        if not self.requires_coach_review and self.review_reasons:
            raise ValueError("requires_coach_review=false forbids review_reasons")
        return self


def _available_slugs(context: ProgramAgentV2Context) -> list[WeekdaySlug]:
    out: list[WeekdaySlug] = []
    seen: set[WeekdaySlug] = set()
    for idx in context.client.schedule.available_day_indices or []:
        slug = weekday_slug_for_index(idx)
        if slug is None or slug in seen:
            continue
        seen.add(slug)
        out.append(slug)
    return sorted(out, key=lambda s: WEEKDAY_SLUG_TO_INDEX[s])


def _reliable_slugs(
    context: ProgramAgentV2Context, available: list[WeekdaySlug]
) -> set[WeekdaySlug]:
    available_set = set(available)
    out: set[WeekdaySlug] = set()
    for raw in context.client.schedule.most_reliable_days or []:
        if not isinstance(raw, str):
            continue
        token = raw.strip().lower()
        try:
            slug = WeekdaySlug(token)
        except ValueError:
            continue
        if slug in available_set:
            out.add(slug)
    return out


def _session_minutes(context: ProgramAgentV2Context) -> int | None:
    missing = set(context.data_quality.missing_fields or [])
    defaulted = set(context.data_quality.defaulted_fields or [])
    if "session_minutes" in missing or "session_length" in missing:
        return None
    if "session_minutes" in defaulted or "session_length" in defaulted:
        return None
    minutes = context.client.schedule.session_minutes
    if not isinstance(minutes, int) or isinstance(minutes, bool):
        return None
    if not 15 <= minutes <= 150:
        return None
    return minutes


def _day_minutes(
    context: ProgramAgentV2Context,
    weekday: WeekdaySlug,
    general: int | None,
) -> int | None:
    limits = context.client.schedule.day_time_limits or {}
    raw = limits.get(weekday.value)
    if isinstance(raw, int) and not isinstance(raw, bool) and 15 <= raw <= 150:
        return raw
    return general


def _consecutive_pairs(selected: tuple[WeekdaySlug, ...]) -> int:
    indexes = sorted(WEEKDAY_SLUG_TO_INDEX[s] for s in selected)
    count = 0
    for a, b in zip(indexes, indexes[1:]):
        if b - a == 1:
            count += 1
    if 0 in indexes and 6 in indexes:
        count += 1
    return count


def _choose_weekdays(
    available: list[WeekdaySlug],
    *,
    need: int,
    reliable: set[WeekdaySlug],
    consecutive_ok: bool | None,
) -> tuple[tuple[WeekdaySlug, ...], list[str]]:
    review: list[str] = []
    if len(available) < need:
        raise ValueError(
            f"fewer available days ({len(available)}) than required ({need})"
        )

    if consecutive_ok is False:
        best: tuple[WeekdaySlug, ...] | None = None
        best_key: tuple[int, int, tuple[int, ...]] | None = None
        for combo in combinations(available, need):
            ordered = tuple(sorted(combo, key=lambda s: WEEKDAY_SLUG_TO_INDEX[s]))
            consec = _consecutive_pairs(ordered)
            reliable_count = sum(1 for s in ordered if s in reliable)
            key = (
                consec,
                -reliable_count,
                tuple(WEEKDAY_SLUG_TO_INDEX[s] for s in ordered),
            )
            if best_key is None or key < best_key:
                best_key = key
                best = ordered
        assert best is not None and best_key is not None
        if best_key[0] > 0:
            review.append(
                "schedule: consecutive training days could not be fully avoided"
            )
        return best, review

    preferred = [s for s in available if s in reliable]
    remainder = [s for s in available if s not in reliable]
    chosen = (preferred + remainder)[:need]
    ordered = tuple(sorted(chosen, key=lambda s: WEEKDAY_SLUG_TO_INDEX[s]))
    return ordered, review


def schedule_initial_week(
    context: ProgramAgentV2Context,
    split: SplitSkeleton,
) -> InitialWeekSchedule:
    available = _available_slugs(context)
    if len(available) < split.days_per_week:
        raise ValueError(
            f"fewer available days ({len(available)}) than "
            f"split.days_per_week ({split.days_per_week})"
        )

    reliable = _reliable_slugs(context, available)
    general = _session_minutes(context)
    selected, review = _choose_weekdays(
        available,
        need=split.days_per_week,
        reliable=reliable,
        consecutive_ok=context.client.schedule.consecutive_days_ok,
    )

    workouts: list[ScheduledWorkout] = []
    for workout, weekday in zip(split.workouts, selected, strict=True):
        minutes = _day_minutes(context, weekday, general)
        reason_parts = [f"Assigned to {weekday.value} in chronological schedule order."]
        if weekday in reliable:
            reason_parts.append("Preferred as an available reliable day.")
        if minutes is not None and weekday.value in (
            context.client.schedule.day_time_limits or {}
        ):
            reason_parts.append("Used weekday-specific time limit.")
        workouts.append(
            ScheduledWorkout(
                workout_id=workout.workout_id,
                day_index=workout.day_index,
                preferred_weekday=weekday,
                available_minutes=minutes,
                scheduling_reason=" ".join(reason_parts),
            )
        )

    if any(w.available_minutes is None for w in workouts):
        review.append("missing: session_minutes")

    review_t = tuple(dict.fromkeys(review))
    return InitialWeekSchedule(
        split_id=split.split_id,
        workouts=tuple(workouts),
        requires_coach_review=bool(review_t),
        review_reasons=review_t,
    )


def max_slots_for_minutes(available_minutes: int | None) -> int:
    """How many slots a session of this length can carry.

    ``None`` keeps the historical default of seven, so a client with unknown
    session length sees the same structure as before.
    """
    if available_minutes is None:
        return 7
    if available_minutes < 40:
        return 5
    if available_minutes < 55:
        return 6
    if available_minutes < 75:
        return 7
    if available_minutes < 95:
        return 8
    return 10


def _split_slots_by_time(
    workout: WorkoutRoleSkeleton,
    available_minutes: int | None,
) -> tuple[tuple[RoleSlotSpec, ...], tuple[RoleSlotSpec, ...]]:
    slots = tuple(workout.slots)
    limit = max_slots_for_minutes(available_minutes)

    # Time pressure never removes required work. Every slot in the static
    # skeletons is required, so this keeps their behaviour unchanged; the cap
    # only bites on the optional slots the volume-ledger augmentation appends.
    required_count = sum(1 for slot in slots if slot.required)
    effective = max(limit, required_count)
    if effective >= len(slots):
        return slots, ()

    kept, dropped = slots[:effective], slots[effective:]
    # WorkoutRoleSkeleton enforces required-before-optional, and `effective`
    # is at least the required count, so this can only fail if that invariant
    # is broken upstream.
    required_dropped = [s.slot_id for s in dropped if s.required]
    if required_dropped:
        raise ValueError(
            f"time truncation would drop required slots in "
            f"{workout.workout_id}: {', '.join(required_dropped)}"
        )
    return kept, dropped


def eligible_slots_for_workout(
    workout: WorkoutRoleSkeleton,
    *,
    available_minutes: int | None,
) -> tuple[RoleSlotSpec, ...]:
    """Slots that fit the session, taken in order from the front."""
    return _split_slots_by_time(workout, available_minutes)[0]


def omitted_by_time_slots_for_workout(
    workout: WorkoutRoleSkeleton,
    *,
    available_minutes: int | None,
) -> tuple[RoleSlotSpec, ...]:
    """Trailing optional slots that do not fit the session."""
    return _split_slots_by_time(workout, available_minutes)[1]


# Public re-exports for weekday mapping consumers.
__all__ = [
    "ScheduledWorkout",
    "InitialWeekSchedule",
    "schedule_initial_week",
    "eligible_slots_for_workout",
    "max_slots_for_minutes",
    "omitted_by_time_slots_for_workout",
    "WEEKDAY_SLUGS_ORDERED",
    "WEEKDAY_INDEX_TO_SLUG",
    "WEEKDAY_SLUG_TO_INDEX",
    "weekday_slug_for_index",
]
