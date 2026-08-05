"""Creator Brain: distill a creator's content into their coaching ruleset.

Coach-driven batches (default 10 videos per click):

  1. First Connect scrapes/transcribes up to 10 videos and distills eight sections.
  2. After each batch finishes, the coach can click "Learn 10 more" for the next
     unread posts — and background sync keeps learning on a schedule
     (disable with CREATOR_BRAIN_AUTO_SYNC=0).

The result lives in ``coaching_creator_brain`` (one row per coach).
"""

from __future__ import annotations

import asyncio
import logging
import os
import re
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Mapping, Optional, Set

from app.services import apify_tiktok_profile, llm_json, transcribe_only
from app.services.coaching_db import get_coaching_supabase

_LOG = logging.getLogger(__name__)

_TABLE = "coaching_creator_brain"
_MAX_CAPTIONS = 100
# Manual batch size — each Connect / Learn-more click processes this many videos.
_VIDEO_BATCH = 10
# When looking for *new* posts, fetch a wider recent window then keep `_VIDEO_BATCH`.
_INCREMENTAL_FETCH_LIMIT = 40
_MAX_SCRAPED_SAMPLES = 12
_CAPTION_CHARS = 220
_TRANSCRIPT_CHARS = 4000
_STALE_RUNNING_MINUTES = 25
_STALL_PROGRESS_MINUTES = 3
_TRANSCRIBE_WALL_SEC = 480.0
_TRANSCRIBE_CONCURRENCY = 3
_MAX_INGESTED_IDS = 300
_SYNC_INTERVAL_HOURS = 12
_SYNC_BATCH_LIMIT = 3
_SNIPPET_CHARS = 160
_MAX_SNIPPETS = 6

_BUILD_LOCKS: Set[str] = set()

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

SECTION_TITLES = dict(SECTION_ORDER)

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

_MERGE_SYSTEM_PROMPT = """You are updating a fitness creator's existing "Creator Brain" with NEW TikTok content only.

You receive:
- existing_brain_sections: the current approved brain
- new_video_captions and new_video_transcripts: material not seen before

Merge rules:
- ADD new specific points supported by the new material; do not duplicate existing points.
- Refine summaries when the new material adds nuance, but keep the creator's voice.
- Keep existing points unless the new material clearly contradicts them (rare — prefer keeping both with context).
- Never invent rules that aren't evidenced in the new OR existing material.
- evidence quotes should prefer new verbatim phrases when they support added points.

Return the FULL updated brain as JSON with exactly the same eight keys and shape as the initial brain:
{"summary": string, "points": string[], "evidence": string[], "confidence": "high"|"medium"|"low"}
points: max 8 per section. evidence: max 3 per section.
"""

_SECTION_PROMPT = """You are extracting ONE section of a fitness creator's "Creator Brain" from TikTok evidence.

Section: {section_key} — {section_title}

You are given EVIDENCE: numbered excerpts from this creator's own videos (captions /
transcripts), each with an index and video id.

Extract ONLY what the evidence supports. Never invent rules.
Every rule MUST cite at least one evidence index so agents can open the source video.

Return JSON with exactly one top-level key "{section_key}" whose value is:
{{
  "summary": string,
  "points": [{{"text": string, "evidence_indexes": [int], "quote": string}}],
  "confidence": "high"|"medium"|"low"
}}
points: max 8. evidence_indexes: 0-based indexes into EVIDENCE. quote: short verbatim line.
summary: 1-2 sentences. If little support, return empty points and say so in the summary.
"""

_MERGE_SECTION_PROMPT = """You are updating ONE section of a fitness creator's existing "Creator Brain" with NEW TikTok evidence.

Section: {section_key} — {section_title}

You receive existing_brain_section plus EVIDENCE (new numbered excerpts with indexes).
ADD new points supported by the new material; do not duplicate. Keep the creator's voice.
Every NEW point MUST cite evidence_indexes from EVIDENCE.

Return JSON with exactly one top-level key "{section_key}":
{{
  "summary": string,
  "points": [{{"text": string, "evidence_indexes": [int], "quote": string}}],
  "confidence": "high"|"medium"|"low"
}}
Include the full updated point list for this section (existing + new). points: max 8.
"""


class CreatorBrainError(RuntimeError):
    pass


def is_enabled_for(coach: Mapping[str, Any]) -> bool:
    """Creator Brain is available to every coach.

    Previously gated to Jacob/Nuno + a handle allowlist; the gate stays as a
    function so callers keep a single switch point.
    """
    return True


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


def _claim_build(
    coach_id: str,
    existing: Optional[Mapping[str, Any]],
    patch: Dict[str, Any],
) -> Optional[Dict[str, Any]]:
    """Atomically move one Brain row into ``running`` via updated_at CAS."""
    supa = get_coaching_supabase()
    current = dict(existing) if existing else None
    if current is None:
        inserted_at = _now_iso()
        try:
            res = (
                supa.table(_TABLE)
                .insert(
                    {
                        "coach_id": coach_id,
                        "status": "idle",
                        "updated_at": inserted_at,
                    }
                )
                .execute()
            )
            current = res.data[0] if res.data else {
                "coach_id": coach_id,
                "status": "idle",
                "updated_at": inserted_at,
            }
        except Exception:
            # A concurrent caller may have inserted the one-row-per-coach record.
            current = _row(coach_id)
            if current is None:
                raise
            if _normalize_status(current.get("status")) in {"running", "active"}:
                return None

    expected_updated_at = str(current.get("updated_at") or "").strip()
    expected_status = str(current.get("status") or "idle").strip()
    if not expected_updated_at:
        return None

    payload = {"updated_at": _now_iso(), **patch}
    res = (
        supa.table(_TABLE)
        .update(payload)
        .eq("coach_id", coach_id)
        .eq("status", expected_status)
        .eq("updated_at", expected_updated_at)
        .execute()
    )
    return res.data[0] if res.data else None


def _transcribe_timeout_sec() -> float:
    try:
        return max(30.0, float(os.environ.get("CREATOR_BRAIN_TRANSCRIBE_TIMEOUT_SEC") or 90))
    except ValueError:
        return 90.0


def _transcribe_wall_sec() -> float:
    try:
        return max(120.0, float(os.environ.get("CREATOR_BRAIN_TRANSCRIBE_WALL_SEC") or _TRANSCRIBE_WALL_SEC))
    except ValueError:
        return _TRANSCRIBE_WALL_SEC


def _transcribe_concurrency() -> int:
    try:
        return max(1, min(6, int(os.environ.get("CREATOR_BRAIN_TRANSCRIBE_CONCURRENCY") or _TRANSCRIBE_CONCURRENCY)))
    except ValueError:
        return _TRANSCRIBE_CONCURRENCY


def _merge_source_stats(coach_id: str, stats: Mapping[str, Any]) -> Dict[str, Any]:
    row = _row(coach_id) or {}
    existing = row.get("source_stats") if isinstance(row.get("source_stats"), Mapping) else {}
    return {**existing, **dict(stats)}


