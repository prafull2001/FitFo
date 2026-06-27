from __future__ import annotations

"""
Shared JSON-mode OpenAI chat helper.

One JSON-mode chat completion with the shared retry policy
(`openai_retry.post_with_retries`). Returns ``{}`` on a non-200 final response or
an unparseable body so callers degrade gracefully instead of dying on a single
bad LLM call. Extracted from ``creator_pipeline._chat_json`` so multiple services
(creator pipeline, per-coach FitFo enrichment) share one implementation.
"""

import json
import logging
import os
from typing import Any

import httpx

from app.services.openai_retry import post_with_retries

_log = logging.getLogger(__name__)

OPENAI_CHAT_URL = "https://api.openai.com/v1/chat/completions"
DEFAULT_MODEL = "gpt-4.1-mini"


class LlmJsonError(RuntimeError):
    pass


def model() -> str:
    return (os.environ.get("OPENAI_PARSE_MODEL") or DEFAULT_MODEL).strip()


def _openai_api_key() -> str:
    key = (os.environ.get("OPENAI_API_KEY") or "").strip()
    if not key:
        raise LlmJsonError("OPENAI_API_KEY is not set")
    return key


async def chat_json(
    system_prompt: str,
    user_payload: dict[str, Any],
    *,
    label: str,
    temperature: float = 0.4,
    max_tokens: int = 2048,
) -> dict[str, Any]:
    """One JSON-mode chat completion. Returns a dict (``{}`` on failure)."""
    key = _openai_api_key()
    headers = {"Authorization": f"Bearer {key}", "Content-Type": "application/json"}
    payload = {
        "model": model(),
        "messages": [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": json.dumps(user_payload, ensure_ascii=False)},
        ],
        "temperature": temperature,
        "max_tokens": max_tokens,
        "response_format": {"type": "json_object"},
    }
    timeout = httpx.Timeout(90.0, connect=15.0)

    async with httpx.AsyncClient(timeout=timeout) as client:

        async def _do() -> httpx.Response:
            return await client.post(OPENAI_CHAT_URL, headers=headers, json=payload)

        resp = await post_with_retries(_do, log_label=f"llm_json:{label}")

    if resp.status_code != 200:
        _log.warning(
            "[llm_json] %s OpenAI HTTP %s: %s",
            label,
            resp.status_code,
            (resp.text or "")[:300],
        )
        return {}
    try:
        choices = resp.json().get("choices") or []
        raw = (choices[0].get("message") or {}).get("content", "").strip()
        parsed = json.loads(raw)
    except (ValueError, KeyError, IndexError) as exc:
        _log.warning("[llm_json] %s parse failed: %s", label, exc)
        return {}
    return parsed if isinstance(parsed, dict) else {}
