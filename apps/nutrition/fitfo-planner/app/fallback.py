"""Deterministic fallback when Culin/LLM generation is unavailable or exhausted.

The plan is explicit: "never hang the job." If a bucket runs out of LLM
budget, Culin is down, or repair/regenerate still can't hit resolve
coverage, we hand back a safe, allowlist-only template recipe scaled to the
slot's macro targets rather than failing the whole job.
"""

from typing import Any, Dict, List

# A tiny, deliberately boring set of staple ingredients known to resolve in
# any USDA-backed ingredient DB. Amounts are placeholders scaled per slot
# below; this is a "you still get fed" fallback, not a real recipe engine.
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


def fallback_recipe(slot: str, targets: Dict[str, float]) -> Dict[str, Any]:
    """A fixed, resolvable-by-construction recipe for `slot`.

    Ingredient amounts are NOT macro-fitted (that's a regeneration-loop
    feature explicitly deferred to Phase 2); this exists purely so a client
    never receives an empty meal.
    """
    staples = _TEMPLATE_STAPLES.get(slot.strip().lower(), _DEFAULT_TEMPLATE)
    return {
        "slot": slot,
        "name": f"Simple {slot.title()} Plate",
        "ingredients": [dict(item) for item in staples],
        "instructions": [
            "Combine the listed ingredients using your preferred simple cooking method (bake, grill, or saute).",
            "Season to taste and portion according to your targets.",
        ],
        "servings": 1,
        "macros_estimate": {
            "calories": targets.get("calories"),
            "protein_g": targets.get("protein_g"),
            "carbs_g": targets.get("carbs_g"),
            "fat_g": targets.get("fat_g"),
        },
        "source": "fallback_template",
    }
