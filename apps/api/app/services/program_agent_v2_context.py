"""Program Agent V2 Step 2 — prompt-ready client context compiler.

Builds a clean, JSON-serializable context from an existing coaching snapshot.
Does not call models, generate programs, or persist anything.
"""

from __future__ import annotations

from typing import Any, Mapping, Optional

from pydantic import BaseModel, ConfigDict, Field

from app.services import client_training_profile as ctp

_DAY_SLUGS = ("mon", "tue", "wed", "thu", "fri", "sat", "sun")
_DAY_FULL = ("Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday")
_INDEX_TO_SLUG = {i: s for i, s in enumerate(_DAY_SLUGS)}
_INDEX_TO_FULL = {i: n for i, n in enumerate(_DAY_FULL)}

# Compatibility defaults applied by ClientTrainingProfile when input is missing.
_DEFAULT_EXPERIENCE = "three_to_twelve_months"
_DEFAULT_GOAL = "build_muscle"
_DEFAULT_DAYS_PER_WEEK = 3
_DEFAULT_SESSION = "sixty_to_75"
_DEFAULT_INTENSITY = "can_push_with_guidance"


class JacobCoachProtocol(BaseModel):
    model_config = ConfigDict(extra="forbid")

    coach: str = "jacob"
    working_sets: int = 2
    effort: str = "failure"
    compound_reps: str = "3-6"
    accessory_reps: str = "6-8"
    small_muscle_reps: str = "6-10"
    max_reps: int = 10


class AgentScheduleContext(BaseModel):
    model_config = ConfigDict(extra="forbid")

    days_per_week: int
    available_day_indices: list[int] = Field(default_factory=list)
    available_day_names: list[str] = Field(default_factory=list)
    session_minutes: int
    consecutive_days_ok: Optional[bool] = None
    day_time_limits: dict[str, int] = Field(default_factory=dict)
    most_reliable_days: list[str] = Field(default_factory=list)
    schedule_constraints: dict[str, Any] = Field(default_factory=dict)


class AgentPriorityContext(BaseModel):
    model_config = ConfigDict(extra="forbid")

    weak_points: list[str] = Field(default_factory=list)
    body_focus_areas: list[str] = Field(default_factory=list)


class AgentPreferenceContext(BaseModel):
    model_config = ConfigDict(extra="forbid")

    preferred_exercises: list[str] = Field(default_factory=list)
    disliked_exercises: list[str] = Field(default_factory=list)
    avoid_exercises: list[str] = Field(default_factory=list)
    current_split: Optional[str] = None
    current_splits: list[str] = Field(default_factory=list)
    split_change_preference: Optional[str] = None
    keep_current_split: bool = False
    custom_split_notes: Optional[str] = None


class AgentLimitationContext(BaseModel):
    model_config = ConfigDict(extra="forbid")

    pain_flags: list[str] = Field(default_factory=list)
    pain_severity: dict[str, str] = Field(default_factory=dict)
    pain_severity_score: dict[str, int] = Field(default_factory=dict)
    pain_triggers: dict[str, list[str]] = Field(default_factory=dict)
    pain_trend: dict[str, str] = Field(default_factory=dict)
    pain_notes: Optional[str] = None


class AgentWorkingSet(BaseModel):
    model_config = ConfigDict(extra="forbid")

    exercise_id: Optional[str] = None
    exercise_name: str
    weight: float
    unit: str
    set_reps: list[int]


class AgentTrainingHistoryContext(BaseModel):
    model_config = ConfigDict(extra="forbid")

    recent_consistency: Optional[str] = None
    current_lifts: dict[str, Any] = Field(default_factory=dict)
    recent_working_sets: list[AgentWorkingSet] = Field(default_factory=list)


class AgentClientContext(BaseModel):
    model_config = ConfigDict(extra="forbid")

    goal: str
    secondary_goal: Optional[str] = None
    goal_detail: Optional[str] = None
    motivation: Optional[str] = None
    experience_level: str
    sport_context: Optional[str] = None
    schedule: AgentScheduleContext
    equipment: list[str] = Field(default_factory=list)
    priorities: AgentPriorityContext = Field(default_factory=AgentPriorityContext)
    preferences: AgentPreferenceContext = Field(default_factory=AgentPreferenceContext)
    limitations: AgentLimitationContext = Field(default_factory=AgentLimitationContext)
    training_history: AgentTrainingHistoryContext = Field(
        default_factory=AgentTrainingHistoryContext
    )
    recovery: dict[str, Any] = Field(default_factory=dict)
    body_data: dict[str, Any] = Field(default_factory=dict)
    intensity_comfort: Optional[str] = None
    coach_notes: list[str] = Field(default_factory=list)


