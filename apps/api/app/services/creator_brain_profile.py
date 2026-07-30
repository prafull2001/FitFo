from __future__ import annotations

"""
Creator profile: philosophy and voice, extracted separately.

Two different problems, deliberately solved by two different passes over
different evidence:

  KNOWLEDGE — what does the creator believe?
              Built from what they say. Retrieval is filtered to the topics that
              carry belief (principles, progression, nutrition, opinions).

  TONE      — how do they communicate?
              Built from HOW they say it. Retrieval is unfiltered by topic
              because voice shows up everywhere, and the extraction prompt is
              told to ignore subject matter entirely.

Running these together is what produces a "tone" section full of restated
training advice, which is the failure mode this module exists to avoid.

Both land in ``creator_brain_profiles`` and are regenerable from the corpus
without re-scraping. The profile becomes the agent's system instructions; see
``creator_brain_agent``.
"""

import logging
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from app.services import llm_json
from app.services.supabase_db import get_supabase

_log = logging.getLogger(__name__)

# Topics that carry belief rather than delivery.
_KNOWLEDGE_TOPICS = [
    "training_principles",
    "progression_rules",
    "nutrition_beliefs",
    "opinions",
    "common_mistakes",
    "injury_advice",
]

_KNOWLEDGE_PROMPT = """You are extracting a fitness creator's PHILOSOPHY from excerpts of their own videos.

This becomes the system instructions for an agent that answers as them, so a
wrong belief is far worse than a missing one. Use only the evidence.

Return JSON exactly:
{
  "core_beliefs": [string],            // load-bearing convictions, most central first
  "training_methodology": string,      // how they structure training, 2-4 sentences
  "nutrition_methodology": string,     // their diet approach, 2-4 sentences
  "exercise_preferences": [string],    // movements they favour, with their reasoning
  "progression_system": string,        // how they advance load/reps over time
  "disagrees_with": [string],          // positions they actively argue against
  "explains_why": boolean,             // do they justify claims or just assert them?
  "confidence_level": "high"|"medium"|"low"
}

Rules:
- Each list item is one specific, self-contained statement an agent could act on.
- Prefer their phrasing.
- "disagrees_with" should capture what they push back on, in their terms.
- Empty list/string where the evidence doesn't support it. Do not pad.
- Prefer fewer, sharper items over padding. No hard cap — keep every distinct, evidenced belief.
"""

_TONE_PROMPT = """You are building a VOICE MODEL for a fitness creator from excerpts of their videos.

Describe HOW they talk. Ignore what they are talking about entirely — training
content is irrelevant here except as a carrier for their delivery.

Return JSON exactly:
{
  "communication_style": string,     // 2-4 sentences on how they come across
  "tone": string,                    // e.g. "blunt but warm", "deadpan, no hype"
  "common_phrases": [string],        // verbatim recurring phrases, slang, verbal tics
  "sentence_length": "short"|"medium"|"long"|"mixed",
  "response_length": "brief"|"moderate"|"detailed",
  "directness": "very_direct"|"direct"|"measured"|"gentle",
  "humor": string,                   // kind of humor, or "none"
  "uses_analogies": boolean,
  "profanity": "none"|"mild"|"frequent",
  "addresses_viewer_as": string,      // "you", "guys", "fam", …
  "opens_with": [string],            // how they typically start
  "closes_with": [string],           // how they typically end
  "how_they_disagree": string,       // their move when contradicting someone
  "how_they_handle_beginners": string,
  "how_they_handle_criticism": string,
  "rules": [string],                 // WRITING INSTRUCTIONS an agent must follow
  "confidence_level": "high"|"medium"|"low"
}

The "rules" list is the most important field. Each rule must be an instruction
that changes how a sentence gets written:
  GOOD: "Open with the blunt claim, then justify it with a number"
  GOOD: "Never use exclamation marks; the emphasis comes from word choice"
  BAD:  "Is motivational and helpful"
Keep every distinct voice rule the evidence supports. common_phrases: verbatim only, as many as recur.
"""

