"""In-process weekly meal-plan generation (the Culin port).

Previously recipes came from two external services: FitFo → fitfo-planner →
culin-backend's ``POST /api/internal/meal-plan`` (one constrained LLM call
returning strict recipe JSON). This module brings that generation step into
the FitFo API itself so meal plans work with zero external nutrition
services deployed. It ports, from culin-backend:

- the meal-plan prompt + strict-JSON extraction + retry-once
  (``src/app/api/internal/meal-plan/route.ts``), and
- the recipe structure validation it gated responses on
  (``validateRecipeStructure`` in ``recipeValidation.ts``),

and, from fitfo-planner: the slot macro weighting (``goals.py``) and the
"never return an empty meal" fallback library (``fallback.py``).

When fitfo-planner IS configured, callers keep using it (Layer1 re-scoring
is strictly better); this is the default/fallback engine. Cost model: one
LLM call per unique day-menu variant (up to seven per week), not per meal.
"""

from __future__ import annotations

import hashlib
import json
import logging
import os
import re
from copy import deepcopy
from typing import Any, Dict, List, Mapping, Optional, Sequence

import httpx

from app.services import nutrition_macros

_LOG = logging.getLogger(__name__)

OPENAI_CHAT_URL = "https://api.openai.com/v1/chat/completions"
DEFAULT_MODEL = "gpt-4.1-mini"
MAX_SLOTS_PER_REQUEST = 12

_WEEK_DAYS = ("mon", "tue", "wed", "thu", "fri", "sat", "sun")

# Slot share of the day's macros (fitfo-planner goals.py).
_SLOT_WEIGHTS: Dict[str, float] = {
    "breakfast": 0.9,
    "lunch": 1.1,
    "dinner": 1.1,
    "snack": 0.6,
    "pre_workout": 0.7,
    "post_workout": 0.9,
}
_DEFAULT_SLOT_WEIGHT = 1.0

