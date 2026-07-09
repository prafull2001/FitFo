"""OpenAI helpers for interactive nutrition logging and Q&A."""

from __future__ import annotations

import json
import logging
import os
import re
from typing import Any, Dict, List, Mapping, Optional

import httpx

from app.services import openai_retry

_LOG = logging.getLogger(__name__)

OPENAI_CHAT_URL = "https://api.openai.com/v1/chat/completions"
DEFAULT_MODEL = "gpt-4.1-mini"


def _api_key() -> str:
    return (os.environ.get("OPENAI_API_KEY") or "").strip()


def _model() -> str:
    return (os.environ.get("COACHING_NUTRITION_MODEL") or DEFAULT_MODEL).strip()


def _extract_json_block(text: str) -> Optional[Dict[str, Any]]:
    stripped = text.strip()
    fence = re.search(r"```(?:json)?\s*(\{.*?\})\s*```", stripped, re.DOTALL)
    if fence:
        stripped = fence.group(1)
    try:
        parsed = json.loads(stripped)
        return parsed if isinstance(parsed, dict) else None
    except json.JSONDecodeError:
        return None


async def parse_meal_description(
    description: str,
    *,
    targets: Optional[Mapping[str, Any]] = None,
) -> Dict[str, Any]:
    """Estimate itemized macros for a natural-language meal description."""
    if not _api_key():
        return _fallback_parse(description)

    target_hint = ""
    if targets:
        target_hint = (
            f"Daily targets: {targets.get('calories')} cal, "
            f"{targets.get('protein_g')}g protein, "
            f"{targets.get('carbs_g')}g carbs, "
            f"{targets.get('fat_g')}g fat."
        )

    payload = {
        "model": _model(),
        "temperature": 0.2,
        "response_format": {"type": "json_object"},
        "messages": [
            {
                "role": "system",
                "content": (
                    "You parse natural-language food logs for FitFo. Return strict JSON only "
                    "with this exact shape: {\"meal_name\": string|null, \"items\": [{\"name\": "
                    "string, \"brand\": string|null, \"amount\": number, \"unit\": string, "
                    "\"calories\": number, \"protein\": number, \"carbs\": number, \"fat\": "
                    "number, \"confidence\": \"high\"|\"medium\"|\"low\", \"assumptions\": "
                    "string[]}], \"total\": {\"calories\": number, \"protein\": number, "
                    "\"carbs\": number, \"fat\": number}}. Round calories and macros to whole "
                    "numbers. Never use fake precision. Preserve brand names when present. "
                    "Default rice and pasta to cooked and add an assumption. Default ground "
                    "beef without lean percent to 85/15 and add an assumption. Default Oikos "
                    "to Oikos Triple Zero, peanut butter to standard peanut butter, and cutie "
                    "to clementine/mandarin. Use common serving estimates when exact database "
                    "matches are unavailable. Do not give medical advice."
                ),
            },
            {
                "role": "user",
                "content": f"{target_hint}\nMeal: {description.strip()[:500]}",
            },
        ],
    }
    headers = {"Authorization": f"Bearer {_api_key()}", "Content-Type": "application/json"}
    try:
        async with httpx.AsyncClient(timeout=35.0) as client:
            response = await openai_retry.post_with_retries(
                lambda: client.post(OPENAI_CHAT_URL, headers=headers, json=payload),
                log_label="nutrition_parse_meal",
                max_attempts=3,
            )
        if response.status_code >= 400:
            raise RuntimeError(f"OpenAI status {response.status_code}")
        content = (
            ((response.json().get("choices") or [{}])[0].get("message") or {}).get("content")
        )
        if not isinstance(content, str):
            raise RuntimeError("empty response")
        parsed = _extract_json_block(content) or json.loads(content)
        return _normalize_parse_result(parsed, description)
    except Exception as exc:  # noqa: BLE001
        _LOG.info("nutrition meal parse fell back: %s", exc)
        return _fallback_parse(description)


