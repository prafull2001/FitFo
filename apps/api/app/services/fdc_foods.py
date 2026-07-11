"""USDA FoodData Central search/detail, backed by the private nutrition schema.

Data is loaded by scripts/import_fdc_to_supabase.py and reached only through
the SECURITY DEFINER RPCs in sql/120_fooddata_central.sql. Rows are stored
per-100g; this module scales them to the food's labeled serving (branded
foods) or presents them per 100 g so the app always shows one serving's
macros. Food ids are namespaced as ``fdc:<fdc_id>`` so they can live next to
legacy staple/food ids in logs and frequent-food views.
"""

from __future__ import annotations

import logging
from typing import Any, Dict, List, Mapping, Optional

from app.services.coaching_db import get_coaching_supabase

_LOG = logging.getLogger(__name__)

ID_PREFIX = "fdc:"

_GRAM_UNITS = {"g", "grm", "gram", "grams"}
_ML_UNITS = {"ml", "mlt", "milliliter", "milliliters"}


def parse_fdc_food_id(food_id: Optional[str]) -> Optional[int]:
    """``fdc:12345`` -> 12345, else None."""
    raw = (food_id or "").strip().lower()
    if not raw.startswith(ID_PREFIX):
        return None
    try:
        return int(raw[len(ID_PREFIX):])
    except ValueError:
        return None


def _display_name(description: Optional[str]) -> str:
    name = (description or "").strip()
    # Branded descriptions are frequently SHOUTED; make them readable.
    if name and name == name.upper() and any(c.isalpha() for c in name):
        name = name.title()
    return name or "Food"


def _serving_grams(row: Mapping[str, Any]) -> Optional[float]:
    try:
        size = float(row.get("serving_size"))
    except (TypeError, ValueError):
        return None
    if size <= 0:
        return None
    unit = str(row.get("serving_size_unit") or "").strip().lower()
    if unit in _GRAM_UNITS or unit in _ML_UNITS:
        return size
    return None


def _per_serving(value: Any, grams: Optional[float]) -> Optional[float]:
    try:
        per_100g = float(value)
    except (TypeError, ValueError):
        return None
    scale = (grams / 100.0) if grams else 1.0
    return round(per_100g * scale, 1)


def _serving_label(row: Mapping[str, Any], grams: Optional[float]) -> str:
    household = str(row.get("household_serving_fulltext") or "").strip()
    if household:
        return f"{household} ({grams:g} g)" if grams else household
    if grams:
        unit = str(row.get("serving_size_unit") or "g").strip().lower()
        suffix = "ml" if unit in _ML_UNITS else "g"
        return f"{grams:g} {suffix}"
    return "100 g"


def serialize_food_row(row: Mapping[str, Any]) -> Dict[str, Any]:
    """FDC search row -> the app's NutritionFoodItem shape (one serving)."""
    grams = _serving_grams(row)
    return {
        "id": f"{ID_PREFIX}{row.get('fdc_id')}",
        "name": _display_name(row.get("description")),
        "brand": (row.get("brand_name") or row.get("brand_owner") or None),
        "kcal_per_serving": _per_serving(row.get("calories_per_100g"), grams),
        "protein_g": _per_serving(row.get("protein_g_per_100g"), grams),
        "carbs_g": _per_serving(row.get("carbs_g_per_100g"), grams),
        "fat_g": _per_serving(row.get("fat_g_per_100g"), grams),
        "serving_size_g": grams if grams else 100.0,
        "serving_size_label": _serving_label(row, grams),
        "verified": True,
        "source": "fdc",
    }


def search_foods(query: str, *, limit: int = 16) -> List[Dict[str, Any]]:
    """Full-text + trigram + barcode search over the FDC catalog.

    Returns [] (never raises) when the query is too short, the RPC is not
    deployed yet, or the DB is unreachable — callers keep their fallbacks.
    """
    cleaned = (query or "").strip()
    if len(cleaned) < 2:
        return []
    try:
        rows = (
            get_coaching_supabase()
            .rpc("search_foods", {"search_query": cleaned, "result_limit": limit})
            .execute()
            .data
            or []
        )
    except Exception as exc:  # noqa: BLE001 - degrade to legacy search
        _LOG.debug("fdc search_foods unavailable: %s", exc)
        return []
    return [serialize_food_row(row) for row in rows]


def get_food_details(fdc_id: int) -> Optional[Dict[str, Any]]:
    """One food with its labeled serving, gram portions, and full nutrients."""
    try:
        payload = (
            get_coaching_supabase()
            .rpc("get_food_details", {"food_fdc_id": int(fdc_id)})
            .execute()
            .data
        )
    except Exception as exc:  # noqa: BLE001
        _LOG.debug("fdc get_food_details unavailable: %s", exc)
        return None
    if not isinstance(payload, dict) or not payload.get("food"):
        return None

    food_row = payload["food"]
    item = serialize_food_row(food_row)

    portions: List[Dict[str, Any]] = []
    grams = _serving_grams(food_row)
    if grams:
        portions.append({"label": _serving_label(food_row, grams), "gram_weight": grams})
    for portion in payload.get("portions") or []:
        try:
            gram_weight = float(portion.get("gram_weight"))
        except (TypeError, ValueError):
            continue
        if gram_weight <= 0:
            continue
        amount = portion.get("amount")
        unit = str(portion.get("unit") or "").strip()
        description = str(portion.get("description") or "").strip()
        modifier = str(portion.get("modifier") or "").strip()
        if description:
            label = description
        elif unit and unit.lower() != "undetermined":
            label = f"{amount:g} {unit}" if isinstance(amount, (int, float)) else unit
            if modifier:
                label = f"{label}, {modifier}"
        elif modifier:
            label = modifier
        else:
            label = f"{gram_weight:g} g"
        portions.append({"label": f"{label} ({gram_weight:g} g)", "gram_weight": gram_weight})
    portions.append({"label": "100 g", "gram_weight": 100.0})

    seen: set[float] = set()
    unique_portions = []
    for portion in portions:
        key = round(portion["gram_weight"], 2)
        if key in seen:
            continue
        seen.add(key)
        unique_portions.append(portion)

    return {
        **item,
        "ingredients": food_row.get("ingredients"),
        "per_100g": {
            "calories": food_row.get("calories_per_100g"),
            "protein_g": food_row.get("protein_g_per_100g"),
            "carbs_g": food_row.get("carbs_g_per_100g"),
            "fat_g": food_row.get("fat_g_per_100g"),
            "fiber_g": food_row.get("fiber_g_per_100g"),
            "sodium_mg": food_row.get("sodium_mg_per_100g"),
        },
        "portions": unique_portions,
        "nutrients": payload.get("nutrients") or [],
    }