def _patch_source_stats(coach_id: str, stats: Mapping[str, Any]) -> Dict[str, Any]:
    return _upsert(coach_id, {"source_stats": _merge_source_stats(coach_id, stats)})


def _append_snippet(snippet: str, existing: Optional[List[str]] = None) -> List[str]:
    text = snippet.strip()[:_SNIPPET_CHARS]
    if not text:
        return list(existing or [])
    merged = list(existing or [])
    merged.append(text)
    return merged[-_MAX_SNIPPETS:]


def _normalize_status(status: Optional[str]) -> str:
    raw = str(status or "idle").strip().lower()
    if raw == "completed":
        return "active"
    return raw


def _ingested_ids(state: Optional[Mapping[str, Any]]) -> Set[str]:
    if not state:
        return set()
    raw = state.get("ingested_video_ids")
    if not isinstance(raw, list):
        return set()
    return {str(item).strip() for item in raw if str(item).strip()}


def _merge_ingestion_state(
    existing: Optional[Mapping[str, Any]],
    new_ids: List[str],
) -> Dict[str, Any]:
    merged = list(_ingested_ids(existing))
    seen = set(merged)
    added = 0
    for vid in new_ids:
        text = str(vid).strip()
        if not text or text in seen:
            continue
        merged.append(text)
        seen.add(text)
        added += 1
    if len(merged) > _MAX_INGESTED_IDS:
        merged = merged[-_MAX_INGESTED_IDS:]
    return {
        "ingested_video_ids": merged,
        "total_ingested": len(merged),
        "last_new_items": added,
    }


def is_section_key(key: Any) -> bool:
    return str(key or "").strip() in SECTION_TITLES


def _normalize_manual_section(value: Any) -> Dict[str, Any]:
    """One coach-authored section: a short summary plus free-form rules."""
    value = value if isinstance(value, Mapping) else {}
    points = [
        str(p).strip()[:300]
        for p in (value.get("points") if isinstance(value.get("points"), list) else [])
        if str(p).strip()
    ]
    return {
        "summary": str(value.get("summary") or "").strip()[:500],
        "points": points,
        "updated_at": str(value.get("updated_at") or "").strip() or None,
    }


def _normalize_manual_sections(raw: Any) -> Dict[str, Any]:
    """Drops unknown keys and sections the coach has emptied out."""
    raw = raw if isinstance(raw, Mapping) else {}
    out: Dict[str, Any] = {}
    for key, _title in SECTION_ORDER:
        entry = _normalize_manual_section(raw.get(key))
        if entry["summary"] or entry["points"]:
            out[key] = entry
    return out


def _merge_manual_into_sections(
    sections: Any,
    manual: Mapping[str, Any],
) -> Optional[Dict[str, Any]]:
    """
    Read-time overlay of coach-written content onto the distilled sections.

    Coach points are appended into `points` so every existing consumer (rest
    tips, nurture drafts, program agents) picks them up without changing, and
    are repeated in `manual_points` so the dashboard can tell them apart and
    edit them. A coach who never connected TikTok still gets a full section
    set here, which is what makes manual-only brains work.
    """
    has_ai = isinstance(sections, Mapping) and bool(sections)
    if not has_ai and not manual:
        return sections if has_ai else None

    base = _normalize_sections(sections if isinstance(sections, Mapping) else {})
    for key, _title in SECTION_ORDER:
        entry = manual.get(key) if isinstance(manual.get(key), Mapping) else {}
        manual_points = list(entry.get("points") or [])
        manual_summary = str(entry.get("summary") or "").strip()

        section = base[key]
        section["manual_points"] = manual_points
        section["manual_summary"] = manual_summary
        section["manual_updated_at"] = entry.get("updated_at")

        if manual_points:
            seen = {p.strip().lower() for p in section["points"]}
            extra = [p for p in manual_points if p.strip().lower() not in seen]
            section["points"] = list(section["points"]) + extra
            rules = list(section.get("rules") or [])
            # Keep rules aligned with points; coach-authored rules have no video.
            rules.extend({"text": p, "sources": []} for p in extra)
            section["rules"] = rules
        # The coach's own words win as the section summary when they wrote one.
        if manual_summary:
            section["summary"] = manual_summary
        if manual_points or manual_summary:
            section["has_manual"] = True
            # Coach-authored rules are first-hand, not inferred from captions.
            section["confidence"] = "high" if manual_points else section["confidence"]
        else:
            section["has_manual"] = False
    return base


def serialize(row: Optional[Mapping[str, Any]]) -> Dict[str, Any]:
    if not row:
        return {
            "status": "idle",
            "sections": None,
            "sync_enabled": False,
            "batch_size": _VIDEO_BATCH,
            "can_learn_more": False,
            "has_manual_sections": False,
        }
    ingestion = row.get("ingestion_state") if isinstance(row.get("ingestion_state"), Mapping) else {}
    stats = row.get("source_stats") if isinstance(row.get("source_stats"), Mapping) else {}
    status = _normalize_status(row.get("status"))
    manual = _normalize_manual_sections(row.get("manual_sections"))
    sections = _merge_manual_into_sections(row.get("sections"), manual)
    return {
        "status": status,
        "sync_enabled": bool(row.get("sync_enabled")),
        "source_handle": row.get("source_handle"),
        "source_stats": stats,
        "ingestion": {
            "total_ingested": int(ingestion.get("total_ingested") or 0),
            "last_new_items": int(ingestion.get("last_new_items") or 0),
        },
        "sections": sections,
        "manual_sections": manual,
        "has_manual_sections": bool(manual),
        "error": row.get("error"),
        "started_at": row.get("started_at"),
        "generated_at": row.get("generated_at"),
        "last_synced_at": row.get("last_synced_at"),
        "batch_size": _VIDEO_BATCH,
        "can_learn_more": status == "active" and bool(row.get("sections")),
    }


def save_manual_section(
    coach_id: str,
    section_key: str,
    *,
    summary: Optional[str],
    points: Optional[List[str]],
) -> Dict[str, Any]:
    """
    Write one coach-authored section. Passing an empty summary and no points
    clears it, falling the section back to whatever the distillation produced.
    """
    key = str(section_key or "").strip()
    if key not in SECTION_TITLES:
        raise CreatorBrainError("unknown_section")

    row = _row(coach_id)
    manual = _normalize_manual_sections((row or {}).get("manual_sections"))
    entry = _normalize_manual_section({"summary": summary, "points": points})

    if entry["summary"] or entry["points"]:
        entry["updated_at"] = _now_iso()
        manual[key] = entry
    else:
        manual.pop(key, None)

    updated = _upsert(coach_id, {"manual_sections": manual})
    # Re-read so the response carries the distilled sections too, not just the
    # columns this upsert touched.
    return serialize(_row(coach_id) or updated)


def get_brain(coach_id: str) -> Dict[str, Any]:
    try:
        return serialize(_row(coach_id))
    except Exception as exc:  # noqa: BLE001
        _LOG.warning(
            "creator brain read failed for %s (migration 122 applied?): %s", coach_id, exc
        )
        return {
            "status": "idle",
            "sections": None,
            "storage_ready": False,
            "sync_enabled": False,
            "batch_size": _VIDEO_BATCH,
            "can_learn_more": False,
        }