async def answer_nutrition_question(
    question: str,
    *,
    context: Optional[Mapping[str, Any]] = None,
) -> Dict[str, str]:
    """Short coaching-style nutrition answer grounded in today's context."""
    if not _api_key():
        return {
            "answer": (
                "Log your meal and I can help you stay on track with your targets. "
                "For personalized guidance, ask your FitFo coach."
            ),
        }

    safe_context = json.dumps(dict(context or {}), ensure_ascii=False)[:6000]
    payload = {
        "model": _model(),
        "temperature": 0.45,
        "messages": [
            {
                "role": "system",
                "content": (
                    "You are FitFo's nutrition coach inside the app. Be practical, concise "
                    "(under 90 words), and non-medical. Use the client's targets and today's "
                    "logged intake when relevant. Suggest concrete foods or adjustments. "
                    "Never diagnose or prescribe treatment."
                ),
            },
            {
                "role": "user",
                "content": f"Context:\n{safe_context}\n\nQuestion: {question.strip()[:800]}",
            },
        ],
    }
    headers = {"Authorization": f"Bearer {_api_key()}", "Content-Type": "application/json"}
    try:
        async with httpx.AsyncClient(timeout=35.0) as client:
            response = await openai_retry.post_with_retries(
                lambda: client.post(OPENAI_CHAT_URL, headers=headers, json=payload),
                log_label="nutrition_qa",
                max_attempts=3,
            )
        if response.status_code >= 400:
            raise RuntimeError(f"OpenAI status {response.status_code}")
        content = (
            ((response.json().get("choices") or [{}])[0].get("message") or {}).get("content")
        )
        if not isinstance(content, str) or not content.strip():
            raise RuntimeError("empty response")
        return {"answer": content.strip()}
    except Exception as exc:  # noqa: BLE001
        _LOG.info("nutrition Q&A fell back: %s", exc)
        return {
            "answer": (
                "Focus on protein at each meal and stay near your calorie target. "
                "Log what you eat so we can adjust from real data."
            ),
        }


def _round_nonnegative(value: Any) -> int:
    try:
        return max(0, int(round(float(value))))
    except (TypeError, ValueError):
        return 0


def _amount(value: Any, default: float = 1.0) -> float:
    try:
        parsed = float(value)
        return parsed if parsed >= 0 else default
    except (TypeError, ValueError):
        return default


def _confidence(value: Any) -> str:
    token = str(value or "").strip().lower()
    return token if token in {"high", "medium", "low"} else "medium"


def _macro(raw: Mapping[str, Any], *keys: str) -> int:
    for key in keys:
        if key in raw:
            return _round_nonnegative(raw.get(key))
    return 0


def _clean_assumptions(value: Any) -> List[str]:
    if not isinstance(value, list):
        return []
    assumptions: List[str] = []
    for item in value:
        text = str(item or "").strip()
        if text and text not in assumptions:
            assumptions.append(text[:120])
    return assumptions[:4]


def _normalize_item(raw: Mapping[str, Any]) -> Optional[Dict[str, Any]]:
    name = str(raw.get("name") or "").strip()[:120]
    if not name:
        return None
    brand = raw.get("brand")
    brand_text = str(brand).strip()[:80] if brand is not None and str(brand).strip() else None
    return {
        "name": name,
        "brand": brand_text,
        "amount": _amount(raw.get("amount"), 1.0),
        "unit": str(raw.get("unit") or "serving").strip()[:40] or "serving",
        "calories": _macro(raw, "calories", "kcal"),
        "protein": _macro(raw, "protein", "protein_g"),
        "carbs": _macro(raw, "carbs", "carbs_g", "carbohydrates"),
        "fat": _macro(raw, "fat", "fat_g"),
        "confidence": _confidence(raw.get("confidence")),
        "assumptions": _clean_assumptions(raw.get("assumptions")),
    }


