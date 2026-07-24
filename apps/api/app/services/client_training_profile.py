from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Mapping, Optional, Sequence

# Canonical enum values (see spec). Inputs are normalized to these.
_GOALS = {
    "build_muscle", "lose_fat_keep_muscle", "recomp", "get_stronger",
    "strength_and_size", "athletic_performance", "weak_point",
    "limited_time", "home_training",
}
_GOAL_ALIASES = {
    "muscle": "build_muscle", "build": "build_muscle", "hypertrophy": "build_muscle",
    "fat_loss": "lose_fat_keep_muscle", "lose_fat": "lose_fat_keep_muscle", "cut": "lose_fat_keep_muscle",
    "strength": "get_stronger", "recomposition": "recomp",
}
_EXPERIENCE_ALIASES = {
    "beginner": "three_to_twelve_months", "new": "zero_to_three_months",
    "intermediate": "one_to_three_years", "advanced": "three_plus_years",
    "some experience": "one_to_three_years", "very experienced": "three_plus_years",
    "new to training": "zero_to_three_months",
}
_EXPERIENCE_VALUES = {
    "zero_to_three_months", "three_to_twelve_months", "one_to_three_years",
    "three_plus_years", "returning_after_layoff",
}
PAIN_KEYWORDS: dict[str, tuple[str, ...]] = {
    "shoulder": ("shoulder", "rotator", "delt"),
    "elbow": ("elbow", "tricep tendon"),
    "wrist": ("wrist",),
    "lower_back": ("lower back", "low back", "lumbar", "back pain", "herniat", "sciatic"),
    "hip": ("hip",),
    "knee": ("knee", "patella", "acl", "meniscus"),
    "ankle": ("ankle", "achilles"),
    "neck": ("neck", "cervical"),
}

# The questionnaire fields the mobile intake writes into intake.extra. This is
# the single source of truth for the whitelist the API persists and the plan
# snapshot threads through, so the form, storage, and parser cannot drift.
PROFILE_EXTRA_KEYS: tuple[str, ...] = (
    "weak_points", "avoid_exercises", "intensity_comfort", "recovery",
    "cardio_preference", "current_steps", "nutrition_phase", "tracking_willingness",
    "program_commitment", "sport_context", "pain_flags", "pain_notes",
    "recent_consistency", "days_per_week", "session_length", "current_lifts", "body_data",
    "current_split", "current_splits", "keep_current_split", "custom_split_notes",
    # Low-tier onboarding quiz: which program the member picked (custom vs a
    # coach's standard program). Recorded so the coach sees the choice; the
    # split itself is driven by the training answers above.
    "program_choice",
    "secondary_goal", "pain_severity",
    # Preference fields the dynamic program builder reads.
    "preferred_exercises", "disliked_exercises", "body_focus_areas",
    "motivation", "goal_detail",
    # Program Agent V2 intake enrichment (optional; legacy intakes omit these).
    "pain_severity_score", "pain_triggers", "pain_trend",
    "split_change_preference",
    "consecutive_days_ok", "day_time_limits", "most_reliable_days",
    "recent_working_sets",
)

_CONSISTENCY_VALUES = {
    "zero_per_week", "one_to_two_per_week", "three_to_four_per_week",
    "five_plus_per_week", "inconsistent_restart",
}
PAIN_SEVERITY_VALUES = ("mild", "moderate", "severe")
PAIN_TREND_VALUES = frozenset({"improving", "stable", "worsening"})
PAIN_TRIGGER_VALUES = frozenset({
    "squatting_deep_knee_bend",
    "lunging",
    "hip_hinging",
    "running_or_jumping",
    "horizontal_pressing",
    "overhead_pressing",
    "pulling",
    "curls_or_extensions",
    "other",
})
_PAIN_TRIGGER_ALIASES = {
    "squatting": "squatting_deep_knee_bend",
    "squatting_/_deep_knee_bend": "squatting_deep_knee_bend",
    "deep_knee_bend": "squatting_deep_knee_bend",
    "lunge": "lunging",
    "hip_hinge": "hip_hinging",
    "hinging": "hip_hinging",
    "running": "running_or_jumping",
    "jumping": "running_or_jumping",
    "running_/_jumping": "running_or_jumping",
    "horizontal_press": "horizontal_pressing",
    "overhead_press": "overhead_pressing",
    "pull": "pulling",
    "curls": "curls_or_extensions",
    "extensions": "curls_or_extensions",
    "curls_/_extensions": "curls_or_extensions",
}
SPLIT_CHANGE_PREFERENCE_VALUES = frozenset({
    "no_current_split", "keep_exactly", "improve_structure", "replace_completely",
})
_WEEKDAY_SLUGS = ("mon", "tue", "wed", "thu", "fri", "sat", "sun")
_WEEKDAY_ALIASES = {
    "monday": "mon", "mon": "mon",
    "tuesday": "tue", "tue": "tue",
    "wednesday": "wed", "wed": "wed",
    "thursday": "thu", "thu": "thu",
    "friday": "fri", "fri": "fri",
    "saturday": "sat", "sat": "sat",
    "sunday": "sun", "sun": "sun",
}


