"""Single canonical exercise resolution path for Fitfo.

Resolution order for resolve_exercise():
  1. Exact normalized alias match (confidence 1.0)
  2. Fuzzy alias match >= AUTO_MATCH_THRESHOLD (0.88)
  3. LLM semantic match (claude-haiku) — fires when fuzzy score < AUTO_MATCH_THRESHOLD
  4. Fuzzy score in [SUGGESTION_THRESHOLD, AUTO_MATCH_THRESHOLD) → save suggestion, return None
  5. Unmatched → save query; generic fallback only if allow_generic_fallback=True

resolve_closest_media_exercise() is a display-only fallback for form guides:
when a workout name does not resolve to a catalog exercise, it returns the
closest approved exercise that already has media.

Video fallback order for get_video_for_exercise():
  1. Exact exercise media (animation_path or poster_path)
  2. Similar exercise name with direct media
  3. Explicit fallback_ids in priority order
  4. Same movement_pattern + same primary_muscle_group
  5. Same primary_muscle_group
  6. Hardcoded generic category exercise
"""
from __future__ import annotations

import logging
import re
from dataclasses import dataclass
from difflib import SequenceMatcher
from functools import lru_cache
from typing import Optional, TYPE_CHECKING

_log = logging.getLogger(__name__)


@lru_cache(maxsize=1)
def _get_openai_client():
    """Reuse one OpenAI client (and its httpx connection pool) across calls.

    Constructing a client per resolve leaks sockets/FDs under load until GC.
    """
    from openai import OpenAI

    return OpenAI()

AUTO_MATCH_THRESHOLD = 0.88
SUGGESTION_THRESHOLD = 0.75
MEDIA_NAME_MATCH_THRESHOLD = 0.55

_WORD_RE = re.compile(r"[a-z0-9]+")
_LOW_SIGNAL_TOKENS = frozenset({
    "day",
    "workout",
    "exercise",
    "movement",
    "lift",
    "set",
    "sets",
    "rep",
    "reps",
})

# Generic fallback: category → exercise_id (must exist in DB)
_CATEGORY_FALLBACKS: dict[str, str] = {
    "chest": "push_up",
    "back": "db_row",
    "shoulders": "db_shoulder_press",
    "arms": "dumbbell_curl",
    "legs": "back_squat",
    "core": "plank",
    "cardio": "rowing_machine",
    "mobility": "worlds_greatest_stretch",
    "full_body": "farmers_walk",
}


@dataclass
class ResolvedExercise:
    exercise_id: str
    display_name: str
    confidence: float
    method: str               # "exact" | "fuzzy" | "unmatched"
    is_fallback: bool
    normalized_query: str
    matched_alias: Optional[str]
    needs_review: bool


@dataclass
class VideoResult:
    exercise_id: str                   # originally requested
    source_exercise_id: str            # whose media is used
    is_fallback: bool
    fallback_reason: Optional[str]     # None|"explicit_fallback"|
                                       # "similar_name"|
                                       # "same_movement_pattern_and_primary_muscle"|
                                       # "same_primary_muscle"|"generic_category"
    video_key: Optional[str]
    poster_path: Optional[str]
    animation_path: Optional[str]
    poster_url: Optional[str]
    animation_url: Optional[str]