def _running_recently(row: Optional[Mapping[str, Any]]) -> bool:
    if not row or row.get("status") != "running":
        return False
    started = str(row.get("started_at") or "")
    try:
        started_at = datetime.fromisoformat(started.replace("Z", "+00:00"))
    except ValueError:
        return False
    if started_at.tzinfo is None:
        started_at = started_at.replace(tzinfo=timezone.utc)
    age_minutes = (datetime.now(timezone.utc) - started_at).total_seconds() / 60.0
    return age_minutes < _STALE_RUNNING_MINUTES


def _progress_idle_minutes(row: Mapping[str, Any]) -> Optional[float]:
    stamp = str(row.get("updated_at") or row.get("started_at") or "")
    if not stamp:
        return None
    try:
        at = datetime.fromisoformat(stamp.replace("Z", "+00:00"))
    except ValueError:
        return None
    if at.tzinfo is None:
        at = at.replace(tzinfo=timezone.utc)
    return (datetime.now(timezone.utc) - at).total_seconds() / 60.0


def needs_build_resume(row: Optional[Mapping[str, Any]]) -> bool:
    """True when a running build likely died or stalled mid-pass."""
    if not row or row.get("status") != "running":
        return False
    if not str(row.get("source_handle") or "").strip():
        return False
    if not _running_recently(row):
        return True
    idle = _progress_idle_minutes(row)
    return idle is None or idle >= _STALL_PROGRESS_MINUTES


def resume_build_if_needed(coach_id: str) -> bool:
    """Schedule-safe guard: only one in-process resume per coach at a time."""
    if coach_id in _BUILD_LOCKS:
        return False
    row = _row(coach_id)
    if not needs_build_resume(row):
        return False
    return True


def _sync_due(row: Mapping[str, Any], *, now: Optional[datetime] = None) -> bool:
    if not row.get("sync_enabled"):
        return False
    if _running_recently(row):
        return False
    status = _normalize_status(row.get("status"))
    if status not in ("active", "failed"):
        return False
    last = row.get("last_synced_at") or row.get("generated_at")
    if not last:
        return True
    try:
        last_at = datetime.fromisoformat(str(last).replace("Z", "+00:00"))
    except ValueError:
        return True
    if last_at.tzinfo is None:
        last_at = last_at.replace(tzinfo=timezone.utc)
    current = now or datetime.now(timezone.utc)
    return current - last_at >= timedelta(hours=_SYNC_INTERVAL_HOURS)


def _resolve_handle(coach: Mapping[str, Any], handle: Optional[str]) -> str:
    cleaned = (handle or "").strip().lstrip("@")
    if not cleaned:
        cleaned = default_handle(coach) or ""
    if not cleaned or not re.fullmatch(r"[\w.\-]+", cleaned):
        raise CreatorBrainError("tiktok_handle_required")
    return cleaned


def start_build(coach: Mapping[str, Any], handle: Optional[str]) -> Dict[str, Any]:
    """Start a 10-video learning batch (first connect or Learn 10 more)."""
    coach_id = str(coach["id"])
    cleaned = _resolve_handle(coach, handle)
    existing = _row(coach_id)

    if existing:
        current_handle = str(existing.get("source_handle") or "").strip()
        if (
            current_handle
            and current_handle.lower() != cleaned.lower()
            and existing.get("sections")
        ):
            raise CreatorBrainError("brain_already_enabled")
        # Idempotent: another click while a batch is running just returns status.
        if _running_recently(existing) and not needs_build_resume(existing):
            return {**serialize(existing), "build_started": False}

    initial = not bool(existing and existing.get("sections"))
    row = _claim_build(
        coach_id,
        existing,
        {
            # Background sync stays on for every connected Creator Brain.
            "sync_enabled": True,
            "status": "running",
            "source_handle": cleaned,
            "source_stats": {
                "stage": "scraping",
                "sync_mode": "initial" if initial else "incremental",
                "batch_size": _VIDEO_BATCH,
                "videos_found": 0,
                "transcribed": 0,
            },
            "error": None,
            "started_at": _now_iso(),
        },
    )
    if row is None:
        # Another request claimed the row after our read; only that caller runs.
        return {**serialize(_row(coach_id)), "build_started": False}
    return {**serialize(row), "build_started": True}


def _transcribe_target(*, initial: bool) -> int:
    env = (
        "CREATOR_BRAIN_TRANSCRIBE_COUNT"
        if initial
        else "CREATOR_BRAIN_INCREMENTAL_TRANSCRIBE_COUNT"
    )
    try:
        return max(1, min(_VIDEO_BATCH, int(os.environ.get(env) or _VIDEO_BATCH)))
    except ValueError:
        return _VIDEO_BATCH


def _fetch_limit(*, initial: bool) -> int:
    """How many recent profile posts to request from Apify."""
    if initial:
        return _VIDEO_BATCH
    try:
        return max(
            _VIDEO_BATCH,
            int(os.environ.get("CREATOR_BRAIN_INCREMENTAL_FETCH_LIMIT") or _INCREMENTAL_FETCH_LIMIT),
        )
    except ValueError:
        return _INCREMENTAL_FETCH_LIMIT


def _process_batch_size() -> int:
    """How many new videos to ingest in this click."""
    try:
        return max(1, min(30, int(os.environ.get("CREATOR_BRAIN_VIDEO_BATCH") or _VIDEO_BATCH)))
    except ValueError:
        return _VIDEO_BATCH


def _play_count(item: Mapping[str, Any]) -> int:
    for key in ("playCount", "play_count", "plays", "viewCount"):
        try:
            return int(item.get(key) or 0)
        except (TypeError, ValueError):
            continue
    return 0


def _video_key(item: Mapping[str, Any]) -> Optional[str]:
    return apify_tiktok_profile.pick_video_id(item)


def _corpus_from_stats(stats: Mapping[str, Any]) -> Optional[Dict[str, Any]]:
    captions = stats.get("corpus_captions")
    if not isinstance(captions, list):
        return None
    transcripts = stats.get("corpus_transcripts")
    if not isinstance(transcripts, list):
        transcripts = []
    video_ids = stats.get("corpus_video_ids")
    if not isinstance(video_ids, list):
        video_ids = []
    return {
        "videos_found": int(stats.get("videos_found") or 0),
        "new_items": int(stats.get("new_items") or 0),
        "captions": [str(c).strip() for c in captions if str(c).strip()],
        "transcripts": [str(t).strip() for t in transcripts if str(t).strip()],
        "new_video_ids": [str(v).strip() for v in video_ids if str(v).strip()],
    }


def _persist_corpus_stats(
    coach_id: str,
    corpus: Mapping[str, Any],
    *,
    extra: Optional[Mapping[str, Any]] = None,
) -> None:
    patch: Dict[str, Any] = {
        "corpus_captions": list(corpus.get("captions") or []),
        "corpus_transcripts": list(corpus.get("transcripts") or []),
        "corpus_video_ids": list(corpus.get("new_video_ids") or []),
    }
    if extra:
        patch.update(dict(extra))
    _patch_source_stats(coach_id, patch)