@dataclass
class ClientTrainingProfile:
    goal: str = "build_muscle"
    secondary_goal: str = ""
    experience_level: str = "three_to_twelve_months"
    days_per_week: int = 3
    available_days: tuple[int, ...] = ()
    session_length: str = "sixty_to_75"
    equipment: tuple[str, ...] = ()
    recent_consistency: str = "three_to_four_per_week"
    weak_points: tuple[str, ...] = ()
    pain_flags: tuple[str, ...] = ()
    pain_severity: dict = field(default_factory=dict)
    pain_notes: str = ""
    exercises_to_avoid: tuple[str, ...] = ()
    intensity_comfort: str = "can_push_with_guidance"
    recovery: dict = field(default_factory=dict)
    cardio_preference: str = "ten_k_steps_only"
    current_steps: str = "unknown"
    nutrition_phase: str = "not_sure"
    tracking_willingness: tuple[str, ...] = ()
    body_data: dict = field(default_factory=dict)
    current_lifts: dict = field(default_factory=dict)
    program_commitment: str = "ongoing_coaching"
    sport_context: Optional[str] = None
    current_split: Optional[str] = None
    current_splits: tuple[str, ...] = ()
    keep_current_split: bool = False
    custom_split_notes: str = ""
    needs_human_review: bool = False


def _norm(v: object) -> str:
    return str(v or "").strip().lower()


def _normalize_goal(raw: object) -> str:
    s = _norm(raw)
    if s in _GOALS:
        return s
    return _GOAL_ALIASES.get(s, "build_muscle")


def _normalize_secondary_goal(raw: object) -> str:
    """Optional secondary goal: empty when absent/unknown (never defaulted)."""
    s = _norm(raw)
    if s in _GOALS:
        return s
    return _GOAL_ALIASES.get(s, "")


def _normalize_pain_severity(raw: object, pain_flags: tuple[str, ...]) -> dict:
    """Map pain flag -> mild|moderate|severe, keeping only flags the client set."""
    if not isinstance(raw, Mapping):
        return {}
    out: dict[str, str] = {}
    for flag, severity in raw.items():
        f, s = _norm(flag), _norm(severity)
        if f in pain_flags and s in PAIN_SEVERITY_VALUES:
            out[f] = s
    return out


def _merge_pain_severity(extra: Mapping[str, Any], pain_flags: tuple[str, ...]) -> dict:
    """Prefer explicit categorical severity; fill gaps from 1–10 scores."""
    sev = _normalize_pain_severity(extra.get("pain_severity"), pain_flags)
    scores = normalize_pain_severity_score(extra.get("pain_severity_score"), pain_flags)
    for flag, score in scores.items():
        if flag not in sev:
            sev[flag] = _score_to_severity_bucket(score)
    return sev


def dedupe_string_list(raw: object, *, limit: int | None = None) -> list[str]:
    """Trim, drop empties, dedupe case-insensitively, preserve first-seen order."""
    if not isinstance(raw, (list, tuple)):
        if isinstance(raw, str) and raw.strip():
            raw = [raw]
        else:
            return []
    out: list[str] = []
    seen: set[str] = set()
    for item in raw:
        token = str(item or "").strip()
        if not token:
            continue
        key = token.lower()
        if key in seen:
            continue
        seen.add(key)
        out.append(token)
        if limit is not None and len(out) >= limit:
            break
    return out


def normalize_weekday(raw: object) -> str:
    """Normalize a weekday token to mon|tue|…|sun, or '' if invalid."""
    s = _norm(raw).replace(" ", "_")
    if s in _WEEKDAY_ALIASES:
        return _WEEKDAY_ALIASES[s]
    if s[:3] in _WEEKDAY_SLUGS:
        return s[:3]
    return ""


