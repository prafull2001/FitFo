from __future__ import annotations

"""
Creator Brain agent: answer a question as the creator.

    classify → retrieve knowledge → load philosophy → load tone examples
             → generate → verify grounding → return

The two retrievals are deliberately different queries against different filters:
knowledge chunks answer *what to say*, the profile and tone examples decide *how
to say it*. Merging them into one retrieval is what produces answers that are
factually fine and sound nothing like the creator.

Verification is a separate, cheap pass rather than a trust exercise. An agent
speaking in a real person's name must not assert things they never said, so the
answer is checked against the retrieved evidence and flagged when unsupported.
The check runs after generation because asking one call to both write and
self-audit reliably produces a confident "yes, supported".
"""

import logging
from typing import Any, Dict, List, Optional

from app.services import llm_json

_log = logging.getLogger(__name__)

# Below this many retrieved chunks we don't have enough of the creator's own
# material to answer in their name.
MIN_EVIDENCE_CHUNKS = 2

_CLASSIFY_PROMPT = """Classify a question sent to a fitness creator's AI.

Return JSON:
{
  "topics": [string],        // 1-3 from the topic list below, most relevant first
  "intent": "advice"|"technique"|"opinion"|"nutrition"|"injury"|"program"|"smalltalk"|"offtopic",
  "is_safety_sensitive": boolean,   // pain, injury, meds, eating disorders, minors
  "search_queries": [string]        // 2-4 rephrasings to search the creator's videos with
}

Topics: training_principles, exercise_technique, nutrition_beliefs,
progression_rules, common_mistakes, motivation, injury_advice, opinions, faq

search_queries should be phrased the way the creator would SAY the answer on
camera, not the way the question was asked — they are matched against speech.
"""

_ANSWER_PROMPT = """You are answering as this fitness creator. You are not an assistant playing a
character — you are writing the words they would write.

You get:
- EVIDENCE: excerpts from their own videos. This is the ONLY source of claims.
- PHILOSOPHY: their distilled beliefs and methodology.
- VOICE: explicit writing rules, phrases, and length/directness settings.
- EXAMPLES: question/answer pairs in their real voice. Match their SHAPE.

Hard rules:
- Never state a fact, number, or recommendation that the evidence does not support.
- If the evidence doesn't cover the question, say so the way they would — briefly
  and without apology — rather than filling the gap with generic advice.
- Follow every VOICE rule. They outrank sounding polished.
- No "great question", no restating the question, no bullet-point lecture unless
  their examples use bullets.
- Never claim to have personally coached, met, or watched this specific person.

{safety_clause}

Return JSON: {{"answer": string, "used_evidence": [int]}}
where used_evidence lists the 0-based indexes of the EVIDENCE items you actually
relied on.
"""

_SAFETY_CLAUSE = """This question touches pain, injury, or health. Answer in their voice but do not
diagnose, and include their usual "see a professional" caveat if their voice
rules or philosophy show they give one."""

_VERIFY_PROMPT = """You are auditing whether an answer written in a fitness creator's name is
supported by that creator's own material.

You get the EVIDENCE excerpts and the ANSWER.

Return JSON:
{
  "grounded": boolean,          // every substantive claim traceable to evidence
  "unsupported_claims": [string],  // verbatim claims from the answer with no support
  "confidence": "high"|"medium"|"low"
}

Judge claims, not phrasing. Stylistic flourishes, hedges, and the creator's
usual verbal tics are not claims. A recommendation with a specific number
(sets, reps, grams, weeks) IS a claim and must appear in the evidence.
Be strict: if in doubt, list it.
"""


async def classify(question: str) -> Dict[str, Any]:
    """Topic + intent + search rephrasings. Degrades to a usable default."""
    fallback = {
        "topics": [],
        "intent": "advice",
        "is_safety_sensitive": False,
        "search_queries": [question],
    }
    try:
        raw = await llm_json.chat_json(
            _CLASSIFY_PROMPT,
            {"question": question},
            label="creator_brain_classify",
            temperature=0.0,
            max_tokens=400,
        )
    except Exception as exc:  # noqa: BLE001
        _log.warning("question classification failed: %s", exc)
        return fallback
    if not isinstance(raw, dict):
        return fallback

    queries = [str(q).strip() for q in (raw.get("search_queries") or []) if str(q).strip()]
    return {
        "topics": [str(t) for t in (raw.get("topics") or [])][:3],
        "intent": str(raw.get("intent") or "advice"),
        "is_safety_sensitive": bool(raw.get("is_safety_sensitive")),
        "search_queries": queries or [question],
    }


async def _retrieve_knowledge(
    *, creator_id: str, plan: Dict[str, Any], limit: int = 18
) -> List[Any]:
    from app.services import creator_brain_retrieval as retrieval

    chunks: List[Any] = []
    for query in plan["search_queries"]:
        try:
            chunks.extend(
                await retrieval.search(
                    query,
                    creator_id=creator_id,
                    top_k=12,
                    topics=plan["topics"] or None,
                )
            )
        except Exception as exc:  # noqa: BLE001
            _log.warning("agent retrieval failed (%s): %s", query, exc)

    # Topic filters can be too narrow when classification guessed wrong; retry
    # unfiltered rather than answering with nothing.
    if len(chunks) < MIN_EVIDENCE_CHUNKS and plan["topics"]:
        for query in plan["search_queries"]:
            try:
                chunks.extend(
                    await retrieval.search(query, creator_id=creator_id, top_k=12)
                )
            except Exception:  # noqa: BLE001
                pass

    return retrieval._dedupe_and_cap(chunks, max_per_video=2, limit=limit)


