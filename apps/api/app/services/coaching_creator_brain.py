"""Creator Brain: distill a creator's content into their coaching ruleset.

One click on the coach dashboard kicks off a background build:

  1. Scrape the coach's TikTok profile (Apify, captions for up to ~100 recent
     videos — the same actor/cost model as the corpus pipeline).
  2. Whisper-transcribe the top-N most-viewed videos so the brain captures
     what the creator actually *says*, not just captions.
  3. One JSON-mode LLM call distills everything into eight fixed sections:
     programming philosophy, exercise preferences, progression rules,
     nutrition philosophy, communication tone, injury modifications,
     beginner-vs-advanced decision rules, and things they never recommend.

The result lives in ``coaching_creator_brain`` (one row per coach) and is the
approved knowledge layer downstream agents (program AI, reply suggestions)
can read from. Currently gated to Jacob & Nuno via the shared
``coaching_cohort`` allowlist; more sources (IG/YouTube/PDFs/check-ins) bolt
onto the same corpus + sections contract later.
"""

from __future__ import annotations

import asyncio
import logging
import os
import re
from datetime import datetime, timezone
from typing import Any, Dict, List, Mapping, Optional

from app.services import apify_tiktok_profile, coaching_cohort, llm_json, transcribe_only
from app.services.coaching_db import get_coaching_supabase

_LOG = logging.getLogger(__name__)

_TABLE = "coaching_creator_brain"
_MAX_CAPTIONS = 100
_CAPTION_CHARS = 220
_TRANSCRIPT_CHARS = 4000
_STALE_RUNNING_MINUTES = 25

SECTION_ORDER = [
    ("programming_philosophy", "Programming philosophy"),
    ("exercise_preferences", "Exercise preferences"),
    ("progression_rules", "Progression rules"),
    ("nutrition_philosophy", "Nutrition philosophy"),
    ("communication_tone", "Communication tone"),
    ("injury_modifications", "Injury modification rules"),
    ("beginner_vs_advanced", "Beginner vs advanced decision rules"),
    ("never_recommends", "Things they never recommend"),
]

_SYSTEM_PROMPT = """You are building a fitness creator's "Creator Brain": the decision-making system behind their coaching, distilled from their own content (TikTok captions and video transcripts).

Extract ONLY what the source material supports. This brain later drives agents that act in the creator's name, so a wrong rule is worse than a missing one:
- Never invent rules, preferences, or opinions that aren't evidenced.
- Prefer the creator's own words and phrasing in points and evidence quotes.
- If a section has little or no support, return an empty points list and say so in the summary.

Return JSON with exactly these keys, each an object {"summary": string, "points": string[], "evidence": string[], "confidence": "high"|"medium"|"low"}:
- programming_philosophy: how they structure training (splits, volume, frequency, intensity beliefs)
- exercise_preferences: movements they favor or emphasize, cues, equipment leanings
- progression_rules: how they progress load/reps/difficulty over time
- nutrition_philosophy: how they approach diet, calories, protein, flexibility
- communication_tone: how they talk — vocabulary, energy, catchphrases, formality (evidence = verbatim phrases)
- injury_modifications: how they adjust training around pain or injuries
- beginner_vs_advanced: how their advice differs by experience level
- never_recommends: things they explicitly warn against or refuse to program

points: max 8 per section, each one specific, self-contained rule or preference.
evidence: max 3 short verbatim quotes from the source that back the section.
summary: 1-2 sentences.
"""


class CreatorBrainError(RuntimeError):
    pass


def is_enabled_for(coach: Mapping[str, Any]) -> bool:
    """Creator Brain is Jacob & Nuno only for now."""
    if coaching_cohort._is_jacob_nuno_coach(dict(coach)):
        return True
    coach_id = str(coach.get("id") or "")
    if not coach_id or coach.get("email"):
        return False
    # Token auth often returns only {id, handle}; load email for allowlist checks.
    try:
        rows = (
            get_coaching_supabase()
            .table("coaching_coaches")
            .select("id, handle, email")
            .eq("id", coach_id)
            .limit(1)
            .execute()
            .data
            or []
        )
    except Exception:
        return False
    if not rows:
        return False
    return coaching_cohort._is_jacob_nuno_coach(rows[0])