def _normalize_pain_trigger(raw: object) -> str:
    s = _norm(raw).replace(" ", "_").replace("/", "_").replace("-", "_")
    while "__" in s:
        s = s.replace("__", "_")
    if s in PAIN_TRIGGER_VALUES:
        return s
    return _PAIN_TRIGGER_ALIASES.get(s, "")


def _score_to_severity_bucket(score: int) -> str:
    if score <= 3:
        return "mild"
    if score <= 6:
        return "moderate"
    return "severe"


def normalize_pain_severity_score(raw: object, pain_flags: tuple[str, ...]) -> dict[str, int]:
    """Map pain area -> integer 1–10; reject out-of-range and unknown areas."""
    if not isinstance(raw, Mapping):
        return {}
    out: dict[str, int] = {}
    for flag, score in raw.items():
        f = _norm(flag)
        if f not in pain_flags or f == "none":
            continue
        try:
            n = int(score)
        except (TypeError, ValueError):
            continue
        if 1 <= n <= 10:
            out[f] = n
    return out


def normalize_pain_triggers(
    raw: object, pain_flags: tuple[str, ...]
) -> dict[str, list[str]]:
    if not isinstance(raw, Mapping):
        return {}
    out: dict[str, list[str]] = {}
    for flag, triggers in raw.items():
        f = _norm(flag)
        if f not in pain_flags or f == "none":
            continue
        cleaned = [
            t for t in (_normalize_pain_trigger(x) for x in (triggers if isinstance(triggers, (list, tuple)) else []))
            if t
        ]
        # dedupe preserving order
        seen: set[str] = set()
        uniq = [t for t in cleaned if not (t in seen or seen.add(t))]
        if uniq:
            out[f] = uniq
    return out


def normalize_pain_trend(raw: object, pain_flags: tuple[str, ...]) -> dict[str, str]:
    if not isinstance(raw, Mapping):
        return {}
    out: dict[str, str] = {}
    for flag, trend in raw.items():
        f, t = _norm(flag), _norm(trend)
        if f in pain_flags and f != "none" and t in PAIN_TREND_VALUES:
            out[f] = t
    return out


def normalize_split_change_preference(raw: object) -> str:
    s = _norm(raw)
    return s if s in SPLIT_CHANGE_PREFERENCE_VALUES else ""


def keep_current_split_from_preference(preference: str, legacy_keep: object) -> bool:
    """Map split_change_preference → keep_current_split; fall back to legacy yes/true."""
    pref = normalize_split_change_preference(preference)
    if pref == "keep_exactly":
        return True
    if pref in {"improve_structure", "replace_completely", "no_current_split"}:
        return False
    return str(legacy_keep or "").lower() in {"yes", "true", "1"}


def normalize_day_time_limits(
    raw: object, available_days: tuple[str, ...]
) -> dict[str, int]:
    """Weekday slug → minutes; only for selected available days."""
    if not isinstance(raw, Mapping):
        return {}
    allowed = {normalize_weekday(d) for d in available_days}
    allowed.discard("")
    out: dict[str, int] = {}
    for day, minutes in raw.items():
        slug = normalize_weekday(day)
        if not slug or slug not in allowed:
            continue
        try:
            m = int(minutes)
        except (TypeError, ValueError):
            continue
        if 15 <= m <= 150:
            out[slug] = m
    return out


def normalize_most_reliable_days(
    raw: object, available_days: tuple[str, ...]
) -> list[str]:
    allowed = {normalize_weekday(d) for d in available_days}
    allowed.discard("")
    out: list[str] = []
    seen: set[str] = set()
    if not isinstance(raw, (list, tuple)):
        return []
    for item in raw:
        slug = normalize_weekday(item)
        if slug and slug in allowed and slug not in seen:
            seen.add(slug)
            out.append(slug)
    return out