async def _transcribe_urls(
    coach_id: str,
    urls: List[str],
    *,
    target: int,
    initial: bool,
    videos_found: int,
    new_items: int,
    captions: List[str],
    new_video_ids: List[str],
    transcribe_queue: List[str],
    existing_transcripts: Optional[List[str]] = None,
    existing_snippets: Optional[List[str]] = None,
) -> tuple[List[str], List[str], int]:
    """Transcribe up to ``target`` URLs with bounded concurrency + progress patches."""
    transcripts: List[str] = list(existing_transcripts or [])
    snippets: List[str] = list(existing_snippets or [])
    remaining = [str(u).strip() for u in urls if str(u).strip()]
    if len(transcripts) >= target or not remaining:
        return transcripts, snippets, 0

    timeout_sec = _transcribe_timeout_sec()
    wall_deadline = asyncio.get_running_loop().time() + _transcribe_wall_sec()
    lock = asyncio.Lock()
    attempted = 0
    cursor = 0

    async def _worker() -> None:
        nonlocal attempted, cursor
        while True:
            async with lock:
                if len(transcripts) >= target:
                    return
                if asyncio.get_running_loop().time() >= wall_deadline:
                    return
                if cursor >= len(remaining):
                    return
                url = remaining[cursor]
                cursor += 1
                attempted += 1
            try:
                result = await asyncio.wait_for(
                    transcribe_only.transcribe_tiktok_url(url),
                    timeout=timeout_sec,
                )
            except asyncio.TimeoutError:
                _LOG.info("creator brain transcript timed out after %ss for %s", timeout_sec, url)
                continue
            except transcribe_only.TranscribeOnlyError as exc:
                _LOG.info("creator brain transcript failed for %s: %s", url, exc)
                continue
            text = result.text.strip()
            if not text:
                continue
            clipped = text[:_TRANSCRIPT_CHARS]
            async with lock:
                if len(transcripts) >= target:
                    return
                transcripts.append(clipped)
                snippets[:] = _append_snippet(clipped, snippets)
                _patch_source_stats(
                    coach_id,
                    {
                        "stage": "transcribing",
                        "sync_mode": "initial" if initial else "incremental",
                        "videos_found": videos_found,
                        "new_items": new_items,
                        "captions": len(captions),
                        "transcribe_target": target,
                        "transcribed": len(transcripts),
                        "recent_snippets": snippets,
                        "transcribe_queue": transcribe_queue,
                        "corpus_captions": captions,
                        "corpus_transcripts": transcripts,
                        "corpus_video_ids": new_video_ids,
                    },
                )

    workers = [
        asyncio.create_task(_worker())
        for _ in range(min(_transcribe_concurrency(), len(remaining)))
    ]
    await asyncio.gather(*workers)
    if asyncio.get_running_loop().time() >= wall_deadline and len(transcripts) < target:
        _LOG.info(
            "creator brain transcribe wall reached with %s/%s for coach %s",
            len(transcripts),
            target,
            coach_id,
        )
    return transcripts, snippets, attempted


async def _gather_new_material(
    coach_id: str,
    handle: str,
    ingested: Set[str],
    *,
    initial: bool,
    resume_stats: Optional[Mapping[str, Any]] = None,
) -> Dict[str, Any]:
    target = _transcribe_target(initial=initial)

    if resume_stats and str(resume_stats.get("stage") or "") == "transcribing":
        saved = _corpus_from_stats(resume_stats)
        queue = resume_stats.get("transcribe_queue")
        if saved and isinstance(queue, list) and queue:
            transcripts = list(saved["transcripts"])
            resume_captions = list(saved["captions"])
            snippets = list(resume_stats.get("recent_snippets") or [])
            if len(transcripts) < target:
                _patch_source_stats(
                    coach_id,
                    {
                        "stage": "transcribing",
                        "sync_mode": "initial" if initial else "incremental",
                        "videos_found": saved["videos_found"],
                        "new_items": saved["new_items"],
                        "captions": len(resume_captions),
                        "transcribe_target": target,
                        "transcribed": len(transcripts),
                        "recent_snippets": snippets,
                        "transcribe_queue": queue,
                        "corpus_captions": resume_captions,
                        "corpus_transcripts": transcripts,
                        "corpus_video_ids": saved["new_video_ids"],
                    },
                )
                resume_urls = [str(u) for u in queue[len(transcripts) :] if str(u).strip()]
                transcripts, snippets, _ = await _transcribe_urls(
                    coach_id,
                    resume_urls,
                    target=target,
                    initial=initial,
                    videos_found=saved["videos_found"],
                    new_items=saved["new_items"],
                    captions=resume_captions,
                    new_video_ids=saved["new_video_ids"],
                    transcribe_queue=[str(u) for u in queue],
                    existing_transcripts=transcripts,
                    existing_snippets=snippets,
                )
            corpus = {
                "videos_found": saved["videos_found"],
                "new_items": saved["new_items"],
                "captions": resume_captions,
                "transcripts": transcripts,
                "new_video_ids": saved["new_video_ids"],
            }
            _persist_corpus_stats(coach_id, corpus)
            return corpus

    scrape_limit = _fetch_limit(initial=initial)
    batch_size = _process_batch_size()
    target = min(target, batch_size)
    videos = await apify_tiktok_profile.fetch_profile_videos(
        handle, results_per_page=scrape_limit
    )
    if not videos:
        if initial:
            raise CreatorBrainError("no_videos_found")
        return {
            "videos_found": 0,
            "new_items": 0,
            "captions": [],
            "transcripts": [],
            "new_video_ids": [],
        }

    if initial:
        pool = list(videos)[:batch_size]
    else:
        pool = [item for item in videos if (_video_key(item) or "") not in ingested][
            :batch_size
        ]

    if not initial and not pool:
        return {
            "videos_found": len(videos),
            "new_items": 0,
            "captions": [],
            "transcripts": [],
            "new_video_ids": [],
        }

    captions: List[str] = []
    new_video_ids: List[str] = []
    for item in pool[:_MAX_CAPTIONS]:
        vid = _video_key(item)
        if not vid:
            continue
        caption = apify_tiktok_profile.pick_caption(item)
        if caption:
            captions.append(caption[:_CAPTION_CHARS])
            new_video_ids.append(vid)

    # Track every new video we saw, even when caption-less.
    for item in pool:
        vid = _video_key(item)
        if vid and vid not in new_video_ids:
            new_video_ids.append(vid)

    snippets: List[str] = []
    _patch_source_stats(
        coach_id,
        {
            "stage": "transcribing",
            "sync_mode": "initial" if initial else "incremental",
            "batch_size": batch_size,
            "videos_found": len(videos),
            "new_items": len(pool),
            "captions": len(captions),
            "scraped_samples": captions[:_MAX_SCRAPED_SAMPLES],
            "transcribe_target": target,
            "transcribed": 0,
            "recent_snippets": [],
        },
    )

    ranked = sorted(pool, key=_play_count, reverse=True)
    transcribe_queue: List[str] = []
    for item in ranked:
        url = apify_tiktok_profile.pick_video_url(item)
        if url:
            transcribe_queue.append(url)
    transcribe_queue = transcribe_queue[: target * 2]
    _patch_source_stats(
        coach_id,
        {
            "stage": "transcribing",
            "sync_mode": "initial" if initial else "incremental",
            "videos_found": len(videos),
            "new_items": len(pool),
            "captions": len(captions),
            "transcribe_target": target,
            "transcribed": 0,
            "recent_snippets": [],
            "transcribe_queue": transcribe_queue,
            "corpus_captions": captions,
            "corpus_transcripts": [],
            "corpus_video_ids": new_video_ids,
        },
    )

    transcripts, snippets, attempted = await _transcribe_urls(
        coach_id,
        transcribe_queue,
        target=target,
        initial=initial,
        videos_found=len(videos),
        new_items=len(pool),
        captions=captions,
        new_video_ids=new_video_ids,
        transcribe_queue=transcribe_queue,
        existing_snippets=snippets,
    )

    if initial and not transcripts and captions:
        _LOG.info(
            "creator brain proceeding with captions only for coach %s after %s attempts",
            coach_id,
            attempted,
        )

    corpus = {
        "videos_found": len(videos),
        "new_items": len(pool),
        "captions": captions,
        "transcripts": transcripts,
        "new_video_ids": new_video_ids,
    }
    _persist_corpus_stats(coach_id, corpus)
    return corpus


