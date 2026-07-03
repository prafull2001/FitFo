"""Validate adapted program drafts before they enter coach pending review."""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Mapping, Optional, Sequence

from app.services import coaching_goal_prescriptions as rx
from app.services import coaching_template_adapter as adapter
from app.services import coaching_template_library as lib
from app.services import coaching_template_matcher as matcher
from app.services.client_training_profile import ClientTrainingProfile

_AVOID_TO_NAMES: dict[str, frozenset[str]] = {
    "barbell_squat": frozenset({"back_squat", "barbell back squat"}),
    "deadlift_rdl": frozenset({"romanian_deadlift", "deadlift", "stiff-leg deadlift"}),
    "bench_press": frozenset({"bb_bench_press", "barbell bench press", "flat barbell bench press"}),
    "overhead_press": frozenset({"overhead_press", "standing barbell overhead press"}),
    "pullups": frozenset({"pull_up", "weighted pull-up", "pull-up"}),
    "lunges_bulgarian_split_squats": frozenset({"bulgarian_split_squat", "walking_lunge"}),
    "leg_press": frozenset({"leg_press"}),
    "hack_squat": frozenset({"hack_squat"}),
    "dips": frozenset({"tricep_dip", "chest_dip", "bench dip"}),
}

_PUSH_PATTERNS = frozenset({"horizontal_push", "incline_push", "vertical_push"})
_PULL_PATTERNS = frozenset({"horizontal_pull", "vertical_pull", "rear_delt"})
_LOWER_PATTERNS = frozenset({"squat", "hinge", "lunge", "knee_flexion", "knee_extension"})


@dataclass
class ValidationResult:
    ok: bool
    fixable: bool = False
    warnings: list[str] = field(default_factory=list)
    errors: list[str] = field(default_factory=list)


def _exercise_ids_and_names(weeks: Sequence[Mapping[str, Any]]) -> tuple[set[str], set[str]]:
    ids: set[str] = set()
    names: set[str] = set()
    for w in weeks:
        for wo in w.get("workouts") or []:
            for ex in wo.get("exercises") or []:
                if not isinstance(ex, dict):
                    continue
                eid = str(ex.get("exercise_id") or "").strip().lower()
                name = str(ex.get("name") or "").strip().lower()
                if eid:
                    ids.add(eid)
                if name:
                    names.add(name)
    return ids, names


def _patterns_in_week(week: Mapping[str, Any]) -> set[str]:
    patterns: set[str] = set()
    for wo in week.get("workouts") or []:
        for ex in wo.get("exercises") or []:
            if not isinstance(ex, dict):
                continue
            g = str(ex.get("substitution_group") or "").strip()
            if g:
                patterns.add(g)
    return patterns


