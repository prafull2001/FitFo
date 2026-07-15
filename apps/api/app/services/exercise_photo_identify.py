"""Identify a gym exercise from a machine/equipment photo via vision + catalog resolve."""

from __future__ import annotations

import base64
import json
import logging
import os
import re
from dataclasses import dataclass
from typing import Any, Optional, Sequence

import httpx

from app.services import openai_retry
from app.services.document_workout import IMAGE_CONTENT_TYPES
from app.services.exercise_resolver import get_resolver

_log = logging.getLogger(__name__)

OPENAI_CHAT_URL = "https://api.openai.com/v1/chat/completions"
DEFAULT_VISION_MODEL = "gpt-4.1-mini"

_IDENTIFY_SYSTEM = (
    "You identify gym exercises from photos of machines, cables, barbells, or someone using equipment. "
    "Return JSON only with keys: primary_name (string), alternatives (array of up to 3 strings), "
    "equipment_label (short string describing what you see), confidence (0.0-1.0). "
    "Use standard gym names like Lat Pulldown, Leg Press, Cable Fly. "
    "Lower confidence when ambiguous. No markdown."
)


class ExercisePhotoIdentifyError(Exception):
    """Raised when a photo cannot be analyzed."""


@dataclass(frozen=True)
class ExerciseIdentifyCandidate:
    exercise_id: str
    name: str
    confidence: float
    method: str


@dataclass(frozen=True)
class ExerciseIdentifyResult:
    candidates: list[ExerciseIdentifyCandidate]
    equipment_label: Optional[str]
    vision_confidence: float


def _openai_api_key() -> str:
    key = (os.environ.get("OPENAI_API_KEY") or "").strip()
    if not key:
        raise ExercisePhotoIdentifyError("OPENAI_API_KEY is not set")
    return key


def _vision_model() -> str:
    return (
        os.environ.get("OPENAI_EXERCISE_SCAN_MODEL")
        or os.environ.get("OPENAI_VISION_MODEL")
        or DEFAULT_VISION_MODEL
    ).strip()


def _parse_vision_json(raw: str) -> dict[str, Any]:
    cleaned = raw.strip()
    if cleaned.startswith("```"):
        cleaned = re.sub(r"^```(?:json)?\s*", "", cleaned)
        cleaned = re.sub(r"\s*```$", "", cleaned)
    try:
        parsed = json.loads(cleaned)
    except json.JSONDecodeError as exc:
        raise ExercisePhotoIdentifyError("Couldn't read the photo. Try another angle.") from exc
    if not isinstance(parsed, dict):
        raise ExercisePhotoIdentifyError("Couldn't read the photo. Try another angle.")
    return parsed


def _collect_name_candidates(payload: dict[str, Any]) -> list[tuple[str, float]]:
    primary = str(payload.get("primary_name") or "").strip()
    vision_confidence = float(payload.get("confidence") or 0.0)
    vision_confidence = max(0.0, min(1.0, vision_confidence))
    names: list[tuple[str, float]] = []
    if primary:
        names.append((primary, vision_confidence))
    alternatives = payload.get("alternatives") or []
    if isinstance(alternatives, list):
        alt_weight = max(0.35, vision_confidence * 0.75)
        for index, alt in enumerate(alternatives[:3]):
            label = str(alt or "").strip()
            if label and label.lower() != primary.lower():
                names.append((label, alt_weight - index * 0.08))
    return names


def _resolve_candidates(name_scores: Sequence[tuple[str, float]]) -> list[ExerciseIdentifyCandidate]:
    resolver = get_resolver()
    seen: set[str] = set()
    ranked: list[ExerciseIdentifyCandidate] = []

    for query, vision_score in name_scores:
        resolved = resolver.resolve_exercise(query, source="exercise_photo_scan")
        if resolved is None:
            resolved = resolver.resolve_closest_media_exercise(query)
        if resolved is None:
            continue
        if resolved.exercise_id in seen:
            continue
        seen.add(resolved.exercise_id)
        combined = round(min(1.0, vision_score * max(resolved.confidence, 0.5)), 3)
        ranked.append(
            ExerciseIdentifyCandidate(
                exercise_id=resolved.exercise_id,
                name=resolved.display_name,
                confidence=combined,
                method=resolved.method,
            )
        )

    ranked.sort(key=lambda item: item.confidence, reverse=True)
    return ranked[:5]


async def identify_exercise_from_photo(image_bytes: bytes, content_type: str) -> ExerciseIdentifyResult:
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
            {"role": "system", "content": _IDENTIFY_SYSTEM},
            {
                "role": "user",
                "content": [
                    {
                        "type": "text",
                        "text": (
                            "What exercise would someone log from this photo? "
                            "Focus on the machine or equipment shown."
                        ),
                    },
                    {
                        "type": "image_url",
                        "image_url": {
                            "url": f"data:{mime};base64,{encoded}",
                            "detail": "low",
                        },
                    },
                ],
            },
        ],
        "temperature": 0,
        "max_tokens": 180,
    }
    headers = {
        "Authorization": f"Bearer {_openai_api_key()}",
        "Content-Type": "application/json",
    }
    timeout = httpx.Timeout(45.0, connect=15.0)

    async with httpx.AsyncClient(timeout=timeout) as client:
        _log.info("ai_provider=OpenAI task=exercise_photo_identify model=%s", _vision_model())

        async def _do_post() -> httpx.Response:
            return await client.post(OPENAI_CHAT_URL, headers=headers, json=payload)

        try:
            resp = await openai_retry.post_with_retries(
                _do_post,
                log_label=f"task=exercise_photo_identify model={_vision_model()}",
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
    name_scores = _collect_name_candidates(parsed)
    candidates = _resolve_candidates(name_scores)

    equipment_label = str(parsed.get("equipment_label") or "").strip() or None
    vision_confidence = float(parsed.get("confidence") or 0.0)
    vision_confidence = max(0.0, min(1.0, vision_confidence))

    if not candidates:
        raise ExercisePhotoIdentifyError(
            "Couldn't match that machine to our exercise list. Try searching instead."
        )

    return ExerciseIdentifyResult(
        candidates=candidates,
        equipment_label=equipment_label,
        vision_confidence=vision_confidence,
    )