def _distilled_point_limit() -> Optional[int]:
    """Optional cap on rules kept per section.

    Default is unlimited (None). Set CREATOR_BRAIN_POINT_LIMIT to a positive
    integer to re-enable a hard cap. Values 0 / none / unlimited leave it open.
    """
    raw = (os.environ.get("CREATOR_BRAIN_POINT_LIMIT") or "").strip().lower()
    if not raw or raw in ("0", "none", "unlimited", "inf", "infinite"):
        return None
    try:
        value = int(raw)
    except (TypeError, ValueError):
        return None
    return max(1, value) if value > 0 else None


def _distilled_evidence_limit() -> int:
    try:
        return max(1, int((os.environ.get("CREATOR_BRAIN_EVIDENCE_LIMIT") or "").strip() or 10))
    except (TypeError, ValueError):
        return 10


def _point_limit_prompt_text(point_limit: Optional[int]) -> str:
    if point_limit is None:
        return "as many concrete rules as the evidence supports (no hard cap)"
    return f"up to {point_limit}"


def _normalize_one_section(
    key: str,
    title: str,
    value: Any,
    *,
    catalog: Optional[List[Dict[str, Any]]] = None,
) -> Dict[str, Any]:
    value = value if isinstance(value, Mapping) else {}
    rules: List[Dict[str, Any]] = []
    # Prefer an already-resolved `rules` array (re-normalize / merge paths).
    raw_rules = value.get("rules") if isinstance(value.get("rules"), list) else None
    raw_points = value.get("points") if isinstance(value.get("points"), list) else []
    source_list = raw_rules if raw_rules is not None else raw_points
    for raw in source_list:
        rule = _normalize_rule_entry(raw, catalog=catalog)
        if rule:
            rules.append(rule)
    point_limit = _distilled_point_limit()
    if point_limit is not None:
        rules = rules[:point_limit]
    points = [str(rule["text"]) for rule in rules]

    evidence = [
        str(q).strip()[:200]
        for q in (value.get("evidence") if isinstance(value.get("evidence"), list) else [])
        if str(q).strip()
    ]
    # Prefer per-rule quotes when the model cited them.
    for rule in rules:
        quote = str(rule.get("quote") or "").strip()
        if quote and quote not in evidence:
            evidence.append(quote[:200])
    evidence = evidence[: _distilled_evidence_limit()]

    confidence = str(value.get("confidence") or "low").strip().lower()
    if confidence not in ("high", "medium", "low"):
        confidence = "low"
    return {
        "title": title,
        "summary": str(value.get("summary") or "").strip()[:500],
        "points": points,
        "rules": rules,
        "evidence": evidence,
        "confidence": confidence,
    }


def _normalize_sections(raw: Mapping[str, Any]) -> Dict[str, Any]:
    sections: Dict[str, Any] = {}
    for key, title in SECTION_ORDER:
        sections[key] = _normalize_one_section(key, title, raw.get(key))
    return sections


async def _distill_sections_incremental(
    coach_id: str,
    handle: str,
    corpus: Mapping[str, Any],
    *,
    initial: bool,
    existing_sections: Optional[Mapping[str, Any]],
    start_index: int = 0,
) -> Dict[str, Any]:
    """Distill one section at a time so the dashboard can show partial results."""
    sections: Dict[str, Any] = {}
    if existing_sections:
        sections = _normalize_sections(existing_sections)

    total = len(SECTION_ORDER)
    start_index = max(0, min(start_index, total))
    base_stats = {
        "stage": "distilling",
        "sync_mode": "initial" if initial else "incremental",
        "videos_found": corpus["videos_found"],
        "new_items": corpus["new_items"],
        "captions": len(corpus["captions"]),
        "transcribed": len(corpus["transcripts"]),
        "sections_total": total,
        "sections_done": start_index,
    }
    _upsert(
        coach_id,
        {
            "source_stats": _merge_source_stats(coach_id, base_stats),
            "sections": sections or None,
        },
    )
    _persist_corpus_stats(coach_id, corpus, extra=base_stats)

    evidence_catalog = _catalog_from_corpus(corpus, handle=handle)
    for index, (key, title) in enumerate(SECTION_ORDER):
        if index < start_index:
            continue
        if initial:
            payload = {
                "creator_tiktok_handle": handle,
                "section_key": key,
                "section_title": title,
                "evidence": evidence_catalog,
            }
            prompt = _SECTION_PROMPT.format(
                section_key=key,
                section_title=title,
            )
            label = "creator_brain_section"
        else:
            payload = {
                "creator_tiktok_handle": handle,
                "section_key": key,
                "section_title": title,
                "existing_brain_section": (existing_sections or {}).get(key),
                "evidence": evidence_catalog,
            }
            prompt = _MERGE_SECTION_PROMPT.format(
                section_key=key,
                section_title=title,
            )
            label = "creator_brain_section_merge"

        raw = await llm_json.chat_json(
            prompt,
            payload,
            label=label,
            temperature=0.25 if initial else 0.2,
            max_tokens=1600,
        )
        section_raw = raw.get(key) if isinstance(raw, Mapping) else {}
        new_section = _normalize_one_section(
            key, title, section_raw, catalog=evidence_catalog
        )
        if initial or new_section["points"] or new_section["summary"]:
            sections[key] = new_section
        _upsert(
            coach_id,
            {
                "sections": sections,
                "source_stats": _merge_source_stats(
                    coach_id,
                    {**base_stats, "sections_done": index + 1},
                ),
            },
        )
        _persist_corpus_stats(coach_id, corpus, extra={**base_stats, "sections_done": index + 1})

    return sections


