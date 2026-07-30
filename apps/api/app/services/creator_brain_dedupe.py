from __future__ import annotations

"""
Semantic novelty for Creator Brain rules.

A rule is only worth adding if it says something the brain doesn't already say.
Exact-string comparison doesn't get close to that:

    "Train each muscle 2x/week"
    "Hit every muscle group twice weekly"
    "Every muscle gets hit two times per week"

Three strings, one rule. String matching keeps all three and the section fills up
with restatements while looking like it's learning.

So novelty is decided by embedding cosine similarity against every existing rule,
with a cheap lexical prefilter first (token overlap) to avoid embedding calls for
the obvious cases. Both gates must pass for a candidate to count as new.

Used by the section merge in ``coaching_creator_brain`` and available to any
other path that appends rules.
"""

import logging
import math
import os
import re
from dataclasses import dataclass
from typing import Any, Dict, List, Optional, Sequence

from app.services import embeddings

_log = logging.getLogger(__name__)

# Cosine similarity at or above this and the candidate is a restatement.
# 0.88 is deliberately strict: two genuinely different rules about the same
# exercise still land around 0.75-0.85, and a wrong merge silently loses a real
# rule, which is worse than keeping a near-duplicate.
DEFAULT_SIMILARITY_THRESHOLD = 0.88

# Jaccard overlap on content words above which we treat it as a duplicate
# without spending an embedding call.
_LEXICAL_SHORTCUT = 0.8

_STOPWORDS = frozenset(
    """a an and are as at be but by do does for from get gets has have how i if in
    is it its just like more most not of on or should so than that the their them
    then there these they this to too use uses using very was what when which who
    will with you your""".split()
)

_WORD_RE = re.compile(r"[a-z0-9]+")


def similarity_threshold() -> float:
    try:
        return float(
            (os.environ.get("CREATOR_BRAIN_RULE_SIMILARITY") or "").strip()
            or DEFAULT_SIMILARITY_THRESHOLD
        )
    except (TypeError, ValueError):
        return DEFAULT_SIMILARITY_THRESHOLD


@dataclass
class NoveltyResult:
    """Which candidates are new, and what each rejected one duplicated."""

    novel: List[str]
    duplicates: List[Dict[str, Any]]

    @property
    def added_count(self) -> int:
        return len(self.novel)


def _tokens(text: str) -> set[str]:
    return {
        word
        for word in _WORD_RE.findall((text or "").lower())
        if word not in _STOPWORDS and len(word) > 2
    }


def lexical_overlap(a: str, b: str) -> float:
    """Jaccard overlap on content words. Cheap first pass."""
    ta, tb = _tokens(a), _tokens(b)
    if not ta or not tb:
        return 0.0
    return len(ta & tb) / len(ta | tb)


def _cosine(a: Sequence[float], b: Sequence[float]) -> float:
    dot = 0.0
    norm_a = 0.0
    norm_b = 0.0
    for x, y in zip(a, b):
        dot += x * y
        norm_a += x * x
        norm_b += y * y
    if norm_a <= 0 or norm_b <= 0:
        return 0.0
    return dot / (math.sqrt(norm_a) * math.sqrt(norm_b))


def _normalize(text: str) -> str:
    return " ".join((text or "").split()).strip()


