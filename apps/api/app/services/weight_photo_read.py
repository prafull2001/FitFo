"""Read a gym weight from a photo (machine stack, digital display, or loaded bar)."""

from __future__ import annotations

import base64
import json
import logging
import os
import re
from dataclasses import dataclass
from typing import Any, Literal, Optional

import httpx

from app.services import openai_retry
from app.services.document_workout import IMAGE_CONTENT_TYPES
from app.services.exercise_photo_identify import ExercisePhotoIdentifyError, _parse_vision_json

_log = logging.getLogger(__name__)

OPENAI_CHAT_URL = "https://api.openai.com/v1/chat/completions"
DEFAULT_VISION_MODEL = "gpt-4.1-mini"

WeightUnit = Literal["lb", "kg"]

_READ_WEIGHT_SYSTEM = (
    "You read gym training weights from photos. Return JSON only with keys: "
    "weight (number or null), unit ('lb' or 'kg' or null), "
    "confidence (0.0-1.0), label (short string like 'Stack at 140 lb' or 'Bar + plates'). "
    "Prefer machine stack pins, digital readouts, or plate-loaded bar totals. "
    "If multiple weights are visible, pick the load the athlete would log for the working set. "
    "If unreadable, set weight to null and confidence below 0.4. No markdown."
)


@dataclass(frozen=True)
class WeightPhotoReadResult:
    weight: Optional[float]
    unit: Optional[WeightUnit]
    confidence: float
    label: Optional[str]


def _openai_api_key() -> str:
    key = (os.environ.get("OPENAI_API_KEY") or "").strip()
    if not key:
        raise ExercisePhotoIdentifyError("OPENAI_API_KEY is not set")
    return key


def _vision_model() -> str:
    return (
        os.environ.get("OPENAI_WEIGHT_SCAN_MODEL")
        or os.environ.get("OPENAI_EXERCISE_SCAN_MODEL")
        or os.environ.get("OPENAI_VISION_MODEL")
        or DEFAULT_VISION_MODEL
    ).strip()


def _normalize_unit(raw: object) -> Optional[WeightUnit]:
    text = str(raw or "").strip().lower()
    if text in {"lb", "lbs", "pound", "pounds"}:
        return "lb"
    if text in {"kg", "kilogram", "kilograms", "kgs"}:
        return "kg"
    return None


def _parse_weight_payload(payload: dict[str, Any]) -> WeightPhotoReadResult:
    weight_raw = payload.get("weight")
    weight: Optional[float] = None
    if weight_raw is not None and weight_raw != "":
        try:
            parsed = float(weight_raw)
            if parsed > 0:
                weight = round(parsed, 1)
        except (TypeError, ValueError):
            weight = None

    unit = _normalize_unit(payload.get("unit"))
    confidence = float(payload.get("confidence") or 0.0)
    confidence = max(0.0, min(1.0, confidence))
    label = str(payload.get("label") or "").strip() or None

    if weight is None:
        confidence = min(confidence, 0.35)

    return WeightPhotoReadResult(
        weight=weight,
        unit=unit,
        confidence=confidence,
        label=label,
    )


async def read_weight_from_photo(
    image_bytes: bytes,
    content_type: str,
) -> WeightPhotoReadResult:
    if not image_bytes:
        raise ExercisePhotoIdentifyError("Photo was empty.")

    mime = (content_type or "image/jpeg").lower().split(";")[0].strip() or "image/jpeg"
    if mime not in IMAGE_CONTENT_TYPES and not mime.startswith("image/"):
        mime = "image/jpeg"

    encoded = base64.b64encode(image_bytes).decode("ascii")
    payload = {
        "model": _vision_model(),
        "response_format": {"type": "json_object"},
        "messages": [
            {"role": "system", "content": _READ_WEIGHT_SYSTEM},
            {
                "role": "user",
                "content": [
                    {
                        "type": "text",
                        "text": (
                            "What weight should the athlete log from this photo? "
                            "Read the stack pin, screen, or loaded bar total."
                        ),
                    },
                    {
                        "type": "image_url",
                        "image_url": {"url": f"data:{mime};base64,{encoded}"},
                    },
                ],
            },
        ],
        "temperature": 0,
        "max_tokens": 250,
    }
    headers = {
        "Authorization": f"Bearer {_openai_api_key()}",
        "Content-Type": "application/json",
    }
    timeout = httpx.Timeout(45.0, connect=15.0)

    async with httpx.AsyncClient(timeout=timeout) as client:
        _log.info("ai_provider=OpenAI task=weight_photo_read model=%s", _vision_model())

        async def _do_post() -> httpx.Response:
            return await client.post(OPENAI_CHAT_URL, headers=headers, json=payload)

        try:
            resp = await openai_retry.post_with_retries(
                _do_post,
                log_label=f"task=weight_photo_read model={_vision_model()}",
            )
        except httpx.RequestError as exc:
            raise ExercisePhotoIdentifyError(f"Vision network error: {exc}") from exc

    if resp.status_code != 200:
        body = resp.text[:300] if resp.text else "(empty)"
        raise ExercisePhotoIdentifyError(f"Vision HTTP {resp.status_code}: {body}")

    choices = resp.json().get("choices") or []
    if not choices:
        raise ExercisePhotoIdentifyError("Vision returned no result.")

    raw = str((choices[0].get("message") or {}).get("content") or "").strip()
    parsed = _parse_vision_json(raw)
    result = _parse_weight_payload(parsed)

    if result.weight is None or result.confidence < 0.4:
        raise ExercisePhotoIdentifyError(
            "Couldn't read a weight from that photo. Try the stack label or plates."
        )

    return result