def normalize_recent_working_sets(raw: object) -> list[dict[str, Any]]:
    """Up to five recent working-set rows; require exactly two positive reps."""
    if not isinstance(raw, (list, tuple)):
        return []
    out: list[dict[str, Any]] = []
    for row in raw:
        if not isinstance(row, Mapping):
            continue
        name = str(row.get("exercise_name") or "").strip()
        eid = str(row.get("exercise_id") or "").strip() or None
        if not name and not eid:
            continue
        try:
            weight = float(row.get("weight"))
        except (TypeError, ValueError):
            continue
        if weight < 0:
            continue
        unit = _norm(row.get("unit"))
        if unit not in {"lb", "kg"}:
            continue
        reps_raw = row.get("set_reps")
        # Exactly two reps — do not silently accept longer lists.
        if not isinstance(reps_raw, (list, tuple)) or len(reps_raw) != 2:
            continue
        try:
            r1, r2 = int(reps_raw[0]), int(reps_raw[1])
        except (TypeError, ValueError):
            continue
        if r1 < 1 or r2 < 1 or r1 > 100 or r2 > 100:
            continue
        entry: dict[str, Any] = {
            "exercise_name": name or eid or "",
            "weight": weight,
            "unit": unit,
            "set_reps": [r1, r2],
        }
        if eid:
            entry["exercise_id"] = eid
        out.append(entry)
        if len(out) >= 5:
            break
    return out


def normalize_intake_extra(
    extra: Mapping[str, Any] | None,
    *,
    available_days: Sequence[str] | None = None,
) -> dict[str, Any]:
    """Normalize questionnaire extra fields for persistence (legacy-safe).

    Unknown / invalid values are dropped. Existing keys not listed here pass
    through unchanged so older completed intakes keep working.
    """
    if not isinstance(extra, Mapping):
        return {}
    out = dict(extra)

    pain_flags_raw = out.get("pain_flags")
    pain_flags = tuple(
        f for f in dedupe_string_list(pain_flags_raw) if _norm(f) != "none"
    )
    pain_flags_norm = tuple(_norm(f) for f in pain_flags)

    if "pain_severity_score" in out:
        scores = normalize_pain_severity_score(out.get("pain_severity_score"), pain_flags_norm)
        if scores:
            out["pain_severity_score"] = scores
            # Fill categorical severity for legacy consumers when missing.
            existing = _normalize_pain_severity(out.get("pain_severity"), pain_flags_norm)
            derived = {
                flag: _score_to_severity_bucket(score)
                for flag, score in scores.items()
                if flag not in existing
            }
            merged = {**derived, **existing}
            if merged:
                out["pain_severity"] = merged
        else:
            out.pop("pain_severity_score", None)

    if "pain_triggers" in out:
        triggers = normalize_pain_triggers(out.get("pain_triggers"), pain_flags_norm)
        if triggers:
            out["pain_triggers"] = triggers
        else:
            out.pop("pain_triggers", None)

    if "pain_trend" in out:
        trends = normalize_pain_trend(out.get("pain_trend"), pain_flags_norm)
        if trends:
            out["pain_trend"] = trends
        else:
            out.pop("pain_trend", None)

    if "pain_severity" in out:
        sev = _normalize_pain_severity(out.get("pain_severity"), pain_flags_norm)
        if sev:
            out["pain_severity"] = sev
        elif "pain_severity" in out and not out.get("pain_severity_score"):
            out.pop("pain_severity", None)

    for list_key in ("preferred_exercises", "disliked_exercises", "avoid_exercises"):
        if list_key in out:
            cleaned = dedupe_string_list(out.get(list_key), limit=40)
            if cleaned:
                out[list_key] = cleaned
            else:
                out.pop(list_key, None)

    pref = normalize_split_change_preference(out.get("split_change_preference"))
    if pref:
        out["split_change_preference"] = pref
        out["keep_current_split"] = "yes" if pref == "keep_exactly" else "no"
        if pref == "no_current_split":
            # Explicit: no current split — clear any leaked split fields.
            out.pop("current_split", None)
            out["current_splits"] = []
    elif "split_change_preference" in out:
        out.pop("split_change_preference", None)

    # Available training days only — never infer from most_reliable_days.
    days = tuple(
        d for d in (
            normalize_weekday(x)
            for x in (available_days if available_days is not None else out.get("training_days") or ())
        )
        if d
    )

    if "consecutive_days_ok" in out:
        raw_ok = out.get("consecutive_days_ok")
        if raw_ok is None or raw_ok == "":
            out.pop("consecutive_days_ok", None)
        elif isinstance(raw_ok, bool):
            out["consecutive_days_ok"] = raw_ok
        else:
            s = _norm(raw_ok)
            if s in {"yes", "true", "1"}:
                out["consecutive_days_ok"] = True
            elif s in {"no", "false", "0"}:
                out["consecutive_days_ok"] = False
            else:
                out.pop("consecutive_days_ok", None)

    if "day_time_limits" in out:
        limits = normalize_day_time_limits(out.get("day_time_limits"), days)
        if limits:
            out["day_time_limits"] = limits
        else:
            out.pop("day_time_limits", None)

    if "most_reliable_days" in out:
        reliable = normalize_most_reliable_days(out.get("most_reliable_days"), days)
        if reliable:
            out["most_reliable_days"] = reliable
        else:
            out.pop("most_reliable_days", None)

    if "recent_working_sets" in out:
        sets = normalize_recent_working_sets(out.get("recent_working_sets"))
        if sets:
            out["recent_working_sets"] = sets
        else:
            out.pop("recent_working_sets", None)

    return out