def default_handle(coach: Mapping[str, Any]) -> Optional[str]:
    """Best-guess TikTok handle from the coach's profile links."""
    url = str(coach.get("tiktok_url") or "").strip()
    if not url:
        coach_id = str(coach.get("id") or "")
        if coach_id:
            try:
                rows = (
                    get_coaching_supabase()
                    .table("coaching_coaches")
                    .select("tiktok_url")
                    .eq("id", coach_id)
                    .limit(1)
                    .execute()
                    .data
                    or []
                )
                if rows:
                    url = str(rows[0].get("tiktok_url") or "").strip()
            except Exception:
                pass
    match = re.search(r"tiktok\.com/@([\w.\-]+)", url, re.IGNORECASE)
    if match:
        return match.group(1)
    if url and re.fullmatch(r"@?[\w.\-]+", url):
        return url.lstrip("@")
    return None


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _row(coach_id: str) -> Optional[Dict[str, Any]]:
    rows = (
        get_coaching_supabase()
        .table(_TABLE)
        .select("*")
        .eq("coach_id", coach_id)
        .limit(1)
        .execute()
        .data
        or []
    )
    return rows[0] if rows else None


def _upsert(coach_id: str, patch: Dict[str, Any]) -> Dict[str, Any]:
    payload = {"coach_id": coach_id, "updated_at": _now_iso(), **patch}
    res = (
        get_coaching_supabase()
        .table(_TABLE)
        .upsert(payload, on_conflict="coach_id")
        .execute()
    )
    return res.data[0] if res.data else payload


def serialize(row: Optional[Mapping[str, Any]]) -> Dict[str, Any]:
    if not row:
        return {"status": "idle", "sections": None}
    return {
        "status": row.get("status") or "idle",
        "source_handle": row.get("source_handle"),
        "source_stats": row.get("source_stats"),
        "sections": row.get("sections"),
        "error": row.get("error"),
        "started_at": row.get("started_at"),
        "generated_at": row.get("generated_at"),
    }


def get_brain(coach_id: str) -> Dict[str, Any]:
    try:
        return serialize(_row(coach_id))
    except Exception as exc:  # noqa: BLE001 — a missing table must not hide the tab
        _LOG.warning(
            "creator brain read failed for %s (migration 122 applied?): %s", coach_id, exc
        )
        return {"status": "idle", "sections": None, "storage_ready": False}


def _running_recently(row: Optional[Mapping[str, Any]]) -> bool:
    if not row or row.get("status") != "running":
        return False
    started = str(row.get("started_at") or "")
    try:
        started_at = datetime.fromisoformat(started.replace("Z", "+00:00"))
    except ValueError:
        return False
    age_minutes = (datetime.now(timezone.utc) - started_at).total_seconds() / 60.0
    return age_minutes < _STALE_RUNNING_MINUTES


def start_build(coach: Mapping[str, Any], handle: Optional[str]) -> Dict[str, Any]:
    """Mark the build running (idempotency gate). Raises on bad input."""
    coach_id = str(coach["id"])
    cleaned = (handle or "").strip().lstrip("@")
    if not cleaned:
        cleaned = default_handle(coach) or ""
    if not cleaned or not re.fullmatch(r"[\w.\-]+", cleaned):
        raise CreatorBrainError("tiktok_handle_required")

    existing = _row(coach_id)
    if _running_recently(existing):
        raise CreatorBrainError("build_already_running")

    row = _upsert(
        coach_id,
        {
            "status": "running",
            "source_handle": cleaned,
            "source_stats": {"stage": "scraping", "videos_found": 0, "transcribed": 0},
            "error": None,
            "started_at": _now_iso(),
        },
    )
    return serialize(row)


def _transcribe_target() -> int:
    try:
        return max(0, int(os.environ.get("CREATOR_BRAIN_TRANSCRIBE_COUNT") or 8))
    except ValueError:
        return 8


def _play_count(item: Mapping[str, Any]) -> int:
    for key in ("playCount", "play_count", "plays", "viewCount"):
        try:
            return int(item.get(key) or 0)
        except (TypeError, ValueError):
            continue
    return 0


