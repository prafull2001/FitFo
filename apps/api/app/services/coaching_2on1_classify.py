"""Async LLM classification for Sendblue inbound messages.

Keyword rules run synchronously in the webhook; this module refines intent in a
background task so Sendblue always gets a fast 200. Also syncs pipeline state to
Sendblue contact tags/custom variables.
"""

from __future__ import annotations

import asyncio
import logging
import re
from typing import Any, Mapping, Optional

from app.services import llm_json, sendblue
from app.services.coaching_2on1_inbound import (
    STATUS_NEEDS_HELP,
    STATUS_PAID,
    STATUS_READY,
    STATUS_SENT_LINK,
    STATUS_TEXTED_IN,
    advance_pipeline,
)
from app.services.coaching_2on1_messages import stamp_lead_intent, stamp_message_intent

_LOG = logging.getLogger(__name__)

# Sync keyword rules — fast path before LLM runs.
_HELP = re.compile(
    r"\b(help|stuck|confused|issue|problem|doesn?t work|cant|can't|not working)\b",
    re.I,
)
_READY = re.compile(
    r"\b(ready|let'?s go|lets go|locked in|all set|signed up|i'?m in|im in)\b",
    re.I,
)
_THANKS = re.compile(r"\b(thanks|thank you|thx|appreciate)\b", re.I)

_VALID_INTENTS = frozenset(
    {"opt_in", "ready", "needs_help", "question", "thanks", "other"}
)
_INTENT_TO_PIPELINE = {
    "opt_in": STATUS_TEXTED_IN,
    "ready": STATUS_READY,
    "needs_help": STATUS_NEEDS_HELP,
    "question": STATUS_NEEDS_HELP,
}

_LLM_SYSTEM = """You classify inbound iMessage replies for a fitness coaching launch funnel.

Return JSON only:
{
  "intent": "opt_in|ready|needs_help|question|thanks|other",
  "confidence": 0.0-1.0,
  "reason": "one short phrase"
}

Intent guide:
- opt_in: confirming interest, texting FITFO, saying they want in
- ready: confirmed they're set, locked in, signed up, good to go
- needs_help: stuck, confused, something broke, wants a human
- question: asking how something works (not necessarily stuck)
- thanks: gratitude only, no action needed
- other: greetings, emoji-only, off-topic

Be conservative upgrading to ready or needs_help. Default to other when unclear."""


def classify_keywords(
    content: str, *, is_opt_in: bool, current_status: str
) -> tuple[Optional[str], Optional[str]]:
    """Return (intent, pipeline_status) from sync rules, or (None, None)."""
    text = (content or "").strip()
    if not text:
        return None, None
    status = (current_status or "").strip()

    if is_opt_in:
        return "opt_in", STATUS_TEXTED_IN if not status else None

    if _HELP.search(text):
        return "needs_help", STATUS_NEEDS_HELP if status != STATUS_PAID else None

    if "?" in text and status not in (STATUS_PAID, STATUS_NEEDS_HELP):
        return "question", STATUS_NEEDS_HELP

    if _READY.search(text) and status in (STATUS_TEXTED_IN, STATUS_SENT_LINK, STATUS_NEEDS_HELP):
        return "ready", STATUS_READY

    if _THANKS.search(text):
        return "thanks", None

    return None, None


async def _llm_classify(
    content: str, *, current_status: str, keyword_intent: Optional[str]
) -> dict[str, Any]:
    if not (content or "").strip():
        return {}
    try:
        return await llm_json.chat_json(
            _LLM_SYSTEM,
            {
                "message": content[:1000],
                "current_pipeline": current_status or "unknown",
                "keyword_guess": keyword_intent,
            },
            label="2on1-inbound",
            temperature=0.2,
            max_tokens=256,
        )
    except Exception:
        _LOG.warning("2on1-classify: llm failed", exc_info=True)
        return {}


def _resolve_llm(
    raw: Mapping[str, Any], *, keyword_intent: Optional[str]
) -> tuple[Optional[str], float]:
    intent = str(raw.get("intent") or "").strip().lower()
    if intent not in _VALID_INTENTS:
        return keyword_intent, 0.0
    try:
        confidence = float(raw.get("confidence") or 0)
    except (TypeError, ValueError):
        confidence = 0.0
    return intent, confidence


async def classify_inbound_async(
    *,
    message_id: Optional[str],
    lead_ids: tuple[str, ...],
    phone: str,
    content: str,
    current_status: str,
    keyword_intent: Optional[str],
    name: Optional[str] = None,
) -> None:
    """LLM refinement + pipeline advance + Sendblue contact sync. Never raises."""
    raw = await _llm_classify(content, current_status=current_status, keyword_intent=keyword_intent)
    intent, confidence = _resolve_llm(raw, keyword_intent=keyword_intent)
    final_intent = intent or keyword_intent
    if not final_intent:
        return

    pipeline = _INTENT_TO_PIPELINE.get(final_intent)
    final_status = current_status
    if pipeline and (confidence >= 0.55 or (not raw and keyword_intent == final_intent)):
        advanced = advance_pipeline(current_status, pipeline)
        if advanced:
            final_status = advanced
            if lead_ids:
                from app.services.coaching_2on1_inbound import patch_lead_pipeline

                patch_lead_pipeline(lead_ids=lead_ids, pipeline_status=final_status)

    intent_source = "llm" if raw and intent else "keyword"
    if message_id:
        stamp_message_intent(
            message_id=message_id,
            intent=final_intent,
            intent_source=intent_source,
            pipeline_status=final_status or None,
        )
    stamp_lead_intent(lead_ids=lead_ids, intent=final_intent)

    sendblue.sync_lead_contact(
        phone=phone,
        pipeline=final_status or current_status,
        intent=final_intent,
        name=name,
    )


def run_inbound_classification_bg(
    *,
    message_id: Optional[str],
    lead_ids: tuple[str, ...],
    phone: str,
    content: str,
    current_status: str,
    keyword_intent: Optional[str],
    name: Optional[str] = None,
) -> None:
    """BackgroundTasks entrypoint — wraps async LLM work."""
    try:
        asyncio.run(
            classify_inbound_async(
                message_id=message_id,
                lead_ids=lead_ids,
                phone=phone,
                content=content,
                current_status=current_status,
                keyword_intent=keyword_intent,
                name=name,
            )
        )
    except Exception:
        _LOG.warning("2on1-classify: background task failed phone=%s", phone, exc_info=True)