def _resolve_current_splits(
    *,
    extra: Mapping[str, Any],
    profile: Mapping[str, Any],
) -> tuple[str, ...]:
    valid = {
        "ppl", "upper_lower", "bro_split", "full_body", "five_three_one", "arnold_split", "custom",
    }
    tokens: list[str] = []
    raw_list = extra.get("current_splits")
    if isinstance(raw_list, list):
        tokens.extend(_norm(item) for item in raw_list if _norm(item) in valid)
    if not tokens:
        single = _norm(extra.get("current_split")) or _norm(profile.get("training_split"))
        if single in valid:
            tokens.append(single)
    raw_onboarding = profile.get("training_splits")
    if not tokens and isinstance(raw_onboarding, list):
        tokens.extend(_norm(item) for item in raw_onboarding if _norm(item) in valid)
    if not tokens:
        single = _norm(profile.get("training_split"))
        if single in valid:
            tokens.append(single)
    deduped: list[str] = []
    seen: set[str] = set()
    for token in tokens:
        if token not in seen:
            deduped.append(token)
            seen.add(token)
    if "custom" in deduped and len(deduped) > 1:
        return ("custom",)
    return tuple(deduped[:3])


def _normalize_experience(raw: object) -> str:
    s = _norm(raw)
    if s in _EXPERIENCE_VALUES:
        return s
    return _EXPERIENCE_ALIASES.get(s, "three_to_twelve_months")


def _clean_day_indices(value: object) -> tuple[int, ...]:
    slugs = {"mon": 0, "tue": 1, "wed": 2, "thu": 3, "fri": 4, "sat": 5, "sun": 6}
    out: list[int] = []
    if isinstance(value, (list, tuple)):
        for item in value:
            if isinstance(item, bool):
                continue
            if isinstance(item, int) and 0 <= item <= 6:
                out.append(item)
            else:
                key = _norm(item)[:3]
                if key in slugs:
                    out.append(slugs[key])
    # dedupe preserving order
    seen: set[int] = set()
    return tuple(d for d in out if not (d in seen or seen.add(d)))


_SESSION_BUCKETS = {"under_45", "fortyfive_to_60", "sixty_to_75", "seventyfive_to_90"}


def _session_bucket(minutes: object) -> str:
    try:
        m = int(minutes)
    except (TypeError, ValueError):
        return "no_preference"
    if m < 45:
        return "under_45"
    if m < 60:
        return "fortyfive_to_60"
    if m <= 75:
        return "sixty_to_75"
    return "seventyfive_to_90"


def _coerce_days_per_week(value: object) -> Optional[int]:
    if isinstance(value, bool):
        return None
    try:
        n = int(value)
    except (TypeError, ValueError):
        return None
    return n if 1 <= n <= 6 else None


def _consistency_bucket(completed_28d: object) -> str:
    try:
        n = int(completed_28d)
    except (TypeError, ValueError):
        n = 0
    # Thresholds over a 28-day (~4-week) window, kept semantically honest:
    # ~1-2/wk ≈ 4-11, ~3-4/wk ≈ 12-19, ~5+/wk ≈ 20+. A near-empty window reads
    # as a restart. No "unknown" bucket exists, so missing data → restart.
    if n <= 3:
        return "inconsistent_restart"
    if n <= 11:
        return "one_to_two_per_week"
    if n <= 19:
        return "three_to_four_per_week"
    return "five_plus_per_week"


def _pain_from_text(text: str) -> tuple[tuple[str, ...], str]:
    low = _norm(text)
    if not low:
        return tuple(), ""
    flags = [flag for flag, kws in PAIN_KEYWORDS.items() if any(k in low for k in kws)]
    return tuple(flags), str(text).strip()


