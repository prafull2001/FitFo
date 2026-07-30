from __future__ import annotations

"""
Topic classification for Creator Brain chunks.

`chunking.py` already labels each chunk with a coarse ``chunk_type`` (tip / cue /
programming / …) describing what KIND of statement it is. This adds an
orthogonal ``topic`` describing what the chunk is ABOUT, using the taxonomy the
brain retrieves against.

Kept separate from chunking on purpose: re-topicking an existing corpus must not
require re-transcribing or re-chunking it, and the two taxonomies evolve at
different speeds.

Classification is a single batched LLM call per video with a deterministic
keyword fallback, so a model hiccup degrades to "roughly right" rather than
leaving every chunk untagged and unfindable by topic.
"""

import logging
import re
from typing import Any, Dict, List, Optional, Sequence

from app.services import llm_json

_log = logging.getLogger(__name__)

TOPICS = (
    "training_principles",
    "exercise_technique",
    "nutrition_beliefs",
    "progression_rules",
    "common_mistakes",
    "motivation",
    "injury_advice",
    "opinions",
    "faq",
)

TOPIC_LABELS: Dict[str, str] = {
    "training_principles": "Training principles",
    "exercise_technique": "Exercise technique",
    "nutrition_beliefs": "Nutrition beliefs",
    "progression_rules": "Progression rules",
    "common_mistakes": "Common mistakes",
    "motivation": "Motivation",
    "injury_advice": "Injury advice",
    "opinions": "Opinions & controversial takes",
    "faq": "Frequently asked questions",
}

_SYSTEM_PROMPT = """You label short excerpts from a fitness creator's videos with ONE topic each.

Topics:
- training_principles — how training should be structured: volume, frequency, splits, intensity
- exercise_technique — how to perform a movement: setup, cues, range of motion, tempo
- nutrition_beliefs — calories, macros, protein, food choices, supplements, dieting approach
- progression_rules — how to advance over time: adding load/reps, deloads, plateaus, failure proximity
- common_mistakes — an error people make, stated as something to stop or avoid
- motivation — consistency, mindset, psychology, encouragement
- injury_advice — training around pain or injury, rehab, prehab, when to stop
- opinions — a take on a debate, a myth being challenged, criticism of common advice
- faq — a direct answer to a question the audience commonly asks

Rules:
- Exactly one topic per excerpt, chosen by primary subject.
- "common_mistakes" beats the topic of the thing being done wrong: "most people
  round their back on deadlifts" is common_mistakes, not exercise_technique.
- "opinions" beats a neutral topic when the excerpt is arguing against something.
- If an excerpt fits nothing well, use the closest training topic rather than
  inventing one.

Return ONLY JSON: {"topics": ["<topic>", ...]} with exactly one entry per
excerpt, in the same order you received them.
"""

# Ordered: earlier patterns win, mirroring the prompt's precedence rules.
_FALLBACK_PATTERNS: List[tuple] = [
    (
        "common_mistakes",
        re.compile(
            r"\b(mistake|wrong|don'?t do|stop doing|worst|never do|messing up|screwing up)\b",
            re.I,
        ),
    ),
    (
        "opinions",
        re.compile(
            r"\b(myth|overrated|underrated|actually|truth is|people say|bro science|debunk)\b",
            re.I,
        ),
    ),
    (
        "injury_advice",
        re.compile(r"\b(pain|hurt|injur|physio|rehab|tendon|impinge|sore joint)\b", re.I),
    ),
    (
        "nutrition_beliefs",
        re.compile(
            r"\b(calorie|protein|macro|carb|fat loss|bulk|cut|diet|supplement|creatine|meal)\b",
            re.I,
        ),
    ),
    (
        "progression_rules",
        re.compile(
            r"\b(progress|add weight|overload|deload|plateau|rir|rpe|failure|heavier)\b", re.I
        ),
    ),
    (
        "exercise_technique",
        re.compile(
            r"\b(form|grip|elbow|knee|stance|range of motion|tempo|squeeze|brace|setup)\b",
            re.I,
        ),
    ),
    (
        "training_principles",
        re.compile(
            r"\b(sets|reps|volume|frequency|split|per week|training days|intensity)\b", re.I
        ),
    ),
    (
        "motivation",
        re.compile(r"\b(consistent|motivat|discipline|mindset|show up|keep going)\b", re.I),
    ),
]


def fallback_topic(text: str, chunk_type: Optional[str] = None) -> str:
    """Deterministic topic guess. Used when the LLM call fails or under-returns."""
    for topic, pattern in _FALLBACK_PATTERNS:
        if pattern.search(text or ""):
            return topic
    # Lean on chunk_type before giving up.
    mapped = {
        "nutrition": "nutrition_beliefs",
        "mindset": "motivation",
        "cue": "exercise_technique",
        "form": "exercise_technique",
        "programming": "training_principles",
    }.get((chunk_type or "").strip().lower())
    return mapped or "training_principles"


def normalize_topic(value: Any, *, text: str = "", chunk_type: Optional[str] = None) -> str:
    candidate = str(value or "").strip().lower().replace(" ", "_")
    if candidate in TOPICS:
        return candidate
    return fallback_topic(text, chunk_type)


async def classify_chunks(
    chunks: Sequence[Dict[str, Any]],
) -> List[str]:
    """Topic per chunk, in order. Never raises — falls back per chunk.

    ``chunks`` items need ``chunk_text`` and optionally ``chunk_type``.
    """
    items = list(chunks)
    if not items:
        return []

    texts = [str(c.get("chunk_text") or "")[:900] for c in items]
    try:
        raw = await llm_json.chat_json(
            _SYSTEM_PROMPT,
            {"excerpts": texts},
            label="creator_brain_topics",
            temperature=0.0,
            max_tokens=800,
        )
        labels = raw.get("topics") if isinstance(raw, dict) else None
    except Exception as exc:  # noqa: BLE001 — topics are important but not fatal
        _log.warning("topic classification failed; using fallback: %s", exc)
        labels = None

    if not isinstance(labels, list):
        labels = []

    out: List[str] = []
    for index, item in enumerate(items):
        raw_label = labels[index] if index < len(labels) else None
        out.append(
            normalize_topic(
                raw_label,
                text=texts[index],
                chunk_type=item.get("chunk_type"),
            )
        )
    return out
