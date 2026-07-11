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
"never return an empty meal" fallback template (``fallback.py``).

When fitfo-planner IS configured, callers keep using it (Layer1 re-scoring
is strictly better); this is the default/fallback engine. Cost model: one
LLM call per unique day-menu variant (default 3 per week), not per meal.
"""

from __future__ import annotations

import json
import logging
import os
import re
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

# fitfo-planner fallback.py: boring staples so a client never gets an empty meal.
_TEMPLATE_STAPLES: Dict[str, List[Dict[str, Any]]] = {
    "breakfast": [
        {"item": "eggs", "amount": 3, "unit": "count"},
        {"item": "oats", "amount": 0.5, "unit": "cup"},
        {"item": "banana", "amount": 1, "unit": "count"},
    ],
    "lunch": [
        {"item": "chicken breast", "amount": 150, "unit": "g"},
        {"item": "brown rice", "amount": 1, "unit": "cup"},
        {"item": "broccoli", "amount": 1, "unit": "cup"},
    ],
    "dinner": [
        {"item": "salmon", "amount": 150, "unit": "g"},
        {"item": "sweet potato", "amount": 1, "unit": "count"},
        {"item": "spinach", "amount": 1, "unit": "cup"},
    ],
    "snack": [
        {"item": "greek yogurt", "amount": 1, "unit": "cup"},
        {"item": "almonds", "amount": 0.25, "unit": "cup"},
    ],
}
_DEFAULT_TEMPLATE = _TEMPLATE_STAPLES["lunch"]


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


def fallback_recipe(slot: str, spec: Mapping[str, Any]) -> Dict[str, Any]:
    staples = _TEMPLATE_STAPLES.get(slot.strip().lower(), _DEFAULT_TEMPLATE)
    return {
        "slot": slot,
        "name": f"Simple {slot.title()} Plate",
        "ingredients": [dict(item) for item in staples],
        "instructions": [
            "Combine the listed ingredients using your preferred simple cooking "
            "method (bake, grill, or saute).",
            "Season to taste and portion according to your targets.",
        ],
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
        return [fallback_recipe(s["slot"], s) for s in slot_specs]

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
        return [fallback_recipe(s["slot"], s) for s in slot_specs]

    specs_by_slot = {s["slot"]: s for s in slot_specs}
    recipes: List[Dict[str, Any]] = []
    seen_slots: set[str] = set()
    for raw in raw_recipes:
        if not isinstance(raw, Mapping):
            continue
        slot = raw.get("slot")
        if slot not in specs_by_slot or slot in seen_slots:
            continue
        if not validate_recipe_structure(raw):
            continue
        seen_slots.add(slot)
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
                "macros_estimate": _clean_macros(raw.get("macros_estimate"), specs_by_slot[slot]),
                "source": "fitfo_ai",
            }
        )

    for spec in slot_specs:
        if spec["slot"] not in seen_slots:
            recipes.append(fallback_recipe(spec["slot"], spec))
    return recipes


def build_week_plan(
    *,
    targets: Mapping[str, Any],
    slots: Sequence[str],
    restrictions: Sequence[str],
    week_start: str,
    client_id: str,
    day_variants: int = 3,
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
            variants.append(generate_recipes(slot_specs, restrictions, variety_hint=hint))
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
    return {"days": days, "source": "fitfo_ai"}