def normalize_legacy_intake_to_training_profile(
    intake: Mapping[str, Any], profile: Mapping[str, Any]
) -> ClientTrainingProfile:
    extra = intake.get("extra") if isinstance(intake.get("extra"), dict) else {}
    days = _clean_day_indices(intake.get("training_days")) or _clean_day_indices(profile.get("training_days"))
    try:
        dpw = int(profile.get("days_per_week") or 0)
    except (TypeError, ValueError):
        dpw = 0
    # Prefer the explicit questionnaire answer when present and valid; otherwise
    # derive from the selected training days (legacy intakes have no extra).
    explicit_dpw = _coerce_days_per_week(extra.get("days_per_week"))
    days_per_week = explicit_dpw or len(days) or (dpw if dpw else 3)

    # Same precedence for session length: trust the explicit questionnaire bucket
    # when it is one of the known values, else bucket the raw minutes.
    explicit_session = _norm(extra.get("session_length"))
    session_length = (
        explicit_session if explicit_session in _SESSION_BUCKETS
        else _session_bucket(intake.get("time_per_session"))
    )

    # Prefer the explicit pain_flags the questionnaire collects; fall back to
    # keyword-scanning the free-text injuries field for legacy/older intakes.
    explicit_flags = extra.get("pain_flags")
    explicit_norm = (
        [_norm(f) for f in explicit_flags if _norm(f) and _norm(f) != "none"]
        if isinstance(explicit_flags, (list, tuple))
        else []
    )
    if explicit_norm:
        pain_flags = tuple(explicit_norm)
        pain_notes = str(extra.get("pain_notes") or intake.get("injuries") or "").strip()
    else:
        pain_flags, pain_notes = _pain_from_text(str(intake.get("injuries") or ""))

    explicit_consistency = _norm(extra.get("recent_consistency"))
    split_pref = normalize_split_change_preference(extra.get("split_change_preference"))
    if split_pref == "no_current_split":
        # Client explicitly has no current split — do not leak onboarding/profile.
        current_split = None
        current_splits: tuple[str, ...] = ()
        keep_split = False
        custom_split_notes = str(extra.get("custom_split_notes") or "").strip()
    else:
        current_split = _norm(extra.get("current_split")) or _norm(profile.get("training_split")) or None
        current_splits = _resolve_current_splits(extra=extra, profile=profile)
        keep_split = keep_current_split_from_preference(
            extra.get("split_change_preference"),
            extra.get("keep_current_split"),
        )
        custom_split_notes = str(
            extra.get("custom_split_notes") or profile.get("custom_split_notes") or ""
        ).strip()

    return ClientTrainingProfile(
        goal=_normalize_goal(intake.get("primary_goal")),
        secondary_goal=_normalize_secondary_goal(extra.get("secondary_goal")),
        experience_level=_normalize_experience(intake.get("experience_level") or profile.get("experience_level")),
        days_per_week=max(1, min(6, days_per_week)),
        available_days=days,
        session_length=session_length,
        equipment=tuple(_norm(e) for e in (intake.get("equipment") or profile.get("available_equipment") or []) if _norm(e)),
        recent_consistency=(
            explicit_consistency if explicit_consistency in _CONSISTENCY_VALUES
            else "three_to_four_per_week"
        ),
        weak_points=tuple(_norm(w) for w in extra.get("weak_points", []) if _norm(w)),
        pain_flags=pain_flags,
        pain_severity=_merge_pain_severity(extra, pain_flags),
        pain_notes=pain_notes,
        exercises_to_avoid=tuple(_norm(a) for a in extra.get("avoid_exercises", []) if _norm(a)),
        intensity_comfort=_norm(extra.get("intensity_comfort")) or "can_push_with_guidance",
        recovery=dict(extra.get("recovery") or {}),
        cardio_preference=_norm(extra.get("cardio_preference")) or "ten_k_steps_only",
        current_steps=_norm(extra.get("current_steps")) or "unknown",
        nutrition_phase=_norm(extra.get("nutrition_phase")) or _norm(intake.get("nutrition_support")) or "not_sure",
        tracking_willingness=tuple(_norm(t) for t in extra.get("tracking_willingness", []) if _norm(t)),
        body_data={
            "height_inches": profile.get("height_inches"),
            "weight_lbs": profile.get("current_weight_lbs") or profile.get("onboarding_weight_lbs"),
            "age": profile.get("age"),
            "sex": profile.get("sex"),
        },
        current_lifts={},
        program_commitment=_norm(extra.get("program_commitment")) or "ongoing_coaching",
        sport_context=_norm(extra.get("sport_context")) or None,
        current_split=current_split,
        current_splits=current_splits,
        keep_current_split=keep_split,
        custom_split_notes=custom_split_notes,
    )


