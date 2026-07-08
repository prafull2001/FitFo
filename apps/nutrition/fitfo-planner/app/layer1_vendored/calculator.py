"""Nutrient totals from parsed ingredients.

Ported from `nutrition_engine/layers/layer1/layer1_app/services/calculator.py`,
trimmed: no cooking-method retention factors (fitfo-planner never passes a
cooking_method today — see app/layer1_client.py) and no audit trail (not
consumed downstream).
"""

import logging
from collections import defaultdict
from typing import Dict, List

from sqlalchemy.orm import Session

from app.layer1_vendored.models import FoodNutrient, Nutrient, USDAFood
from app.layer1_vendored.schemas import NutrientTotals, ParsedIngredient

logger = logging.getLogger(__name__)

NUTRIENT_MAPPINGS = {
    "Energy": "calories",
    "Protein": "protein_g",
    "Carbohydrate, by difference": "carbohydrates_g",
    "Total lipid (fat)": "fat_g",
    "Fiber, total dietary": "fiber_g",
    "Sugars, total including NLEA": "sugar_g",
}


class NutrientCalculator:
    def __init__(self, db: Session):
        self.db = db
        self._nutrient_cache: Dict[int, Nutrient] = {}

    def calculate_recipe(self, parsed_ingredients: List[ParsedIngredient]) -> NutrientTotals:
        totals: Dict[str, float] = defaultdict(float)

        for ingredient in parsed_ingredients:
            if not ingredient.ingredient_id:
                logger.debug("Ingredient '%s' not matched, skipping", ingredient.ingredient_name)
                continue
            profile = self._get_nutrient_profile(ingredient.ingredient_id)
            if not profile:
                logger.debug("No nutrient profile for ingredient %s", ingredient.ingredient_name)
                continue
            for nutrient_id, amount_per_100g in profile.items():
                nutrient = self._get_nutrient(nutrient_id)
                if not nutrient:
                    continue
                contribution = (ingredient.mass_g / 100.0) * amount_per_100g
                key = NUTRIENT_MAPPINGS.get(nutrient.name)
                if key:
                    totals[key] += contribution
                else:
                    totals[f"other_{nutrient.name}"] += contribution

        return self._build_nutrient_totals(totals)

    def _get_nutrient_profile(self, ingredient_id: int) -> Dict[int, float]:
        profile: Dict[int, float] = {}
        usda_foods = self.db.query(USDAFood).filter(USDAFood.ingredient_id == ingredient_id).all()
        if not usda_foods:
            return profile

        selected_food = None
        for food in usda_foods:
            if food.cooking_state and "raw" in food.cooking_state.lower():
                selected_food = food
                break
        if not selected_food:
            selected_food = usda_foods[0]

        food_nutrients = self.db.query(FoodNutrient).filter(FoodNutrient.fdc_id == selected_food.fdc_id).all()
        for fn in food_nutrients:
            profile[fn.nutrient_id] = fn.amount_per_100g
        return profile

    def _get_nutrient(self, nutrient_id: int) -> Nutrient:
        if nutrient_id not in self._nutrient_cache:
            nutrient = self.db.query(Nutrient).filter(Nutrient.id == nutrient_id).first()
            if nutrient:
                self._nutrient_cache[nutrient_id] = nutrient
        return self._nutrient_cache.get(nutrient_id)

    def _build_nutrient_totals(self, totals: Dict[str, float]) -> NutrientTotals:
        known = {}
        other = {}
        for key, value in totals.items():
            if key.startswith("other_"):
                other[key[6:]] = value
            else:
                known[key] = value

        protein = known.get("protein_g", 0) or 0
        carbs = known.get("carbohydrates_g", 0) or 0
        fat = known.get("fat_g", 0) or 0
        macros_calories = (protein * 4) + (carbs * 4) + (fat * 9)
        calories_from_db = known.get("calories", 0) or 0

        if macros_calories > 0 and calories_from_db < (macros_calories * 0.5):
            logger.info(
                "Using macro-calculated calories (%.1f) instead of incomplete DB calories (%.1f)",
                macros_calories, calories_from_db,
            )
            known["calories"] = macros_calories

        return NutrientTotals(
            calories=known.get("calories"),
            protein_g=known.get("protein_g"),
            carbohydrates_g=known.get("carbohydrates_g"),
            fat_g=known.get("fat_g"),
            fiber_g=known.get("fiber_g"),
            sugar_g=known.get("sugar_g"),
            other_nutrients=other,
        )