# Rich offline recipes keep meal plans useful when an LLM is unavailable. Each
# slot has a full week of options so fallback mode does not repeat one menu.
_FALLBACK_LIBRARY: Dict[str, List[Dict[str, Any]]] = {
    "breakfast": [
        {
            "name": "Banana Oat Protein Pancakes",
            "ingredients": [
                {"item": "rolled oats", "amount": 80, "unit": "g"},
                {"item": "egg whites", "amount": 180, "unit": "g"},
                {"item": "banana", "amount": 1, "unit": "count"},
                {"item": "cinnamon", "amount": 0.5, "unit": "tsp"},
            ],
            "instructions": [
                "Blend the oats, egg whites, banana, and cinnamon until smooth.",
                "Cook small pancakes in a lightly oiled skillet over medium heat for 2–3 minutes per side.",
                "Stack the pancakes and serve warm.",
            ],
        },
        {
            "name": "Greek Yogurt Berry Crunch",
            "ingredients": [
                {"item": "plain Greek yogurt", "amount": 300, "unit": "g"},
                {"item": "mixed berries", "amount": 1, "unit": "cup"},
                {"item": "rolled oats", "amount": 50, "unit": "g"},
                {"item": "almonds", "amount": 20, "unit": "g"},
            ],
            "instructions": [
                "Spoon the Greek yogurt into a bowl.",
                "Top with berries, oats, and roughly chopped almonds.",
                "Stir just before eating to keep the topping crisp.",
            ],
        },
        {
            "name": "Turkey Egg Breakfast Wrap",
            "ingredients": [
                {"item": "whole eggs", "amount": 2, "unit": "count"},
                {"item": "egg whites", "amount": 120, "unit": "g"},
                {"item": "sliced turkey breast", "amount": 90, "unit": "g"},
                {"item": "whole wheat tortilla", "amount": 1, "unit": "count"},
                {"item": "baby spinach", "amount": 1, "unit": "cup"},
            ],
            "instructions": [
                "Scramble the eggs and egg whites in a skillet over medium heat for 3–4 minutes.",
                "Add the turkey and spinach and cook until the spinach wilts.",
                "Spoon into the warmed tortilla, roll tightly, and slice in half.",
            ],
        },
        {
            "name": "Apple Cinnamon Overnight Oats",
            "ingredients": [
                {"item": "rolled oats", "amount": 80, "unit": "g"},
                {"item": "low-fat milk", "amount": 1, "unit": "cup"},
                {"item": "plain Greek yogurt", "amount": 150, "unit": "g"},
                {"item": "apple", "amount": 1, "unit": "count"},
                {"item": "chia seeds", "amount": 1, "unit": "tbsp"},
            ],
            "instructions": [
                "Combine the oats, milk, yogurt, and chia seeds in a covered jar.",
                "Fold in the diced apple and cinnamon, then refrigerate for at least 6 hours.",
                "Stir well and add a splash of milk before serving if needed.",
            ],
        },
        {
            "name": "Sweet Potato Egg Hash",
            "ingredients": [
                {"item": "sweet potato", "amount": 250, "unit": "g"},
                {"item": "whole eggs", "amount": 3, "unit": "count"},
                {"item": "egg whites", "amount": 100, "unit": "g"},
                {"item": "baby spinach", "amount": 1, "unit": "cup"},
            ],
            "instructions": [
                "Dice the sweet potato and saute it in a covered skillet over medium heat for 10–12 minutes.",
                "Add spinach, then pour in the beaten eggs and egg whites.",
                "Cook for 3–4 minutes, folding until the eggs are set, then season and serve.",
            ],
        },
        {
            "name": "Peanut Butter Protein Oats",
            "ingredients": [
                {"item": "rolled oats", "amount": 80, "unit": "g"},
                {"item": "low-fat milk", "amount": 1, "unit": "cup"},
                {"item": "protein powder", "amount": 1, "unit": "scoop"},
                {"item": "peanut butter", "amount": 1, "unit": "tbsp"},
                {"item": "banana", "amount": 1, "unit": "count"},
            ],
            "instructions": [
                "Simmer the oats and milk over medium-low heat for 5–7 minutes.",
                "Remove from the heat and stir in the protein powder and peanut butter.",
                "Top with sliced banana and serve warm.",
            ],
        },
        {
            "name": "Cottage Cheese Berry Toast",
            "ingredients": [
                {"item": "whole grain bread", "amount": 3, "unit": "slices"},
                {"item": "low-fat cottage cheese", "amount": 1, "unit": "cup"},
                {"item": "mixed berries", "amount": 1, "unit": "cup"},
                {"item": "honey", "amount": 1, "unit": "tsp"},
            ],
            "instructions": [
                "Toast the bread until crisp and golden.",
                "Spread cottage cheese evenly over each slice.",
                "Top with berries, drizzle with honey, and serve immediately.",
            ],
        },
    ],
    "lunch": [
        {
            "name": "Lemon Herb Chicken Rice Bowl",
            "ingredients": [
                {"item": "chicken breast", "amount": 180, "unit": "g"},
                {"item": "cooked brown rice", "amount": 1.5, "unit": "cups"},
                {"item": "broccoli", "amount": 1.5, "unit": "cups"},
                {"item": "olive oil", "amount": 1, "unit": "tbsp"},
                {"item": "lemon", "amount": 0.5, "unit": "count"},
            ],
            "instructions": [
                "Season the chicken with lemon, salt, pepper, and dried herbs.",
                "Grill or pan-sear over medium-high heat for 6–7 minutes per side, until cooked through.",
                "Serve over rice with steamed broccoli and the olive oil drizzled on top.",
            ],
        },
        {
            "name": "Turkey Taco Quinoa Bowl",
            "ingredients": [
                {"item": "lean ground turkey", "amount": 180, "unit": "g"},
                {"item": "cooked quinoa", "amount": 1.5, "unit": "cups"},
                {"item": "black beans", "amount": 0.5, "unit": "cup"},
                {"item": "salsa", "amount": 0.5, "unit": "cup"},
                {"item": "romaine lettuce", "amount": 1, "unit": "cup"},
            ],
            "instructions": [
                "Brown the turkey in a skillet over medium-high heat for 7–8 minutes with taco seasoning.",
                "Warm the quinoa and black beans, then layer them over chopped romaine.",
                "Add the turkey and finish with salsa.",
            ],
        },
        {
            "name": "Mediterranean Tuna Pita",
            "ingredients": [
                {"item": "canned tuna in water", "amount": 170, "unit": "g"},
                {"item": "whole wheat pita", "amount": 2, "unit": "count"},
                {"item": "plain Greek yogurt", "amount": 0.25, "unit": "cup"},
                {"item": "cucumber", "amount": 0.5, "unit": "cup"},
                {"item": "tomato", "amount": 0.5, "unit": "cup"},
            ],
            "instructions": [
                "Mix the drained tuna with Greek yogurt, salt, pepper, and lemon juice.",
                "Fold in the diced cucumber and tomato.",
                "Warm the pitas, fill with the tuna mixture, and serve.",
            ],
        },
        {
            "name": "Ginger Beef Noodle Bowl",
            "ingredients": [
                {"item": "lean beef strips", "amount": 180, "unit": "g"},
                {"item": "rice noodles", "amount": 100, "unit": "g"},
                {"item": "mixed stir-fry vegetables", "amount": 2, "unit": "cups"},
                {"item": "low-sodium soy sauce", "amount": 1, "unit": "tbsp"},
                {"item": "fresh ginger", "amount": 1, "unit": "tsp"},
            ],
            "instructions": [
                "Cook the rice noodles according to the package directions and drain.",
                "Sear the beef with ginger over high heat for 3–4 minutes, then add the vegetables.",
                "Toss with noodles and soy sauce for 1 minute before serving.",
            ],
        },
        {
            "name": "Pesto Chicken Pasta Salad",
            "ingredients": [
                {"item": "chicken breast", "amount": 180, "unit": "g"},
                {"item": "whole wheat pasta", "amount": 110, "unit": "g"},
                {"item": "cherry tomatoes", "amount": 1, "unit": "cup"},
                {"item": "baby spinach", "amount": 1, "unit": "cup"},
                {"item": "basil pesto", "amount": 1, "unit": "tbsp"},
            ],
            "instructions": [
                "Boil the pasta until al dente, drain, and cool slightly.",
                "Grill the seasoned chicken for 6–7 minutes per side and slice it.",
                "Toss the pasta with pesto, tomatoes, spinach, and sliced chicken.",
            ],
        },
        {
            "name": "Smoky Chicken Burrito Bowl",
            "ingredients": [
                {"item": "chicken breast", "amount": 180, "unit": "g"},
                {"item": "cooked jasmine rice", "amount": 1.5, "unit": "cups"},
                {"item": "black beans", "amount": 0.5, "unit": "cup"},
                {"item": "corn", "amount": 0.5, "unit": "cup"},
                {"item": "salsa", "amount": 0.5, "unit": "cup"},
            ],
            "instructions": [
                "Coat the chicken with smoked paprika, cumin, salt, and pepper.",
                "Pan-sear over medium-high heat for 6–7 minutes per side, then rest and slice.",
                "Build the bowl with rice, beans, corn, chicken, and salsa.",
            ],
        },
        {
            "name": "Salmon Sweet Potato Power Bowl",
            "ingredients": [
                {"item": "salmon fillet", "amount": 170, "unit": "g"},
                {"item": "sweet potato", "amount": 300, "unit": "g"},
                {"item": "green beans", "amount": 1.5, "unit": "cups"},
                {"item": "olive oil", "amount": 1, "unit": "tbsp"},
            ],
            "instructions": [
                "Roast the cubed sweet potato at 425°F for 25 minutes, turning once.",
                "Season the salmon and bake beside the potato for the final 12–14 minutes.",
                "Serve with steamed green beans and drizzle with olive oil.",
            ],
        },
    ],
    "dinner": [
        {
            "name": "Garlic Salmon with Sweet Potato",
            "ingredients": [
                {"item": "salmon fillet", "amount": 190, "unit": "g"},
                {"item": "sweet potato", "amount": 300, "unit": "g"},
                {"item": "asparagus", "amount": 2, "unit": "cups"},
                {"item": "olive oil", "amount": 1, "unit": "tbsp"},
            ],
            "instructions": [
                "Roast the cubed sweet potato with half the oil at 425°F for 20 minutes.",
                "Add the seasoned salmon and asparagus to the tray and roast for 12–14 minutes more.",
                "Finish with lemon juice and the remaining olive oil.",
            ],
        },
        {
            "name": "Turkey Quinoa Stir-Fry",
            "ingredients": [
                {"item": "lean ground turkey", "amount": 200, "unit": "g"},
                {"item": "cooked quinoa", "amount": 1.5, "unit": "cups"},
                {"item": "mixed stir-fry vegetables", "amount": 2, "unit": "cups"},
                {"item": "low-sodium soy sauce", "amount": 1, "unit": "tbsp"},
            ],
            "instructions": [
                "Brown the turkey in a large skillet over medium-high heat for 7–8 minutes.",
                "Add the vegetables and stir-fry for 4–5 minutes until crisp-tender.",
                "Fold in warm quinoa and soy sauce, toss for 1 minute, and serve.",
            ],
        },
        {
            "name": "Rosemary Chicken Potato Tray Bake",
            "ingredients": [
                {"item": "chicken breast", "amount": 200, "unit": "g"},
                {"item": "baby potatoes", "amount": 350, "unit": "g"},
                {"item": "zucchini", "amount": 2, "unit": "cups"},
                {"item": "olive oil", "amount": 1, "unit": "tbsp"},
            ],
            "instructions": [
                "Toss the halved potatoes with olive oil and rosemary and roast at 425°F for 15 minutes.",
                "Add the seasoned chicken and zucchini and roast for 20–25 minutes more.",
                "Rest the chicken for 5 minutes, slice, and serve with the vegetables.",
            ],
        },
        {
            "name": "Beef and Broccoli Rice Plate",
            "ingredients": [
                {"item": "lean beef strips", "amount": 200, "unit": "g"},
                {"item": "cooked jasmine rice", "amount": 1.5, "unit": "cups"},
                {"item": "broccoli", "amount": 2, "unit": "cups"},
                {"item": "low-sodium soy sauce", "amount": 1, "unit": "tbsp"},
                {"item": "sesame oil", "amount": 1, "unit": "tsp"},
            ],
            "instructions": [
                "Sear the beef in a hot skillet for 3–4 minutes, then transfer it to a plate.",
                "Stir-fry the broccoli with a splash of water for 4 minutes.",
                "Return the beef, add soy sauce and sesame oil, and serve over rice.",
            ],
        },
        {
            "name": "Chicken Fajita Rice Skillet",
            "ingredients": [
                {"item": "chicken breast", "amount": 200, "unit": "g"},
                {"item": "cooked brown rice", "amount": 1.5, "unit": "cups"},
                {"item": "bell peppers", "amount": 1.5, "unit": "cups"},
                {"item": "onion", "amount": 0.5, "unit": "cup"},
                {"item": "avocado", "amount": 0.5, "unit": "count"},
            ],
            "instructions": [
                "Slice and season the chicken, peppers, and onion with cumin and paprika.",
                "Sear the chicken over medium-high heat for 6–8 minutes, then saute the vegetables for 5 minutes.",
                "Serve over warm rice with sliced avocado.",
            ],
        },
        {
            "name": "Baked Cod with Herbed Couscous",
            "ingredients": [
                {"item": "cod fillet", "amount": 220, "unit": "g"},
                {"item": "cooked couscous", "amount": 1.5, "unit": "cups"},
                {"item": "green beans", "amount": 2, "unit": "cups"},
                {"item": "olive oil", "amount": 1, "unit": "tbsp"},
            ],
            "instructions": [
                "Season the cod with garlic, lemon, salt, and pepper and bake at 400°F for 12–15 minutes.",
                "Prepare the couscous and fold in chopped parsley and half the olive oil.",
                "Steam the green beans and serve everything with the remaining oil.",
            ],
        },
        {
            "name": "Turkey Meatballs with Tomato Pasta",
            "ingredients": [
                {"item": "lean ground turkey", "amount": 220, "unit": "g"},
                {"item": "whole wheat pasta", "amount": 110, "unit": "g"},
                {"item": "tomato sauce", "amount": 1, "unit": "cup"},
                {"item": "baby spinach", "amount": 2, "unit": "cups"},
            ],
            "instructions": [
                "Shape the seasoned turkey into small meatballs and bake at 425°F for 15–18 minutes.",
                "Boil the pasta until al dente and warm the tomato sauce in a skillet.",
                "Wilt the spinach into the sauce, add the meatballs, and serve over pasta.",
            ],
        },
    ],
    "snack": [
        {
            "name": "Yogurt Almond Berry Bowl",
            "ingredients": [
                {"item": "plain Greek yogurt", "amount": 250, "unit": "g"},
                {"item": "mixed berries", "amount": 1, "unit": "cup"},
                {"item": "almonds", "amount": 25, "unit": "g"},
            ],
            "instructions": [
                "Spoon the yogurt into a bowl.",
                "Top with berries and chopped almonds.",
                "Mix just before eating.",
            ],
        },
        {
            "name": "Apple Peanut Butter Protein Plate",
            "ingredients": [
                {"item": "apple", "amount": 1, "unit": "count"},
                {"item": "peanut butter", "amount": 2, "unit": "tbsp"},
                {"item": "protein shake", "amount": 1, "unit": "serving"},
            ],
            "instructions": [
                "Slice the apple into wedges.",
                "Portion the peanut butter for dipping.",
                "Serve with a freshly mixed protein shake.",
            ],
        },
        {
            "name": "Cottage Cheese Pineapple Bowl",
            "ingredients": [
                {"item": "low-fat cottage cheese", "amount": 1, "unit": "cup"},
                {"item": "pineapple", "amount": 1, "unit": "cup"},
                {"item": "pumpkin seeds", "amount": 20, "unit": "g"},
            ],
            "instructions": [
                "Add the cottage cheese to a bowl.",
                "Top with pineapple and pumpkin seeds.",
                "Stir together just before eating.",
            ],
        },
        {
            "name": "Turkey Hummus Roll-Ups",
            "ingredients": [
                {"item": "sliced turkey breast", "amount": 120, "unit": "g"},
                {"item": "hummus", "amount": 0.25, "unit": "cup"},
                {"item": "whole wheat tortilla", "amount": 1, "unit": "count"},
                {"item": "baby spinach", "amount": 1, "unit": "cup"},
            ],
            "instructions": [
                "Spread hummus across the tortilla.",
                "Layer with turkey and spinach, then roll tightly.",
                "Slice into bite-size rounds and serve.",
            ],
        },
        {
            "name": "Chocolate Banana Protein Smoothie",
            "ingredients": [
                {"item": "banana", "amount": 1, "unit": "count"},
                {"item": "chocolate protein powder", "amount": 1, "unit": "scoop"},
                {"item": "low-fat milk", "amount": 1, "unit": "cup"},
                {"item": "peanut butter", "amount": 1, "unit": "tbsp"},
            ],
            "instructions": [
                "Add all ingredients to a blender with a handful of ice.",
                "Blend on high for 45–60 seconds until smooth.",
                "Pour into a glass and serve immediately.",
            ],
        },
        {
            "name": "Egg and Avocado Toast",
            "ingredients": [
                {"item": "whole grain bread", "amount": 2, "unit": "slices"},
                {"item": "whole eggs", "amount": 2, "unit": "count"},
                {"item": "avocado", "amount": 0.5, "unit": "count"},
            ],
            "instructions": [
                "Toast the bread and mash the avocado over it.",
                "Cook the eggs to your preference in a skillet over medium heat.",
                "Place the eggs on the toast, season, and serve.",
            ],
        },
        {
            "name": "No-Bake Oat Energy Bowl",
            "ingredients": [
                {"item": "rolled oats", "amount": 60, "unit": "g"},
                {"item": "plain Greek yogurt", "amount": 200, "unit": "g"},
                {"item": "peanut butter", "amount": 1, "unit": "tbsp"},
                {"item": "banana", "amount": 0.5, "unit": "count"},
            ],
            "instructions": [
                "Stir the oats and Greek yogurt together in a bowl.",
                "Fold in peanut butter and sliced banana.",
                "Chill for 10 minutes or eat immediately.",
            ],
        },
    ],
}