async def _gather_corpus(coach_id: str, handle: str) -> Dict[str, Any]:
    videos = await apify_tiktok_profile.fetch_profile_videos(handle)
    if not videos:
        raise CreatorBrainError("no_videos_found")

    captions: List[str] = []
    for item in videos[:_MAX_CAPTIONS]:
        caption = apify_tiktok_profile.pick_caption(item)
        if caption:
            captions.append(caption[:_CAPTION_CHARS])

    ranked = sorted(videos, key=_play_count, reverse=True)
    target = _transcribe_target()
    _upsert(
        coach_id,
        {
            "source_stats": {
                "stage": "transcribing",
                "videos_found": len(videos),
                "captions": len(captions),
                "transcribe_target": target,
                "transcribed": 0,
            }
        },
    )

    transcripts: List[str] = []
    attempted = 0
    for item in ranked:
        if len(transcripts) >= target or attempted >= target * 2:
            break
        url = apify_tiktok_profile.pick_video_url(item)
        if not url:
            continue
        attempted += 1
        try:
            result = await transcribe_only.transcribe_tiktok_url(url)
        except transcribe_only.TranscribeOnlyError as exc:
            _LOG.info("creator brain transcript failed for %s: %s", url, exc)
            continue
        if result.text.strip():
            transcripts.append(result.text.strip()[:_TRANSCRIPT_CHARS])
            _upsert(
                coach_id,
                {
                    "source_stats": {
                        "stage": "transcribing",
                        "videos_found": len(videos),
                        "captions": len(captions),
                        "transcribe_target": target,
                        "transcribed": len(transcripts),
                    }
                },
            )

    return {
        "videos_found": len(videos),
        "captions": captions,
        "transcripts": transcripts,
    }


def _normalize_sections(raw: Mapping[str, Any]) -> Dict[str, Any]:
    sections: Dict[str, Any] = {}
    for key, title in SECTION_ORDER:
        value = raw.get(key)
        value = value if isinstance(value, Mapping) else {}
        points = [
            str(p).strip()[:300]
            for p in (value.get("points") if isinstance(value.get("points"), list) else [])
            if str(p).strip()
        ][:8]
        evidence = [
            str(q).strip()[:200]
            for q in (value.get("evidence") if isinstance(value.get("evidence"), list) else [])
            if str(q).strip()
        ][:3]
        confidence = str(value.get("confidence") or "low").strip().lower()
        if confidence not in ("high", "medium", "low"):
            confidence = "low"
        sections[key] = {
            "title": title,
            "summary": str(value.get("summary") or "").strip()[:500],
            "points": points,
            "evidence": evidence,
            "confidence": confidence,
        }
    return sections


async def run_build(coach_id: str, handle: str) -> None:
    """The background build. Never raises — failures land on the row."""
    try:
        corpus = await _gather_corpus(coach_id, handle)

        _upsert(
            coach_id,
            {
                "source_stats": {
                    "stage": "distilling",
                    "videos_found": corpus["videos_found"],
                    "captions": len(corpus["captions"]),
                    "transcribed": len(corpus["transcripts"]),
                }
            },
        )

        payload = {
            "creator_tiktok_handle": handle,
            "video_captions": corpus["captions"],
            "video_transcripts": corpus["transcripts"],
        }
        raw = await llm_json.chat_json(
            _SYSTEM_PROMPT,
            payload,
            label="creator_brain",
            temperature=0.3,
            max_tokens=4000,
        )
        sections = _normalize_sections(raw)
        if not any(section["points"] or section["summary"] for section in sections.values()):
            raise CreatorBrainError("distillation_empty")

        _upsert(
            coach_id,
            {
                "status": "completed",
                "sections": sections,
                "error": None,
                "generated_at": _now_iso(),
                "source_stats": {
                    "stage": "done",
                    "videos_found": corpus["videos_found"],
                    "captions": len(corpus["captions"]),
                    "transcribed": len(corpus["transcripts"]),
                },
            },
        )
        _LOG.info(
            "creator brain built for coach %s (@%s): %d captions, %d transcripts",
            coach_id,
            handle,
            len(corpus["captions"]),
            len(corpus["transcripts"]),
        )
    except asyncio.CancelledError:  # server shutdown mid-build
        raise
    except Exception as exc:  # noqa: BLE001 — background task must not crash the loop
        _LOG.warning("creator brain build failed for coach %s: %s", coach_id, exc)
        detail = str(exc)[:300] or "build_failed"
        try:
            _upsert(coach_id, {"status": "failed", "error": detail})
        except Exception:  # noqa: BLE001
            _LOG.exception("creator brain: could not record failure for %s", coach_id)