class ContextDataQuality(BaseModel):
    model_config = ConfigDict(extra="forbid")

    missing_fields: list[str] = Field(default_factory=list)
    defaulted_fields: list[str] = Field(default_factory=list)
    derived_fields: list[str] = Field(default_factory=list)
    conflicts: list[str] = Field(default_factory=list)
    requires_coach_review: bool = False
    review_reasons: list[str] = Field(default_factory=list)


class ProgramAgentV2Context(BaseModel):
    model_config = ConfigDict(extra="forbid")

    coach_protocol: JacobCoachProtocol = Field(default_factory=JacobCoachProtocol)
    client: AgentClientContext
    data_quality: ContextDataQuality = Field(default_factory=ContextDataQuality)

    def to_prompt_dict(self) -> dict[str, Any]:
        """Clean JSON-serializable dict for a future model prompt."""
        return _omit_empty(self.model_dump(mode="json"))


def jacob_coach_protocol() -> JacobCoachProtocol:
    return JacobCoachProtocol()


def build_program_agent_v2_context(snapshot: Mapping[str, Any]) -> ProgramAgentV2Context:
    """Compile prompt-ready V2 context from a coaching snapshot.

    Flow: snapshot → build_client_program_context → ProgramAgentV2Context.
    """
    program_ctx = ctp.build_client_program_context(snapshot)
    profile = program_ctx.profile
    intake = snapshot.get("intake") if isinstance(snapshot.get("intake"), dict) else {}
    profile_snap = snapshot.get("profile") if isinstance(snapshot.get("profile"), dict) else {}
    extra = intake.get("extra") if isinstance(intake.get("extra"), dict) else {}
    answers_extra = program_ctx.intake_answers.get("extra")
    if isinstance(answers_extra, dict):
        merged_extra = {**extra, **answers_extra}
    else:
        merged_extra = dict(extra)

    missing: list[str] = []
    defaulted: list[str] = []
    derived: list[str] = []
    conflicts: list[str] = []
    review_reasons: list[str] = []
    requires_review = False

    # ── Equipment ────────────────────────────────────────────────────────────
    equipment = ctp.dedupe_string_list(list(profile.equipment))
    if not equipment:
        missing.append("equipment")
        requires_review = True
        review_reasons.append("missing: equipment")

    # ── Schedule ─────────────────────────────────────────────────────────────
    available_indices = list(profile.available_days)
    if not available_indices:
        missing.append("available_days")
        requires_review = True
        review_reasons.append("missing: available_days")

    available_slugs = [
        _INDEX_TO_SLUG[i] for i in available_indices if i in _INDEX_TO_SLUG
    ]
    available_names = [
        _INDEX_TO_FULL[i] for i in available_indices if i in _INDEX_TO_FULL
    ]

    # days_per_week origin
    if "days_per_week" not in merged_extra or merged_extra.get("days_per_week") in (None, ""):
        if available_indices and profile.days_per_week == len(available_indices):
            derived.append("days_per_week")
        elif not available_indices and profile.days_per_week == _DEFAULT_DAYS_PER_WEEK:
            defaulted.append("days_per_week")

    if "session_length" not in merged_extra and intake.get("time_per_session") in (None, "", 0):
        if profile.session_length == _DEFAULT_SESSION:
            defaulted.append("session_minutes")

    if profile.days_per_week > len(available_indices) and available_indices:
        conflicts.append(
            f"days_per_week ({profile.days_per_week}) exceeds selected available "
            f"days ({len(available_indices)})"
        )
        requires_review = True
        review_reasons.append("schedule: days_per_week exceeds available training days")

    # When available days are missing, omit day limits / reliable days entirely.
    if available_slugs:
        day_time_limits, limit_conflicts = _filter_day_time_limits(
            merged_extra.get("day_time_limits"), available_slugs
        )
        most_reliable, reliable_conflicts = _filter_reliable_days(
            merged_extra.get("most_reliable_days"), available_slugs
        )
        conflicts.extend(limit_conflicts)
        conflicts.extend(reliable_conflicts)
    else:
        day_time_limits = {}
        most_reliable = []
        if merged_extra.get("day_time_limits"):
            conflicts.append(
                "day_time_limits: omitted because available training days are missing"
            )
        if merged_extra.get("most_reliable_days"):
            conflicts.append(
                "most_reliable_days: omitted because available training days are missing"
            )

    consecutive_ok: Optional[bool] = None
    if "consecutive_days_ok" in merged_extra:
        raw_ok = merged_extra.get("consecutive_days_ok")
        if isinstance(raw_ok, bool):
            consecutive_ok = raw_ok
        else:
            s = str(raw_ok or "").strip().lower()
            if s in {"yes", "true", "1"}:
                consecutive_ok = True
            elif s in {"no", "false", "0"}:
                consecutive_ok = False

    schedule_constraints = {
        k: v
        for k, v in dict(program_ctx.schedule_constraints or {}).items()
        if k not in {"consecutive_days_ok", "day_time_limits", "most_reliable_days"}
        and v not in (None, "", [], {})
    }

    schedule = AgentScheduleContext(
        days_per_week=int(profile.days_per_week),
        available_day_indices=available_indices,
        available_day_names=available_names,
        session_minutes=int(program_ctx.session_length_minutes),
        consecutive_days_ok=consecutive_ok,
        day_time_limits=day_time_limits,
        most_reliable_days=most_reliable,
        schedule_constraints=schedule_constraints,
    )

    # ── Goals / identity ─────────────────────────────────────────────────────
    # Primary goal defaulted whenever no explicit primary goal was submitted.
    if not intake.get("primary_goal"):
        if profile.goal == _DEFAULT_GOAL:
            defaulted.append("goal")

    if _norm_extra_absent(merged_extra, "recent_consistency"):
        # Filled from app activity (or activity-derived bucket), not questionnaire.
        derived.append("recent_consistency")

    experience = profile.experience_level or _DEFAULT_EXPERIENCE
    # Only mark defaulted when neither intake nor profile provided experience.
    if not intake.get("experience_level") and not profile_snap.get("experience_level"):
        if experience == _DEFAULT_EXPERIENCE:
            defaulted.append("experience_level")

    # ── Preferences / split ──────────────────────────────────────────────────
    preferred = ctp.dedupe_string_list(list(program_ctx.preferred_exercises))
    disliked = ctp.dedupe_string_list(list(program_ctx.disliked_exercises))
    avoid = ctp.dedupe_string_list(list(profile.exercises_to_avoid))

    split_pref = ctp.normalize_split_change_preference(
        merged_extra.get("split_change_preference")
    ) or None

    if split_pref == "no_current_split":
        keep_split = False
        current_split = None
        current_splits: list[str] = []
        custom_notes = (str(merged_extra.get("custom_split_notes") or "").strip() or None)
    else:
        keep_split = bool(profile.keep_current_split)
        current_split = profile.current_split or None
        current_splits = ctp.dedupe_string_list(list(profile.current_splits))
        custom_notes = (profile.custom_split_notes or "").strip() or None

    if keep_split and not current_split and not current_splits:
        conflicts.append("keep_current_split is true but no current split was provided")
        requires_review = True
        review_reasons.append("split: keep_current_split set without a current split")

    preferences = AgentPreferenceContext(
        preferred_exercises=preferred,
        disliked_exercises=disliked,
        avoid_exercises=avoid,
        current_split=current_split,
        current_splits=current_splits,
        split_change_preference=split_pref,
        keep_current_split=keep_split,
        custom_split_notes=custom_notes,
    )

    # ── Priorities ───────────────────────────────────────────────────────────
    weak_points = ctp.dedupe_string_list(list(profile.weak_points))
    body_focus = ctp.dedupe_string_list(list(program_ctx.body_focus_areas))
    if (
        body_focus
        and not merged_extra.get("body_focus_areas")
        and body_focus == weak_points
        and weak_points
    ):
        derived.append("body_focus_areas")

    priorities = AgentPriorityContext(
        weak_points=weak_points,
        body_focus_areas=body_focus,
    )

    # ── Limitations / pain ───────────────────────────────────────────────────
    pain_flags = ctp.dedupe_string_list(
        [f for f in profile.pain_flags if f and f != "none"]
    )
    pain_flags_t = tuple(pain_flags)
    severity = dict(profile.pain_severity or {})
    scores = ctp.normalize_pain_severity_score(
        merged_extra.get("pain_severity_score"), pain_flags_t
    )
    triggers = ctp.normalize_pain_triggers(
        merged_extra.get("pain_triggers"), pain_flags_t
    )
    trends = ctp.normalize_pain_trend(merged_extra.get("pain_trend"), pain_flags_t)
    pain_notes = (profile.pain_notes or "").strip() or None

    if pain_flags:
        requires_review = True
        for flag in pain_flags:
            review_reasons.append(f"pain: {flag}")

    limitations = AgentLimitationContext(
        pain_flags=pain_flags,
        pain_severity={k: v for k, v in severity.items() if k in set(pain_flags)},
        pain_severity_score=scores,
        pain_triggers=triggers,
        pain_trend=trends,
        pain_notes=pain_notes,
    )

    # ── Training history ─────────────────────────────────────────────────────
    working_sets, set_conflicts = _compile_recent_working_sets(
        merged_extra.get("recent_working_sets")
    )
    conflicts.extend(set_conflicts)

    history = AgentTrainingHistoryContext(
        recent_consistency=profile.recent_consistency or None,
        current_lifts=dict(profile.current_lifts or {}),
        recent_working_sets=working_sets,
    )

    # ── Recovery / body / intensity ──────────────────────────────────────────
    recovery = _clean_mapping(profile.recovery)
    body_data = _clean_mapping(profile.body_data)
    intensity = (profile.intensity_comfort or "").strip() or None
    if intensity == _DEFAULT_INTENSITY and "intensity_comfort" not in merged_extra:
        defaulted.append("intensity_comfort")

    coach_notes = ctp.dedupe_string_list(
        [str(n).strip() for n in program_ctx.coach_notes if str(n).strip()]
    )

    if profile.needs_human_review:
        requires_review = True
        if "profile flagged for human review" not in review_reasons:
            review_reasons.append("profile flagged for human review")

    client = AgentClientContext(
        goal=profile.goal,
        secondary_goal=(profile.secondary_goal or "").strip() or None,
        goal_detail=(program_ctx.goal_detail or "").strip() or None,
        motivation=(program_ctx.motivation or "").strip() or None,
        experience_level=experience,
        sport_context=(profile.sport_context or None),
        schedule=schedule,
        equipment=equipment,
        priorities=priorities,
        preferences=preferences,
        limitations=limitations,
        training_history=history,
        recovery=recovery,
        body_data=body_data,
        intensity_comfort=intensity,
        coach_notes=coach_notes,
    )

    quality = ContextDataQuality(
        missing_fields=ctp.dedupe_string_list(missing),
        defaulted_fields=ctp.dedupe_string_list(defaulted),
        derived_fields=ctp.dedupe_string_list(derived),
        conflicts=ctp.dedupe_string_list(conflicts),
        requires_coach_review=requires_review,
        review_reasons=ctp.dedupe_string_list(review_reasons),
    )

    return ProgramAgentV2Context(
        coach_protocol=jacob_coach_protocol(),
        client=client,
        data_quality=quality,
    )


