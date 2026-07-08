"""Local (in-process) ingredient resolution + macro scoring.

Same public interface this module always had (`Layer1Error`, `ParsedIngredient`,
`RecipeAnalysis`, `analyze_recipe`, `search_ingredients`) — callers in
app/allowlist.py and app/plan_worker.py are unaffected — but the
implementation runs locally against Layer1's ingredient DB
(LAYER1_DATABASE_URL) via app/layer1_vendored/, rather than calling an HTTP
endpoint on Culin's deployed nutrition-engine service (which doesn't
currently expose one — see app/layer1_vendored/__init__.py for why).
"""

import logging
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional

from app.config import LAYER1_DATABASE_URL
from app.layer1_vendored.calculator import NutrientCalculator
from app.layer1_vendored.db import get_session
from app.layer1_vendored.models import Ingredient, IngredientSynonym
from app.layer1_vendored.parser import IngredientParser

logger = logging.getLogger(__name__)


class Layer1Error(Exception):
    pass


@dataclass
class ParsedIngredient:
    original_text: str
    ingredient_name: str
    ingredient_id: Optional[int]
    mass_g: float
    confidence: float


@dataclass
class RecipeAnalysis:
    calories: Optional[float]
    protein_g: Optional[float]
    carbohydrates_g: Optional[float]
    fat_g: Optional[float]
    parsed_ingredients: List[ParsedIngredient] = field(default_factory=list)
    raw: Dict[str, Any] = field(default_factory=dict)

    @property
    def resolve_coverage(self) -> float:
        """Fraction of ingredients that resolved to a real ingredient_id."""
        if not self.parsed_ingredients:
            return 0.0
        resolved = sum(1 for p in self.parsed_ingredients if p.ingredient_id is not None)
        return resolved / len(self.parsed_ingredients)

    @property
    def unresolved(self) -> List[ParsedIngredient]:
        return [p for p in self.parsed_ingredients if p.ingredient_id is None]


def analyze_recipe(
    ingredients: List[str],
    *,
    cooking_method: Optional[str] = None,
    servings: int = 1,
    **_ignored: Any,
) -> RecipeAnalysis:
    """Parse + resolve + score a list of ingredient strings against Layer1's DB.

    `cooking_method`/`servings` kept in the signature for interface parity;
    cooking-method retention factors weren't ported (unused by any caller
    today — see app/layer1_vendored/calculator.py).
    """
    if not LAYER1_DATABASE_URL:
        raise Layer1Error("LAYER1_DATABASE_URL is not configured")
    if not ingredients:
        raise Layer1Error("No ingredients to analyze")

    try:
        with get_session() as db:
            parser = IngredientParser(db)
            calculator = NutrientCalculator(db)
            parsed = [parser.parse(ing) for ing in ingredients]
            totals = calculator.calculate_recipe(parsed)
    except Layer1Error:
        raise
    except Exception as exc:
        raise Layer1Error(f"Local Layer1 analysis failed: {exc}") from exc

    parsed_out = [
        ParsedIngredient(
            original_text=p.original_text,
            ingredient_name=p.ingredient_name,
            ingredient_id=p.ingredient_id,
            mass_g=p.mass_g,
            confidence=p.confidence,
        )
        for p in parsed
    ]
    return RecipeAnalysis(
        calories=totals.calories,
        protein_g=totals.protein_g,
        carbohydrates_g=totals.carbohydrates_g,
        fat_g=totals.fat_g,
        parsed_ingredients=parsed_out,
        raw={},
    )


def search_ingredients(query: str, *, limit: int = 10, **_ignored: Any) -> List[str]:
    """Return canonical ingredient names matching `query` (used to build the allowlist)."""
    if not LAYER1_DATABASE_URL:
        raise Layer1Error("LAYER1_DATABASE_URL is not configured")

    try:
        with get_session() as db:
            term = f"%{query.lower()}%"
            name_matches = db.query(Ingredient).filter(Ingredient.name.ilike(term)).limit(limit).all()
            synonym_matches = (
                db.query(Ingredient)
                .join(IngredientSynonym)
                .filter(IngredientSynonym.synonym.ilike(term))
                .limit(limit)
                .all()
            )
            seen = {ing.id: ing for ing in name_matches + synonym_matches}
            return [ing.name for ing in list(seen.values())[:limit]]
    except Exception as exc:
        raise Layer1Error(f"Local Layer1 ingredient search failed: {exc}") from exc