class ExerciseResolver:
    """Single canonical exercise resolver.

    Pass _db for testing (a module-alike with list_exercises, get_alias_map, etc.).
    In production, _db defaults to the exercise_catalog_db module.
    """

    def __init__(self, _db=None):
        if _db is None:
            from app.services import exercise_catalog_db as _default_db
            _db = _default_db
        self._db = _db
        # Populated lazily on first resolve call, cleared by reload()
        self._alias_index: Optional[dict[str, tuple[str, str]]] = None
        self._alias_lists: Optional[dict[str, list[str]]] = None
        self._exercise_meta: Optional[dict[str, dict]] = None
        # LLM result cache: normalized_query → (exercise_id, display_name) | None
        self._llm_cache: dict[str, Optional[tuple[str, str]]] = {}

    # ── Public interface ──────────────────────────────────────────────────────

    def normalize_exercise_name(self, name: object) -> str:
        """Lowercase, strip punctuation, collapse whitespace."""
        if not isinstance(name, str):
            return ""
        return " ".join(_WORD_RE.findall(name.lower()))

    def resolve_exercise(
        self,
        name: str,
        source: Optional[str] = None,
        context: Optional[dict] = None,
        allow_generic_fallback: bool = False,
    ) -> Optional[ResolvedExercise]:
        norm = self.normalize_exercise_name(name)
        if not norm:
            return None

        self._ensure_index()

        # Step 1: Exact normalized alias match
        if norm in self._alias_index:
            exercise_id, matched_alias = self._alias_index[norm]
            meta = self._exercise_meta.get(exercise_id, {})
            return ResolvedExercise(
                exercise_id=exercise_id,
                display_name=meta.get("name", exercise_id),
                confidence=1.0,
                method="exact",
                is_fallback=False,
                normalized_query=norm,
                matched_alias=matched_alias,
                needs_review=False,
            )

        # Step 2: Fuzzy alias match
        best_id: Optional[str] = None
        best_score = 0.0
        best_alias: Optional[str] = None

        for eid, aliases in (self._alias_lists or {}).items():
            score, alias = self._fuzzy_score(norm, aliases)
            if score > best_score:
                best_score, best_alias, best_id = score, alias, eid

        if best_id and best_score >= AUTO_MATCH_THRESHOLD:
            meta = self._exercise_meta.get(best_id, {})
            return ResolvedExercise(
                exercise_id=best_id,
                display_name=meta.get("name", best_id),
                confidence=round(best_score, 4),
                method="fuzzy",
                is_fallback=False,
                normalized_query=norm,
                matched_alias=best_alias,
                needs_review=False,
            )

        # Step 3: LLM semantic match
        llm_match = self._llm_resolve(norm)
        if llm_match:
            llm_id, llm_name = llm_match
            return ResolvedExercise(
                exercise_id=llm_id,
                display_name=llm_name,
                confidence=0.85,
                method="llm",
                is_fallback=False,
                normalized_query=norm,
                matched_alias=None,
                needs_review=False,
            )

        # Step 4: Unmatched — save with or without a fuzzy suggestion
        if best_id and best_score >= SUGGESTION_THRESHOLD:
            self._db.save_unmatched_query(
                name, norm, round(best_score, 4),
                suggested_exercise_id=best_id,
                source=source,
            )
        else:
            self._db.save_unmatched_query(name, norm, round(best_score, 4), source=source)

        if allow_generic_fallback:
            category = (context or {}).get("category")
            fallback_id = _CATEGORY_FALLBACKS.get(category or "")
            if fallback_id and fallback_id in (self._exercise_meta or {}):
                meta = self._exercise_meta[fallback_id]
                return ResolvedExercise(
                    exercise_id=fallback_id,
                    display_name=meta.get("name", fallback_id),
                    confidence=0.0,
                    method="unmatched",
                    is_fallback=True,
                    normalized_query=norm,
                    matched_alias=None,
                    needs_review=True,
                )

        return None

    def get_video_for_exercise(self, exercise_id: str) -> Optional[VideoResult]:
        """5-step video fallback chain. Returns None only if no media exists anywhere."""
        # Step 1: Exact media
        ex = self._db.get_exercise_by_id(exercise_id)
        if ex is None:
            return None

        media = self._db.get_media_for_exercise(exercise_id)
        has_direct_media = bool(media and (media.get("animation_path") or media.get("poster_path")))
        media_quality = ex.get("media_match_quality")
        if has_direct_media and media_quality not in ("equipment_variant", "similar_movement"):
            return self._make_video_result(exercise_id, media, is_fallback=False, reason=None)

        # Step 2: Similar exercise name with direct media
        name_match = self._find_closest_media_exercise(
            ex.get("name") or exercise_id,
            exclude_id=exercise_id,
            min_score=MEDIA_NAME_MATCH_THRESHOLD,
        )
        if name_match:
            matched_id, _score, _alias = name_match
            m = self._db.get_media_for_exercise(matched_id)
            if m and (m.get("animation_path") or m.get("poster_path")):
                return self._make_video_result(exercise_id, m, is_fallback=True,
                                               reason="similar_name")

        # Step 3: Explicit fallback_ids
        for fallback_id in self._db.get_fallbacks_for_exercise(exercise_id):
            m = self._db.get_media_for_exercise(fallback_id)
            if m and (m.get("animation_path") or m.get("poster_path")):
                return self._make_video_result(exercise_id, m, is_fallback=True,
                                               reason="explicit_fallback")

        if has_direct_media:
            return self._make_video_result(exercise_id, media, is_fallback=False, reason=None)

        # Step 4: Same movement_pattern + same primary_muscle_group
        mp = ex.get("movement_pattern")
        pmg = ex.get("primary_muscle_group")
        if mp and pmg:
            m = self._db.find_exercise_with_media_by_pattern_and_muscle(
                mp, pmg, exclude_id=exercise_id, require_pattern_match=True
            )
            if m:
                return self._make_video_result(exercise_id, m, is_fallback=True,
                                               reason="same_movement_pattern_and_primary_muscle")

        # Step 5: Same primary_muscle_group only
        if pmg:
            m = self._db.find_exercise_with_media_by_pattern_and_muscle(
                mp or "", pmg, exclude_id=exercise_id, require_pattern_match=False
            )
            if m:
                return self._make_video_result(exercise_id, m, is_fallback=True,
                                               reason="same_primary_muscle")

        # Step 6: Generic category
        category = ex.get("category") or ex.get("coarse_group", "")
        fallback_id = _CATEGORY_FALLBACKS.get(category)
        if fallback_id and fallback_id != exercise_id:
            m = self._db.get_media_for_exercise(fallback_id)
            if m and (m.get("animation_path") or m.get("poster_path")):
                return self._make_video_result(exercise_id, m, is_fallback=True,
                                               reason="generic_category")

        return None

    def find_form_guide_source_exercise(self, exercise_id: str) -> Optional[str]:
        """Return an exercise id whose written form guide can backfill a sparse row."""
        ex = self._db.get_exercise_by_id(exercise_id)
        if ex is None:
            return None
        if self._row_has_form_guide(ex):
            return exercise_id

        self._ensure_index()

        name_match = self._find_closest_media_exercise(
            ex.get("name") or exercise_id,
            exclude_id=exercise_id,
            min_score=MEDIA_NAME_MATCH_THRESHOLD,
        )
        if name_match:
            matched_id, _, _ = name_match
            candidate = self._db.get_exercise_by_id(matched_id)
            if candidate and self._row_has_form_guide(candidate):
                return matched_id

        for fallback_id in self._db.get_fallbacks_for_exercise(exercise_id):
            candidate = self._db.get_exercise_by_id(fallback_id)
            if candidate and self._row_has_form_guide(candidate):
                return fallback_id

        mp = ex.get("movement_pattern")
        pmg = ex.get("primary_muscle_group")
        if mp and pmg:
            matched_id = self._find_form_guide_by_pattern_and_muscle(
                mp,
                pmg,
                exclude_id=exercise_id,
                require_pattern_match=True,
            )
            if matched_id:
                return matched_id

        if pmg:
            matched_id = self._find_form_guide_by_pattern_and_muscle(
                mp or "",
                pmg,
                exclude_id=exercise_id,
                require_pattern_match=False,
            )
            if matched_id:
                return matched_id

        return None

    def resolve_closest_media_exercise(
        self,
        name: str,
        min_score: float = MEDIA_NAME_MATCH_THRESHOLD,
    ) -> Optional[ResolvedExercise]:
        """Return the closest direct-media exercise for display-only form guide fallback."""
        match = self._find_closest_media_exercise(name, min_score=min_score)
        if not match:
            return None

        exercise_id, score, matched_alias = match
        meta = (self._exercise_meta or {}).get(exercise_id, {})
        return ResolvedExercise(
            exercise_id=exercise_id,
            display_name=meta.get("name", exercise_id),
            confidence=round(score, 4),
            method="closest_media",
            is_fallback=True,
            normalized_query=self.normalize_exercise_name(name),
            matched_alias=matched_alias,
            needs_review=True,
        )

    def reload(self) -> None:
        """Clear in-memory alias index and LLM cache. Rebuilt on next resolve_exercise() call."""
        self._alias_index = None
        self._alias_lists = None
        self._exercise_meta = None
        self._llm_cache = {}
        _log.info("exercise_resolver: alias index cleared")

    # ── Private helpers ───────────────────────────────────────────────────────

    def _ensure_index(self) -> None:
        if self._alias_index is not None:
            return
        exercises = self._db.list_exercises()
        ids = [e["id"] for e in exercises]
        alias_map = self._db.get_alias_map(ids)

        self._alias_index = {}
        self._alias_lists = {}
        self._exercise_meta = {}

        for ex in exercises:
            eid = ex["id"]
            self._exercise_meta[eid] = ex
            aliases = alias_map.get(eid, [])
            self._alias_lists[eid] = aliases
            for alias_text in aliases:
                norm = self.normalize_exercise_name(alias_text)
                if norm and norm not in self._alias_index:
                    self._alias_index[norm] = (eid, alias_text)

    def _llm_resolve(self, query_norm: str) -> Optional[tuple[str, str]]:
        """Ask GPT-4o-mini to semantically match query to an exercise. Cached per query."""
        if query_norm in self._llm_cache:
            return self._llm_cache[query_norm]

        result: Optional[tuple[str, str]] = None
        try:
            exercise_lines = "\n".join(
                f"{eid}: {meta.get('name', eid)}"
                for eid, meta in (self._exercise_meta or {}).items()
            )
            client = _get_openai_client()
            response = client.chat.completions.create(
                model="gpt-4o-mini",
                max_tokens=32,
                temperature=0,
                messages=[{
                    "role": "user",
                    "content": (
                        "Match this exercise name to the closest exercise in the list below.\n"
                        "Reply with ONLY the ID (the part before the colon), or \"none\" if there is no reasonable match.\n\n"
                        f'Query: "{query_norm}"\n\n'
                        f"Exercises:\n{exercise_lines}"
                    ),
                }],
            )
            matched_id = response.choices[0].message.content.strip().strip('"').lower().replace(" ", "_")
            if matched_id != "none" and matched_id in (self._exercise_meta or {}):
                meta = self._exercise_meta[matched_id]
                result = (matched_id, meta.get("name", matched_id))
                _log.info("exercise_resolver: LLM matched %r → %s", query_norm, matched_id)
        except Exception as exc:
            _log.warning("exercise_resolver: LLM fallback failed: %s", exc)

        self._llm_cache[query_norm] = result
        return result

    def _fuzzy_score(self, query_norm: str, aliases: list[str]) -> tuple[float, str]:
        """Return (best_score, matched_alias) across all aliases."""
        q_tokens = set(query_norm.split())
        if not q_tokens:
            return 0.0, ""
        best_score = 0.0
        best_alias = ""
        for alias_text in aliases:
            norm = self.normalize_exercise_name(alias_text)
            if not norm:
                continue
            c_tokens = set(norm.split())
            union = q_tokens | c_tokens
            jaccard = len(q_tokens & c_tokens) / len(union) if union else 0.0
            ratio = SequenceMatcher(None, query_norm, norm).ratio()
            score = 0.6 * jaccard + 0.4 * ratio
            if score > best_score:
                best_score, best_alias = score, alias_text
        return best_score, best_alias

    def _find_closest_media_exercise(
        self,
        query: str,
        exclude_id: Optional[str] = None,
        min_score: float = MEDIA_NAME_MATCH_THRESHOLD,
    ) -> Optional[tuple[str, float, str]]:
        query_norm = self.normalize_exercise_name(query)
        if not query_norm:
            return None

        self._ensure_index()

        best_id: Optional[str] = None
        best_score = 0.0
        best_alias = ""

        for eid, meta in (self._exercise_meta or {}).items():
            if eid == exclude_id:
                continue
            if not (meta.get("animation_path") or meta.get("poster_path")):
                continue
            score, alias = self._media_name_score(query_norm, (self._alias_lists or {}).get(eid, []))
            if score > best_score:
                best_id, best_score, best_alias = eid, score, alias

        if best_id and best_score >= min_score:
            return best_id, best_score, best_alias
        return None

    def _media_name_score(self, query_norm: str, aliases: list[str]) -> tuple[float, str]:
        """Name score that favors short user names contained in longer catalog names."""
        q_tokens = self._signal_tokens(query_norm)
        if not q_tokens:
            return 0.0, ""

        best_score = 0.0
        best_alias = ""
        q_set = set(q_tokens)

        for alias_text in aliases:
            norm = self.normalize_exercise_name(alias_text)
            c_tokens = self._signal_tokens(norm)
            if not c_tokens:
                continue

            c_set = set(c_tokens)
            overlap = q_set & c_set
            if not overlap:
                continue

            coverage = len(overlap) / len(q_set)
            jaccard = len(overlap) / len(q_set | c_set)
            ratio = SequenceMatcher(None, query_norm, norm).ratio()
            score = (0.5 * coverage) + (0.25 * jaccard) + (0.25 * ratio)
            if coverage == 1.0 and len(q_set) >= 2:
                score += 0.05

            if score > best_score:
                best_score, best_alias = score, alias_text

        return best_score, best_alias

    @staticmethod
    def _signal_tokens(norm: str) -> list[str]:
        return [token for token in norm.split() if token not in _LOW_SIGNAL_TOKENS]

    @staticmethod
    def _row_has_form_guide(row: dict) -> bool:
        for field in ("benefits", "step_instructions", "common_mistakes", "about"):
            value = row.get(field)
            if value is None or value == "" or value == []:
                continue
            return True
        return False

    def _find_form_guide_by_pattern_and_muscle(
        self,
        movement_pattern: str,
        primary_muscle_group: str,
        *,
        exclude_id: str,
        require_pattern_match: bool,
    ) -> Optional[str]:
        media = self._db.find_exercise_with_media_by_pattern_and_muscle(
            movement_pattern,
            primary_muscle_group,
            exclude_id=exclude_id,
            require_pattern_match=require_pattern_match,
        )
        if not media:
            return None
        candidate = self._db.get_exercise_by_id(media["exercise_id"])
        if candidate and self._row_has_form_guide(candidate):
            return media["exercise_id"]
        return None

    @staticmethod
    def _make_video_result(
        exercise_id: str,
        media: dict,
        is_fallback: bool,
        reason: Optional[str],
    ) -> VideoResult:
        return VideoResult(
            exercise_id=exercise_id,
            source_exercise_id=media.get("exercise_id", exercise_id),
            is_fallback=is_fallback,
            fallback_reason=reason,
            video_key=media.get("video_key"),
            poster_path=media.get("poster_path"),
            animation_path=media.get("animation_path"),
            poster_url=media.get("poster_url"),
            animation_url=media.get("animation_url"),
        )


# ── Module-level singleton ────────────────────────────────────────────────────

_resolver: Optional[ExerciseResolver] = None


def get_resolver() -> ExerciseResolver:
    global _resolver
    if _resolver is None:
        _resolver = ExerciseResolver()
    return _resolver