class MealPlanGenerationError(RuntimeError):
    """Recipe generation failed after retries (and fallback was declined)."""


def _api_key() -> str:
    return (os.environ.get("OPENAI_API_KEY") or "").strip()


def _model() -> str:
    return (
        os.environ.get("MEAL_PLAN_MODEL")
        or os.environ.get("COACHING_NUTRITION_MODEL")
        or DEFAULT_MODEL
    ).strip()


def is_configured() -> bool:
    return bool(_api_key())


def split_across_slots(
    targets: Mapping[str, Any], slots: Sequence[str]
) -> List[Dict[str, float]]:
    """Divide daily macros across meal slots, weighted by typical meal size."""
    if not slots:
        return []
    weights = [_SLOT_WEIGHTS.get(s.strip().lower(), _DEFAULT_SLOT_WEIGHT) for s in slots]
    total_weight = sum(weights) or float(len(slots))
    out: List[Dict[str, float]] = []
    for slot, weight in zip(slots, weights):
        share = weight / total_weight
        out.append(
            {
                "slot": slot,
                "calories": round(float(targets.get("calories") or 0) * share),
                "protein_g": round(float(targets.get("protein_g") or 0) * share),
                "carbs_g": round(float(targets.get("carbs_g") or 0) * share),
                "fat_g": round(float(targets.get("fat_g") or 0) * share),
            }
        )
    return out


