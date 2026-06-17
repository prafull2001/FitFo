"""OpenAI-backed app UI translation helpers."""

from __future__ import annotations

import json
import logging
import os

import httpx

from app.services import openai_retry

_log = logging.getLogger(__name__)

OPENAI_CHAT_URL = "https://api.openai.com/v1/chat/completions"
DEFAULT_MODEL = "gpt-4.1-mini"
MAX_TRANSLATION_STRINGS = 80
MAX_TRANSLATION_CHARS = 800


class TranslationError(Exception):
    """Raised when the translation provider cannot satisfy a request."""


def _openai_api_key() -> str:
    key = (os.environ.get("OPENAI_API_KEY") or "").strip()
    if not key:
        raise TranslationError("OPENAI_API_KEY is not set")
    return key


def _translation_model() -> str:
    return (os.environ.get("OPENAI_TRANSLATION_MODEL") or DEFAULT_MODEL).strip()


def _strip_json_fence(raw: str) -> str:
    text = raw.strip()
    if not text.startswith("```"):
        return text
    lines = [line for line in text.splitlines() if not line.strip().startswith("```")]
    return "\n".join(lines).strip()


def _unique_translatable_strings(strings: list[str]) -> tuple[list[str], dict[str, str]]:
    fallback: dict[str, str] = {}
    unique: list[str] = []
    seen: set[str] = set()

    for value in strings[:MAX_TRANSLATION_STRINGS]:
        source = str(value)
        fallback[source] = source
        if not source.strip() or len(source) > MAX_TRANSLATION_CHARS:
            continue
        if source in seen:
            continue
        seen.add(source)
        unique.append(source)

    return unique, fallback


async def translate_strings(
    strings: list[str],
    *,
    target_language: str,
    target_language_name: str | None = None,
) -> dict[str, str]:
    """Translate exact UI strings, returning source text for anything skipped."""
    target = target_language.strip()
    if not target:
        raise TranslationError("target_language is required")

    unique, translations = _unique_translatable_strings(strings)
    if target.lower().startswith("en") or not unique:
        return translations

    key = _openai_api_key()
    model = _translation_model()
    language_label = (target_language_name or target).strip()
    headers = {
        "Authorization": f"Bearer {key}",
        "Content-Type": "application/json",
    }
    payload = {
        "model": model,
        "messages": [
            {
                "role": "system",
                "content": (
                    "You translate mobile app UI copy for Fitfo, a fitness app. "
                    "Translate into the requested language. Preserve brand names "
                    "including Fitfo, TikTok, Instagram, Apple, and RevenueCat. "
                    "Preserve units, numbers, usernames, URLs, placeholders, line "
                    "breaks, and punctuation when they carry meaning. Return only "
                    "valid JSON whose keys exactly match each input string and whose "
                    "values are the translated strings. If a string should not be "
                    "translated, return it unchanged."
                ),
            },
            {
                "role": "user",
                "content": json.dumps(
                    {
                        "target_language": language_label,
                        "target_language_code": target,
                        "strings": unique,
                    },
                    ensure_ascii=False,
                ),
            },
        ],
        "temperature": 0,
        "max_tokens": 4096,
        "response_format": {"type": "json_object"},
    }

    timeout = httpx.Timeout(45.0, connect=10.0)
    async with httpx.AsyncClient(timeout=timeout) as client:
        _log.info(
            "ai_provider=OpenAI task=translation model=%s language=%s count=%s",
            model,
            target,
            len(unique),
        )

        async def _do_post() -> httpx.Response:
            return await client.post(OPENAI_CHAT_URL, headers=headers, json=payload)

        try:
            resp = await openai_retry.post_with_retries(
                _do_post,
                log_label=f"task=translation model={model}",
            )
        except httpx.RequestError as exc:
            raise TranslationError(f"OpenAI translation network error: {exc}") from exc

    if resp.status_code != 200:
        body = resp.text[:500] if resp.text else "(empty)"
        raise TranslationError(f"OpenAI translation HTTP {resp.status_code}: {body}")

    resp_json = resp.json()
    choices = resp_json.get("choices") or []
    if not choices:
        raise TranslationError("OpenAI returned no translation choices")

    raw_content = (choices[0].get("message") or {}).get("content", "").strip()
    try:
        parsed = json.loads(_strip_json_fence(raw_content))
    except json.JSONDecodeError as exc:
        raise TranslationError(
            f"OpenAI returned invalid translation JSON: {exc}"
        ) from exc

    if not isinstance(parsed, dict):
        raise TranslationError("OpenAI translation response was not a JSON object")

    for source in unique:
        translated = parsed.get(source)
        if isinstance(translated, str) and translated.strip():
            translations[source] = translated

    return translations
