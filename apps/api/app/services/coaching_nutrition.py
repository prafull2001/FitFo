"""Estimate daily calorie and macro targets from a client's body data + goal.

Pure functions, no I/O. Mifflin-St Jeor BMR × a fixed moderate activity
multiplier (≈10k steps / TDEEcalculator.net "Moderate") gives maintenance;
intake text maps to cut / maintain / bulk (±500 kcal). Protein is 1 g/lb,
fat 0.3 g/lb, carbs fill the rest. Starting estimates a coach reviews —
not medical nutrition advice.

    bodyweight_kg = weight_lbs / 2.205
    height_cm     = height_inches × 2.54
    BMR (Mifflin-St Jeor):
        10 × kg + 6.25 × cm − 5 × age + {male:+5, female:−161}
    maintenance   = BMR × 1.55
    target        = maintenance + tier_delta
    protein_g     = weight_lbs × 1.0
    fat_g         = weight_lbs × 0.3
    carbs_g       = remaining calories / 4
"""
from __future__ import annotations

from dataclasses import dataclass

from app.services.client_training_profile import ClientTrainingProfile

LB_PER_KG = 2.205
INCH_TO_CM = 2.54
PROTEIN_G_PER_LB = 1.0
FAT_G_PER_LB = 0.3
CALORIES_PER_PROTEIN_G = 4
CALORIES_PER_CARB_G = 4
CALORIES_PER_FAT_G = 9

# Always moderate (TDEEcalculator.net "Moderate: exercise 4-5 times/week" / ~10k steps).
MODERATE_ACTIVITY_MULTIPLIER = 1.55

# Mifflin-St Jeor sex term. Unknown sex uses the midpoint of the male (+5) and
# female (−161) terms so an un-answered profile isn't biased either way.
_SEX_TERM = {"male": 5.0, "female": -161.0}
_SEX_TERM_UNKNOWN = -78.0

# Cut / maintain / bulk anchors used by plan review, Diet panel, and Goals sheet.
TIER_CALORIE_DELTA: dict[str, int] = {
    "cut": -500,
    "maintain": 0,
    "bulk": 500,
}
VALID_GOAL_TIERS = frozenset(TIER_CALORIE_DELTA)

# Canonical intake goals → default tier when free text has no stronger signal.
_GOAL_TO_TIER: dict[str, str] = {
    "lose_fat_keep_muscle": "cut",
    "recomp": "maintain",
    "build_muscle": "bulk",
    "weak_point": "bulk",
    "home_training": "bulk",
    "limited_time": "bulk",
    "get_stronger": "maintain",
    "strength_and_size": "bulk",
    "athletic_performance": "maintain",
}

_CUT_KEYWORDS = (
    "love handle",
    "love handles",
    "lose fat",
    "fat loss",
    "lose weight",
    "weight loss",
    "cut",
    "shred",
    "deficit",
    "leaner",
    "get lean",
    "visible abs",
    "abs",
    "belly",
    "slimmer",
    "diet",
    "drop body fat",
    "body fat",
)
_BULK_KEYWORDS = (
    "bulk",
    "mass",
    "surplus",
    "gain weight",
    "get bigger",
    "pack on",
    "dirty bulk",
    "size",
    "hypertrophy",
)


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
    goal_tier: str = "maintain"
    goal_tier_reason: str = ""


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
    """Legacy training-frequency multiplier (kept for display/parity helpers).

    Plan-review estimates always use :data:`MODERATE_ACTIVITY_MULTIPLIER`.
    """
    days = _to_days(days_per_week)
    if days >= 6:
        return 1.65
    if days == 5:
        return 1.55
    if days == 4:
        return 1.45
    if days == 3:
        return 1.375
    return 1.3


def calorie_delta_for_goal(goal: object) -> int:
    """Map a canonical goal string onto the cut/maintain/bulk calorie delta."""
    tier = _GOAL_TO_TIER.get(str(goal or "").strip().lower(), "maintain")
    return TIER_CALORIE_DELTA[tier]


def infer_goal_tier_from_intake(
    *,
    goal: object = None,
    goal_detail: object = None,
    notes: object = None,
) -> tuple[str, str]:
    """Infer cut / maintain / bulk from intake goal + free text.

    Free-text fat-loss or bulk language wins over the coarse goal label
    (e.g. Recomp + "lose love handles" → cut).
    """
    goal_s = str(goal or "").strip().lower()
    detail = " ".join(
        part for part in (str(goal_detail or ""), str(notes or "")) if str(part or "").strip()
    ).lower()
    haystack = f"{goal_s} {detail}".strip()

    for kw in _CUT_KEYWORDS:
        if kw in haystack:
            return "cut", f'Matched "{kw}" in intake'
    for kw in _BULK_KEYWORDS:
        if kw in haystack:
            return "bulk", f'Matched "{kw}" in intake'

    tier = _GOAL_TO_TIER.get(goal_s, "maintain")
    if goal_s:
        return tier, f'From goal "{goal_s}"'
    return "maintain", "No clear fat-loss or bulk signal — default maintain"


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
    """Fill carbs/fat around a calorie + protein target (1g protein, 0.3g fat / lb)."""
    weight = _to_float(weight_lbs, 170.0)
    fat = int(round(max(20, weight * FAT_G_PER_LB)))
    carbs = int(
        round(
            max(
                40,
                (calories - protein_g * CALORIES_PER_PROTEIN_G - fat * CALORIES_PER_FAT_G)
                / CALORIES_PER_CARB_G,
            )
        )
    )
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
    days_per_week: object = None,
    goal: object = None,
    goal_detail: object = None,
    notes: object = None,
    goal_tier: object = None,
) -> NutritionTargets:
    """Full calorie + macro estimate from body data and intake goal signals.

    ``days_per_week`` is accepted for call-site compatibility but ignored —
    maintenance always uses the moderate activity multiplier.
    """
    del days_per_week  # Always moderate per coach nutrition guidance.
    bmr = estimate_bmr(weight_lbs, height_inches, age, sex)
    multiplier = MODERATE_ACTIVITY_MULTIPLIER
    maintenance = bmr * multiplier

    explicit_tier = str(goal_tier or "").strip().lower()
    if explicit_tier in VALID_GOAL_TIERS:
        tier = explicit_tier
        reason = f"Coach selected {tier}"
    else:
        tier, reason = infer_goal_tier_from_intake(
            goal=goal, goal_detail=goal_detail, notes=notes
        )
    delta = TIER_CALORIE_DELTA[tier]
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
        goal=str(goal or "").strip().lower() or tier,
        goal_tier=tier,
        goal_tier_reason=reason,
    )


def estimate_targets_for_profile(
    profile: ClientTrainingProfile,
    *,
    goal_detail: object = None,
    notes: object = None,
    goal_tier: object = None,
) -> NutritionTargets:
    """Convenience wrapper over a normalized :class:`ClientTrainingProfile`."""
    body = profile.body_data or {}
    return estimate_nutrition_targets(
        weight_lbs=body.get("weight_lbs"),
        height_inches=body.get("height_inches"),
        age=body.get("age"),
        sex=body.get("sex"),
        days_per_week=profile.days_per_week,
        goal=profile.goal,
        goal_detail=goal_detail,
        notes=notes,
        goal_tier=goal_tier,
    )
