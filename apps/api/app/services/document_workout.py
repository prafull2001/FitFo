"""Screenshot / PDF → structured workout draft pipeline.

Extracts plain text from an uploaded image (OpenAI vision) or PDF (pypdf), then
reuses the voice-workout validation path so catalog matching and safety rules stay
identical to spoken imports.
"""

from __future__ import annotations

import base64
import io
import logging
import os
from typing import Mapping, Optional, Sequence

import httpx

from app.services import openai_retry, voice_workout
from app.services.voice_workout import VoiceDraftResult, VoiceWorkoutError

_log = logging.getLogger(__name__)

OPENAI_CHAT_URL = "https://api.openai.com/v1/chat/completions"
DEFAULT_VISION_MODEL = "gpt-4.1-mini"

IMAGE_CONTENT_TYPES = frozenset(
    {
        "image/jpeg",
        "image/jpg",
        "image/png",
        "image/webp",
        "image/heic",
        "image/heif",
    }
)
PDF_CONTENT_TYPES = frozenset({"application/pdf"})


class DocumentWorkoutError(VoiceWorkoutError):
    """Raised when a document cannot be read or parsed."""


def _openai_api_key() -> str:
    key = (os.environ.get("OPENAI_API_KEY") or "").strip()
    if not key:
        raise DocumentWorkoutError("OPENAI_API_KEY is not set")
    return key


def _vision_model() -> str:
    return (
        os.environ.get("OPENAI_DOCUMENT_WORKOUT_MODEL")
        or os.environ.get("OPENAI_VOICE_WORKOUT_MODEL")
        or DEFAULT_VISION_MODEL
    ).strip()


def extract_text_from_pdf(pdf_bytes: bytes, *, max_chars: int | None = None) -> str:
    """Extract text from a PDF. When ``max_chars`` is set, stop reading pages
    once that much text is collected — large workbooks can run hundreds of
    pages, and callers that truncate anyway shouldn't pay to parse them all."""
    if not pdf_bytes:
        return ""
    try:
        import pypdf
    except ImportError as exc:
        raise DocumentWorkoutError(
            "PDF import is unavailable on the server. Try a screenshot instead."
        ) from exc

    try:
        reader = pypdf.PdfReader(io.BytesIO(pdf_bytes))
        parts: list[str] = []
        total = 0
        for page in reader.pages:
            text = page.extract_text() or ""
            cleaned = text.strip()
            if cleaned:
                parts.append(cleaned)
                total += len(cleaned)
            if max_chars is not None and total >= max_chars:
                break
        return "\n\n".join(parts).strip()
    except Exception as exc:
        raise DocumentWorkoutError("Couldn't read that PDF. Try a clearer export.") from exc


async def extract_text_from_image(image_bytes: bytes, content_type: str) -> str:
    return await extract_text_from_images([(image_bytes, content_type)])


