"""Estimate daily calorie and macro targets from a client's body data + goal.

Pure functions, no I/O. Mifflin-St Jeor BMR × a fixed activity multiplier gives
maintenance calories; the client's goal maps onto a cut / maintain / bulk tier
that shifts maintenance by a fixed amount; protein and fat come from bodyweight
and carbohydrate fills the remaining calories. Everything here is a *starting*
estimate a coach reviews — not medical nutrition advice.

    weightKg    = weightLb / 2.20462
    heightCm    = heightIn × 2.54
    BMR (Mifflin-St Jeor):
        10 × kg + 6.25 × cm − 5 × age + {male:+5, female:−161}
    maintenance = round(BMR × 1.465)
    target      = maintenance + {cut:−500, maintain:0, bulk:+500}
    protein_g   = round(0.9 × weightLb)
    fat_g       = round(0.3 × weightLb)
    carbs_g     = round((target − protein×4 − fat×9) / 4)
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import Optional

from app.services.client_training_profile import ClientTrainingProfile

LB_PER_KG = 2.20462
INCH_TO_CM = 2.54
PROTEIN_G_PER_LB = 0.9
FAT_G_PER_LB = 0.3
CALORIES_PER_PROTEIN_G = 4
CALORIES_PER_FAT_G = 9
CALORIES_PER_CARB_G = 4

# Maintenance = BMR × this fixed multiplier (spec).
MAINTENANCE_ACTIVITY_MULTIPLIER = 1.465

# Cut / maintain / bulk shift maintenance by a fixed number of calories.
TIER_DELTA: dict[str, int] = {"cut": -500, "maintain": 0, "bulk": 500}
VALID_TIERS = tuple(TIER_DELTA.keys())

# Mifflin-St Jeor sex term. Unknown sex uses the midpoint of the male (+5) and
# female (−161) terms so an un-answered profile isn't biased either way.
_SEX_TERM = {"male": 5.0, "female": -161.0}
_SEX_TERM_UNKNOWN = -78.0

# Training goal → default calorie tier. The coach can override the tier in the
# Diet view; this is only the starting point derived from the client's goal.
_GOAL_TIER: dict[str, str] = {
    "lose_fat_keep_muscle": "cut",
    "fat_loss": "cut",
    "recomp": "maintain",
    "athletic_performance": "maintain",
    "weak_point": "maintain",
    "get_stronger": "maintain",
    "build_muscle": "bulk",
    "strength_and_size": "bulk",
    "home_training": "bulk",
    "limited_time": "maintain",
}
_DEFAULT_TIER = "maintain"


@dataclass(frozen=True)
class NutritionTargets:
    """A starting daily nutrition estimate for coach review."""

    bmr: int
    activity_multiplier: float
    maintenance_calories: int
    tier: str
    calorie_delta: int
    target_calories: int
    protein_g: int
    fat_g: int
    carbs_g: int
    protein_calories: int
    fat_calories: int
    carb_calories: int
    cut_calories: int
    bulk_calories: int
    goal: str


def _to_float(value: object, default: float) -> float:
    try:
        f = float(value)  # type: ignore[arg-type]
    except (TypeError, ValueError):
        return default
    return f if f > 0 else default


def tier_for_goal(goal: object) -> str:
    """Map a training goal onto the default cut/maintain/bulk tier."""
    return _GOAL_TIER.get(str(goal or "").strip().lower(), _DEFAULT_TIER)


def normalize_tier(tier: object) -> Optional[str]:
    """Return a canonical tier string, or None if it isn't a valid tier."""
    t = str(tier or "").strip().lower()
    return t if t in TIER_DELTA else None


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
    goal: object = None,
    tier: object = None,
    days_per_week: object = None,  # accepted for back-compat; no longer used
) -> NutritionTargets:
    """Full calorie + macro estimate from raw body data, goal, and (optional) tier.

    ``tier`` overrides the goal-derived tier when provided (a coach pinning the
    client to cut/maintain/bulk). Otherwise the tier is derived from ``goal``.
    """
    resolved_tier = normalize_tier(tier) or tier_for_goal(goal)
    delta = TIER_DELTA[resolved_tier]

    bmr = estimate_bmr(weight_lbs, height_inches, age, sex)
    maintenance = int(round(bmr * MAINTENANCE_ACTIVITY_MULTIPLIER))
    target = maintenance + delta

    weight = _to_float(weight_lbs, 170.0)
    protein_g = int(round(weight * PROTEIN_G_PER_LB))
    fat_g = int(round(weight * FAT_G_PER_LB))
    protein_calories = protein_g * CALORIES_PER_PROTEIN_G
    fat_calories = fat_g * CALORIES_PER_FAT_G
    # Carbohydrate fills whatever calories protein and fat leave behind.
    carbs_g = max(0, int(round((target - protein_calories - fat_calories) / CALORIES_PER_CARB_G)))

    return NutritionTargets(
        bmr=int(round(bmr)),
        activity_multiplier=MAINTENANCE_ACTIVITY_MULTIPLIER,
        maintenance_calories=maintenance,
        tier=resolved_tier,
        calorie_delta=delta,
        target_calories=target,
        protein_g=protein_g,
        fat_g=fat_g,
        carbs_g=carbs_g,
        protein_calories=protein_calories,
        fat_calories=fat_calories,
        carb_calories=carbs_g * CALORIES_PER_CARB_G,
        cut_calories=maintenance + TIER_DELTA["cut"],
        bulk_calories=maintenance + TIER_DELTA["bulk"],
        goal=str(goal or "").strip().lower(),
    )


def estimate_targets_for_profile(
    profile: ClientTrainingProfile, *, tier: object = None
) -> NutritionTargets:
    """Convenience wrapper over a normalized :class:`ClientTrainingProfile`."""
    body = profile.body_data or {}
    return estimate_nutrition_targets(
        weight_lbs=body.get("weight_lbs"),
        height_inches=body.get("height_inches"),
        age=body.get("age"),
        sex=body.get("sex"),
        goal=profile.goal,
        tier=tier,
    )