# ── retrieval-backed generation ──────────────────────────────────────────

_RETRIEVAL_SECTION_PROMPT = """You are extracting ONE section of a fitness creator's "Creator Brain".

Section: {section_key} — {section_title}

You are given EVIDENCE: excerpts retrieved from this creator's own videos
(captions and transcripts), each with an index, source id, and url. These
excerpts were selected by semantic search as the most relevant material for
THIS section, drawn from across their whole catalogue.

Rules:
- Use ONLY the evidence provided. Never invent a rule, preference, or opinion.
- Prefer the creator's own words and phrasing.
- Each point must be specific and self-contained — a rule an agent could act on,
  not a vague theme. "Trains chest twice a week" beats "believes in frequency".
- Do not repeat the same rule in different words.
- Every point MUST cite at least one evidence_indexes entry so the claim can be
  traced back to a real video. Prefer the strongest supporting excerpt.
- If the evidence genuinely does not cover this section, return empty points and
  say so in the summary. A missing rule is much better than a wrong one.

Return JSON with exactly one top-level key "{section_key}" whose value is:
{{
  "summary": string,
  "points": [{{"text": string, "evidence_indexes": [int], "quote": string}}],
  "confidence": "high"|"medium"|"low"
}}

points: {point_limit_text}, ordered most-important first.
evidence_indexes: 0-based indexes into the EVIDENCE array. quote: short verbatim.
summary: 2-3 sentences in the creator's register.
confidence: "high" only when many independent excerpts agree.
"""

_TONE_SECTION_PROMPT = """You are building the VOICE MODEL for a fitness creator — the section of their
"Creator Brain" that lets an agent write as them without sounding like a
generic assistant.

You are given EVIDENCE: numbered excerpts from their own videos (index + url).

Capture how they actually talk, not what they talk about:
- Vocabulary and slang they reach for repeatedly
- Catchphrases, verbal tics, and recurring openers/closers
- Sentence rhythm: short and punchy vs. long and winding
- Register: profanity, formality, how blunt they get when calling something out
- Humor: sarcasm, self-deprecation, exaggeration
- How they address the viewer ("you", "guys", "fam", by name…)
- What they reveal about themselves and when they show vulnerability
- Rhetorical habits: do they open on a hook, a myth, a question, a number?

Each point must be an instruction an agent can follow when writing in their
voice — "Opens with a blunt claim, then backs it with a number" is useful;
"Is motivational" is not. Every point MUST cite evidence_indexes.

Return JSON with exactly one top-level key "communication_tone" whose value is:
{{
  "summary": string,
  "points": [{{"text": string, "evidence_indexes": [int], "quote": string}}],
  "confidence": "high"|"medium"|"low"
}}

points: {point_limit_text} — each one a concrete voice instruction.
evidence_indexes: 0-based indexes into EVIDENCE. quote: a characteristic line.
summary: 2-3 sentences describing the voice.
"""


def _tiktok_video_url(handle: Optional[str], video_id: Optional[str]) -> str:
    vid = str(video_id or "").strip()
    if not vid:
        return ""
    h = str(handle or "").lstrip("@").strip()
    if h:
        return f"https://www.tiktok.com/@{h}/video/{vid}"
    return f"https://www.tiktok.com/video/{vid}"


def _evidence_payload(chunks: List[Any]) -> List[Dict[str, Any]]:
    """Shape retrieved chunks for the prompt, keeping source ids for tracing."""
    out: List[Dict[str, Any]] = []
    for index, chunk in enumerate(chunks):
        video_id = str(getattr(chunk, "external_video_id", None) or "").strip() or None
        url = str(getattr(chunk, "source_url", None) or "").strip() or None
        out.append(
            {
                "index": index,
                "source": video_id or getattr(chunk, "source_id", None),
                "video_id": video_id,
                "url": url,
                "relevance": round(float(getattr(chunk, "similarity", 0) or 0), 3),
                "text": getattr(chunk, "text", None) or "",
            }
        )
    return out


def _catalog_from_chunks(
    chunks: List[Any], *, handle: Optional[str] = None
) -> List[Dict[str, Any]]:
    catalog: List[Dict[str, Any]] = []
    for index, chunk in enumerate(chunks):
        video_id = str(getattr(chunk, "external_video_id", None) or "").strip()
        url = str(getattr(chunk, "source_url", None) or "").strip()
        if not url and video_id:
            url = _tiktok_video_url(handle, video_id)
        catalog.append(
            {
                "index": index,
                "video_id": video_id,
                "url": url,
                "text": str(getattr(chunk, "text", None) or ""),
            }
        )
    return catalog


def _catalog_from_corpus(
    corpus: Mapping[str, Any], *, handle: Optional[str] = None
) -> List[Dict[str, Any]]:
    """Numbered evidence list for batch distill (captions + transcripts)."""
    catalog: List[Dict[str, Any]] = []
    vids = [
        str(v).strip()
        for v in (corpus.get("new_video_ids") or [])
        if str(v).strip()
    ]
    captions = [
        str(c).strip()
        for c in (corpus.get("captions") or [])
        if str(c).strip()
    ]
    for i, caption in enumerate(captions):
        video_id = vids[i] if i < len(vids) else ""
        catalog.append(
            {
                "index": len(catalog),
                "video_id": video_id,
                "url": _tiktok_video_url(handle, video_id),
                "text": caption,
                "kind": "caption",
            }
        )
    for transcript in corpus.get("transcripts") or []:
        text = str(transcript or "").strip()
        if not text:
            continue
        # Transcripts aren't guaranteed 1:1 with caption ids; still include them
        # so the model can cite the clip text. Prefer remaining unmatched vids.
        video_id = ""
        if len(catalog) < len(vids):
            used = {str(item.get("video_id") or "") for item in catalog}
            for vid in vids:
                if vid and vid not in used:
                    video_id = vid
                    break
        catalog.append(
            {
                "index": len(catalog),
                "video_id": video_id,
                "url": _tiktok_video_url(handle, video_id),
                "text": text[:1200],
                "kind": "transcript",
            }
        )
    return catalog


def _resolve_rule_sources(
    indexes: Any,
    catalog: Optional[List[Dict[str, Any]]],
    *,
    quote: str = "",
) -> List[Dict[str, Any]]:
    if not catalog:
        return []
    resolved: List[Dict[str, Any]] = []
    seen: Set[str] = set()
    raw_indexes = indexes if isinstance(indexes, list) else []
    for raw in raw_indexes:
        try:
            idx = int(raw)
        except (TypeError, ValueError):
            continue
        if idx < 0 or idx >= len(catalog):
            continue
        item = catalog[idx]
        video_id = str(item.get("video_id") or "").strip()
        url = str(item.get("url") or "").strip()
        if not url and video_id:
            url = _tiktok_video_url(None, video_id)
        key = url or video_id
        if not key or key in seen:
            continue
        seen.add(key)
        entry: Dict[str, Any] = {
            "video_id": video_id,
            "url": url,
        }
        if quote:
            entry["quote"] = quote[:200]
        resolved.append(entry)
    return resolved


