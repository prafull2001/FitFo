"""Deterministic daily nutrition targets. Pure functions, no I/O, no LLM.

Ported 1:1 from FitFo's own `coaching_nutrition.py` (Mifflin-St Jeor BMR ×
training-frequency activity multiplier, goal calorie shift, protein at
0.9 g/lb) plus the fat/carb/water rounding from `_nutrition_fallback` in
`coaching_plan_delivery.py`, so goals computed here always agree with what
FitFo's own app would compute from the same inputs. Every response is
stamped with `GOALS_POLICY_VERSION` — see README.md for the dual-source
contract this pin enforces.
"""

from dataclasses import dataclass
from typing import Dict, List, Optional

from app.config import GOALS_POLICY_VERSION
from app.schemas import ClientBody, MacroSplit

LB_PER_KG = 2.205
INCH_TO_CM = 2.54
PROTEIN_G_PER_LB = 0.9
CALORIES_PER_PROTEIN_G = 4

_SEX_TERM = {"male": 5.0, "female": -161.0}
_SEX_TERM_UNKNOWN = -78.0

_GOAL_CALORIE_DELTA: Dict[str, int] = {
    "lose_fat_keep_muscle": -400,
    "recomp": -200,
    "build_muscle": 250,
    "weak_point": 250,
    "home_training": 250,
    "limited_time": 250,
    "get_stronger": 150,
    "strength_and_size": 150,
    "athletic_performance": 150,
    # Generic aliases FitFo may also send.
    "cut": -400,
    "maintain": -200,
    "bulk": 250,
}
_DEFAULT_CALORIE_DELTA = -200

# Meal-slot macro weighting. A slot's share of the day's calories/macros.
# Kept intentionally simple (even-ish, biased toward larger midday/evening
# meals) — this is a *starting* split, not a prescription.
_SLOT_WEIGHTS: Dict[str, float] = {
    "breakfast": 0.9,
    "lunch": 1.1,
    "dinner": 1.1,
    "snack": 0.6,
    "pre_workout": 0.7,
    "post_workout": 0.9,
}
_DEFAULT_SLOT_WEIGHT = 1.0


@dataclass(frozen=True)
class NutritionTargets:
    bmr: float
    activity_multiplier: float
    maintenance_calories: float
    calorie_delta: int
    target_calories: float
    protein_g: float
    carbs_g: float
    fat_g: float
    water_oz: float


def _to_float(value, default: float) -> float:
    try:
        f = float(value)
    except (TypeError, ValueError):
        return default
    return f if f > 0 else default


def _to_days(value) -> int:
    try:
        return int(value)
    except (TypeError, ValueError):
        return 3


def _round_to_25(value: float) -> float:
    return round(value / 25.0) * 25.0


def activity_multiplier(days_per_week) -> float:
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


def calorie_delta_for_goal(goal) -> int:
    return _GOAL_CALORIE_DELTA.get(str(goal or "").strip().lower(), _DEFAULT_CALORIE_DELTA)


def estimate_bmr(weight_lbs, height_inches, age, sex) -> float:
    weight_kg = _to_float(weight_lbs, 170.0) / LB_PER_KG
    height_cm = _to_float(height_inches, 68.0) * INCH_TO_CM
    age_years = _to_float(age, 30.0)
    sex_term = _SEX_TERM.get(str(sex or "").strip().lower(), _SEX_TERM_UNKNOWN)
    return 10.0 * weight_kg + 6.25 * height_cm - 5.0 * age_years + sex_term


def estimate_nutrition_targets(body: ClientBody) -> NutritionTargets:
    bmr = estimate_bmr(body.weight_lbs, body.height_inches, body.age, body.sex)
    multiplier = activity_multiplier(body.days_per_week)
    maintenance = bmr * multiplier
    delta = calorie_delta_for_goal(body.goal)
    target = _round_to_25(maintenance + delta)

    weight_lbs = _to_float(body.weight_lbs, 170.0)
    weight_kg = weight_lbs / LB_PER_KG
    protein_g = round(weight_lbs * PROTEIN_G_PER_LB)

    # Fat/carbs/water: same rounding rules as FitFo's safe LLM fallback so
    # dual-computed targets agree, whether or not the LLM path was used.
    fat_g = round(max(45.0, weight_kg * 0.7))
    carbs_g = round(max(80.0, (target - protein_g * CALORIES_PER_PROTEIN_G - fat_g * 9) / 4))
    water_oz = round(max(70.0, weight_lbs * 0.5))

    return NutritionTargets(
        bmr=round(bmr),
        activity_multiplier=multiplier,
        maintenance_calories=_round_to_25(maintenance),
        calorie_delta=delta,
        target_calories=target,
        protein_g=protein_g,
        carbs_g=carbs_g,
        fat_g=fat_g,
        water_oz=water_oz,
    )