def _build_prompt(
    slot_specs: Sequence[Mapping[str, Any]],
    restrictions: Sequence[str],
    *,
    variety_hint: Optional[str] = None,
) -> List[Dict[str, str]]:
    """Culin's internal meal-plan prompt (no-allowlist branch)."""
    system_lines = [
        "You generate practical, tasty recipes for a fitness meal-planning API. "
        "Output ONLY valid JSON, no markdown, no commentary.",
        "Return exactly one recipe per requested slot, in the same order as the "
        "input, matching this shape:",
        '{"recipes":[{"slot":string,"name":string,"ingredients":[{"item":string,'
        '"amount":number,"unit":string}],"instructions":string[],"servings":number,'
        '"macros_estimate":{"calories":number,"protein_g":number,"carbs_g":number,'
        '"fat_g":number}}]}',
        'Use common, simple whole-food ingredient names (e.g. "chicken breast", '
        '"brown rice") rather than brand names or compound dish names.',
    ]
    cleaned_restrictions = [str(r).strip() for r in restrictions if str(r).strip()]
    if cleaned_restrictions:
        system_lines.append(
            "Strictly respect these dietary restrictions / health conditions for "
            f"every recipe: {', '.join(cleaned_restrictions)}."
        )
    system_lines.append(
        "Aim to approximately hit each slot's macro targets (within reason) by "
        "adjusting ingredient amounts."
    )
    system_lines.append(
        "Each recipe needs at least 3 instructions covering prep, cooking (with a "
        "method, time, and temperature where relevant), and finishing."
    )
    if variety_hint:
        system_lines.append(variety_hint)

    user = json.dumps(
        {
            "slots": [
                {
                    "slot": s["slot"],
                    "target_calories": s["calories"],
                    "target_protein_g": s["protein_g"],
                    "target_carbs_g": s["carbs_g"],
                    "target_fat_g": s["fat_g"],
                }
                for s in slot_specs
            ]
        }
    )
    return [
        {"role": "system", "content": "\n".join(system_lines)},
        {"role": "user", "content": user},
    ]