# ── Helpers ──────────────────────────────────────────────────────────────────


def _norm_extra_absent(extra: Mapping[str, Any], key: str) -> bool:
    return key not in extra or extra.get(key) in (None, "", [], {})


def _clean_mapping(raw: object) -> dict[str, Any]:
    if not isinstance(raw, Mapping):
        return {}
    out: dict[str, Any] = {}
    for key, value in raw.items():
        if value in (None, "", [], {}):
            continue
        out[str(key)] = value
    return out


def _filter_day_time_limits(
    raw: object, available_slugs: list[str]
) -> tuple[dict[str, int], list[str]]:
    conflicts: list[str] = []
    allowed = set(available_slugs)
    if not isinstance(raw, Mapping):
        return {}, conflicts
    cleaned = ctp.normalize_day_time_limits(raw, tuple(available_slugs))
    for day, minutes in raw.items():
        slug = ctp.normalize_weekday(day)
        if not slug:
            conflicts.append(f"day_time_limits: invalid weekday {day!r}")
            continue
        if slug not in allowed:
            conflicts.append(
                f"day_time_limits: {slug} is not an available training day"
            )
            continue
        try:
            m = int(minutes)
        except (TypeError, ValueError):
            conflicts.append(f"day_time_limits: invalid minutes for {slug}")
            continue
        if not (15 <= m <= 150):
            conflicts.append(f"day_time_limits: out-of-range minutes for {slug}")
    return cleaned, conflicts


