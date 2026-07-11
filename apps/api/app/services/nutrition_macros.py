"""Shared macro imputation — never ship empty/zero estimates when we can guess.

Rules:
- Legitimate per-macro zeros (chicken carbs=0) are fine.
- Missing or all-zero calories with known P/C/F → Atwater (4P+4C+9F).
- Named food with no usable macros → staple/keyword heuristic.
"""

from __future__ import annotations

import re
from typing import Any, Dict, List, Mapping, Optional, Tuple

from app.data.nutrition_staples import NUTRITION_STAPLES

# Per-serving (or typical portion) guesses for common single foods when AI/DB fail.
# Values are intentionally round gym-logging estimates, not lab precision.
_FOOD_HEURISTICS: List[Tuple[Tuple[str, ...], Dict[str, int]]] = [
    (("chicken breast", "grilled chicken", "chicken"), {"calories": 165, "protein": 31, "carbs": 0, "fat": 4}),
    (("ground beef", "beef"), {"calories": 250, "protein": 26, "carbs": 0, "fat": 17}),
    (("steak",), {"calories": 280, "protein": 28, "carbs": 0, "fat": 18}),
    (("salmon", "fish"), {"calories": 230, "protein": 25, "carbs": 0, "fat": 14}),
    (("tuna",), {"calories": 120, "protein": 26, "carbs": 0, "fat": 1}),
    (("turkey",), {"calories": 160, "protein": 30, "carbs": 0, "fat": 4}),
    (("egg white", "egg whites"), {"calories": 50, "protein": 11, "carbs": 1, "fat": 0}),
    (("eggs", "egg"), {"calories": 140, "protein": 12, "carbs": 1, "fat": 10}),
    (("white rice", "brown rice", "rice"), {"calories": 205, "protein": 4, "carbs": 45, "fat": 0}),
    (("oatmeal", "oats"), {"calories": 150, "protein": 5, "carbs": 27, "fat": 3}),
    (("pasta", "noodles"), {"calories": 220, "protein": 8, "carbs": 43, "fat": 1}),
    (("potato", "potatoes", "sweet potato"), {"calories": 160, "protein": 4, "carbs": 37, "fat": 0}),
    (("bread", "toast"), {"calories": 80, "protein": 3, "carbs": 14, "fat": 1}),
    (("greek yogurt", "yogurt"), {"calories": 130, "protein": 18, "carbs": 8, "fat": 2}),
    (("cottage cheese",), {"calories": 110, "protein": 14, "carbs": 4, "fat": 2}),
    (("protein shake", "whey", "protein powder"), {"calories": 120, "protein": 24, "carbs": 3, "fat": 1}),
    (("banana",), {"calories": 105, "protein": 1, "carbs": 27, "fat": 0}),
    (("apple",), {"calories": 95, "protein": 0, "carbs": 25, "fat": 0}),
    (("berries", "strawberry", "blueberry"), {"calories": 70, "protein": 1, "carbs": 17, "fat": 0}),
    (("avocado",), {"calories": 160, "protein": 2, "carbs": 9, "fat": 15}),
    (("peanut butter", "pb"), {"calories": 190, "protein": 8, "carbs": 7, "fat": 16}),
    (("almond", "almonds", "nuts"), {"calories": 170, "protein": 6, "carbs": 6, "fat": 15}),
    (("olive oil", "oil"), {"calories": 120, "protein": 0, "carbs": 0, "fat": 14}),
    (("cheese",), {"calories": 110, "protein": 7, "carbs": 1, "fat": 9}),
    (("milk",), {"calories": 150, "protein": 8, "carbs": 12, "fat": 8}),
    (("broccoli", "veggies", "vegetables", "salad"), {"calories": 55, "protein": 4, "carbs": 10, "fat": 0}),
    (("quinoa",), {"calories": 220, "protein": 8, "carbs": 39, "fat": 4}),
    (("burrito", "taco"), {"calories": 450, "protein": 22, "carbs": 48, "fat": 18}),
    (("pizza",), {"calories": 285, "protein": 12, "carbs": 33, "fat": 11}),
    (("burger", "hamburger"), {"calories": 540, "protein": 28, "carbs": 40, "fat": 28}),
    (("sushi",), {"calories": 300, "protein": 14, "carbs": 45, "fat": 7}),
    (("smoothie",), {"calories": 280, "protein": 20, "carbs": 35, "fat": 6}),
]

# Last-resort single-item meal when nothing matches (better than all zeros).
_GENERIC_MEAL = {"calories": 450, "protein": 30, "carbs": 40, "fat": 15}


def _as_nonneg_int(value: Any) -> Optional[int]:
    if value is None or value == "":
        return None
    try:
        return max(0, int(round(float(value))))
    except (TypeError, ValueError):
        return None


def atwater_calories(protein: int, carbs: int, fat: int) -> int:
    return max(0, int(round(protein * 4 + carbs * 4 + fat * 9)))


def macros_sum(macros: Mapping[str, Any]) -> int:
    return sum(int(macros.get(k) or 0) for k in ("calories", "protein", "carbs", "fat"))