def _extract_recipes(content: str) -> List[Any]:
    try:
        parsed = json.loads(content)
    except json.JSONDecodeError:
        # Defensive fallback: some models wrap JSON in prose despite instructions.
        match = re.search(r"\{.*\}", content, re.DOTALL)
        if not match:
            raise MealPlanGenerationError("LLM response was not valid JSON")
        parsed = json.loads(match.group(0))
    recipes = parsed.get("recipes") if isinstance(parsed, dict) else None
    if not isinstance(recipes, list):
        raise MealPlanGenerationError('LLM response missing "recipes" array')
    return recipes


def validate_recipe_structure(recipe: Any) -> bool:
    """Port of culin's ``validateRecipeStructure`` (the parts its route enforced):
    name ≥3 chars, ≥1 well-formed ingredient, ≥1 instruction, servings 1–20."""
    if not isinstance(recipe, Mapping):
        return False
    name = recipe.get("name")
    if not isinstance(name, str) or len(name.strip()) < 3:
        return False
    ingredients = recipe.get("ingredients")
    if not isinstance(ingredients, list) or not ingredients:
        return False
    for ing in ingredients:
        if not isinstance(ing, Mapping):
            return False
        if not isinstance(ing.get("item"), str) or not ing["item"].strip():
            return False
        try:
            if float(ing.get("amount")) <= 0:
                return False
        except (TypeError, ValueError):
            return False
        if not isinstance(ing.get("unit"), str):
            return False
    instructions = recipe.get("instructions")
    if not isinstance(instructions, list) or not any(
        isinstance(step, str) and step.strip() for step in instructions
    ):
        return False
    try:
        servings = int(recipe.get("servings") or 1)
    except (TypeError, ValueError):
        return False
    return 1 <= servings <= 20