def _filter_reliable_days(
    raw: object, available_slugs: list[str]
) -> tuple[list[str], list[str]]:
    conflicts: list[str] = []
    allowed = set(available_slugs)
    if not isinstance(raw, (list, tuple)):
        return [], conflicts
    cleaned = ctp.normalize_most_reliable_days(raw, tuple(available_slugs))
    for item in raw:
        slug = ctp.normalize_weekday(item)
        if slug and slug not in allowed:
            conflicts.append(
                f"most_reliable_days: {slug} is not an available training day"
            )
    return cleaned, conflicts


def _compile_recent_working_sets(
    raw: object,
) -> tuple[list[AgentWorkingSet], list[str]]:
    """Validate recent working sets (exactly two positive reps, max five).

    Rules match ``ctp.normalize_recent_working_sets``; invalid rows become conflicts.
    """
    conflicts: list[str] = []
    if raw in (None, "", []):
        return [], conflicts
    if not isinstance(raw, (list, tuple)):
        conflicts.append("recent_working_sets: expected a list")
        return [], conflicts

    out: list[AgentWorkingSet] = []
    for i, row in enumerate(raw):
        if not isinstance(row, Mapping):
            conflicts.append(f"recent_working_sets[{i}]: not an object")
            continue
        name = str(row.get("exercise_name") or "").strip()
        eid = str(row.get("exercise_id") or "").strip() or None
        if not name and not eid:
            conflicts.append(f"recent_working_sets[{i}]: missing exercise name/id")
            continue
        try:
            weight = float(row.get("weight"))
        except (TypeError, ValueError):
            conflicts.append(f"recent_working_sets[{i}]: invalid weight")
            continue
        if weight < 0:
            conflicts.append(f"recent_working_sets[{i}]: negative weight")
            continue
        unit = str(row.get("unit") or "").strip().lower()
        if unit not in {"lb", "kg"}:
            conflicts.append(f"recent_working_sets[{i}]: unit must be lb or kg")
            continue
        reps_raw = row.get("set_reps")
        if not isinstance(reps_raw, (list, tuple)):
            conflicts.append(f"recent_working_sets[{i}]: set_reps must be a list")
            continue
        if len(reps_raw) != 2:
            conflicts.append(
                f"recent_working_sets[{i}]: set_reps must contain exactly two values"
            )
            continue
        try:
            r1, r2 = int(reps_raw[0]), int(reps_raw[1])
        except (TypeError, ValueError):
            conflicts.append(f"recent_working_sets[{i}]: set_reps must be integers")
            continue
        if r1 < 1 or r2 < 1 or r1 > 100 or r2 > 100:
            conflicts.append(
                f"recent_working_sets[{i}]: set_reps must be integers from 1 to 100"
            )
            continue
        if len(out) >= 5:
            conflicts.append("recent_working_sets: capped at five; extra rows omitted")
            break
        out.append(
            AgentWorkingSet(
                exercise_id=eid,
                exercise_name=name or eid or "",
                weight=weight,
                unit=unit,
                set_reps=[r1, r2],
            )
        )
    return out, conflicts


def _omit_empty(value: Any) -> Any:
    """Drop empty containers / None / blank strings from nested structures."""
    if isinstance(value, dict):
        out: dict[str, Any] = {}
        for key, item in value.items():
            cleaned = _omit_empty(item)
            if cleaned is None or cleaned == "" or cleaned == [] or cleaned == {}:
                continue
            out[key] = cleaned
        return out
    if isinstance(value, list):
        cleaned_items = []
        for item in value:
            cleaned = _omit_empty(item)
            if cleaned is None or cleaned == "" or cleaned == [] or cleaned == {}:
                continue
            cleaned_items.append(cleaned)
        return cleaned_items
    return value
