"""OpenAI helpers for interactive nutrition logging and Q&A."""

from __future__ import annotations

import json
import logging
import os
import re
from typing import Any, Dict, Mapping, Optional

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
    """Estimate macros for a natural-language meal description."""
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
                    "You estimate realistic macros for gym-goers logging food in FitFo. "
                    "Return JSON only with keys: meal_name (string), calories (int), "
                    "protein_g (int), carbs_g (int), fat_g (int), confidence (low|medium|high), "
                    "tip (short string, optional). Round macros to whole numbers. "
                    "Do not give medical advice."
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


def _normalize_parse_result(parsed: Mapping[str, Any], description: str) -> Dict[str, Any]:
    def as_int(key: str) -> int:
        try:
            return max(0, int(round(float(parsed.get(key) or 0))))
        except (TypeError, ValueError):
            return 0

    meal_name = str(parsed.get("meal_name") or description).strip()[:200]
    return {
        "meal_name": meal_name or "Meal",
        "calories": as_int("calories"),
        "protein_g": as_int("protein_g"),
        "carbs_g": as_int("carbs_g"),
        "fat_g": as_int("fat_g"),
        "confidence": str(parsed.get("confidence") or "medium"),
        "tip": str(parsed.get("tip") or "").strip()[:240],
        "source": "openai",
    }


def _fallback_parse(description: str) -> Dict[str, Any]:
    return {
        "meal_name": description.strip()[:200] or "Meal",
        "calories": 0,
        "protein_g": 0,
        "carbs_g": 0,
        "fat_g": 0,
        "confidence": "low",
        "tip": "Add macros manually or pick a food from search.",
        "source": "fallback",
    }
