"""Deterministic matcher: pick the best Jacob template for a client profile.

Transparent additive scoring plus the spec's hard guardrails (beginner
guardrails, frequency penalties for poor consistency/recovery, under-45
routing). The LLM is never involved — this is the deterministic selection
that the spec requires. Match reasons and warnings are recorded so the choice
is explainable and debuggable.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Optional, Sequence

from app.services import coaching_program_ai as prog_ai
from app.services import coaching_split_adapter as split
from app.services import coaching_template_library as lib
from app.services.client_training_profile import ClientTrainingProfile


@dataclass
class TemplateMatch:
    template_id: str
    template_name: str
    score: int
    reasons: list[str] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)
    required_adaptations: list[str] = field(default_factory=list)


_FULL_GYM_TOKENS = {
    "full_commercial_gym", "full_gym", "barbell", "machine", "machines",
    "cable", "cables", "squat_rack",
}
_HOME_TOKENS = {"adjustable_dumbbells", "adjustable_dumbbell", "home_gym"}
_BODYWEIGHT_TOKENS = {"bodyweight_only", "bands"}
_BEGINNER = {"zero_to_three_months", "three_to_twelve_months", "returning_after_layoff"}
_POOR_CONSISTENCY = {"zero_per_week", "one_to_two_per_week", "inconsistent_restart"}
# High-frequency templates a beginner should not be auto-assigned (spec §5).
_ADVANCED_ONLY = {
    "advanced_hypertrophy_specialization",
    "push_pull_legs_hypertrophy",
    "powerbuilding",
}

# Intake / onboarding split tokens → template split_type values we should favor.
_TEMPLATE_SPLIT_COMPAT: dict[str, frozenset[str]] = {
    "full_body": frozenset({"full_body"}),
    "upper_lower": frozenset({"upper_lower", "upper_lower_specialization"}),
    "push_pull_legs": frozenset({"push_pull_legs", "push_pull_legs_upper_lower"}),
    "body_part": frozenset({"upper_lower_specialization", "push_pull_legs", "push_pull_legs_upper_lower"}),
}

# Goal-family compatibility: how many points a template goal tag earns for a
# client goal. A perfect tag match scores 40; related goals still earn signal
# so a strength- or athletics-minded client is not treated identically to a
# pure hypertrophy client just because most templates are hypertrophy-tagged.
# (The prescription layer then re-tunes reps/rest for the goal on whatever
# structure wins.)
_GOAL_COMPAT: dict[str, dict[str, int]] = {
    "build_muscle": {"build_muscle": 20, "strength_and_size": 14, "recomp": 10},
    "get_stronger": {"get_stronger": 20, "strength_and_size": 18, "build_muscle": 12},
    "strength_and_size": {"strength_and_size": 20, "get_stronger": 16, "build_muscle": 12},
    "athletic_performance": {"athletic_performance": 20, "strength_and_size": 12, "build_muscle": 10},
    "lose_fat_keep_muscle": {"lose_fat_keep_muscle": 18, "recomp": 14, "build_muscle": 10},
    "recomp": {"recomp": 18, "lose_fat_keep_muscle": 14, "build_muscle": 10},
    "weak_point": {"weak_point": 20, "build_muscle": 12},
    "limited_time": {"limited_time": 20, "build_muscle": 10},
    "home_training": {"home_training": 20, "build_muscle": 10},
}


def _days_fit_score(client_days: int, template: lib.Template) -> tuple[int, list[str], list[str]]:
    """Structural fit: exact native days first; adaptation scored by distance.

    An exact native match must comfortably beat any adaptable match, and a
    1-day adaptation must beat a 3-day stretch — a 3-day blueprint inflated to
    6 days is a worse plan than a native 6-day blueprint.
    """
    native = template.days_per_week
    lo, hi = split.effective_adaptable_range(template)
    adaptations: list[str] = []
    if client_days == native:
        return 40, [f"{native} days/week matches this blueprint's native split."], adaptations
    distance = abs(client_days - native)
    if lo <= client_days <= hi:
        pts = max(8, 26 - 8 * (distance - 1))
        adaptations.append(
            f"Blueprint adapts from {native} to {client_days} days/week for your schedule."
        )
        return pts, [f"Blueprint can adapt from {native} to {client_days} days/week."], adaptations
    if distance == 1:
        return 8, [], adaptations
    return -15 * (distance - 1), [], [f"Day count mismatch: blueprint {native}, you want {client_days}."]


def _goal_points(goal: str, goal_tags: tuple[str, ...]) -> int:
    compat = _GOAL_COMPAT.get(goal, {goal: 40})
    return max((compat.get(tag, 0) for tag in goal_tags), default=0)


def _preferred_template_splits(profile: ClientTrainingProfile) -> tuple[frozenset[str], str]:
    """Resolve which template split types to favor for this client."""
    if not profile.current_split:
        return frozenset(), "none"
    if profile.keep_current_split:
        canon = prog_ai._normalize_split_token(profile.current_split)  # noqa: SLF001
        if canon and canon in _TEMPLATE_SPLIT_COMPAT:
            return _TEMPLATE_SPLIT_COMPAT[canon], "client"
        if profile.current_split == "custom":
            return frozenset(), "client_custom"
    rec = prog_ai.recommend_training_split(
        days_per_week=profile.days_per_week,
        goal=profile.goal,
        experience_level=profile.experience_level,
        session_length=profile.session_length,
    )
    compat = _TEMPLATE_SPLIT_COMPAT.get(rec.split, frozenset({rec.split}))
    return compat, "recommended"


def _client_equipment_class(equipment: Sequence[str]) -> str:
    e = {str(x).lower() for x in equipment}
    if e & _FULL_GYM_TOKENS:
        return "full_gym"
    if (e & _HOME_TOKENS) or ("dumbbells" in e and "bench" in e):
        return "home"
    if (e & _BODYWEIGHT_TOKENS) and not (e & {"dumbbells", "dumbbell", "adjustable_dumbbells", "bench"}):
        return "bodyweight"
    return "full_gym"  # safe default — full gym can run anything


def _template_equipment_class(t: lib.Template) -> str:
    req = {str(x).lower() for x in t.equipment_required}
    if req & {"barbell", "machine", "machines", "cable", "cables"}:
        return "full_gym"
    if (req & _HOME_TOKENS) or t.template_id == "home_dumbbell_hypertrophy":
        return "home"
    if t.split_type == "bodyweight" or t.template_id == "bodyweight_anywhere":
        return "bodyweight"
    return "full_gym"


def _poor_recovery(recovery: dict) -> bool:
    """Compromised recovery = multiple stressors, or soreness already
    interfering with training. A single bad marker (e.g. high stress alone)
    should not steer someone off a schedule they can keep."""
    if str(recovery.get("soreness") or "") == "soreness_affects_workouts":
        return True
    markers = sum((
        str(recovery.get("sleep") or "") == "under_5",
        str(recovery.get("stress") or "") == "high",
    ))
    return markers >= 2


def match_template(
    client_profile: ClientTrainingProfile,
    templates: Optional[Sequence[lib.Template]] = None,
    creator_id: str = lib.JACOB_CREATOR_ID,
) -> TemplateMatch:
    pool = list(templates if templates is not None else lib.list_templates_for_creator(creator_id))
    eq_class = _client_equipment_class(client_profile.equipment)
    poor_recovery = _poor_recovery(client_profile.recovery)
    poor_consistency = client_profile.recent_consistency in _POOR_CONSISTENCY
    preferred_splits, split_source = _preferred_template_splits(client_profile)
    # Score against the frequency the client can actually train, not just the
    # stated number (they can disagree when available days are fewer).
    target_days, _ = split.effective_target_days(client_profile)
    wants_loaded_compounds = eq_class == "full_gym" or bool(
        {str(x).lower() for x in client_profile.equipment}
        & {"barbell", "dumbbells", "dumbbell", "machines", "machine", "cables", "cable", "full_commercial_gym"}
    )

    scored: list[TemplateMatch] = []
    for t in pool:
        score = 0
        reasons: list[str] = []
        warnings: list[str] = []
        adaptations: list[str] = []

        # Goal: +40 for an exact tag match, partial credit for a related goal
        # family. A secondary goal adds up to half its own points.
        goal_pts = _goal_points(client_profile.goal, t.goal_tags)
        if client_profile.secondary_goal and client_profile.secondary_goal != client_profile.goal:
            goal_pts += _goal_points(client_profile.secondary_goal, t.goal_tags) // 2
        if goal_pts:
            score += goal_pts
            if client_profile.goal in t.goal_tags:
                reasons.append(f"Goal overlay compatible with '{client_profile.goal}'.")
            elif goal_pts >= 12:
                reasons.append("Structure fits your goal; reps/cardio/nutrition are tuned via overlay.")

        # Days/week — structural fit is primary (goal does not pick the split)
        day_pts, day_reasons, day_adapt = _days_fit_score(target_days, t)
        score += day_pts
        reasons.extend(day_reasons)
        adaptations.extend(day_adapt)

        # Equipment is a hard constraint, not just a preference (spec §5 rules
        # 1-2): an under-equipped client must not be routed to a template that
        # needs gear they lack, even when day-count/goal would otherwise win.
        t_class = _template_equipment_class(t)
        if t_class == eq_class:
            score += 25
            reasons.append("Equipment matches your setup.")
        elif eq_class == "full_gym":
            score += 10  # a full gym can run any template
        elif eq_class == "home" and t_class == "bodyweight":
            score += 5  # a home setup can run a bodyweight template
        elif eq_class == "bodyweight" and t_class in {"home", "full_gym"}:
            score -= 1000  # bodyweight-only cannot do dumbbell/machine work
            warnings.append("This program needs equipment you do not have; excluded.")
        elif eq_class == "home" and t_class == "full_gym":
            score -= 100  # prefer a home-compatible template over a full-gym one
            warnings.append("This program needs a full gym; your home setup is preferred elsewhere.")

        # Split preference from intake (+35 match, -30 mismatch when client wants to keep theirs).
        if preferred_splits:
            if t.split_type in preferred_splits:
                score += 35
                if split_source == "client":
                    reasons.append("Matches the training split you want to keep.")
                else:
                    reasons.append("Matches recommended split for your schedule and goals.")
            elif t.split_type == "bodyweight" and wants_loaded_compounds:
                score -= 40
                warnings.append("Bodyweight-only plan deprioritized — your program will focus on loaded compound lifts.")
            elif split_source == "client" and t.split_type not in preferred_splits:
                score -= 30
                warnings.append("This template uses a different weekly split than you asked to keep.")

        # Loaded compound focus: never route a gym client to bodyweight templates.
        if wants_loaded_compounds and (t.split_type == "bodyweight" or t.template_id == "bodyweight_anywhere"):
            score -= 80
            warnings.append("Excluded bodyweight template — program will use barbell/dumbbell compounds.")

        # Experience (+20)
        if client_profile.experience_level in t.experience_levels:
            score += 20
            reasons.append("Built for your experience level.")

        # Session length. Under-45 clients route to the minimalist plan. For a
        # full-gym client we make that routing decisive: a short-session, full-gym
        # user belongs on minimalist, never on a longer split or the bodyweight
        # fallback that merely happens to match their day count. Clients without
        # full-gym access keep the gentler routing so equipment rules (home /
        # bodyweight) still decide their plan.
        under_45 = client_profile.session_length == "under_45"
        if under_45 and t.template_id == "minimalist_hypertrophy":
            score += 55 if eq_class == "full_gym" else 35
            reasons.append("Under-45-minute sessions route to the minimalist plan.")
        elif under_45 and eq_class == "full_gym" and t.session_length_minutes > 45:
            score -= 45
            warnings.append("Deprioritized for short sessions; the minimalist plan fits better.")
        elif under_45 and t.session_length_minutes > 45:
            score -= 25
            warnings.append("This template's sessions run longer than your time budget.")
        elif t.session_length_minutes <= 60 and client_profile.session_length in {"under_45", "fortyfive_to_60"}:
            score += 10

        # Weak point (+12)
        if client_profile.goal == "weak_point" and "weak_point" in t.goal_tags:
            score += 12
            reasons.append("Specialization blueprint supports weak-point priority slots.")

        # Prefer templates whose best_for matches weak points
        if client_profile.weak_points and t.best_for:
            if set(client_profile.weak_points) & set(t.best_for):
                score += 8
                reasons.append("Blueprint targets one of your stated weak points.")

        # Beginner guardrail (-35)
        if client_profile.experience_level in _BEGINNER and t.template_id in _ADVANCED_ONLY:
            score -= 35
            warnings.append("This advanced/high-frequency program is not recommended for your experience level.")

        # Frequency vs poor consistency (spec §10: penalize 5-6 day templates)
        if poor_consistency and t.days_per_week >= 6:
            score -= 50
            warnings.append("Penalized 6-day plan: recent consistency is low — prefer 3-4 days.")
        elif poor_consistency and t.days_per_week == 5:
            score -= 30
            warnings.append("Penalized 5-day plan: recent consistency is low — prefer 3-4 days.")

        # Poor recovery on any high-frequency template
        if poor_recovery and t.days_per_week >= 5:
            score -= 20
            adaptations.append("Poor recovery: reduce accessory volume/intensity or consider fewer days.")

        scored.append(TemplateMatch(t.template_id, t.name, score, reasons, warnings, adaptations))

    if not scored:
        return TemplateMatch("", "", -999, [], ["no templates available for creator"], [])

    scored.sort(key=lambda m: m.score, reverse=True)
    best = scored[0]

    # Post-selection: if consistency was the reason we steered away from a
    # higher-frequency split, make that visible on the chosen match regardless
    # of which template won (the chosen one may itself be low-frequency).
    if poor_consistency:
        best.required_adaptations.append(
            "Recommended a lower training frequency: recent consistency is low, "
            "so 5-6 day plans were penalized in favor of a schedule you can keep."
        )

    if best.score < 20:
        best.warnings.append(
            "No strong template match — using the safest conservative option; flag for coach review."
        )
    return best
