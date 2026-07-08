"""Internal data containers used by parser.py/calculator.py.

Plain dataclasses (not pydantic) — this is internal plumbing between the two
modules, converted to app.layer1_client's public RecipeAnalysis/ParsedIngredient
at the boundary.
"""

from dataclasses import dataclass, field
from typing import Dict, List, Optional


@dataclass
class ParsedIngredient:
    original_text: str
    quantity: float
    unit: str
    ingredient_name: str
    ingredient_id: Optional[int]
    mass_g: float
    confidence: float
    warnings: List[str] = field(default_factory=list)


@dataclass
class NutrientTotals:
    calories: Optional[float] = None
    protein_g: Optional[float] = None
    carbohydrates_g: Optional[float] = None
    fat_g: Optional[float] = None
    fiber_g: Optional[float] = None
    sugar_g: Optional[float] = None
    other_nutrients: Dict[str, float] = field(default_factory=dict)