def build_client_training_profile(snapshot: Mapping[str, Any]) -> ClientTrainingProfile:
    intake = snapshot.get("intake") if isinstance(snapshot.get("intake"), dict) else {}
    profile = snapshot.get("profile") if isinstance(snapshot.get("profile"), dict) else {}
    activity = snapshot.get("activity") if isinstance(snapshot.get("activity"), dict) else {}
    lifts = snapshot.get("lifts") if isinstance(snapshot.get("lifts"), list) else []

    p = normalize_legacy_intake_to_training_profile(intake, profile)
    # The client's own answer wins: a new signup may have trained consistently
    # outside FitFo, so an empty in-app log must not read as "restart" and push
    # them off higher-frequency plans. App history is only the fallback when the
    # questionnaire did not answer this.
    extra = intake.get("extra") if isinstance(intake.get("extra"), dict) else {}
    if _norm(extra.get("recent_consistency")) not in _CONSISTENCY_VALUES:
        p.recent_consistency = _consistency_bucket(activity.get("completed_workouts_last_28_days"))

    lift_map: dict[str, Any] = {}
    for row in lifts:
        if isinstance(row, Mapping) and row.get("exercise_name"):
            lift_map.setdefault(_norm(row["exercise_name"]), row.get("weight_lbs"))
    p.current_lifts = lift_map

    # Severe combination → human review (spec §6).
    if p.pain_flags and len(p.exercises_to_avoid) >= 2 and p.intensity_comfort in {"does_not_know_failure", ""}:
        p.needs_human_review = True
    return p


def validate_client_training_profile(p: ClientTrainingProfile) -> list[str]:
    issues: list[str] = []
    if p.goal not in _GOALS:
        issues.append(f"unknown goal: {p.goal}")
    if not 1 <= p.days_per_week <= 6:
        issues.append(f"days_per_week out of range: {p.days_per_week}")
    return issues


_DAY_NAMES = ("Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun")

_SESSION_MINUTES_BY_BUCKET = {
    "under_45": 40, "fortyfive_to_60": 50, "sixty_to_75": 65,
    "seventyfive_to_90": 80, "no_preference": 60,
}


@dataclass
class ClientProgramContext:
    """Normalized client context for matching, adaptation, validation, and coach UI."""
    profile: ClientTrainingProfile
    snapshot: dict
    goal_detail: str = ""
    motivation: str = ""
    coach_notes: tuple[str, ...] = ()
    preferred_exercises: tuple[str, ...] = ()
    disliked_exercises: tuple[str, ...] = ()
    body_focus_areas: tuple[str, ...] = ()
    schedule_constraints: dict = field(default_factory=dict)
    intake_answers: dict = field(default_factory=dict)
    onboarding_answers: dict = field(default_factory=dict)

    @property
    def session_length_minutes(self) -> int:
        intake = self.snapshot.get("intake") if isinstance(self.snapshot.get("intake"), dict) else {}
        try:
            minutes = int(intake.get("time_per_session"))
            if 20 <= minutes <= 150:
                return minutes
        except (TypeError, ValueError):
            pass
        return _SESSION_MINUTES_BY_BUCKET.get(self.profile.session_length, 60)

    @property
    def training_day_names(self) -> list[str]:
        return [_DAY_NAMES[d] for d in self.profile.available_days if 0 <= d <= 6]

    def to_review_dict(self) -> dict:
        p = self.profile
        return {
            "goal": p.goal,
            "secondary_goal": p.secondary_goal,
            "experience_level": p.experience_level,
            "days_per_week": p.days_per_week,
            "available_training_days": list(p.available_days),
            "training_day_names": self.training_day_names,
            "session_length": p.session_length,
            "session_length_minutes": self.session_length_minutes,
            "equipment": list(p.equipment),
            "injuries": {"pain_flags": list(p.pain_flags), "pain_notes": p.pain_notes,
                         "pain_severity": dict(p.pain_severity)},
            "avoid_exercises": list(p.exercises_to_avoid),
            "weak_points": list(p.weak_points),
            "preferred_exercises": list(self.preferred_exercises),
            "disliked_exercises": list(self.disliked_exercises),
            "body_focus_areas": list(self.body_focus_areas),
            "motivation": self.motivation,
            "coach_notes": list(self.coach_notes),
            "goal_detail": self.goal_detail,
            "cardio_preference": p.cardio_preference,
            "nutrition_phase": p.nutrition_phase,
            "schedule_constraints": dict(self.schedule_constraints),
            "intake_answers": self.intake_answers,
            "onboarding_answers": self.onboarding_answers,
        }