def _normalize_rule_entry(
    raw: Any,
    *,
    catalog: Optional[List[Dict[str, Any]]] = None,
) -> Optional[Dict[str, Any]]:
    """One distilled rule — text plus linked creator videos."""
    quote = ""
    sources: List[Dict[str, Any]] = []
    if isinstance(raw, Mapping):
        text = str(raw.get("text") or raw.get("point") or "").strip()
        quote = str(raw.get("quote") or "").strip()[:200]
        existing = raw.get("sources")
        if isinstance(existing, list) and existing:
            for src in existing:
                if not isinstance(src, Mapping):
                    continue
                video_id = str(src.get("video_id") or "").strip()
                url = str(src.get("url") or "").strip()
                if not url and video_id:
                    url = _tiktok_video_url(None, video_id)
                if not (video_id or url):
                    continue
                entry = {"video_id": video_id, "url": url}
                src_quote = str(src.get("quote") or quote or "").strip()[:200]
                if src_quote:
                    entry["quote"] = src_quote
                sources.append(entry)
        else:
            sources = _resolve_rule_sources(
                raw.get("evidence_indexes") or raw.get("source_indexes"),
                catalog,
                quote=quote,
            )
    else:
        text = str(raw or "").strip()
    if not text:
        return None
    rule: Dict[str, Any] = {"text": text[:300], "sources": sources[:5]}
    if quote:
        rule["quote"] = quote
    return rule


async def generate_from_corpus(
    *,
    creator_id: str,
    coach_id: Optional[str] = None,
    handle: Optional[str] = None,
) -> Dict[str, Any]:
    """Build the brain by RETRIEVING evidence per section from the corpus.

    Replaces the old "stuff every transcript into one prompt" path. Because the
    corpus is the source of truth, this can be re-run at any time without
    re-scraping — useful after a prompt change or a model upgrade.
    """
    from app.services import creator_brain_retrieval as retrieval

    resolved_coach_id = coach_id
    if not resolved_coach_id:
        from app.services import corpus_db

        coach = corpus_db.get_coach_for_creator(creator_id)
        resolved_coach_id = str(coach["id"]) if coach else None
    if not resolved_coach_id:
        raise CreatorBrainError("no_coach_for_creator")

    point_limit_text = _point_limit_prompt_text(_distilled_point_limit())

    row = _row(resolved_coach_id) or {}
    sections: Dict[str, Any] = {}
    if isinstance(row.get("sections"), Mapping):
        sections = _normalize_sections(row["sections"])

    total = len(SECTION_ORDER)
    sections_with_evidence = 0

    for index, (key, title) in enumerate(SECTION_ORDER):
        try:
            chunks = await retrieval.retrieve_for_section(key, creator_id=creator_id)
        except Exception as exc:  # noqa: BLE001 — one section can't kill the build
            _LOG.warning("creator brain retrieval failed for %s: %s", key, exc)
            chunks = []

        if not chunks:
            # Leave any previously generated section untouched rather than
            # blanking it because this pass found nothing.
            _upsert(
                resolved_coach_id,
                {
                    "source_stats": _merge_source_stats(
                        resolved_coach_id,
                        {
                            "stage": "distilling",
                            "mode": "retrieval",
                            "sections_total": total,
                            "sections_done": index + 1,
                        },
                    )
                },
            )
            continue

        sections_with_evidence += 1
        is_tone = key == "communication_tone"
        prompt = (
            _TONE_SECTION_PROMPT.format(point_limit_text=point_limit_text)
            if is_tone
            else _RETRIEVAL_SECTION_PROMPT.format(
                section_key=key,
                section_title=title,
                point_limit_text=point_limit_text,
            )
        )
        catalog = _catalog_from_chunks(chunks, handle=handle)
        payload = {
            "creator_tiktok_handle": handle or "",
            "section_key": key,
            "section_title": title,
            "evidence": _evidence_payload(chunks),
        }
        raw = await llm_json.chat_json(
            prompt,
            payload,
            label=f"creator_brain_retrieval_{key}",
            # Tone needs a little more latitude to describe voice; rules do not.
            temperature=0.3 if is_tone else 0.2,
            max_tokens=2400,
        )
        section_raw = raw.get(key) if isinstance(raw, Mapping) else {}
        new_section = _normalize_one_section(
            key, title, section_raw, catalog=catalog
        )
        if new_section["points"] or new_section["summary"]:
            sections[key] = new_section

        retrieval.record_section_sources(
            creator_id=creator_id,
            coach_id=resolved_coach_id,
            section_key=key,
            chunks=chunks,
        )

        _upsert(
            resolved_coach_id,
            {
                "sections": sections,
                "source_stats": _merge_source_stats(
                    resolved_coach_id,
                    {
                        "stage": "distilling",
                        "mode": "retrieval",
                        "sections_total": total,
                        "sections_done": index + 1,
                        f"evidence_{key}": len(chunks),
                    },
                ),
            },
        )

    if not sections_with_evidence:
        raise CreatorBrainError("no_corpus_evidence")

    _upsert(
        resolved_coach_id,
        {
            "status": "completed",
            "sections": sections,
            "source_handle": handle or row.get("source_handle"),
            "generated_at": _now_iso(),
            "error": None,
            "source_stats": _merge_source_stats(
                resolved_coach_id,
                {
                    "stage": "completed",
                    "mode": "retrieval",
                    "sections_total": total,
                    "sections_done": total,
                    "sections_with_evidence": sections_with_evidence,
                },
            ),
        },
    )
    _LOG.info(
        "creator brain generated from corpus creator=%s coach=%s sections=%s",
        creator_id,
        resolved_coach_id,
        sections_with_evidence,
    )
    return sections


async def run_build(coach_id: str, handle: str) -> None:
    """Run one ingestion pass (initial or incremental). Never raises."""
    await run_sync(coach_id, handle)


async def run_sync(coach_id: str, handle: str) -> None:
    """Background sync: ingest new TikTok posts and merge into the brain."""
    if coach_id in _BUILD_LOCKS:
        return
    _BUILD_LOCKS.add(coach_id)
    try:
        await _run_sync_inner(coach_id, handle)
    finally:
        _BUILD_LOCKS.discard(coach_id)