_TONE_EXAMPLE_PROMPT = """You are writing few-shot examples that teach a model to answer in a specific
fitness creator's voice.

You get: a real question their audience asked, evidence from their own videos,
and their voice rules.

Write the answer THEY would give:
- Grounded strictly in the evidence — no new claims.
- In their voice: their phrasing, length, directness, structure.
- Answer the question directly. No preamble, no "great question".

Return JSON: {"answer": string}
"""


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def get_profile(creator_id: str) -> Optional[Dict[str, Any]]:
    supa = get_supabase()
    rows = (
        supa.table("creator_brain_profiles")
        .select("*")
        .eq("creator_id", creator_id)
        .limit(1)
        .execute()
        .data
        or []
    )
    return rows[0] if rows else None


def _save_profile(creator_id: str, patch: Dict[str, Any]) -> Dict[str, Any]:
    supa = get_supabase()
    payload = {"creator_id": creator_id, **patch}
    existing = get_profile(creator_id)
    if existing:
        updated = (
            supa.table("creator_brain_profiles")
            .update(patch)
            .eq("creator_id", creator_id)
            .execute()
            .data
            or []
        )
        return updated[0] if updated else {**existing, **patch}
    inserted = (
        supa.table("creator_brain_profiles").insert(payload).execute().data or []
    )
    return inserted[0] if inserted else payload


def _evidence(chunks: List[Any], *, include_meta: bool = True) -> List[Dict[str, Any]]:
    out: List[Dict[str, Any]] = []
    for chunk in chunks:
        item: Dict[str, Any] = {"text": chunk.text}
        if include_meta:
            item["topic"] = getattr(chunk, "topic", None)
            item["source"] = chunk.external_video_id or chunk.source_id
        out.append(item)
    return out


async def build_knowledge(
    *, creator_id: str, coach_id: Optional[str] = None, handle: Optional[str] = None
) -> Dict[str, Any]:
    """Extract the philosophy half of the profile."""
    from app.services import creator_brain_retrieval as retrieval

    queries = [
        "what I believe about how training should be done",
        "my overall approach and philosophy",
        "how I structure training for results",
        "how I approach nutrition and diet",
        "how progression should work over time",
        "what most people get wrong",
        "what I disagree with in the fitness industry",
        "why this method works",
    ]
    chunks: List[Any] = []
    for query in queries:
        try:
            chunks.extend(
                await retrieval.search(
                    query, creator_id=creator_id, top_k=16, topics=_KNOWLEDGE_TOPICS
                )
            )
        except Exception as exc:  # noqa: BLE001
            _log.warning("knowledge probe failed (%s): %s", query, exc)

    picked = retrieval._dedupe_and_cap(chunks, max_per_video=3, limit=90)
    if not picked:
        raise ValueError("no_knowledge_evidence")

    raw = await llm_json.chat_json(
        _KNOWLEDGE_PROMPT,
        {"creator_handle": handle or "", "evidence": _evidence(picked)},
        label="creator_brain_knowledge_profile",
        temperature=0.2,
        max_tokens=2600,
    )
    knowledge = raw if isinstance(raw, dict) else {}

    videos = len({c.external_video_id or c.source_id for c in picked})
    saved = _save_profile(
        creator_id,
        {
            "coach_id": coach_id,
            "handle": handle,
            "knowledge": knowledge,
            "videos_analyzed": videos,
            "chunks_analyzed": len(picked),
            "knowledge_built_at": _now_iso(),
        },
    )
    _log.info(
        "creator_brain profile knowledge creator=%s videos=%s chunks=%s beliefs=%s",
        creator_id,
        videos,
        len(picked),
        len(knowledge.get("core_beliefs") or []),
    )
    return saved