def validate_program_draft(
    draft: adapter.AdaptedProgramDraft,
    profile: ClientTrainingProfile,
    *,
    overlay_goal: Optional[str] = None,
) -> ValidationResult:
    warnings: list[str] = list(draft.warnings)
    errors: list[str] = []
    fixable = False

    # Days/week — compare against the reconciled target (stated days/week capped
    # by the client's actually-available training days).
    from app.services import coaching_split_adapter as split

    target_days, _ = split.effective_target_days(profile)
    if draft.sessions_per_week != target_days:
        warnings.append(
            f"Workouts/week ({draft.sessions_per_week}) differs from client's real "
            f"training frequency ({target_days})."
        )

    if not draft.weeks or not any(w.get("workouts") for w in draft.weeks):
        errors.append("Program has no workouts.")
        return ValidationResult(ok=False, fixable=False, warnings=warnings, errors=errors)

    week1 = draft.weeks[0]

    # No two days in a week should be carbon copies of each other.
    day_names = [str(wo.get("name") or "").strip().lower() for wo in week1.get("workouts") or []]
    duplicate_days = {n for n in day_names if n and day_names.count(n) > 1}
    if duplicate_days:
        errors.append(
            f"Duplicate training days in the same week: {', '.join(sorted(duplicate_days))}."
        )
        fixable = True

    patterns = _patterns_in_week(week1)
    has_push = bool(patterns & _PUSH_PATTERNS)
    has_pull = bool(patterns & _PULL_PATTERNS)
    has_lower = bool(patterns & _LOWER_PATTERNS)
    if not (has_push and has_pull and has_lower):
        warnings.append("Movement pattern balance may be off — review push/pull/lower coverage.")

    ids, names = _exercise_ids_and_names(draft.weeks)

    # Avoided exercises
    for avoid in profile.exercises_to_avoid:
        blocked = _AVOID_TO_NAMES.get(avoid, frozenset({avoid.replace("_", " ")}))
        for bid in blocked:
            if bid in ids or bid in names:
                errors.append(f"Avoided exercise still present: {avoid} ({bid}).")
                fixable = True

    # Duplicates same day — keyed on the exercise NAME, not the catalog id.
    # Distinct variations legitimately share a catalog id (e.g. Chest-Supported
    # Row and Seated Cable Row both resolve to seated_cable_row); only the same
    # named movement twice in one session is a real duplicate.
    for w in draft.weeks[:1]:
        for wo in w.get("workouts") or []:
            seen: set[str] = set()
            for ex in wo.get("exercises") or []:
                if not isinstance(ex, dict):
                    continue
                key = str(ex.get("name") or "").strip().lower()
                if not key:
                    continue
                if key in seen:
                    errors.append(f"Duplicate exercise on same day: {ex.get('name')} in {wo.get('name')}.")
                    fixable = True
                seen.add(key)

    # Session length — count exercises per workout
    max_ex = 7 if profile.session_length in {"sixty_to_75", "seventyfive_to_90", "no_preference"} else 5
    for wo in week1.get("workouts") or []:
        n = len(wo.get("exercises") or [])
        if n > max_ex + 1:
            warnings.append(
                f"'{wo.get('name')}' has {n} exercises — may exceed session length budget."
            )

    # Goal overlay applied
    meta = draft.metadata or {}
    gen = meta.get("generation") or {}
    if overlay_goal and gen.get("goal_prescription", {}).get("goal") != overlay_goal:
        warnings.append("Goal prescription metadata missing or mismatched.")

    # Progression
    if not meta.get("progression_rules"):
        warnings.append("No progression rules on program metadata.")

    ok = not errors
    return ValidationResult(ok=ok, fixable=fixable, warnings=warnings, errors=errors)


def build_with_validation(
    profile: ClientTrainingProfile,
    templates: Optional[Sequence[lib.Template]] = None,
    *,
    goal_detail: str = "",
    top_n: int = 3,
) -> tuple[adapter.AdaptedProgramDraft, matcher.TemplateMatch, list[str]]:
    """Try top-N template matches; adapt; validate; return best passing draft."""
    pool = list(templates if templates is not None else lib.get_templates())
    primary = matcher.match_template(profile, pool)

    # Rank all templates by score for fallback retries
    ranked: list[tuple[int, lib.Template]] = []
    for t in pool:
        m = matcher.match_template(profile, (t,))
        ranked.append((m.score, t))
    ranked.sort(key=lambda x: x[0], reverse=True)
    try_order = [primary.template_id] + [
        t.template_id for _, t in ranked if t.template_id != primary.template_id
    ]

    all_warnings: list[str] = []
    best: Optional[tuple[adapter.AdaptedProgramDraft, matcher.TemplateMatch]] = None

    for tid in try_order[: max(1, top_n)]:
        template = lib.get_template(tid)
        if template is None:
            continue
        match = matcher.match_template(profile, (template,))
        draft = adapter.adapt_template_to_client(
            template, profile, goal_detail=goal_detail, match=match,
        )
        overlay_goal = (draft.metadata.get("program_metadata") or {}).get("goal_overlay")
        result = validate_program_draft(draft, profile, overlay_goal=overlay_goal)
        draft.warnings = list(dict.fromkeys(draft.warnings + result.warnings + result.errors))
        if result.ok:
            return draft, match, draft.warnings
        all_warnings.extend(result.errors)
        if best is None or result.fixable:
            best = (draft, match)

    if best:
        draft, match = best
        draft.warnings.append(
            "Validation issues remain — flagged for coach review before sending."
        )
        return draft, match, list(dict.fromkeys(all_warnings + draft.warnings))

    t0 = pool[0]
    m0 = matcher.match_template(profile, (t0,))
    draft = adapter.adapt_template_to_client(t0, profile, goal_detail=goal_detail, match=m0)
    draft.warnings.append("No template passed validation — using fallback.")
    return draft, m0, draft.warnings
