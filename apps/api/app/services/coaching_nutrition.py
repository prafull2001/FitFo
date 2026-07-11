"""Estimate daily calorie and protein targets from a client's body data + goal.

Pure functions, no I/O. Mifflin-St Jeor BMR × a training-frequency activity
multiplier gives maintenance calories; the client's goal shifts that up or down
by a fixed amount; protein is set from bodyweight. Everything here is a
*starting* estimate a coach reviews — not medical nutrition advice.

    bodyweight_kg = weight_lbs / 2.205
    height_cm     = height_inches × 2.54
    BMR (Mifflin-St Jeor):
        10 × kg + 6.25 × cm − 5 × age + {male:+5, female:−161}
    maintenance   = BMR × activity_multiplier(days_per_week)
    target        = maintenance + goal_delta
    protein_g     = weight_lbs × 0.9
"""
from __future__ import annotations

from dataclasses import dataclass

from app.services.client_training_profile import ClientTrainingProfile

LB_PER_KG = 2.205
INCH_TO_CM = 2.54
PROTEIN_G_PER_LB = 0.9
CALORIES_PER_PROTEIN_G = 4

# Mifflin-St Jeor sex term. Unknown sex uses the midpoint of the male (+5) and
# female (−161) terms so an un-answered profile isn't biased either way.
_SEX_TERM = {"male": 5.0, "female": -161.0}
_SEX_TERM_UNKNOWN = -78.0

# Goal → calorie shift vs maintenance (the "best default" midpoints from the
# spec). Keyed by the canonical goals in ``client_training_profile``; the
# hypertrophy-family goals all read as a lean-muscle surplus and the
# strength/performance goals as a small surplus. Unknown goals fall back to a
# gentle recomp deficit.
_GOAL_CALORIE_DELTA: dict[str, int] = {
    "lose_fat_keep_muscle": -400,   # fat loss
    "recomp": -200,                 # body recomp
    "build_muscle": 250,            # lean muscle
    "weak_point": 250,
    "home_training": 250,
    "limited_time": 250,
    "get_stronger": 150,            # strength / performance
    "strength_and_size": 150,
    "athletic_performance": 150,
}
_DEFAULT_CALORIE_DELTA = -200


@dataclass(frozen=True)
class NutritionTargets:
    """A starting daily nutrition estimate for coach review."""

    bmr: int
    activity_multiplier: float
    maintenance_calories: int
    calorie_delta: int
    target_calories: int
    protein_g: int
    protein_calories: int
    goal: str


def _to_float(value: object, default: float) -> float:
    try:
        f = float(value)  # type: ignore[arg-type]
    except (TypeError, ValueError):
        return default
    return f if f > 0 else default


def _to_days(value: object) -> int:
    try:
        return int(value)  # type: ignore[arg-type]
    except (TypeError, ValueError):
        return 3


def _round_to_25(value: float) -> int:
    return int(round(value / 25.0) * 25)


def activity_multiplier(days_per_week: object) -> float:
    """Map weekly training frequency onto a TDEE activity multiplier (spec §2)."""
    days = _to_days(days_per_week)
    if days >= 6:
        return 1.65
    if days == 5:
        return 1.55
    if days == 4:
        return 1.45
    if days == 3:
        return 1.375
    # 0-2 training days a week: lightly active at most.
    return 1.3


def calorie_delta_for_goal(goal: object) -> int:
    return _GOAL_CALORIE_DELTA.get(str(goal or "").strip().lower(), _DEFAULT_CALORIE_DELTA)


# Cut / maintain / bulk anchors used by the coach Diet panel and mobile Goals sheet.
TIER_CALORIE_DELTA: dict[str, int] = {
    "cut": -500,
    "maintain": 0,
    "bulk": 500,
}
VALID_GOAL_TIERS = frozenset(TIER_CALORIE_DELTA)


