"""Ingredient allowlist + post-generation repair.

Hard requirement (see plan): every ingredient in a delivered recipe must
resolve to a Layer1 `ingredient_id` + nutrient profile. We approach this two
ways, both backed by Layer1's ingredient database (never invented locally):

  1. Constrained generation — before calling Culin, build an allowlist of
     DB-resolvable ingredient names (filtered by the bucket's restrictions)
     and pass it to Culin as a bias/constraint.
  2. Post-generation repair — after Culin returns a recipe, run it through
     Layer1 `/analyze`; any ingredient that fails to resolve gets one
     substitution attempt against the allowlist before we give up on that
     recipe and regenerate (bounded by MAX_REGENERATE_ATTEMPTS_PER_BUCKET).
"""

import logging
from typing import Any, Dict, List, Sequence, Tuple

from app.config import RESOLVE_COVERAGE_THRESHOLD
from app.layer1_client import Layer1Error, RecipeAnalysis, analyze_recipe, search_ingredients

logger = logging.getLogger(__name__)

# Seed search terms per food category, used to pull a working allowlist out
# of Layer1's ingredient database. Kept small and generic on purpose — this
# biases generation, it does not need to be exhaustive.
_CATEGORY_SEED_TERMS: Dict[str, List[str]] = {
    "protein": ["chicken breast", "salmon", "ground beef", "eggs", "tofu", "greek yogurt", "shrimp", "turkey"],
    "carb": ["brown rice", "quinoa", "oats", "sweet potato", "whole wheat pasta", "potato"],
    "vegetable": ["broccoli", "spinach", "bell pepper", "zucchini", "carrot", "asparagus", "green beans"],
    "fruit": ["banana", "blueberries", "apple", "strawberries"],
    "fat": ["olive oil", "avocado", "almonds", "peanut butter"],
    "dairy": ["milk", "cheddar cheese", "cottage cheese", "butter"],
}

# Very coarse restriction -> excluded category mapping. This is a bias filter
# for the allowlist we hand to the LLM, not a substitute for Layer1/Culin
# actually respecting the restriction text in the prompt.
_RESTRICTION_EXCLUDES: Dict[str, List[str]] = {
    "vegan": ["protein_animal", "dairy"],
    "vegetarian": ["dairy_exclude_meat_only"],
    "dairy_free": ["dairy"],
    "lactose_intolerant": ["dairy"],
    "pescatarian": [],
}

_MEAT_TERMS = {"chicken breast", "ground beef", "turkey", "shrimp", "salmon"}


def build_allowlist(restrictions: Sequence[str], *, per_category_limit: int = 10) -> List[str]:
    """Query Layer1 for DB-resolvable ingredient names, filtered by restrictions."""
    normalized = {str(r).strip().lower() for r in restrictions}
    exclude_dairy = bool(normalized & {"vegan", "dairy_free", "lactose_intolerant"})
    exclude_meat = bool(normalized & {"vegan", "vegetarian"})
    exclude_fish = "pescatarian" not in normalized and bool(normalized & {"vegan", "vegetarian"})

    names: List[str] = []
    seen = set()
    for category, terms in _CATEGORY_SEED_TERMS.items():
        if category == "dairy" and exclude_dairy:
            continue
        for term in terms:
            if exclude_meat and term in _MEAT_TERMS and term != "salmon":
                continue
            if exclude_fish and term in {"salmon", "shrimp"}:
                continue
            try:
                results = search_ingredients(term, limit=per_category_limit)
            except Layer1Error as exc:
                logger.warning("Allowlist search failed for '%s': %s", term, exc)
                continue
            for name in results:
                key = name.strip().lower()
                if key and key not in seen:
                    seen.add(key)
                    names.append(name)
    return names


def ingredient_to_text(ingredient: Dict[str, Any]) -> str:
    amount = ingredient.get("amount", 1)
    unit = ingredient.get("unit", "")
    item = ingredient.get("item", "")
    return f"{amount} {unit} {item}".strip()


def recipe_ingredient_texts(ingredients: List[Dict[str, Any]]) -> List[str]:
    return [ingredient_to_text(ing) for ing in ingredients]


def score_recipe(ingredients: List[Dict[str, Any]], *, servings: int = 1) -> RecipeAnalysis:
    """Run a structured ingredient list through Layer1 /analyze."""
    texts = recipe_ingredient_texts(ingredients)
    return analyze_recipe(texts, servings=servings)


def repair_recipe(
    ingredients: List[Dict[str, Any]],
    analysis: RecipeAnalysis,
    allowlist: List[str],
) -> Tuple[List[Dict[str, Any]], int]:
    """Attempt one substitution pass for ingredients that failed to resolve.

    Layer1's parser preserves ingredient order 1:1 with the input list, so we
    zip structured ingredients with parsed results to know exactly which
    `item` needs replacing, while keeping the client's amount/unit untouched.
    Returns (repaired_ingredients, remaining_unresolved_count).
    """
    if len(analysis.parsed_ingredients) != len(ingredients):
        logger.warning(
            "Layer1 parsed_ingredients length (%d) != recipe ingredient count (%d); skipping repair",
            len(analysis.parsed_ingredients),
            len(ingredients),
        )
        return ingredients, len(analysis.unresolved)

    allowlist_lower = {name.lower(): name for name in allowlist}
    repaired = [dict(ing) for ing in ingredients]
    remaining_unresolved = 0

    for idx, parsed in enumerate(analysis.parsed_ingredients):
        if parsed.ingredient_id is not None:
            continue
        original_item = str(repaired[idx].get("item", "")).strip().lower()

        # 1. Exact/substring match against the allowlist we already biased generation with.
        substitute = None
        for name_lower, name in allowlist_lower.items():
            if original_item and (original_item in name_lower or name_lower in original_item):
                substitute = name
                break

        # 2. Fall back to a live Layer1 search for the failed term itself.
        if substitute is None:
            try:
                candidates = search_ingredients(repaired[idx].get("item", ""), limit=1)
                if candidates:
                    substitute = candidates[0]
            except Layer1Error as exc:
                logger.warning("Repair search failed for '%s': %s", original_item, exc)

        if substitute:
            repaired[idx]["item"] = substitute
        else:
            remaining_unresolved += 1

    return repaired, remaining_unresolved


def resolve_coverage_ok(analysis: RecipeAnalysis) -> bool:
    return analysis.resolve_coverage >= RESOLVE_COVERAGE_THRESHOLD