async def build_tone(
    *, creator_id: str, coach_id: Optional[str] = None, handle: Optional[str] = None
) -> Dict[str, Any]:
    """Extract the voice half of the profile.

    Unfiltered by topic on purpose: voice is present in every chunk, and
    restricting to "tone-ish" topics is what makes a voice model that just
    restates training advice.
    """
    from app.services import creator_brain_retrieval as retrieval

    queries = [
        "the way I open a video",
        "how I sign off and end a video",
        "my catchphrases and the words I always use",
        "how I call out something I disagree with",
        "how I explain things to a total beginner",
        "how I respond when people push back on me",
        "jokes and sarcasm in how I talk",
        "how I emphasise a point I care about",
    ]
    chunks: List[Any] = []
    for query in queries:
        try:
            chunks.extend(await retrieval.search(query, creator_id=creator_id, top_k=16))
        except Exception as exc:  # noqa: BLE001
            _log.warning("tone probe failed (%s): %s", query, exc)

    # Wider per-video allowance than knowledge: several consecutive lines from
    # one video show rhythm and structure, which single scattered lines can't.
    picked = retrieval._dedupe_and_cap(chunks, max_per_video=5, limit=100)
    if not picked:
        raise ValueError("no_tone_evidence")

    raw = await llm_json.chat_json(
        _TONE_PROMPT,
        {
            "creator_handle": handle or "",
            # No topic metadata — nothing should nudge this toward subject matter.
            "excerpts": [c.text for c in picked],
        },
        label="creator_brain_tone_profile",
        temperature=0.3,
        max_tokens=2600,
    )
    tone = raw if isinstance(raw, dict) else {}

    saved = _save_profile(
        creator_id,
        {
            "coach_id": coach_id,
            "handle": handle,
            "tone": tone,
            "tone_built_at": _now_iso(),
        },
    )
    _log.info(
        "creator_brain profile tone creator=%s rules=%s phrases=%s",
        creator_id,
        len(tone.get("rules") or []),
        len(tone.get("common_phrases") or []),
    )
    return saved


async def build_profile(
    *, creator_id: str, coach_id: Optional[str] = None, handle: Optional[str] = None
) -> Dict[str, Any]:
    """Both halves. Tone survives a knowledge failure and vice versa."""
    errors: List[str] = []
    try:
        await build_knowledge(creator_id=creator_id, coach_id=coach_id, handle=handle)
    except Exception as exc:  # noqa: BLE001
        errors.append(f"knowledge: {exc}")
        _log.warning("knowledge profile failed creator=%s: %s", creator_id, exc)
    try:
        await build_tone(creator_id=creator_id, coach_id=coach_id, handle=handle)
    except Exception as exc:  # noqa: BLE001
        errors.append(f"tone: {exc}")
        _log.warning("tone profile failed creator=%s: %s", creator_id, exc)

    profile = get_profile(creator_id) or {}
    if errors and not profile.get("knowledge") and not profile.get("tone"):
        raise ValueError("; ".join(errors))
    return profile


# ── tone examples ────────────────────────────────────────────────────────


def _store_example(
    *,
    creator_id: str,
    question: str,
    answer: str,
    evidence: List[str],
    topic: Optional[str],
    source: str,
    quality_score: float,
) -> bool:
    """Insert an example. Returns False when the question already exists."""
    supa = get_supabase()
    payload = {
        "creator_id": creator_id,
        "question": question[:1000],
        "answer": answer[:4000],
        "evidence": evidence,
        "topic": topic,
        "source": source,
        "quality_score": quality_score,
        # Real creator replies are ground truth and need no review.
        "approved": source == "creator_reply",
    }
    try:
        supa.table("creator_tone_examples").insert(payload).execute()
        return True
    except Exception as exc:  # noqa: BLE001
        text = str(exc).lower()
        if "23505" in text or "duplicate key" in text:
            return False
        raise


async def mine_examples_from_creator_replies(
    *, creator_id: str, limit: int = 60
) -> Dict[str, int]:
    """Turn real (audience question → creator reply) pairs into examples.

    These are the highest-value few-shots available: the creator actually wrote
    the answer, so nothing is being imitated second-hand.
    """
    supa = get_supabase()
    replies = (
        supa.table("creator_audience_comments")
        .select("comment_text, video_external_id, external_comment_id")
        .eq("creator_id", creator_id)
        .eq("is_creator_reply", True)
        .limit(limit)
        .execute()
        .data
        or []
    )
    if not replies:
        return {"stored": 0, "skipped": 0}

    # Pair each creator reply with the audience questions on the same video.
    video_ids = sorted({str(r.get("video_external_id") or "") for r in replies if r.get("video_external_id")})
    questions_by_video: Dict[str, List[str]] = {}
    if video_ids:
        rows = (
            supa.table("creator_audience_comments")
            .select("comment_text, video_external_id")
            .eq("creator_id", creator_id)
            .eq("is_creator_reply", False)
            .in_("video_external_id", video_ids)
            .limit(600)
            .execute()
            .data
            or []
        )
        for row in rows:
            text = str(row.get("comment_text") or "").strip()
            # Only actual questions make usable examples.
            if "?" not in text:
                continue
            key = str(row.get("video_external_id") or "")
            questions_by_video.setdefault(key, []).append(text)

    stored = 0
    skipped = 0
    for reply in replies:
        video = str(reply.get("video_external_id") or "")
        answer = str(reply.get("comment_text") or "").strip()
        candidates = questions_by_video.get(video) or []
        if not answer or not candidates:
            skipped += 1
            continue
        # Longest question on the video is the most likely to be substantive.
        question = max(candidates, key=len)
        if _store_example(
            creator_id=creator_id,
            question=question,
            answer=answer,
            evidence=[str(reply.get("external_comment_id") or "")],
            topic=None,
            source="creator_reply",
            quality_score=0.9,
        ):
            stored += 1
        else:
            skipped += 1

    _log.info(
        "creator_brain tone examples mined creator=%s stored=%s skipped=%s",
        creator_id,
        stored,
        skipped,
    )
    return {"stored": stored, "skipped": skipped}