def _sum_items(items: List[Mapping[str, Any]]) -> Dict[str, int]:
    return {
        "calories": sum(_round_nonnegative(item.get("calories")) for item in items),
        "protein": sum(_round_nonnegative(item.get("protein")) for item in items),
        "carbs": sum(_round_nonnegative(item.get("carbs")) for item in items),
        "fat": sum(_round_nonnegative(item.get("fat")) for item in items),
    }


def _meal_name(description: str, items: List[Mapping[str, Any]], raw: Any = None) -> Optional[str]:
    if raw is not None and str(raw).strip():
        return str(raw).strip()[:80]
    lowered = description.lower()
    if "beef" in lowered and "rice" in lowered:
        return "Beef rice bowl + snacks" if len(items) > 2 else "Beef rice bowl"
    if len(items) == 1:
        return str(items[0].get("name") or "Meal")[:80]
    return "Logged meal" if items else None


def _normalize_parse_result(parsed: Mapping[str, Any], description: str) -> Dict[str, Any]:
    raw_items = parsed.get("items") if isinstance(parsed.get("items"), list) else []
    items = [
        item
        for item in (_normalize_item(raw) for raw in raw_items if isinstance(raw, Mapping))
        if item is not None
    ]

    if not items:
        legacy_item = _normalize_item(
            {
                "name": parsed.get("meal_name") or description or "Meal",
                "amount": 1,
                "unit": "meal",
                "calories": parsed.get("calories"),
                "protein": parsed.get("protein") or parsed.get("protein_g"),
                "carbs": parsed.get("carbs") or parsed.get("carbs_g"),
                "fat": parsed.get("fat") or parsed.get("fat_g"),
                "confidence": parsed.get("confidence") or "low",
                "assumptions": ["AI returned an aggregate estimate"],
            }
        )
        if legacy_item and any(legacy_item[key] for key in ("calories", "protein", "carbs", "fat")):
            items = [legacy_item]

    if not items:
        return _fallback_parse(description)

    total = _sum_items(items)
    return {
        "meal_name": _meal_name(description, items, parsed.get("meal_name")),
        "items": items,
        "total": total,
    }


def _split_description(description: str) -> List[str]:
    parts = re.split(r"[,;\n]+|\s+\+\s+", description)
    return [part.strip() for part in parts if part.strip()]


def _extract_amount(text: str) -> tuple[float, str]:
    grams = re.search(r"(\d+(?:\.\d+)?)\s*g\b", text, flags=re.IGNORECASE)
    if grams:
        return float(grams.group(1)), "g"
    leading = re.search(r"^\s*(\d+(?:\.\d+)?)\b", text)
    if leading:
        return float(leading.group(1)), "serving"
    return 1.0, "serving"


def _scaled_item(
    *,
    text: str,
    name: str,
    brand: Optional[str] = None,
    amount: Optional[float] = None,
    unit: Optional[str] = None,
    per_amount: float = 1.0,
    calories: float,
    protein: float,
    carbs: float,
    fat: float,
    confidence: str = "medium",
    assumptions: Optional[List[str]] = None,
) -> Dict[str, Any]:
    parsed_amount, parsed_unit = _extract_amount(text)
    final_amount = amount if amount is not None else parsed_amount
    final_unit = unit or parsed_unit
    scale = final_amount / per_amount if per_amount > 0 else 1.0
    return {
        "name": name,
        "brand": brand,
        "amount": final_amount,
        "unit": final_unit,
        "calories": _round_nonnegative(calories * scale),
        "protein": _round_nonnegative(protein * scale),
        "carbs": _round_nonnegative(carbs * scale),
        "fat": _round_nonnegative(fat * scale),
        "confidence": confidence,
        "assumptions": assumptions or [],
    }