def suggested_split(targets: NutritionTargets, slots: List[str]) -> List[MacroSplit]:
    """Divide daily macros across the given meal slots, weighted by typical meal size.

    Only used when the caller supplies `meals_per_day` without explicit slots
    (on /goals). On /plans the *actual* slots on each day's meals[] drive the
    split — see app/plan_worker.py.
    """
    if not slots:
        return []
    weights = [_SLOT_WEIGHTS.get(s.strip().lower(), _DEFAULT_SLOT_WEIGHT) for s in slots]
    total_weight = sum(weights) or float(len(slots))
    out = []
    for slot, weight in zip(slots, weights):
        share = weight / total_weight
        out.append(
            MacroSplit(
                slot=slot,
                calories=round(targets.target_calories * share),
                protein_g=round(targets.protein_g * share),
                carbs_g=round(targets.carbs_g * share),
                fat_g=round(targets.fat_g * share),
            )
        )
    return out


def default_slots_for_count(meals_per_day: int) -> List[str]:
    """Deterministic slot naming when FitFo asks for a split by count only."""
    templates = {
        1: ["dinner"],
        2: ["lunch", "dinner"],
        3: ["breakfast", "lunch", "dinner"],
        4: ["breakfast", "lunch", "snack", "dinner"],
        5: ["breakfast", "snack", "lunch", "snack", "dinner"],
        6: ["breakfast", "snack", "lunch", "snack", "dinner", "snack"],
    }
    return templates.get(meals_per_day, ["meal"] * max(1, meals_per_day))


def split_across_meal_slots(targets_dict: dict, slots: List[str]) -> List[MacroSplit]:
    """Same weighting as `suggested_split` but taking a plain dict of targets
    (used on /plans where targets may come from FitFo, not our dataclass)."""
    if not slots:
        return []
    weights = [_SLOT_WEIGHTS.get(s.strip().lower(), _DEFAULT_SLOT_WEIGHT) for s in slots]
    total_weight = sum(weights) or float(len(slots))
    out = []
    for slot, weight in zip(slots, weights):
        share = weight / total_weight
        out.append(
            MacroSplit(
                slot=slot,
                calories=round(targets_dict["calories"] * share),
                protein_g=round(targets_dict["protein_g"] * share),
                carbs_g=round(targets_dict["carbs_g"] * share),
                fat_g=round(targets_dict["fat_g"] * share),
            )
        )
    return out


def targets_to_dict(targets: NutritionTargets) -> dict:
    return {
        "calories": targets.target_calories,
        "protein_g": targets.protein_g,
        "carbs_g": targets.carbs_g,
        "fat_g": targets.fat_g,
        "water_oz": targets.water_oz,
        "bmr": targets.bmr,
        "maintenance_calories": targets.maintenance_calories,
        "activity_multiplier": targets.activity_multiplier,
        "goals_policy_version": GOALS_POLICY_VERSION,
    }


class GoalsPolicyMismatch(Exception):
    """Raised when a client supplies `targets` whose goals_policy_version
    doesn't match ours. Contract: refuse silent drift, never guess."""


def resolve_client_targets(client) -> dict:
    """Resolve the daily targets to use for a /plans client: FitFo-supplied
    `targets` (if the policy version matches) or computed from `body`.

    Raises GoalsPolicyMismatch if targets are supplied with a mismatched or
    missing goals_policy_version — per the plan, we never silently drift.
    """
    if client.targets is not None:
        if client.targets.goals_policy_version != GOALS_POLICY_VERSION:
            raise GoalsPolicyMismatch(
                f"client {client.client_id}: supplied goals_policy_version="
                f"'{client.targets.goals_policy_version}' does not match "
                f"service GOALS_POLICY_VERSION='{GOALS_POLICY_VERSION}'"
            )
        return {
            "calories": client.targets.calories,
            "protein_g": client.targets.protein_g,
            "carbs_g": client.targets.carbs_g,
            "fat_g": client.targets.fat_g,
            "water_oz": client.targets.water_oz or 0.0,
            "goals_policy_version": GOALS_POLICY_VERSION,
            "source": "fitfo_supplied",
        }

    if client.body is None:
        raise GoalsPolicyMismatch(f"client {client.client_id}: neither targets nor body supplied")

    computed = estimate_nutrition_targets(client.body)
    out = targets_to_dict(computed)
    out["source"] = "computed"
    return out
