"""OpenAI helpers for interactive nutrition logging and Q&A.

Meal parsing (text, voice transcript, or photo) returns one canonical shape,
matching the mobile app's ``NutritionAiParseResult``:

    {
      "meal_name": str,
      "items": [{name, brand, amount, unit, calories, protein, carbs, fat,
                 confidence, assumptions[]}],
      "total": {calories, protein, carbs, fat},
      # legacy flat keys kept for older clients:
      "calories": int, "protein_g": int, "carbs_g": int, "fat_g": int,
      "confidence": str, "tip": str, "source": str,
    }
"""

from __future__ import annotations

import base64
import json
import logging
import os
import re
from typing import Any, Dict, List, Mapping, Optional

import httpx

from app.services import nutrition_macros, openai_retry

_LOG = logging.getLogger(__name__)

OPENAI_CHAT_URL = "https://api.openai.com/v1/chat/completions"
DEFAULT_MODEL = "gpt-4.1-mini"

_ITEMS_SCHEMA_HINT = (
    "Return JSON only, shaped exactly as: "
    '{"meal_name": string, "items": [{"name": string, "brand": string|null, '
    '"amount": number, "unit": string, "calories": number, "protein": number, '
    '"carbs": number, "fat": number, "confidence": "high"|"medium"|"low", '
    '"assumptions": string[]}], "tip": string}. '
    "One item per distinct food. amount+unit describe the portion you assumed "
    '(e.g. 150 "g", 1 "cup", 2 "eggs"). Macros are for that portion, whole '
    "numbers. Never return all-zero macros for a named food — always give a "
    "realistic estimate (single macros like carbs:0 for chicken are fine). "
    "Put any portion guesses into assumptions (max 2, short). "
    "Do not give medical advice."
)


def _api_key() -> str:
    return (os.environ.get("OPENAI_API_KEY") or "").strip()


def _model() -> str:
    return (os.environ.get("COACHING_NUTRITION_MODEL") or DEFAULT_MODEL).strip()


def _vision_model() -> str:
    return (os.environ.get("COACHING_NUTRITION_VISION_MODEL") or _model()).strip()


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


def _target_hint(targets: Optional[Mapping[str, Any]]) -> str:
    if not targets:
        return ""
    return (
        f"Daily targets: {targets.get('calories')} cal, "
        f"{targets.get('protein_g')}g protein, "
        f"{targets.get('carbs_g')}g carbs, "
        f"{targets.get('fat_g')}g fat."
    )


async def _chat_completion(payload: Dict[str, Any], *, log_label: str) -> Dict[str, Any]:
    headers = {"Authorization": f"Bearer {_api_key()}", "Content-Type": "application/json"}
    async with httpx.AsyncClient(timeout=60.0) as client:
        response = await openai_retry.post_with_retries(
            lambda: client.post(OPENAI_CHAT_URL, headers=headers, json=payload),
            log_label=log_label,
            max_attempts=3,
        )
    if response.status_code >= 400:
        raise RuntimeError(f"OpenAI status {response.status_code}")
    content = (
        ((response.json().get("choices") or [{}])[0].get("message") or {}).get("content")
    )
    if not isinstance(content, str) or not content.strip():
        raise RuntimeError("empty response")
    parsed = _extract_json_block(content)
    if parsed is None:
        parsed = json.loads(content)
    if not isinstance(parsed, dict):
        raise RuntimeError("response was not a JSON object")
    return parsed


async def parse_meal_description(
    description: str,
    *,
    targets: Optional[Mapping[str, Any]] = None,
) -> Dict[str, Any]:
    """Split a natural-language meal description into itemized macros."""
    if not _api_key():
        return _fallback_parse(description)

    payload = {
        "model": _model(),
        "temperature": 0.2,
        "response_format": {"type": "json_object"},
        "messages": [
            {
                "role": "system",
                "content": (
                    "You estimate realistic itemized macros for gym-goers logging "
                    "food in FitFo. " + _ITEMS_SCHEMA_HINT
                ),
            },
            {
                "role": "user",
                "content": f"{_target_hint(targets)}\nMeal: {description.strip()[:500]}",
            },
        ],
    }
    try:
        parsed = await _chat_completion(payload, log_label="nutrition_parse_meal")
        return _normalize_parse_result(parsed, description)
    except Exception as exc:  # noqa: BLE001
        _LOG.info("nutrition meal parse fell back: %s", exc)
        return _fallback_parse(description)