def impute_macros(
    *,
    calories: Any = None,
    protein: Any = None,
    carbs: Any = None,
    fat: Any = None,
) -> Dict[str, int]:
    """Fill gaps with Atwater; keep legitimate single-macro zeros."""
    p = _as_nonneg_int(protein) or 0
    c = _as_nonneg_int(carbs) or 0
    f = _as_nonneg_int(fat) or 0
    cal = _as_nonneg_int(calories)
    from_macros = atwater_calories(p, c, f)

    if cal is None or cal == 0:
        if from_macros > 0:
            cal = from_macros
        else:
            cal = 0
    elif from_macros > 0 and cal < from_macros * 0.5:
        # Incomplete DB calorie vs solid macros (fitfo-planner pattern).
        cal = from_macros

    return {"calories": cal, "protein": p, "carbs": c, "fat": f}


def match_staple(name: str) -> Optional[Dict[str, int]]:
    """Fuzzy match a food/meal name against curated staples."""
    needle = re.sub(r"[^a-z0-9\s&]+", " ", (name or "").lower()).strip()
    if len(needle) < 3:
        return None
    best: Optional[Dict[str, int]] = None
    best_score = 0
    for staple in NUTRITION_STAPLES:
        hay = re.sub(r"[^a-z0-9\s&]+", " ", str(staple.get("name") or "").lower()).strip()
        if not hay:
            continue
        score = 0
        if needle == hay or needle in hay or hay in needle:
            score = 100 + min(len(hay), 40)
        else:
            tokens = [t for t in needle.split() if len(t) > 2]
            hits = sum(1 for t in tokens if t in hay)
            if hits and hits >= max(1, len(tokens) // 2):
                score = hits * 20 + (10 if hits == len(tokens) else 0)
        if score > best_score:
            best_score = score
            best = {
                "calories": int(staple["kcal_per_serving"]),
                "protein": int(staple["protein_g"]),
                "carbs": int(staple["carbs_g"]),
                "fat": int(staple["fat_g"]),
            }
    return best if best_score >= 20 else None


def match_food_heuristic(name: str) -> Optional[Dict[str, int]]:
    """Match a single food name to a typical-portion estimate."""
    needle = re.sub(r"[^a-z0-9\s]+", " ", (name or "").lower()).strip()
    if len(needle) < 2:
        return None
    for keywords, macros in _FOOD_HEURISTICS:
        for kw in keywords:
            if kw in needle:
                return dict(macros)
    return None


def estimate_item_macros(name: str, *, calories: Any = None, protein: Any = None, carbs: Any = None, fat: Any = None) -> Dict[str, int]:
    """Impute macros for one named food; always prefer a guess over all-zeros."""
    imputed = impute_macros(calories=calories, protein=protein, carbs=carbs, fat=fat)
    if macros_sum(imputed) > 0:
        return imputed

    for guess in (match_staple(name), match_food_heuristic(name)):
        if guess and macros_sum(guess) > 0:
            return guess

    # Named food with nothing to go on — generic gym meal beat logging 0.
    if (name or "").strip():
        return dict(_GENERIC_MEAL)
    return imputed


def estimate_from_description(description: str) -> List[Dict[str, Any]]:
    """Heuristic item list when OpenAI is unavailable or returns empty.

    Splits on common separators, matches each chunk, and falls back to one
    staple/generic item for the whole phrase.
    """
    text = (description or "").strip()
    if not text:
        return []

    # Prefer a whole-meal staple match first (e.g. "chicken and rice").
    staple = match_staple(text)
    if staple:
        return [
            {
                "name": text[:120],
                "amount": 1.0,
                "unit": "serving",
                **staple,
                "confidence": "low",
                "assumptions": ["Estimated from FitFo staples (offline/fallback)"],
            }
        ]

    chunks = [
        part.strip()
        for part in re.split(r"[,+/]| and | with | & ", text, flags=re.IGNORECASE)
        if part and part.strip()
    ]
    items: List[Dict[str, Any]] = []
    for chunk in chunks[:8]:
        guess = match_food_heuristic(chunk) or match_staple(chunk)
        if not guess:
            continue
        items.append(
            {
                "name": chunk[:120],
                "amount": 1.0,
                "unit": "serving",
                **guess,
                "confidence": "low",
                "assumptions": ["Estimated from food heuristics (offline/fallback)"],
            }
        )

    if items:
        return items

    # Whole description as one generic estimate.
    guess = match_food_heuristic(text) or dict(_GENERIC_MEAL)
    return [
        {
            "name": text[:120],
            "amount": 1.0,
            "unit": "serving",
            **guess,
            "confidence": "low",
            "assumptions": ["Rough estimate — adjust macros in review"],
        }
    ]


def impute_per_100g(per_100g: Mapping[str, Any]) -> Dict[str, Any]:
    """Fill null calories in a per-100g nutrient block via Atwater."""
    out = dict(per_100g)
    p = _as_nonneg_int(out.get("protein_g"))
    c = _as_nonneg_int(out.get("carbs_g"))
    f = _as_nonneg_int(out.get("fat_g"))
    cal = _as_nonneg_int(out.get("calories"))
    if (cal is None or cal == 0) and any(v is not None for v in (p, c, f)):
        from_macros = atwater_calories(p or 0, c or 0, f or 0)
        if from_macros > 0:
            out["calories"] = from_macros
    elif cal is not None and p is not None and c is not None and f is not None:
        from_macros = atwater_calories(p, c, f)
        if from_macros > 0 and cal < from_macros * 0.5:
            out["calories"] = from_macros
    return out