async def extract_text_from_images(images: Sequence[tuple[bytes, str]]) -> str:
    """OCR one or more images in a single vision call, preserving their order."""
    image_blocks = []
    for image_bytes, content_type in images:
        if not image_bytes:
            continue
        mime = content_type.lower().split(";")[0].strip() or "image/jpeg"
        if mime not in IMAGE_CONTENT_TYPES:
            mime = "image/jpeg"
        encoded = base64.b64encode(image_bytes).decode("ascii")
        image_blocks.append(
            {"type": "image_url", "image_url": {"url": f"data:{mime};base64,{encoded}"}}
        )
    if not image_blocks:
        return ""

    prompt = (
        "Extract the full workout from this image as plain text. Start with the "
        "workout's title/heading if one is shown (e.g. the screen title, day or "
        "session name like \"Anterior\", \"Posterior\", \"Push\", \"Day 1\"), "
        "then list its exercises."
        if len(image_blocks) == 1
        else (
            "Extract the full workout from these images as plain text. Read them "
            "in order. Each image may be a separate training day/session — for "
            "each one, first write its title/heading if shown (e.g. the screen "
            "title or day/session name like \"Anterior\", \"Posterior\", "
            "\"Push\", \"Day 1\"), then its exercises. Keep distinct "
            "sessions/days separate; only merge images that are clearly pages of "
            "the same single workout."
        )
    )
    payload = {
        "model": _vision_model(),
        "messages": [
            {
                "role": "system",
                "content": (
                    "You extract workout plans from photos and screenshots. "
                    "Return only the workout text you can read — the day/session "
                    "title or heading (including a screen/header title such as "
                    "\"Anterior\" or \"Posterior\"), then exercise names, sets, "
                    "reps, rest, and notes. Preserve list structure and keep each "
                    "session's title attached to its exercises. No commentary."
                ),
            },
            {
                "role": "user",
                "content": [
                    {"type": "text", "text": prompt},
                    *image_blocks,
                ],
            },
        ],
        "temperature": 0,
        "max_tokens": 4000,
    }
    headers = {
        "Authorization": f"Bearer {_openai_api_key()}",
        "Content-Type": "application/json",
    }
    timeout = httpx.Timeout(90.0, connect=15.0)
    async with httpx.AsyncClient(timeout=timeout) as client:
        _log.info("ai_provider=OpenAI task=document_workout_ocr model=%s", _vision_model())

        async def _do_post() -> httpx.Response:
            return await client.post(OPENAI_CHAT_URL, headers=headers, json=payload)

        try:
            resp = await openai_retry.post_with_retries(
                _do_post, log_label=f"task=document_workout_ocr model={_vision_model()}"
            )
        except httpx.RequestError as exc:
            raise DocumentWorkoutError(f"OpenAI vision network error: {exc}") from exc

    if resp.status_code != 200:
        body = resp.text[:300] if resp.text else "(empty)"
        raise DocumentWorkoutError(f"OpenAI vision HTTP {resp.status_code}: {body}")

    choices = resp.json().get("choices") or []
    if not choices:
        raise DocumentWorkoutError("OpenAI returned no choices")
    return str((choices[0].get("message") or {}).get("content") or "").strip()


async def create_document_draft(
    files: Sequence[tuple[bytes, str]],
    *,
    source: str,
    profile: Optional[Mapping[str, object]] = None,
    recovery_block: str = "Recovery data unavailable.",
    equipment: Sequence[str] | None = None,
    injuries: Sequence[str] | None = None,
    existing_plan: Optional[Mapping[str, object]] = None,
) -> VoiceDraftResult:
    if not files:
        raise DocumentWorkoutError("No files were provided.")

    # Split into PDFs (extracted locally, per-file) and images (batched into a
    # single vision call so multi-page screenshots stay one coherent workout).
    pdf_texts: list[str] = []
    images: list[tuple[bytes, str]] = []
    for file_bytes, content_type in files:
        normalized_type = (content_type or "").lower().split(";")[0].strip()
        if normalized_type in PDF_CONTENT_TYPES:
            pdf_text = extract_text_from_pdf(file_bytes)
            if pdf_text.strip():
                pdf_texts.append(pdf_text.strip())
        elif normalized_type in IMAGE_CONTENT_TYPES or normalized_type.startswith("image/"):
            images.append((file_bytes, normalized_type or "image/jpeg"))
        else:
            raise DocumentWorkoutError(
                f"Unsupported file type: {content_type or 'unknown'}. Use a photo or PDF."
            )

    image_text = await extract_text_from_images(images) if images else ""

    parts = [text for text in [*pdf_texts, image_text] if text.strip()]
    extracted = "\n\n".join(parts)

    if pdf_texts and images:
        source_label = "notes"
    elif pdf_texts:
        source_label = "PDF"
    else:
        source_label = "screenshot"

    if not extracted.strip():
        return VoiceDraftResult(
            success=False,
            transcript="",
            reason="empty_document",
            message=(
                "We couldn't read any workout text in that file. "
                "Try a clearer screenshot or a text-based PDF."
            ),
        )

    transcript = f"[Imported workout notes from {source_label}]\n{extracted.strip()}"
    return await voice_workout.draft_from_transcription(
        {"text": transcript},
        source=source,
        profile=profile,
        recovery_block=recovery_block,
        equipment=equipment,
        injuries=injuries,
        existing_plan=existing_plan,
    )
