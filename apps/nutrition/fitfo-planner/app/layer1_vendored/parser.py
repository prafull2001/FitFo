"""NLP-lite ingredient text parser (DB-backed matching only).

Ported from `nutrition_engine/layers/layer1/layer1_app/services/parser.py`,
trimmed to the DB-session code path only (the original also supports an
in-memory lookup-table mode that fitfo-planner never uses).
"""

import logging
import re
from fractions import Fraction
from typing import Any, Dict, Optional, Tuple

from sqlalchemy.orm import Session

from app.layer1_vendored.models import Ingredient, IngredientSynonym, UnitConversion
from app.layer1_vendored.schemas import ParsedIngredient

logger = logging.getLogger(__name__)

try:
    from rapidfuzz.distance import Levenshtein as _rf_levenshtein

    def _levenshtein_distance(a: str, b: str) -> int:
        return _rf_levenshtein.distance(a, b)
except ImportError:  # pragma: no cover - rapidfuzz is a pinned dependency
    def _levenshtein_distance(a: str, b: str) -> int:
        # Trivial fallback so a missing optional dep never hard-crashes matching.
        if a == b:
            return 0
        return max(len(a), len(b))


class IngredientParser:
    VOLUME_UNITS = {
        "cup": 237.0, "cups": 237.0, "c": 237.0,
        "tablespoon": 15.0, "tablespoons": 15.0, "tbsp": 15.0, "tbs": 15.0,
        "teaspoon": 5.0, "teaspoons": 5.0, "tsp": 5.0,
        "fluid ounce": 30.0, "fluid ounces": 30.0, "fl oz": 30.0, "fl. oz": 30.0,
        "pint": 473.0, "pints": 473.0, "quart": 946.0, "quarts": 946.0,
        "gallon": 3785.0, "gallons": 3785.0,
        "liter": 1000.0, "liters": 1000.0, "l": 1000.0,
        "milliliter": 1.0, "milliliters": 1.0, "ml": 1.0,
    }

    WEIGHT_UNITS = {
        "gram": 1.0, "grams": 1.0, "g": 1.0,
        "kilogram": 1000.0, "kilograms": 1000.0, "kg": 1000.0,
        "ounce": 28.35, "ounces": 28.35, "oz": 28.35,
        "pound": 453.59, "pounds": 453.59, "lb": 453.59, "lbs": 453.59,
        "milligram": 0.001, "milligrams": 0.001, "mg": 0.001,
    }

    COUNT_UNITS = {
        "piece": "piece", "pieces": "piece", "whole": "piece", "item": "piece", "items": "piece",
        "clove": "clove", "cloves": "clove",
        "slice": "slice", "slices": "slice",
        "large": "large", "medium": "medium", "small": "small",
    }

    WORD_TO_NUMBER = {
        "one": 1, "two": 2, "three": 3, "four": 4, "five": 5,
        "six": 6, "seven": 7, "eight": 8, "nine": 9, "ten": 10,
        "a": 1, "an": 1, "half": 0.5, "quarter": 0.25, "third": 0.333,
    }

    def __init__(self, db: Session):
        self.db = db
        self._ingredient_cache: Optional[Dict[str, Ingredient]] = None

    def parse(self, ingredient_text: str) -> ParsedIngredient:
        warnings = []

        quantity, text_after_quantity = self._extract_quantity(ingredient_text)
        if quantity is None:
            quantity = 1.0
            warnings.append("No quantity found, assuming 1")
            text_after_quantity = ingredient_text

        unit, ingredient_name = self._extract_unit(text_after_quantity)
        if not unit:
            unit = "piece"
            warnings.append("No unit found, assuming piece")

        ingredient_name = self._clean_ingredient_name(ingredient_name)
        matched_ingredient, confidence = self._match_ingredient(ingredient_name)

        if confidence < 0.7:
            warnings.append(f"Low confidence match ({confidence:.2f})")

        mass_g = self._convert_to_grams(quantity, unit, ingredient_name, matched_ingredient)
        if mass_g == 0:
            warnings.append("Could not determine mass, using 0g")

        return ParsedIngredient(
            original_text=ingredient_text,
            quantity=quantity,
            unit=unit,
            ingredient_name=matched_ingredient.name if matched_ingredient else ingredient_name,
            ingredient_id=matched_ingredient.id if matched_ingredient else None,
            mass_g=mass_g,
            confidence=confidence,
            warnings=warnings,
        )

    def _extract_quantity(self, text: str) -> Tuple[Optional[float], str]:
        text = text.strip()

        unit_pattern = r"(?:g|kg|mg|ml|l|oz|lb|lbs|tbsp|tsp|cup|cups)\b"
        match = re.match(rf"^(\d+\.?\d*)({unit_pattern})(.*)$", text, re.IGNORECASE)
        if match:
            quantity = float(match.group(1))
            unit = match.group(2)
            remainder = match.group(3).strip()
            return quantity, f"{unit} {remainder}" if remainder else unit

        match = re.match(r"^(\d+\.?\d*)\s+(.+)$", text)
        if match:
            return float(match.group(1)), match.group(2)

        match = re.match(r"^(\d+)/(\d+)\s+(.+)$", text)
        if match:
            fraction = Fraction(int(match.group(1)), int(match.group(2)))
            return float(fraction), match.group(3)

        match = re.match(r"^(\d+)\s+(\d+)/(\d+)\s+(.+)$", text)
        if match:
            whole = int(match.group(1))
            fraction = Fraction(int(match.group(2)), int(match.group(3)))
            return float(whole + fraction), match.group(4)

        for word, num in self.WORD_TO_NUMBER.items():
            pattern = rf"^{word}\s+(.+)$"
            match = re.match(pattern, text, re.IGNORECASE)
            if match:
                return num, match.group(1)

        if text.lower().startswith(("a pinch", "pinch")):
            return 0.5, re.sub(r"^(a\s+)?pinch\s+of\s+", "", text, flags=re.IGNORECASE)

        return None, text

    def _extract_unit(self, text: str) -> Tuple[Optional[str], str]:
        text = text.strip().lower()

        for unit_name in self.WEIGHT_UNITS:
            pattern = rf"^{re.escape(unit_name)}\b\s*(.+)$"
            match = re.match(pattern, text, re.IGNORECASE)
            if match:
                return unit_name, match.group(1)

        for unit_name in self.VOLUME_UNITS:
            pattern = rf"^{re.escape(unit_name)}\b\s*(.+)$"
            match = re.match(pattern, text, re.IGNORECASE)
            if match:
                return unit_name, match.group(1)

        for unit_name, canonical in self.COUNT_UNITS.items():
            pattern = rf"^{re.escape(unit_name)}\b\s*(.+)$"
            match = re.match(pattern, text, re.IGNORECASE)
            if match:
                return canonical, match.group(1)

        return None, text

    def _clean_ingredient_name(self, name: str) -> str:
        name = name.strip()
        descriptors = [
            r"\bfresh\b", r"\bdried\b", r"\bfrozen\b", r"\bcanned\b",
            r"\braw\b", r"\bcooked\b", r"\bchopped\b", r"\bdiced\b",
            r"\bsliced\b", r"\bminced\b", r"\bground\b", r"\bshredded\b",
            r"\bpeeled\b", r"\bseeded\b", r"\bwashed\b", r"\btrimmed\b",
        ]
        for descriptor in descriptors:
            name = re.sub(descriptor, "", name, flags=re.IGNORECASE)
        name = re.sub(r"\([^)]*\)", "", name)
        name = re.sub(r"\s+", " ", name).strip()
        return name

    def _match_ingredient(self, ingredient_name: str) -> Tuple[Optional[Ingredient], float]:
        if not ingredient_name:
            return None, 0.0

        ingredient_name_lower = ingredient_name.lower()

        if self._ingredient_cache is None:
            self._build_ingredient_cache()
        if ingredient_name_lower in self._ingredient_cache:
            return self._ingredient_cache[ingredient_name_lower], 1.0

        synonyms = self.db.query(IngredientSynonym).filter(
            IngredientSynonym.synonym == ingredient_name_lower
        ).all()
        if synonyms:
            best_synonym = max(synonyms, key=lambda s: s.confidence)
            return best_synonym.ingredient, best_synonym.confidence

        ingredients = self.db.query(Ingredient).all()
        best_match = None
        best_score = 0.0
        for ingredient in ingredients:
            dist = _levenshtein_distance(ingredient_name_lower, ingredient.name.lower())
            max_len = max(len(ingredient_name_lower), len(ingredient.name))
            similarity = 1.0 - (dist / max_len) if max_len > 0 else 0.0
            if similarity > best_score:
                best_score = similarity
                best_match = ingredient
            for synonym in ingredient.synonyms:
                s_lower = synonym.synonym.lower()
                dist = _levenshtein_distance(ingredient_name_lower, s_lower)
                max_len = max(len(ingredient_name_lower), len(s_lower))
                similarity = (1.0 - (dist / max_len) if max_len > 0 else 0.0) * synonym.confidence
                if similarity > best_score:
                    best_score = similarity
                    best_match = ingredient
        return best_match, best_score

    def _build_ingredient_cache(self) -> None:
        self._ingredient_cache = {}
        for ingredient in self.db.query(Ingredient).all():
            self._ingredient_cache[ingredient.name.lower()] = ingredient

    def _convert_to_grams(
        self, quantity: float, unit: str, ingredient_name: str, matched_ingredient: Optional[Ingredient]
    ) -> float:
        if unit in self.WEIGHT_UNITS:
            return quantity * self.WEIGHT_UNITS[unit]

        def get_conversion(ing_id: int, u: str) -> Optional[float]:
            c = self.db.query(UnitConversion).filter(
                UnitConversion.ingredient_id == ing_id, UnitConversion.unit == u
            ).first()
            return c.grams if c else None

        if unit in self.VOLUME_UNITS:
            ml = quantity * self.VOLUME_UNITS[unit]
            if matched_ingredient and matched_ingredient.id:
                conv = get_conversion(matched_ingredient.id, unit)
                if conv is not None:
                    return quantity * conv
            if matched_ingredient and matched_ingredient.density_g_per_ml:
                return ml * matched_ingredient.density_g_per_ml
            logger.warning("No density for %s, using default 1.0 g/ml", ingredient_name)
            return ml * 1.0

        if unit in ("piece", "clove", "slice", "large", "medium", "small"):
            if matched_ingredient and matched_ingredient.id:
                conv = get_conversion(matched_ingredient.id, unit)
                if conv is not None:
                    return quantity * conv
            default_g = self._default_grams_for_piece(ingredient_name, unit, matched_ingredient)
            logger.warning(
                "No conversion for %s of %s; using type-based estimate %sg per unit", unit, ingredient_name, default_g
            )
            return quantity * default_g

        logger.error("Unknown unit: %s", unit)
        return 0.0

    def _default_grams_for_piece(
        self, ingredient_name: str, unit: str, matched_ingredient: Optional[Ingredient]
    ) -> float:
        name = (ingredient_name or "").lower()
        category = (matched_ingredient.category or "").lower() if matched_ingredient and matched_ingredient.category else ""

        if any(t in name or t in category for t in ("patty", "burger", "breast", "fillet", "cutlet", "steak", "chicken", "beef", "pork", "fish", "wing", "tender")):
            return 90.0
        if unit == "slice":
            if "cheese" in name:
                return 25.0
            return 35.0
        if any(t in name or t in category for t in ("bun", "roll", "bagel", "muffin", "bread", "tortilla", "wrap", "pita")):
            return 55.0
        if any(t in name or t in category for t in ("sauce", "dressing", "mayo", "ketchup", "mustard", "gravy", "salsa")):
            return 25.0
        if any(t in name or t in category for t in ("lettuce", "greens", "spinach", "arugula", "kale", "cabbage", "salad")):
            return 20.0
        if "cheese" in name or "cheese" in category:
            return 28.0
        if "egg" in name:
            return 50.0
        if unit == "clove" or "garlic" in name:
            return 5.0
        if "ginger" in name:
            return 10.0
        if any(t in name for t in ("pickle", "onion", "tomato", "pepper", "relish")):
            return 15.0
        return 50.0