async def _run_sync_inner(coach_id: str, handle: str) -> None:
    try:
        row = _row(coach_id) or {}
        existing_sections = row.get("sections") if isinstance(row.get("sections"), Mapping) else None
        ingestion_state = (
            row.get("ingestion_state") if isinstance(row.get("ingestion_state"), Mapping) else {}
        )
        ingested = _ingested_ids(ingestion_state)
        initial = not bool(existing_sections)
        stats = row.get("source_stats") if isinstance(row.get("source_stats"), Mapping) else {}
        stage = str(stats.get("stage") or "")
        sections_done = int(stats.get("sections_done") or 0)

        if (
            row.get("status") == "running"
            and stage == "distilling"
            and existing_sections
            and 0 < sections_done < len(SECTION_ORDER)
        ):
            corpus = _corpus_from_stats(stats)
            if corpus:
                sections = await _distill_sections_incremental(
                    coach_id,
                    handle,
                    corpus,
                    initial=initial,
                    existing_sections=existing_sections,
                    start_index=sections_done,
                )
                if not any(section["points"] or section["summary"] for section in sections.values()):
                    if existing_sections:
                        sections = _normalize_sections(existing_sections)
                    else:
                        raise CreatorBrainError("distillation_empty")

                next_ingestion = _merge_ingestion_state(
                    ingestion_state,
                    list(corpus.get("new_video_ids") or []),
                )
                now = _now_iso()
                _upsert(
                    coach_id,
                    {
                        "status": "active",
                        "sections": sections,
                        "error": None,
                        "generated_at": now,
                        "last_synced_at": now,
                        "ingestion_state": next_ingestion,
                        "source_stats": {
                            "stage": "done",
                            "sync_mode": str(stats.get("sync_mode") or ("initial" if initial else "incremental")),
                            "videos_found": corpus["videos_found"],
                            "new_items": corpus["new_items"],
                            "captions": len(corpus["captions"]),
                            "transcribed": len(corpus["transcripts"]),
                            "total_ingested": next_ingestion["total_ingested"],
                        },
                    },
                )
                _LOG.info(
                    "creator brain resumed distill for coach %s (@%s) from section %d",
                    coach_id,
                    handle,
                    sections_done,
                )
                return

        resume_stats = stats if row.get("status") == "running" and stage == "transcribing" else None
        corpus = await _gather_new_material(
            coach_id,
            handle,
            ingested,
            initial=initial,
            resume_stats=resume_stats,
        )

        if not initial and corpus["new_items"] == 0:
            _upsert(
                coach_id,
                {
                    "status": "active",
                    "error": None,
                    "last_synced_at": _now_iso(),
                    "source_stats": {
                        "stage": "done",
                        "sync_mode": "incremental",
                        "videos_found": corpus["videos_found"],
                        "new_items": 0,
                        "captions": 0,
                        "transcribed": 0,
                    },
                },
            )
            _LOG.info("creator brain sync noop for coach %s (@%s)", coach_id, handle)
            return

        sections = await _distill_sections_incremental(
            coach_id,
            handle,
            corpus,
            initial=initial,
            existing_sections=existing_sections,
        )
        if not any(section["points"] or section["summary"] for section in sections.values()):
            if existing_sections:
                sections = _normalize_sections(existing_sections)
            else:
                raise CreatorBrainError("distillation_empty")

        next_ingestion = _merge_ingestion_state(ingestion_state, corpus["new_video_ids"])
        now = _now_iso()
        _upsert(
            coach_id,
            {
                "status": "active",
                "sections": sections,
                "error": None,
                "generated_at": now,
                "last_synced_at": now,
                "ingestion_state": next_ingestion,
                "source_stats": {
                    "stage": "done",
                    "sync_mode": "initial" if initial else "incremental",
                    "videos_found": corpus["videos_found"],
                    "new_items": corpus["new_items"],
                    "captions": len(corpus["captions"]),
                    "transcribed": len(corpus["transcripts"]),
                    "total_ingested": next_ingestion["total_ingested"],
                },
            },
        )
        _LOG.info(
            "creator brain synced for coach %s (@%s): mode=%s new=%d captions=%d transcripts=%d total=%d",
            coach_id,
            handle,
            "initial" if initial else "incremental",
            corpus["new_items"],
            len(corpus["captions"]),
            len(corpus["transcripts"]),
            next_ingestion["total_ingested"],
        )
    except asyncio.CancelledError:
        raise
    except Exception as exc:  # noqa: BLE001
        _LOG.warning("creator brain sync failed for coach %s: %s", coach_id, exc)
        detail = str(exc)[:300] or "sync_failed"
        try:
            row = _row(coach_id)
            patch: Dict[str, Any] = {"error": detail}
            if row and row.get("sections"):
                patch["status"] = "active"
            else:
                patch["status"] = "failed"
            _upsert(coach_id, patch)
        except Exception:  # noqa: BLE001
            _LOG.exception("creator brain: could not record failure for %s", coach_id)


def process_due_brain_syncs(*, limit: int = _SYNC_BATCH_LIMIT) -> int:
    """Scheduler entry — auto-sync every connected Creator Brain.

    Opt out with CREATOR_BRAIN_AUTO_SYNC=0 (or false/off/no).
    """
    flag = (os.environ.get("CREATOR_BRAIN_AUTO_SYNC") or "1").strip().lower()
    if flag in ("0", "false", "no", "off"):
        return 0

    try:
        rows = (
            get_coaching_supabase()
            .table(_TABLE)
            .select("coach_id, source_handle, status, sync_enabled, last_synced_at, generated_at, started_at")
            .in_("status", ["active", "failed"])
            .limit(80)
            .execute()
            .data
            or []
        )
    except Exception as exc:  # noqa: BLE001
        _LOG.warning("creator brain sync tick: could not list rows: %s", exc)
        return 0

    # Heal brains that were left with sync_enabled=false (old default).
    healed: List[Dict[str, Any]] = []
    for row in rows:
        if not str(row.get("source_handle") or "").strip():
            continue
        if not row.get("sync_enabled"):
            coach_id = str(row.get("coach_id") or "")
            if coach_id:
                try:
                    _upsert(coach_id, {"sync_enabled": True})
                    row = {**row, "sync_enabled": True}
                except Exception:  # noqa: BLE001
                    _LOG.debug(
                        "creator brain auto sync_enabled heal failed %s",
                        coach_id,
                        exc_info=True,
                    )
                    continue
        healed.append(row)

    due = [row for row in healed if _sync_due(row)]
    processed = 0
    for row in due[: max(1, min(limit, 10))]:
        coach_id = str(row.get("coach_id") or "")
        handle = str(row.get("source_handle") or "").strip()
        if not coach_id or not handle:
            continue
        fresh = _row(coach_id)
        if fresh and not fresh.get("sync_enabled"):
            try:
                fresh = _upsert(coach_id, {"sync_enabled": True})
            except Exception:  # noqa: BLE001
                continue
        if not fresh or not _sync_due(fresh):
            continue
        _upsert(
            coach_id,
            {
                "status": "running",
                "started_at": _now_iso(),
                "source_stats": {
                    "stage": "scraping",
                    "sync_mode": "incremental",
                    "batch_size": _VIDEO_BATCH,
                    "videos_found": 0,
                    "transcribed": 0,
                },
                "error": None,
            },
        )
        try:
            asyncio.run(run_sync(coach_id, handle))
            processed += 1
        except Exception:  # noqa: BLE001
            _LOG.exception("creator brain sync tick failed for coach %s", coach_id)
    if processed:
        _LOG.info("creator brain sync tick processed %s coach(es)", processed)
    return processed