async def filter_novel(
    candidates: Sequence[str],
    existing: Sequence[str],
    *,
    threshold: Optional[float] = None,
) -> NoveltyResult:
    """Keep only candidates that say something ``existing`` doesn't.

    Candidates are also compared against each other, so one batch can't add three
    phrasings of the same new rule.

    Degrades safely: if embedding fails, falls back to the lexical gate alone
    rather than dropping everything or accepting everything.
    """
    limit = threshold if threshold is not None else similarity_threshold()

    cleaned: List[str] = []
    seen_exact: set[str] = set()
    for candidate in candidates:
        text = _normalize(candidate)
        if not text:
            continue
        key = text.lower()
        if key in seen_exact:
            continue
        seen_exact.add(key)
        cleaned.append(text)

    if not cleaned:
        return NoveltyResult(novel=[], duplicates=[])

    existing_clean = [_normalize(e) for e in existing if _normalize(e)]
    existing_lookup = {e.lower() for e in existing_clean}

    # ── pass 1: exact + lexical ──────────────────────────────────────────
    survivors: List[str] = []
    duplicates: List[Dict[str, Any]] = []
    for candidate in cleaned:
        if candidate.lower() in existing_lookup:
            duplicates.append(
                {"candidate": candidate, "duplicate_of": candidate, "reason": "exact", "similarity": 1.0}
            )
            continue
        hit = next(
            (
                e
                for e in existing_clean
                if lexical_overlap(candidate, e) >= _LEXICAL_SHORTCUT
            ),
            None,
        )
        if hit:
            duplicates.append(
                {
                    "candidate": candidate,
                    "duplicate_of": hit,
                    "reason": "lexical",
                    "similarity": round(lexical_overlap(candidate, hit), 3),
                }
            )
            continue
        survivors.append(candidate)

    if not survivors:
        return NoveltyResult(novel=[], duplicates=duplicates)

    # ── pass 2: embeddings ───────────────────────────────────────────────
    if not existing_clean:
        # Nothing to compare against, but candidates still need de-duping
        # against each other.
        return await _dedupe_within_batch(survivors, duplicates, limit)

    try:
        vectors = await embeddings.embed_texts(list(survivors) + list(existing_clean))
    except Exception as exc:  # noqa: BLE001
        _log.warning(
            "rule novelty embedding failed; falling back to lexical gate only: %s", exc
        )
        return NoveltyResult(novel=survivors, duplicates=duplicates)

    candidate_vecs = [v.vector for v in vectors[: len(survivors)]]
    existing_vecs = [v.vector for v in vectors[len(survivors) :]]

    novel: List[str] = []
    accepted_vecs: List[List[float]] = []
    for text, vec in zip(survivors, candidate_vecs):
        best_sim = 0.0
        best_match = ""
        for existing_text, existing_vec in zip(existing_clean, existing_vecs):
            sim = _cosine(vec, existing_vec)
            if sim > best_sim:
                best_sim = sim
                best_match = existing_text
        # Also guard against two phrasings of the same new rule in one batch.
        for accepted_text, accepted_vec in zip(novel, accepted_vecs):
            sim = _cosine(vec, accepted_vec)
            if sim > best_sim:
                best_sim = sim
                best_match = accepted_text

        if best_sim >= limit:
            duplicates.append(
                {
                    "candidate": text,
                    "duplicate_of": best_match,
                    "reason": "semantic",
                    "similarity": round(best_sim, 3),
                }
            )
            continue
        novel.append(text)
        accepted_vecs.append(vec)

    return NoveltyResult(novel=novel, duplicates=duplicates)


async def _dedupe_within_batch(
    survivors: List[str], duplicates: List[Dict[str, Any]], limit: float
) -> NoveltyResult:
    """First-ever run: only intra-batch duplicates to remove."""
    if len(survivors) < 2:
        return NoveltyResult(novel=survivors, duplicates=duplicates)
    try:
        vectors = await embeddings.embed_texts(survivors)
    except Exception as exc:  # noqa: BLE001
        _log.warning("intra-batch novelty embedding failed: %s", exc)
        return NoveltyResult(novel=survivors, duplicates=duplicates)

    novel: List[str] = []
    accepted: List[List[float]] = []
    for text, result in zip(survivors, vectors):
        best_sim = 0.0
        best_match = ""
        for accepted_text, accepted_vec in zip(novel, accepted):
            sim = _cosine(result.vector, accepted_vec)
            if sim > best_sim:
                best_sim = sim
                best_match = accepted_text
        if best_sim >= limit:
            duplicates.append(
                {
                    "candidate": text,
                    "duplicate_of": best_match,
                    "reason": "semantic",
                    "similarity": round(best_sim, 3),
                }
            )
            continue
        novel.append(text)
        accepted.append(result.vector)
    return NoveltyResult(novel=novel, duplicates=duplicates)


def merge_points(
    existing: Sequence[str],
    novel: Sequence[str],
    *,
    limit: Optional[int] = None,
) -> List[str]:
    """Combine existing and new rules without ever discarding a new one.

    ``limit=None`` (default) keeps every rule — sections can grow without a
    hard cap. When a positive ``limit`` is set, new rules are guaranteed a
    place: if the combined list overflows, the OLDEST existing rules are
    dropped instead. Newest-wins keeps the brain tracking what the creator
    says now rather than freezing on their back catalogue.

    ``limit <= 0`` yields an empty list (explicit truncate-to-nothing).
    """
    novel_list = [_normalize(p) for p in novel if _normalize(p)]
    existing_list = [_normalize(p) for p in existing if _normalize(p)]

    if limit is None:
        return existing_list + novel_list
    if limit <= 0:
        return []
    # A batch that somehow produced more new rules than the whole budget: keep
    # the most recent ones.
    if len(novel_list) >= limit:
        return novel_list[-limit:]

    room = limit - len(novel_list)
    kept_existing = existing_list[-room:] if room > 0 else []
    return kept_existing + novel_list