async def synthesize_examples(
    *, creator_id: str, handle: Optional[str] = None, per_topic: int = 1
) -> Dict[str, int]:
    """Generate examples for topics real replies didn't cover.

    Marked unapproved so a coach can vet them; approved examples are preferred
    when the agent picks few-shots.
    """
    from app.services import creator_brain_retrieval as retrieval
    from app.services import creator_brain_topics

    profile = get_profile(creator_id) or {}
    tone = profile.get("tone") if isinstance(profile.get("tone"), dict) else {}
    if not tone:
        raise ValueError("no_tone_profile")

    stored = 0
    for topic in creator_brain_topics.TOPICS:
        if topic == "faq":
            continue
        label = creator_brain_topics.TOPIC_LABELS[topic]
        try:
            chunks = await retrieval.search(
                label, creator_id=creator_id, top_k=8, topics=[topic]
            )
        except Exception as exc:  # noqa: BLE001
            _log.warning("synthesize probe failed (%s): %s", topic, exc)
            continue
        if not chunks:
            continue

        question = f"What's your take on {label.lower()}?"
        try:
            raw = await llm_json.chat_json(
                _TONE_EXAMPLE_PROMPT,
                {
                    "creator_handle": handle or "",
                    "question": question,
                    "evidence": [c.text for c in chunks],
                    "voice_rules": tone.get("rules") or [],
                    "common_phrases": tone.get("common_phrases") or [],
                    "response_length": tone.get("response_length"),
                },
                label="creator_brain_tone_example",
                temperature=0.4,
                max_tokens=800,
            )
        except Exception as exc:  # noqa: BLE001
            _log.warning("synthesize example failed (%s): %s", topic, exc)
            continue
        answer = str((raw or {}).get("answer") or "").strip()
        if not answer:
            continue
        if _store_example(
            creator_id=creator_id,
            question=question,
            answer=answer,
            evidence=[c.chunk_id for c in chunks[:5]],
            topic=topic,
            source="synthesized",
            quality_score=0.6,
        ):
            stored += 1
        if stored >= per_topic * len(creator_brain_topics.TOPICS):
            break

    return {"stored": stored}


def select_examples(
    creator_id: str, *, topic: Optional[str] = None, limit: int = 3
) -> List[Dict[str, Any]]:
    """Few-shots for a prompt: same-topic first, then best overall."""
    supa = get_supabase()
    picked: List[Dict[str, Any]] = []
    seen: set[str] = set()

    def _add(rows: List[Dict[str, Any]]) -> None:
        for row in rows:
            key = str(row.get("id") or row.get("question"))
            if key in seen:
                continue
            seen.add(key)
            picked.append(row)

    if topic:
        _add(
            supa.table("creator_tone_examples")
            .select("*")
            .eq("creator_id", creator_id)
            .eq("topic", topic)
            .order("quality_score", desc=True)
            .limit(limit)
            .execute()
            .data
            or []
        )
    if len(picked) < limit:
        _add(
            supa.table("creator_tone_examples")
            .select("*")
            .eq("creator_id", creator_id)
            .order("quality_score", desc=True)
            .limit(limit * 2)
            .execute()
            .data
            or []
        )
    return picked[:limit]