async def parse_meal_photo(
    image_bytes: bytes,
    *,
    content_type: str = "image/jpeg",
    note: Optional[str] = None,
    note_images: Optional[List[tuple[bytes, str]]] = None,
    targets: Optional[Mapping[str, Any]] = None,
) -> Dict[str, Any]:
    """Identify foods + estimate itemized macros from a meal photo.

    Optional ``note_images`` are coach-provided photos of handwritten notes,
    labels, or screenshots — read them as portion/macro context for this meal.
    """
    if not image_bytes:
        raise ValueError("empty image")
    if not _api_key():
        return _fallback_parse(note or "Photo meal")

    mime = (content_type or "image/jpeg").lower().split(";")[0].strip()
    if not mime.startswith("image/"):
        mime = "image/jpeg"
    encoded = base64.b64encode(image_bytes).decode("ascii")

    user_text = _target_hint(targets)
    if note and note.strip():
        user_text += f"\nUser note about the meal: {note.strip()[:500]}"
    safe_note_images = [
        (raw, (ct or "image/jpeg").lower().split(";")[0].strip() or "image/jpeg")
        for raw, ct in (note_images or [])
        if raw
    ][:4]
    if safe_note_images:
        user_text += (
            "\nAdditional images after the meal photo are coach notes "
            "(handwriting, labels, or screenshots). Read any portions, food "
            "names, or macros written there and prefer those over guessing."
        )
    user_text += (
        "\nIdentify every food in this meal photo and estimate portions from "
        "visual cues (plate size, utensils, packaging)."
    )

    user_content: List[Dict[str, Any]] = [
        {"type": "text", "text": user_text},
        {
            "type": "image_url",
            "image_url": {"url": f"data:{mime};base64,{encoded}", "detail": "low"},
        },
    ]
    for note_raw, note_mime in safe_note_images:
        if not note_mime.startswith("image/"):
            note_mime = "image/jpeg"
        note_b64 = base64.b64encode(note_raw).decode("ascii")
        user_content.append(
            {
                "type": "image_url",
                "image_url": {
                    "url": f"data:{note_mime};base64,{note_b64}",
                    "detail": "low",
                },
            }
        )

    payload = {
        "model": _vision_model(),
        "temperature": 0.2,
        "response_format": {"type": "json_object"},
        "messages": [
            {
                "role": "system",
                "content": (
                    "You identify foods in meal photos and estimate realistic "
                    "itemized macros for gym-goers logging food in FitFo. "
                    "If the photo has no recognizable food, return an empty items "
                    "list. When coach note images are attached, extract portion "
                    "amounts and prefer those numbers. " + _ITEMS_SCHEMA_HINT
                ),
            },
            {
                "role": "user",
                "content": user_content,
            },
        ],
    }
    parsed = await _chat_completion(payload, log_label="nutrition_parse_photo")
    result = _normalize_parse_result(parsed, note or "Photo meal")
    result["source"] = "photo"
    return result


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


def _as_round_int(value: Any) -> int:
    try:
        return max(0, int(round(float(value))))
    except (TypeError, ValueError):
        return 0


def _as_amount(value: Any) -> float:
    try:
        amount = float(value)
    except (TypeError, ValueError):
        return 1.0
    return amount if amount > 0 else 1.0


def _normalize_item(raw: Mapping[str, Any]) -> Optional[Dict[str, Any]]:
    name = str(raw.get("name") or "").strip()[:120]
    if not name:
        return None
    confidence = str(raw.get("confidence") or "medium").strip().lower()
    if confidence not in ("high", "medium", "low"):
        confidence = "medium"
    assumptions_raw = raw.get("assumptions")
    assumptions = [
        str(a).strip()[:120]
        for a in (assumptions_raw if isinstance(assumptions_raw, list) else [])
        if str(a).strip()
    ][:4]
    brand = str(raw.get("brand") or "").strip()[:80] or None

    raw_cal = raw.get("calories")
    raw_p = raw.get("protein")
    raw_c = raw.get("carbs")
    raw_f = raw.get("fat")
    had_any = any(v is not None and v != "" for v in (raw_cal, raw_p, raw_c, raw_f))
    macros = nutrition_macros.estimate_item_macros(
        name,
        calories=raw_cal,
        protein=raw_p,
        carbs=raw_c,
        fat=raw_f,
    )
    # If we had to invent macros from staples/heuristics, mark confidence low.
    if not had_any or nutrition_macros.macros_sum(
        {"calories": _as_round_int(raw_cal), "protein": _as_round_int(raw_p), "carbs": _as_round_int(raw_c), "fat": _as_round_int(raw_f)}
    ) == 0:
        confidence = "low"
        if not any("estimat" in a.lower() for a in assumptions):
            assumptions = (assumptions + ["Macros estimated — adjust if needed"])[:4]

    return {
        "name": name,
        "brand": brand,
        "amount": _as_amount(raw.get("amount")),
        "unit": str(raw.get("unit") or "serving").strip()[:40] or "serving",
        "calories": macros["calories"],
        "protein": macros["protein"],
        "carbs": macros["carbs"],
        "fat": macros["fat"],
        "confidence": confidence,
        "assumptions": assumptions,
    }