def _fallback_item(part: str) -> Dict[str, Any]:
    lowered = part.lower()
    amount, unit = _extract_amount(part)
    brand = "Costco" if "costco" in lowered else None

    if "rice" in lowered:
        return _scaled_item(
            text=part,
            name="Rice",
            amount=amount,
            unit="g cooked",
            per_amount=100,
            calories=131.25,
            protein=2.5,
            carbs=31.25,
            fat=0,
            assumptions=["Assumed cooked"],
        )
    if "pasta" in lowered:
        return _scaled_item(
            text=part,
            name="Pasta",
            amount=amount,
            unit=unit if unit == "g" else "g cooked",
            per_amount=100,
            calories=158,
            protein=6,
            carbs=31,
            fat=1,
            assumptions=["Assumed cooked"],
        )
    if "ground beef" in lowered or ("beef" in lowered and "rice" not in lowered):
        return _scaled_item(
            text=part,
            name="Ground beef",
            amount=amount,
            unit=unit if unit == "g" else "g",
            per_amount=100,
            calories=253,
            protein=21,
            carbs=0,
            fat=14,
            assumptions=["Assumed 85/15"],
        )
    if "oikos" in lowered:
        return _scaled_item(
            text=part,
            name="Oikos yogurt",
            brand="Oikos Triple Zero",
            amount=amount,
            unit="cup",
            per_amount=1,
            calories=90,
            protein=15,
            carbs=16,
            fat=0,
            assumptions=["Assumed Oikos Triple Zero"],
        )
    if "guac" in lowered or "guacamole" in lowered:
        return _scaled_item(
            text=part,
            name="Guac cup",
            brand=brand,
            amount=amount,
            unit="cup",
            per_amount=1,
            calories=120,
            protein=1,
            carbs=9,
            fat=8,
            assumptions=["Assumed single guacamole cup"],
        )
    if "cheese stick" in lowered or "string cheese" in lowered:
        return _scaled_item(
            text=part,
            name="Cheese stick",
            amount=amount,
            unit="stick",
            per_amount=1,
            calories=90,
            protein=5,
            carbs=1,
            fat=5,
        )
    if "english muffin" in lowered:
        return _scaled_item(
            text=part,
            name="English muffin",
            amount=amount,
            unit="muffin",
            per_amount=1,
            calories=130,
            protein=5,
            carbs=25,
            fat=1,
        )
    if "peanut butter" in lowered or re.search(r"\bpb\b", lowered):
        return _scaled_item(
            text=part,
            name="Peanut butter",
            amount=amount,
            unit=unit if unit == "g" else "tbsp",
            per_amount=100 if unit == "g" else 1,
            calories=588 if unit == "g" else 94,
            protein=25 if unit == "g" else 4,
            carbs=20 if unit == "g" else 3,
            fat=50 if unit == "g" else 8,
            assumptions=["Assumed standard peanut butter"],
        )
    if "cutie" in lowered or "clementine" in lowered or "mandarin" in lowered:
        return _scaled_item(
            text=part,
            name="Clementine/mandarin",
            amount=amount,
            unit="fruit",
            per_amount=1,
            calories=35,
            protein=1,
            carbs=9,
            fat=0,
            assumptions=["Mapped cutie to clementine/mandarin"],
        )

    cleaned = re.sub(r"^\s*\d+(?:\.\d+)?\s*(?:g\b)?\s*", "", part, flags=re.IGNORECASE).strip()
    return {
        "name": cleaned[:80] or "Food",
        "brand": brand,
        "amount": amount,
        "unit": unit,
        "calories": 0,
        "protein": 0,
        "carbs": 0,
        "fat": 0,
        "confidence": "low",
        "assumptions": ["Estimate needs review"],
    }


def _fallback_parse(description: str) -> Dict[str, Any]:
    items = [_fallback_item(part) for part in _split_description(description)]
    if not items:
        items = [
            {
                "name": "Food",
                "brand": None,
                "amount": 1,
                "unit": "serving",
                "calories": 0,
                "protein": 0,
                "carbs": 0,
                "fat": 0,
                "confidence": "low",
                "assumptions": ["Add macros manually or pick a food from search"],
            }
        ]
    return {
        "meal_name": _meal_name(description, items),
        "items": items,
        "total": _sum_items(items),
    }