def build_client_program_context(snapshot: Mapping[str, Any]) -> ClientProgramContext:
    """Combine intake, onboarding, and profile into one normalized context object."""
    profile = build_client_training_profile(snapshot)
    intake = snapshot.get("intake") if isinstance(snapshot.get("intake"), dict) else {}
    extra = intake.get("extra") if isinstance(intake.get("extra"), dict) else {}
    mobile = snapshot.get("mobile") if isinstance(snapshot.get("mobile"), dict) else {}
    onboarding = mobile.get("onboarding") if isinstance(mobile.get("onboarding"), dict) else {}
    if not onboarding:
        # build_context_snapshot flattens mobile onboarding into snapshot["profile"].
        prof = snapshot.get("profile") if isinstance(snapshot.get("profile"), dict) else {}
        onboarding = {
            k: prof.get(k) for k in (
                "goals", "experience_level", "training_split", "custom_split_notes",
                "days_per_week", "available_equipment",
            ) if prof.get(k) not in (None, "", [], {})
        }
    constraints = snapshot.get("client_constraints") if isinstance(snapshot.get("client_constraints"), dict) else {}

    goal_detail = str(
        intake.get("goal_detail") or constraints.get("goal_statement") or extra.get("goal_detail") or ""
    )
    motivation = str(extra.get("motivation") or intake.get("motivation") or constraints.get("motivation") or "")

    def _list(key: str) -> tuple[str, ...]:
        raw = extra.get(key) or onboarding.get(key) or ()
        if isinstance(raw, (list, tuple)):
            return tuple(str(x).strip() for x in raw if str(x).strip())
        return (str(raw).strip(),) if str(raw).strip() else ()

    coach_notes: list[str] = []
    for src in (extra.get("coach_notes"), extra.get("extra_notes"), constraints.get("notes")):
        if src:
            coach_notes.append(str(src).strip())

    intake_answers = {
        k: intake.get(k) for k in (
            "primary_goal", "experience_level", "equipment", "training_days",
            "time_per_session", "injuries", "sessions_per_week",
        ) if intake.get(k) is not None
    }
    intake_answers["extra"] = {k: extra.get(k) for k in PROFILE_EXTRA_KEYS if extra.get(k) is not None}

    schedule = constraints.get("schedule") if isinstance(constraints.get("schedule"), dict) else {}
    baseline = constraints.get("baseline") if isinstance(constraints.get("baseline"), dict) else {}
    # Thread optional intake schedule fields into context without a second parser.
    schedule = dict(schedule)
    if "consecutive_days_ok" in extra:
        schedule["consecutive_days_ok"] = extra.get("consecutive_days_ok")
    if isinstance(extra.get("day_time_limits"), Mapping):
        schedule["day_time_limits"] = dict(extra["day_time_limits"])
    if isinstance(extra.get("most_reliable_days"), (list, tuple)):
        schedule["most_reliable_days"] = list(extra["most_reliable_days"])

    def _merge_disliked() -> tuple[str, ...]:
        from_intake = _list("disliked_exercises")
        prefs = baseline.get("exercise_preferences")
        if not isinstance(prefs, dict):
            return from_intake
        raw = prefs.get("disliked_exercises")
        if not isinstance(raw, (list, tuple)):
            return from_intake
        merged: list[str] = list(from_intake)
        for item in raw:
            token = str(item).strip()
            if token and token not in merged:
                merged.append(token)
        return tuple(merged)

    return ClientProgramContext(
        profile=profile,
        snapshot=dict(snapshot),
        goal_detail=goal_detail,
        motivation=motivation,
        coach_notes=tuple(coach_notes),
        preferred_exercises=_list("preferred_exercises"),
        disliked_exercises=_merge_disliked(),
        body_focus_areas=_list("body_focus_areas") or profile.weak_points,
        schedule_constraints=dict(schedule),
        intake_answers=intake_answers,
        onboarding_answers={k: onboarding.get(k) for k in onboarding if onboarding.get(k) is not None},
    )