def _clean_macros(raw: Any, spec: Mapping[str, Any]) -> Dict[str, int]:
    """Prefer LLM macros; never keep an all-zero estimate when the slot has targets."""
    macros = raw if isinstance(raw, Mapping) else {}

    def try_int(key: str) -> Optional[int]:
        if key not in macros or macros.get(key) is None:
            return None
        try:
            return max(0, int(round(float(macros.get(key)))))
        except (TypeError, ValueError):
            return None

    raw_cal = try_int("calories")
    raw_p = try_int("protein_g")
    raw_c = try_int("carbs_g")
    raw_f = try_int("fat_g")
    provided = [v for v in (raw_cal, raw_p, raw_c, raw_f) if v is not None]

    # Empty / all-zero LLM macros → copy the slot target wholesale.
    if not provided or sum(provided) == 0:
        return {
            "calories": int(spec.get("calories") or 0),
            "protein_g": int(spec.get("protein_g") or 0),
            "carbs_g": int(spec.get("carbs_g") or 0),
            "fat_g": int(spec.get("fat_g") or 0),
        }

    protein = raw_p if raw_p is not None else int(spec.get("protein_g") or 0)
    carbs = raw_c if raw_c is not None else int(spec.get("carbs_g") or 0)
    fat = raw_f if raw_f is not None else int(spec.get("fat_g") or 0)
    from_macros = nutrition_macros.atwater_calories(protein, carbs, fat)

    if raw_cal is not None and raw_cal > 0 and not (from_macros > 0 and raw_cal < from_macros * 0.5):
        calories = raw_cal
    elif from_macros > 0:
        calories = from_macros
    else:
        calories = int(spec.get("calories") or 0)

    return {
        "calories": calories,
        "protein_g": protein,
        "carbs_g": carbs,
        "fat_g": fat,
    }


def _fallback_options(slot: str) -> List[Dict[str, Any]]:
    normalized = slot.strip().lower()
    if normalized == "pre_workout":
        return _FALLBACK_LIBRARY["snack"]
    if normalized == "post_workout":
        return _FALLBACK_LIBRARY["lunch"]
    return _FALLBACK_LIBRARY.get(normalized, _FALLBACK_LIBRARY["lunch"])


def fallback_recipe(
    slot: str,
    spec: Mapping[str, Any],
    *,
    variant: int = 0,
) -> Dict[str, Any]:
    options = _fallback_options(slot)
    template = options[variant % len(options)]
    return {
        "slot": slot,
        "name": template["name"],
        "ingredients": [dict(item) for item in template["ingredients"]],
        "instructions": list(template["instructions"]),
        "servings": 1,
        "macros_estimate": {
            "calories": spec.get("calories"),
            "protein_g": spec.get("protein_g"),
            "carbs_g": spec.get("carbs_g"),
            "fat_g": spec.get("fat_g"),
        },
        "source": "fallback_template",
    }


def generate_recipes(
    slot_specs: Sequence[Mapping[str, Any]],
    restrictions: Sequence[str],
    *,
    variety_hint: Optional[str] = None,
    fallback_variant: int = 0,
    timeout: float = 60.0,
) -> List[Dict[str, Any]]:
    """One constrained LLM call returning one validated recipe per slot.

    Mirrors culin's route: single call, retry once on failure, drop recipes
    that fail structure validation or belong to unrequested slots. Missing
    slots are filled with the deterministic fallback template.
    """
    if not slot_specs:
        return []
    if len(slot_specs) > MAX_SLOTS_PER_REQUEST:
        raise MealPlanGenerationError(f"too many slots ({len(slot_specs)} > {MAX_SLOTS_PER_REQUEST})")
    if not is_configured():
        return [
            fallback_recipe(s["slot"], s, variant=fallback_variant + index)
            for index, s in enumerate(slot_specs)
        ]

    payload = {
        "model": _model(),
        "temperature": 0.7,
        "response_format": {"type": "json_object"},
        "messages": _build_prompt(slot_specs, restrictions, variety_hint=variety_hint),
    }
    headers = {"Authorization": f"Bearer {_api_key()}", "Content-Type": "application/json"}

    raw_recipes: Optional[List[Any]] = None
    last_error: Optional[Exception] = None
    for attempt in range(2):
        try:
            with httpx.Client(timeout=timeout) as client:
                response = client.post(OPENAI_CHAT_URL, headers=headers, json=payload)
            if response.status_code >= 400:
                raise MealPlanGenerationError(f"OpenAI status {response.status_code}")
            content = (
                ((response.json().get("choices") or [{}])[0].get("message") or {}).get("content")
            )
            if not isinstance(content, str) or not content.strip():
                raise MealPlanGenerationError("LLM returned no content")
            raw_recipes = _extract_recipes(content)
            break
        except (httpx.HTTPError, ValueError, MealPlanGenerationError) as exc:
            last_error = exc
            _LOG.warning("meal-plan generation attempt %d failed: %s", attempt + 1, exc)
    if raw_recipes is None:
        _LOG.warning("meal-plan generation exhausted retries (%s); using fallback", last_error)
        return [
            fallback_recipe(s["slot"], s, variant=fallback_variant + index)
            for index, s in enumerate(slot_specs)
        ]

    candidates_by_slot: Dict[str, List[Mapping[str, Any]]] = {}
    for raw in raw_recipes:
        if not isinstance(raw, Mapping):
            continue
        slot = raw.get("slot")
        if not isinstance(slot, str) or slot not in {s["slot"] for s in slot_specs}:
            continue
        if not validate_recipe_structure(raw):
            continue
        candidates_by_slot.setdefault(slot, []).append(raw)

    # Consume candidates in requested order. This preserves repeated slots
    # (for example two snacks in a five-meal day) instead of collapsing them.
    recipes: List[Dict[str, Any]] = []
    for index, spec in enumerate(slot_specs):
        slot = str(spec["slot"])
        candidates = candidates_by_slot.get(slot) or []
        if not candidates:
            recipes.append(
                fallback_recipe(slot, spec, variant=fallback_variant + index)
            )
            continue
        raw = candidates.pop(0)
        recipes.append(
            {
                "slot": slot,
                "name": str(raw["name"]).strip()[:160],
                "ingredients": [
                    {
                        "item": str(i["item"]).strip(),
                        "amount": float(i["amount"]),
                        "unit": str(i.get("unit") or "portion").strip(),
                    }
                    for i in raw["ingredients"]
                ],
                "instructions": [
                    str(step).strip() for step in raw["instructions"] if str(step).strip()
                ],
                "servings": int(raw.get("servings") or 1),
                "macros_estimate": _clean_macros(raw.get("macros_estimate"), spec),
                "source": "fitfo_ai",
            }
        )
    return recipes