def _normalize_parse_result(parsed: Mapping[str, Any], description: str) -> Dict[str, Any]:
    items: List[Dict[str, Any]] = []
    raw_items = parsed.get("items")
    if isinstance(raw_items, list):
        for raw in raw_items[:12]:
            if isinstance(raw, Mapping):
                item = _normalize_item(raw)
                if item:
                    items.append(item)

    # Older prompt shape: flat macros, no items[]. Wrap it as a single item.
    if not items and any(parsed.get(k) is not None for k in ("calories", "protein_g", "carbs_g", "fat_g")):
        wrapped = _normalize_item(
            {
                "name": parsed.get("meal_name") or description,
                "amount": 1,
                "unit": "serving",
                "calories": parsed.get("calories"),
                "protein": parsed.get("protein_g"),
                "carbs": parsed.get("carbs_g"),
                "fat": parsed.get("fat_g"),
                "confidence": parsed.get("confidence"),
            }
        )
        if wrapped and (wrapped["calories"] or wrapped["protein"] or wrapped["carbs"] or wrapped["fat"]):
            items.append(wrapped)

    total = {
        "calories": sum(i["calories"] for i in items),
        "protein": sum(i["protein"] for i in items),
        "carbs": sum(i["carbs"] for i in items),
        "fat": sum(i["fat"] for i in items),
    }
    confidences = [i["confidence"] for i in items]
    if not confidences:
        overall = "low"
    elif "low" in confidences:
        overall = "low"
    elif all(c == "high" for c in confidences):
        overall = "high"
    else:
        overall = "medium"

    meal_name = str(parsed.get("meal_name") or description).strip()[:200]
    return {
        "meal_name": meal_name or "Meal",
        "items": items,
        "total": total,
        # Legacy flat keys.
        "calories": total["calories"],
        "protein_g": total["protein"],
        "carbs_g": total["carbs"],
        "fat_g": total["fat"],
        "confidence": overall,
        "tip": str(parsed.get("tip") or "").strip()[:240],
        "source": "openai",
    }


def _fallback_parse(description: str) -> Dict[str, Any]:
    """Heuristic estimate when OpenAI is missing or fails — never all-zero items."""
    desc = description.strip()[:500] or "Meal"
    estimated = nutrition_macros.estimate_from_description(desc)
    items: List[Dict[str, Any]] = []
    for raw in estimated:
        item = _normalize_item(raw)
        if item:
            items.append(item)
    if not items:
        # Absolute last resort so the client always gets a reviewable guess.
        items = [
            {
                "name": desc[:120],
                "brand": None,
                "amount": 1.0,
                "unit": "serving",
                "calories": 450,
                "protein": 30,
                "carbs": 40,
                "fat": 15,
                "confidence": "low",
                "assumptions": ["Rough estimate — adjust macros in review"],
            }
        ]
    total = {
        "calories": sum(i["calories"] for i in items),
        "protein": sum(i["protein"] for i in items),
        "carbs": sum(i["carbs"] for i in items),
        "fat": sum(i["fat"] for i in items),
    }
    return {
        "meal_name": desc[:200] or "Meal",
        "items": items,
        "total": total,
        "calories": total["calories"],
        "protein_g": total["protein"],
        "carbs_g": total["carbs"],
        "fat_g": total["fat"],
        "confidence": "low",
        "tip": "Estimated offline — tweak portions or macros before logging.",
        "source": "fallback",
    }