def infer_goal_tier(
    *,
    calorie_delta: object = None,
    target_calories: object = None,
    maintenance_calories: object = None,
    goal: object = None,
) -> str:
    """Map a calorie delta (or goal string) onto cut / maintain / bulk."""
    try:
        if calorie_delta is not None:
            delta = int(calorie_delta)  # type: ignore[arg-type]
        elif target_calories is not None and maintenance_calories is not None:
            delta = int(target_calories) - int(maintenance_calories)  # type: ignore[arg-type]
        else:
            delta = calorie_delta_for_goal(goal)
    except (TypeError, ValueError):
        delta = calorie_delta_for_goal(goal)
    if delta <= -300:
        return "cut"
    if delta >= 200:
        return "bulk"
    return "maintain"


def macros_for_calorie_target(
    calories: int,
    protein_g: int,
    weight_lbs: object = 170.0,
) -> dict[str, int]:
    """Fill carbs/fat around a calorie + protein target (same heuristic as plan delivery)."""
    weight_kg = _to_float(weight_lbs, 170.0) / LB_PER_KG
    fat = int(round(max(45, weight_kg * 0.7)))
    carbs = int(round(max(80, (calories - protein_g * 4 - fat * 9) / 4)))
    return {
        "calories": int(calories),
        "protein_g": int(protein_g),
        "carbs_g": carbs,
        "fat_g": fat,
    }


def recommended_tier_targets(
    *,
    maintenance_calories: int,
    protein_g: int,
    water_oz: int = 64,
    steps: int = 8000,
    weight_lbs: object = 170.0,
    bmr: int | None = None,
) -> dict[str, dict[str, object]]:
    """Cut / maintain / bulk target cards for the Goals sheet."""
    out: dict[str, dict[str, object]] = {}
    for tier, delta in TIER_CALORIE_DELTA.items():
        calories = _round_to_25(maintenance_calories + delta)
        macros = macros_for_calorie_target(calories, protein_g, weight_lbs)
        out[tier] = {
            **macros,
            "water_oz": int(water_oz),
            "steps": int(steps),
            "goal_tier": tier,
            "maintenance_calories": int(maintenance_calories),
            "bmr": bmr,
        }
    return out


def estimate_bmr(weight_lbs: object, height_inches: object, age: object, sex: object) -> float:
    """Mifflin-St Jeor resting metabolic rate in kcal/day."""
    weight_kg = _to_float(weight_lbs, 170.0) / LB_PER_KG
    height_cm = _to_float(height_inches, 68.0) * INCH_TO_CM
    age_years = _to_float(age, 30.0)
    sex_term = _SEX_TERM.get(str(sex or "").strip().lower(), _SEX_TERM_UNKNOWN)
    return 10.0 * weight_kg + 6.25 * height_cm - 5.0 * age_years + sex_term


def estimate_nutrition_targets(
    *,
    weight_lbs: object,
    height_inches: object,
    age: object,
    sex: object,
    days_per_week: object,
    goal: object,
) -> NutritionTargets:
    """Full calorie + protein estimate from raw body data, frequency, and goal."""
    bmr = estimate_bmr(weight_lbs, height_inches, age, sex)
    multiplier = activity_multiplier(days_per_week)
    maintenance = bmr * multiplier
    delta = calorie_delta_for_goal(goal)
    # Round the goal-adjusted target from the *unrounded* maintenance so a coarse
    # maintenance rounding never leaks into the number the client actually eats.
    target = _round_to_25(maintenance + delta)
    protein_g = int(round(_to_float(weight_lbs, 170.0) * PROTEIN_G_PER_LB))
    return NutritionTargets(
        bmr=int(round(bmr)),
        activity_multiplier=multiplier,
        maintenance_calories=_round_to_25(maintenance),
        calorie_delta=delta,
        target_calories=target,
        protein_g=protein_g,
        protein_calories=protein_g * CALORIES_PER_PROTEIN_G,
        goal=str(goal or "").strip().lower(),
    )


def estimate_targets_for_profile(profile: ClientTrainingProfile) -> NutritionTargets:
    """Convenience wrapper over a normalized :class:`ClientTrainingProfile`."""
    body = profile.body_data or {}
    return estimate_nutrition_targets(
        weight_lbs=body.get("weight_lbs"),
        height_inches=body.get("height_inches"),
        age=body.get("age"),
        sex=body.get("sex"),
        days_per_week=profile.days_per_week,
        goal=profile.goal,
    )