def build_week_plan(
    *,
    targets: Mapping[str, Any],
    slots: Sequence[str],
    restrictions: Sequence[str],
    week_start: str,
    client_id: str,
    day_variants: int = 7,
) -> Dict[str, Any]:
    """A full 7-day plan in the same ``days`` tree fitfo-planner returns.

    Generates ``day_variants`` unique day menus (one LLM call each) and
    rotates them across the week — the same cost-bounding idea as
    fitfo-planner's bucket memoization, without the job queue.
    """
    slot_specs = split_across_slots(targets, list(slots))
    variants: List[List[Dict[str, Any]]] = []
    variant_count = max(1, min(int(day_variants), 7))
    for i in range(variant_count):
        hint = None
        if variants:
            used = ", ".join(r["name"] for menu in variants for r in menu)
            hint = f"For variety, avoid repeating these dishes: {used}."
        try:
            variants.append(
                generate_recipes(
                    slot_specs,
                    restrictions,
                    variety_hint=hint,
                    fallback_variant=i,
                )
            )
        except MealPlanGenerationError as exc:
            _LOG.warning("day variant %d failed: %s", i + 1, exc)
    if not variants:
        variants = [[fallback_recipe(s["slot"], s) for s in slot_specs]]

    specs_by_slot = {s["slot"]: s for s in slot_specs}
    days = []
    for day_index, day in enumerate(_WEEK_DAYS):
        menu = variants[day_index % len(variants)]
        meals = []
        for slot_index, recipe in enumerate(menu):
            slot = recipe["slot"]
            spec = specs_by_slot.get(slot, {})
            macros = recipe.get("macros_estimate") or {}
            meals.append(
                {
                    "meal_id": f"{client_id}-{week_start}-{day}-{slot}-{slot_index}",
                    "slot": slot,
                    "recipe": {
                        "name": recipe["name"],
                        "ingredients": recipe["ingredients"],
                        "instructions": recipe["instructions"],
                        "servings": recipe["servings"],
                    },
                    "nutrition": {
                        "calories": macros.get("calories"),
                        "protein_g": macros.get("protein_g"),
                        "carbs_g": macros.get("carbs_g"),
                        "fat_g": macros.get("fat_g"),
                    },
                    "adherence": {
                        "target_calories": spec.get("calories"),
                        "actual_calories": macros.get("calories"),
                    },
                }
            )
        days.append({"week_start": week_start, "day": day, "meals": meals})
    return {
        "days": days,
        "source": "fitfo_ai" if is_configured() else "recipe_library",
    }


