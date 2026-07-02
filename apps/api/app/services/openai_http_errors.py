"""User-safe OpenAI HTTP error text (never surface raw JSON bodies)."""

from __future__ import annotations

import json


def response_indicates_insufficient_quota(resp_body: str | None) -> bool:
    """True when OpenAI returns 429 with billing/quota exhaustion (not TPM rate limit)."""
    text = (resp_body or "").strip()
    if not text:
        return False
    if "insufficient_quota" in text:
        return True
    try:
        payload = json.loads(text)
    except json.JSONDecodeError:
        return False
    err = payload.get("error")
    if not isinstance(err, dict):
        return False
    return err.get("code") == "insufficient_quota" or err.get("type") == "insufficient_quota"


def user_message_for_openai_chat_error(status_code: int, body: str | None) -> str:
    text = (body or "").strip()

    if status_code == 429 and response_indicates_insufficient_quota(text):
        return (
            "Workout import is temporarily unavailable. "
            "Please try again later or start a workout manually."
        )

    if status_code == 429:
        return "The AI service is busy right now. Please wait a minute and try again."

    if status_code in (500, 502, 503, 504):
        return (
            "The AI service had a temporary error. Please try again in a minute."
        )

    if status_code == 401:
        return "Workout import is temporarily unavailable. Please try again later."

    return (
        "We couldn't build your workout from this video. "
        "Please try again or use Manual / Quick start."
    )