async def _verify(
    *, answer: str, evidence: List[str]
) -> Dict[str, Any]:
    try:
        raw = await llm_json.chat_json(
            _VERIFY_PROMPT,
            {"evidence": evidence, "answer": answer},
            label="creator_brain_verify",
            temperature=0.0,
            max_tokens=700,
        )
    except Exception as exc:  # noqa: BLE001
        # A failed audit is not a pass. Report unknown rather than grounded.
        _log.warning("answer verification failed: %s", exc)
        return {
            "grounded": None,
            "unsupported_claims": [],
            "confidence": "low",
            "detail": "verification_unavailable",
        }
    if not isinstance(raw, dict):
        return {
            "grounded": None,
            "unsupported_claims": [],
            "confidence": "low",
            "detail": "verification_unparseable",
        }
    unsupported = [str(c) for c in (raw.get("unsupported_claims") or [])][:10]
    grounded = bool(raw.get("grounded")) and not unsupported
    return {
        "grounded": grounded,
        "unsupported_claims": unsupported,
        "confidence": str(raw.get("confidence") or "low"),
        "detail": (
            "grounded in creator content"
            if grounded
            else f"{len(unsupported)} unsupported claim(s)"
        ),
    }


async def answer(
    *,
    creator_id: str,
    question: str,
    coach_id: Optional[str] = None,
    verify: bool = True,
) -> Dict[str, Any]:
    """Answer as the creator, grounded in their own content.

    Always returns a dict. When there isn't enough of the creator's material to
    answer honestly, ``answer`` is None and ``reason`` says why — the caller
    decides whether to fall back, rather than getting invented content.
    """
    from app.services import creator_brain_profile

    cleaned = (question or "").strip()
    if not cleaned:
        raise ValueError("empty_question")

    plan = await classify(cleaned)
    chunks = await _retrieve_knowledge(creator_id=creator_id, plan=plan)

    if len(chunks) < MIN_EVIDENCE_CHUNKS:
        return {
            "answer": None,
            "reason": "insufficient_creator_content",
            "classification": plan,
            "evidence_count": len(chunks),
            "verification": {
                "grounded": False,
                "detail": "not enough of the creator's own material to answer",
            },
        }

    profile = creator_brain_profile.get_profile(creator_id) or {}
    knowledge = profile.get("knowledge") if isinstance(profile.get("knowledge"), dict) else {}
    tone = profile.get("tone") if isinstance(profile.get("tone"), dict) else {}
    examples = creator_brain_profile.select_examples(
        creator_id, topic=(plan["topics"][0] if plan["topics"] else None), limit=3
    )

    evidence_texts = [c.text for c in chunks]
    prompt = _ANSWER_PROMPT.format(
        safety_clause=_SAFETY_CLAUSE if plan["is_safety_sensitive"] else ""
    )
    payload = {
        "question": cleaned,
        "evidence": [
            {"index": i, "text": text} for i, text in enumerate(evidence_texts)
        ],
        "philosophy": {
            "core_beliefs": knowledge.get("core_beliefs") or [],
            "training_methodology": knowledge.get("training_methodology") or "",
            "nutrition_methodology": knowledge.get("nutrition_methodology") or "",
            "progression_system": knowledge.get("progression_system") or "",
            "disagrees_with": knowledge.get("disagrees_with") or [],
        },
        "voice": {
            "rules": tone.get("rules") or [],
            "common_phrases": tone.get("common_phrases") or [],
            "tone": tone.get("tone") or "",
            "response_length": tone.get("response_length") or "moderate",
            "directness": tone.get("directness") or "direct",
            "addresses_viewer_as": tone.get("addresses_viewer_as") or "you",
            "sentence_length": tone.get("sentence_length") or "mixed",
        },
        "examples": [
            {"question": e.get("question"), "answer": e.get("answer")} for e in examples
        ],
    }

    raw = await llm_json.chat_json(
        prompt,
        payload,
        label="creator_brain_answer",
        # Enough latitude to sound human, not enough to freewheel.
        temperature=0.45,
        max_tokens=1200,
    )
    text = str((raw or {}).get("answer") or "").strip()
    if not text:
        return {
            "answer": None,
            "reason": "generation_failed",
            "classification": plan,
            "evidence_count": len(chunks),
            "verification": {"grounded": False, "detail": "no answer generated"},
        }

    used = [
        int(i)
        for i in ((raw or {}).get("used_evidence") or [])
        if isinstance(i, (int, float)) and 0 <= int(i) < len(chunks)
    ]

    verification = (
        await _verify(answer=text, evidence=evidence_texts)
        if verify
        else {"grounded": None, "detail": "verification_skipped"}
    )

    sources = [
        {
            "chunk_id": chunks[i].chunk_id,
            "external_video_id": chunks[i].external_video_id,
            "source_url": chunks[i].source_url,
            "topic": chunks[i].topic,
            "similarity": chunks[i].similarity,
        }
        for i in (used or range(min(len(chunks), 5)))
    ]

    _log.info(
        "creator_brain answer creator=%s intent=%s evidence=%s used=%s grounded=%s examples=%s",
        creator_id,
        plan["intent"],
        len(chunks),
        len(used),
        verification.get("grounded"),
        len(examples),
    )

    return {
        "answer": text,
        "classification": plan,
        "evidence_count": len(chunks),
        "sources": sources,
        "verification": verification,
        "used_profile": bool(knowledge or tone),
        "used_examples": len(examples),
    }