def generate_recipe_from_prompt(
    prompt: str,
    *,
    targets: Mapping[str, Any],
    restrictions: Sequence[str],
    slot: str = "dinner",
) -> Dict[str, Any]:
    """Generate one cookable recipe from a free-text description or ingredient list.

    Does not touch a persisted meal plan. Returns a Hub-shaped meal payload
    (meal_id, slot, recipe, nutrition) suitable for logging.
    """
    cleaned = " ".join(str(prompt or "").split()).strip()
    if len(cleaned) < 2:
        raise ValueError("prompt_required")
    cleaned = cleaned[:500]
    normalized_slot = str(slot or "dinner").strip().lower() or "dinner"
    specs = split_across_slots(targets, [normalized_slot])
    spec = specs[0] if specs else {
        "slot": normalized_slot,
        "calories": round(float(targets.get("calories") or 600) * 0.35),
        "protein_g": round(float(targets.get("protein_g") or 40) * 0.35),
        "carbs_g": round(float(targets.get("carbs_g") or 60) * 0.35),
        "fat_g": round(float(targets.get("fat_g") or 20) * 0.35),
    }
    hint = (
        "The user described a meal or listed ingredients they have. "
        "Create one practical recipe that uses those ingredients / matches "
        f"that description when possible. User request: {cleaned}"
    )
    prompt_digest = int(hashlib.sha1(cleaned.encode("utf-8")).hexdigest()[:8], 16)
    recipe = generate_recipes(
        [spec],
        restrictions,
        variety_hint=hint,
        fallback_variant=prompt_digest % 7,
    )[0]
    macros = recipe.get("macros_estimate") or {}
    return {
        "meal_id": f"prompt-{prompt_digest % 10_000_000:07d}",
        "slot": normalized_slot,
        "recipe": {
            "name": recipe["name"],
            "ingredients": recipe["ingredients"],
            "instructions": recipe["instructions"],
            "servings": recipe["servings"],
        },
        "nutrition": {
            "calories": macros.get("calories"),
            "protein_g": macros.get("protein_g"),
            "carbs_g": macros.get("carbs_g"),
            "fat_g": macros.get("fat_g"),
        },
    }


def reroll_week_meal(
    meal_plan: Mapping[str, Any],
    *,
    targets: Mapping[str, Any],
    slots: Sequence[str],
    restrictions: Sequence[str],
    day: str,
    meal_id: Optional[str] = None,
    slot: Optional[str] = None,
) -> tuple[Dict[str, Any], Dict[str, Any]]:
    """Replace one meal in an existing week while preserving the rest of it."""
    normalized_day = str(day or "").strip().lower()
    normalized_meal_id = str(meal_id or "").strip()
    normalized_slot = str(slot or "").strip().lower()
    if normalized_day not in _WEEK_DAYS:
        raise ValueError("invalid_meal_day")
    if not normalized_meal_id and not normalized_slot:
        raise ValueError("meal_id_or_slot_required")

    next_plan = deepcopy(dict(meal_plan))
    days = next_plan.get("days")
    if not isinstance(days, list):
        raise ValueError("meal_plan_missing")

    target_meal: Optional[Dict[str, Any]] = None
    for day_entry in days:
        if not isinstance(day_entry, dict) or day_entry.get("day") != normalized_day:
            continue
        for meal in day_entry.get("meals") or []:
            if not isinstance(meal, dict):
                continue
            matches_id = normalized_meal_id and str(meal.get("meal_id") or "") == normalized_meal_id
            matches_slot = not normalized_meal_id and str(meal.get("slot") or "").lower() == normalized_slot
            if matches_id or matches_slot:
                target_meal = meal
                break
        break
    if target_meal is None:
        raise ValueError("meal_not_found")

    target_slot = str(target_meal.get("slot") or normalized_slot).strip().lower()
    specs = split_across_slots(targets, list(slots))
    matching_specs = [s for s in specs if str(s.get("slot") or "").lower() == target_slot]
    nutrition = target_meal.get("nutrition") if isinstance(target_meal.get("nutrition"), Mapping) else {}
    spec = matching_specs[0] if matching_specs else {
        "slot": target_slot,
        "calories": nutrition.get("calories") or 0,
        "protein_g": nutrition.get("protein_g") or 0,
        "carbs_g": nutrition.get("carbs_g") or 0,
        "fat_g": nutrition.get("fat_g") or 0,
    }

    existing_names = [
        str(meal.get("recipe", {}).get("name") or "").strip()
        for day_entry in days
        if isinstance(day_entry, Mapping)
        for meal in (day_entry.get("meals") or [])
        if isinstance(meal, Mapping) and isinstance(meal.get("recipe"), Mapping)
    ]
    current_name = str((target_meal.get("recipe") or {}).get("name") or "").strip()
    fallback_options = _fallback_options(target_slot)
    fallback_index = next(
        (
            index + 1
            for index, option in enumerate(fallback_options)
            if option.get("name") == current_name
        ),
        len(existing_names),
    )
    avoid = ", ".join(name for name in existing_names if name)
    hint = (
        f"Create a distinctly different dish. Do not return any of these existing meals: {avoid}."
        if avoid
        else "Create a distinctly different dish from a basic staple plate."
    )
    recipe = generate_recipes(
        [spec],
        restrictions,
        variety_hint=hint,
        fallback_variant=fallback_index,
    )[0]
    macros = recipe.get("macros_estimate") or {}
    target_meal["recipe"] = {
        "name": recipe["name"],
        "ingredients": recipe["ingredients"],
        "instructions": recipe["instructions"],
        "servings": recipe["servings"],
    }
    target_meal["nutrition"] = {
        "calories": macros.get("calories"),
        "protein_g": macros.get("protein_g"),
        "carbs_g": macros.get("carbs_g"),
        "fat_g": macros.get("fat_g"),
    }
    target_meal["adherence"] = {
        "target_calories": spec.get("calories"),
        "actual_calories": macros.get("calories"),
    }
    return next_plan, deepcopy(target_meal)
