"""Creator Brain: distill a creator's content into their coaching ruleset.

Coach-driven batches (default 10 videos per click):

  1. First Connect scrapes/transcribes up to 10 videos and distills eight sections.
  2. After each batch finishes, the coach can click "Learn 10 more" for the next
     unread posts — no infinite background scrape unless CREATOR_BRAIN_AUTO_SYNC=1.

The result lives in ``coaching_creator_brain`` (one row per coach).
"""

from __future__ import annotations

import asyncio
import logging
import os
import re
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Mapping, Optional, Set

from app.services import (
    apify_tiktok_profile,
    creator_brain_dedupe,
    llm_json,
    transcribe_only,
)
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

# Coach-written points are allowed more room than distilled ones (8): the coach
# is the source of truth for their own rules, so we don't force them to trim.
_MANUAL_POINT_LIMIT = 12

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

_SECTION_PROMPT = """You are extracting ONE section of a fitness creator's "Creator Brain" from TikTok captions and transcripts.

Section: {section_key} — {section_title}

Extract ONLY what the source material supports for this section. Never invent rules.
Return JSON with exactly one top-level key "{section_key}" whose value is:
{{"summary": string, "points": string[], "evidence": string[], "confidence": "high"|"medium"|"low"}}
points: max 8, each a specific rule or preference. evidence: max 3 short verbatim quotes. summary: 1-2 sentences.
If there is little support, return empty points and say so in the summary.
"""

_MERGE_SECTION_PROMPT = """You are updating ONE section of a fitness creator's existing "Creator Brain" with NEW TikTok content.

Section: {section_key} — {section_title}

You receive:
- existing_points: every rule this section ALREADY has
- new_video_captions / new_video_transcripts: material not seen before

Your job is to find what the new material adds that existing_points does not
already say.

Return ONLY the NEW points in "points" — do NOT repeat existing_points back. The
system appends your output to what's already there.

A point is NEW only if it states something existing_points does not. These are
the SAME rule and only one belongs in the brain:
  "Train each muscle 2x/week"
  "Hit every muscle group twice weekly"
If your point is a rephrasing of an existing one, leave it out.

If the new material genuinely adds nothing to THIS section, return an empty
points list. That is a correct and expected answer — most clips are only relevant
to one or two of the eight sections, and inventing a rule to look productive is
the worst outcome here.

Return JSON with exactly one top-level key "{section_key}":
{{"summary": string, "points": string[], "evidence": string[], "confidence": "high"|"medium"|"low"}}

points: up to {point_limit} NEW points only.
evidence: up to {evidence_limit} short verbatim quotes from the NEW material.
summary: rewrite the section summary to account for the new material, in the
creator's voice. If nothing changed, return the existing summary unchanged.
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
    ][:_MANUAL_POINT_LIMIT]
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
            section["points"] = section["points"] + [
                p for p in manual_points if p.strip().lower() not in seen
            ]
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


def _stats_batch_size(stats: Optional[Mapping[str, Any]]) -> int:
    """Batch size for this run (request override or env default)."""
    if isinstance(stats, Mapping):
        try:
            raw = int(stats.get("batch_size") or 0)
            if raw >= 1:
                return max(1, min(30, raw))
        except (TypeError, ValueError):
            pass
    return _process_batch_size()


def _clamp_batch_size(value: Optional[int]) -> int:
    if value is None:
        return _process_batch_size()
    try:
        return max(1, min(30, int(value)))
    except (TypeError, ValueError):
        return _process_batch_size()


def _append_debug_log(
    coach_id: str,
    event: str,
    *,
    detail: Optional[Mapping[str, Any]] = None,
) -> None:
    """Append a timestamped debug event (kept for scrape-1 debugging UI)."""
    row = _row(coach_id) or {}
    stats = row.get("source_stats") if isinstance(row.get("source_stats"), Mapping) else {}
    if not stats.get("debug_mode"):
        return
    log = list(stats.get("debug_log") or [])
    entry: Dict[str, Any] = {"at": _now_iso(), "event": event}
    if detail:
        entry["detail"] = dict(detail)
    log.append(entry)
    _patch_source_stats(coach_id, {"debug_log": log[-60:]})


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
        # Canonical Learn-more size (not the last debug/override pass).
        "batch_size": _process_batch_size(),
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


def start_build(
    coach: Mapping[str, Any],
    handle: Optional[str],
    *,
    batch_size: Optional[int] = None,
    debug: bool = False,
) -> Dict[str, Any]:
    """Start a learning batch (first connect, Learn N more, or debug scrape-1)."""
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
            return serialize(existing)

    initial = not bool(existing and existing.get("sections"))
    resolved_batch = 1 if debug else _clamp_batch_size(batch_size)
    source_stats: Dict[str, Any] = {
        "stage": "scraping",
        "sync_mode": "initial" if initial else "incremental",
        "batch_size": resolved_batch,
        "videos_found": 0,
        "transcribed": 0,
    }
    if debug or resolved_batch == 1:
        source_stats["debug_mode"] = True
        source_stats["debug_log"] = [
            {
                "at": _now_iso(),
                "event": "build_started",
                "detail": {
                    "batch_size": resolved_batch,
                    "sync_mode": "initial" if initial else "incremental",
                    "handle": cleaned,
                },
            }
        ]
    row = _upsert(
        coach_id,
        {
            # Manual batches only — background auto-sync is opt-in via env.
            "sync_enabled": False,
            "status": "running",
            "source_handle": cleaned,
            "source_stats": source_stats,
            "error": None,
            "started_at": _now_iso(),
        },
    )
    return serialize(row)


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


def _debug_video_from_item(item: Mapping[str, Any]) -> Dict[str, Any]:
    caption = apify_tiktok_profile.pick_caption(item) or ""
    return {
        "id": _video_key(item),
        "url": apify_tiktok_profile.pick_video_url(item),
        "play_count": _play_count(item),
        "caption": caption[:1200],
        "caption_chars": len(caption),
        "transcript": None,
        "transcript_chars": 0,
    }


async def _gather_new_material(
    coach_id: str,
    handle: str,
    ingested: Set[str],
    *,
    initial: bool,
    resume_stats: Optional[Mapping[str, Any]] = None,
) -> Dict[str, Any]:
    row_stats = (_row(coach_id) or {}).get("source_stats")
    row_stats = row_stats if isinstance(row_stats, Mapping) else {}
    batch_size = _stats_batch_size(resume_stats or row_stats)
    debug_mode = bool((resume_stats or row_stats).get("debug_mode")) or batch_size == 1
    target = min(_transcribe_target(initial=initial), batch_size)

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
                        "batch_size": batch_size,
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

    _append_debug_log(
        coach_id,
        "scrape_started",
        detail={"handle": handle, "batch_size": batch_size, "fetch_limit": _fetch_limit(initial=initial)},
    )
    scrape_limit = max(batch_size, _fetch_limit(initial=initial) if not initial else batch_size)
    videos = await apify_tiktok_profile.fetch_profile_videos(
        handle, results_per_page=scrape_limit
    )
    if not videos:
        _append_debug_log(coach_id, "scrape_empty", detail={"handle": handle})
        if initial:
            raise CreatorBrainError("no_videos_found")
        return {
            "videos_found": 0,
            "new_items": 0,
            "captions": [],
            "transcripts": [],
            "new_video_ids": [],
        }

    # Prefer durable URL history (data/) when present; fall back to ingested ids.
    try:
        from app.services import creator_brain_data

        url_history = creator_brain_data.load_url_history()
    except Exception:  # noqa: BLE001
        creator_brain_data = None  # type: ignore[assignment]
        url_history = {}

    def _unseen(item: Mapping[str, Any]) -> bool:
        vid = _video_key(item) or ""
        if vid and vid in ingested:
            return False
        url = apify_tiktok_profile.pick_video_url(item)
        if url and creator_brain_data and creator_brain_data.is_url_scraped(url, url_history):
            return False
        return True

    if initial:
        pool = [item for item in videos if _unseen(item)][:batch_size]
        if not pool:
            pool = list(videos)[:batch_size]
    else:
        pool = [item for item in videos if _unseen(item)][:batch_size]

    if not initial and not pool:
        _append_debug_log(
            coach_id,
            "no_new_videos",
            detail={"videos_found": len(videos), "already_ingested": len(ingested)},
        )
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

    # Only claim a "video under test" when the batch really is one video.
    # Transcripts come back from `_transcribe_urls` in completion order over a
    # play-count-ranked queue, so with a multi-video pool `transcripts[0]` is not
    # `pool[0]`'s transcript — pairing them positionally would show one video's
    # caption above another video's words. `debug_mode` can be stale-true from an
    # earlier 1-video run, so batch size is what decides this, not the flag.
    debug_video = (
        _debug_video_from_item(pool[0]) if debug_mode and len(pool) == 1 else None
    )
    snippets: List[str] = []
    scrape_patch: Dict[str, Any] = {
        "stage": "transcribing",
        "sync_mode": "initial" if initial else "incremental",
        "batch_size": batch_size,
        "debug_mode": debug_mode,
        "videos_found": len(videos),
        "new_items": len(pool),
        "captions": len(captions),
        "scraped_samples": captions[:_MAX_SCRAPED_SAMPLES],
        "transcribe_target": target,
        "transcribed": 0,
        "recent_snippets": [],
    }
    if debug_video:
        scrape_patch["debug_video"] = debug_video
    _patch_source_stats(coach_id, scrape_patch)
    _append_debug_log(
        coach_id,
        "scrape_done",
        detail={
            "videos_found": len(videos),
            "pool": len(pool),
            "captions": len(captions),
            "video_id": (debug_video or {}).get("id"),
            "play_count": (debug_video or {}).get("play_count"),
        },
    )

    ranked = sorted(pool, key=_play_count, reverse=True)
    transcribe_queue: List[str] = []
    for item in ranked:
        url = apify_tiktok_profile.pick_video_url(item)
        if url:
            transcribe_queue.append(url)
    transcribe_queue = transcribe_queue[: max(target * 2, 1)]
    _patch_source_stats(
        coach_id,
        {
            "stage": "transcribing",
            "sync_mode": "initial" if initial else "incremental",
            "batch_size": batch_size,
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
    _append_debug_log(
        coach_id,
        "transcribe_started",
        detail={"queue": len(transcribe_queue), "target": target},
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

    # Same reasoning as above: attach the transcript only when there is exactly
    # one video, so the caption and the transcript are guaranteed to be the same
    # video's.
    if debug_video and len(pool) == 1 and transcripts:
        existing_debug = ((_row(coach_id) or {}).get("source_stats") or {}).get("debug_video")
        debug_video_update = dict(existing_debug) if isinstance(existing_debug, Mapping) else {}
        debug_video_update["transcript"] = transcripts[0]
        debug_video_update["transcript_chars"] = len(transcripts[0])
        _patch_source_stats(coach_id, {"debug_video": debug_video_update})
    _append_debug_log(
        coach_id,
        "transcribe_done",
        detail={
            "transcribed": len(transcripts),
            "attempted": attempted,
            "transcript_chars": len(transcripts[0]) if transcripts else 0,
        },
    )

    # Persist every URL we processed into data/ history (shared with the 100/day cron).
    if creator_brain_data is not None:
        for item in pool:
            url = apify_tiktok_profile.pick_video_url(item)
            if not url:
                continue
            caption = apify_tiktok_profile.pick_caption(item) or ""
            creator_brain_data.record_scraped_url(
                url,
                handle=handle,
                video_id=_video_key(item),
                coach_id=coach_id,
                status="debug" if debug_mode else "ingested",
                transcript_chars=len(transcripts[0]) if transcripts and debug_mode else 0,
                caption_chars=len(caption),
                play_count=_play_count(item),
                source="debug" if debug_mode else "learn",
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


def _distilled_point_limit() -> int:
    """Rules kept per section.

    Retrieval-backed generation sees far more of the creator's material than the
    old stuff-everything prompt did, so it can support many more specific rules
    without inventing any. Override with CREATOR_BRAIN_POINT_LIMIT.
    """
    try:
        return max(1, int((os.environ.get("CREATOR_BRAIN_POINT_LIMIT") or "").strip() or 20))
    except (TypeError, ValueError):
        return 20


def _distilled_evidence_limit() -> int:
    try:
        return max(1, int((os.environ.get("CREATOR_BRAIN_EVIDENCE_LIMIT") or "").strip() or 10))
    except (TypeError, ValueError):
        return 10


def _normalize_one_section(key: str, title: str, value: Any) -> Dict[str, Any]:
    value = value if isinstance(value, Mapping) else {}
    points = [
        str(p).strip()[:300]
        for p in (value.get("points") if isinstance(value.get("points"), list) else [])
        if str(p).strip()
    ][: _distilled_point_limit()]
    evidence = [
        str(q).strip()[:200]
        for q in (value.get("evidence") if isinstance(value.get("evidence"), list) else [])
        if str(q).strip()
    ][: _distilled_evidence_limit()]
    confidence = str(value.get("confidence") or "low").strip().lower()
    if confidence not in ("high", "medium", "low"):
        confidence = "low"
    return {
        "title": title,
        "summary": str(value.get("summary") or "").strip()[:500],
        "points": points,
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
    prior_stats = (_row(coach_id) or {}).get("source_stats")
    prior_stats = prior_stats if isinstance(prior_stats, Mapping) else {}
    batch_size = _stats_batch_size(prior_stats)
    base_stats = {
        "stage": "distilling",
        "sync_mode": "initial" if initial else "incremental",
        "batch_size": batch_size,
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
    _append_debug_log(
        coach_id,
        "distill_started",
        detail={"sections_total": total, "start_index": start_index},
    )

    total_added = 0
    total_rejected = 0
    sections_touched: List[str] = []
    # Per-section contribution for this batch — debug UI shows all eight
    # (tone, programming, never-recommends, …), not only the last key finished.
    batch_section_previews: List[Dict[str, Any]] = []

    for index, (key, title) in enumerate(SECTION_ORDER):
        if index < start_index:
            continue
        _append_debug_log(
            coach_id,
            "distill_section_started",
            detail={"section_key": key, "index": index + 1, "total": total},
        )
        if initial:
            payload = {
                "creator_tiktok_handle": handle,
                "section_key": key,
                "section_title": title,
                "video_captions": corpus["captions"],
                "video_transcripts": corpus["transcripts"],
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
                # The full existing rule list, so the model can tell what's
                # actually new instead of guessing from a summary.
                "existing_points": list((sections.get(key) or {}).get("points") or []),
                "existing_summary": (sections.get(key) or {}).get("summary") or "",
                "new_video_captions": corpus["captions"],
                "new_video_transcripts": corpus["transcripts"],
            }
            prompt = _MERGE_SECTION_PROMPT.format(
                section_key=key,
                section_title=title,
                point_limit=_distilled_point_limit(),
                evidence_limit=_distilled_evidence_limit(),
            )
            label = "creator_brain_section_merge"

        raw = await llm_json.chat_json(
            prompt,
            payload,
            label=label,
            temperature=0.25 if initial else 0.2,
            max_tokens=1800,
        )
        section_raw = raw.get(key) if isinstance(raw, Mapping) else {}
        new_section = _normalize_one_section(key, title, section_raw)

        prior_points = list((sections.get(key) or {}).get("points") or [])
        duplicates: List[Dict[str, Any]] = []

        if initial:
            # First run: the model's points ARE the section. Still de-dupe within
            # the batch so one video can't contribute three phrasings of a rule.
            novelty = await creator_brain_dedupe.filter_novel(
                new_section.get("points") or [], []
            )
            added_points = novelty.novel
            duplicates = novelty.duplicates
            new_section["points"] = added_points
            carried_over = 0
        else:
            # The merge prompt returns ONLY new points. Gate them on semantic
            # novelty against every existing rule, then append — a rephrasing of
            # something the brain already says is not a contribution.
            novelty = await creator_brain_dedupe.filter_novel(
                new_section.get("points") or [], prior_points
            )
            added_points = novelty.novel
            duplicates = novelty.duplicates
            # merge_points guarantees new rules survive the cap; the old
            # `(existing + new)[:limit]` silently dropped them once full.
            new_section["points"] = creator_brain_dedupe.merge_points(
                prior_points, added_points, limit=_distilled_point_limit()
            )
            carried_over = len(new_section["points"]) - len(added_points)
            # An empty summary from the model must not blank an existing one.
            if not new_section.get("summary"):
                new_section["summary"] = (sections.get(key) or {}).get("summary") or ""

        if initial or new_section["points"] or new_section["summary"]:
            sections[key] = new_section
        section_preview: Dict[str, Any] = {
            "section_key": key,
            "section_title": title,
            "summary": new_section.get("summary") or "",
            "points": list(new_section.get("points") or [])[:4],
            "confidence": new_section.get("confidence") or "low",
            "evidence_count": len(new_section.get("evidence") or []),
            # Provenance so the UI can separate "the brain so far" from
            # "what this run added".
            "cumulative": not initial,
            "added_points": added_points[:6],
            "added_count": len(added_points),
            "carried_over_count": max(0, carried_over),
            "batch_video_ids": list(corpus.get("new_video_ids") or [])[:5],
            # Rules the model proposed that the brain already said. Surfaced
            # so "0 new rules" is explainable rather than mysterious.
            "rejected_duplicates": [
                {
                    "candidate": d["candidate"][:160],
                    "duplicate_of": str(d.get("duplicate_of") or "")[:160],
                    "similarity": d.get("similarity"),
                }
                for d in duplicates[:4]
            ],
            "rejected_count": len(duplicates),
        }
        batch_section_previews.append(section_preview)
        section_patch = {
            **base_stats,
            "sections_done": index + 1,
            "last_section_key": key,
            "last_section_preview": section_preview,
            "last_batch_section_previews": batch_section_previews,
        }
        _upsert(
            coach_id,
            {
                "sections": sections,
                "source_stats": _merge_source_stats(coach_id, section_patch),
            },
        )
        _persist_corpus_stats(coach_id, corpus, extra=section_patch)
        _append_debug_log(
            coach_id,
            "distill_section_done",
            detail={
                "section_key": key,
                "points": len(new_section.get("points") or []),
                "added": len(added_points),
                "rejected_duplicates": len(duplicates),
                "carried_over": max(0, carried_over),
                "confidence": new_section.get("confidence"),
                "summary_chars": len(new_section.get("summary") or ""),
            },
        )
        total_added += len(added_points)
        total_rejected += len(duplicates)
        if added_points:
            sections_touched.append(key)

    # Did this batch teach the brain anything at all? A batch that adds nothing
    # across all eight sections is either duplicate content or a pipeline problem,
    # and either way it should be visible rather than silent.
    _patch_source_stats(
        coach_id,
        {
            "last_batch_added_rules": total_added,
            "last_batch_rejected_duplicates": total_rejected,
            "last_batch_sections_touched": sections_touched,
            "last_batch_section_previews": batch_section_previews,
        },
    )
    _append_debug_log(
        coach_id,
        "distill_done",
        detail={
            "sections": len(sections),
            "rules_added": total_added,
            "duplicates_rejected": total_rejected,
            "sections_touched": sections_touched,
        },
    )
    return sections


# ── retrieval-backed generation ──────────────────────────────────────────

_RETRIEVAL_SECTION_PROMPT = """You are extracting ONE section of a fitness creator's "Creator Brain".

Section: {section_key} — {section_title}

You are given EVIDENCE: excerpts retrieved from this creator's own videos
(captions and transcripts), each with a source id. These excerpts were selected
by semantic search as the most relevant material for THIS section, drawn from
across their whole catalogue.

Rules:
- Use ONLY the evidence provided. Never invent a rule, preference, or opinion.
- Prefer the creator's own words and phrasing.
- Each point must be specific and self-contained — a rule an agent could act on,
  not a vague theme. "Trains chest twice a week" beats "believes in frequency".
- Do not repeat the same rule in different words.
- If the evidence genuinely does not cover this section, return empty points and
  say so in the summary. A missing rule is much better than a wrong one.

Return JSON with exactly one top-level key "{section_key}" whose value is:
{{"summary": string, "points": string[], "evidence": string[], "confidence": "high"|"medium"|"low"}}

points: up to {point_limit}, ordered most-important first.
evidence: up to {evidence_limit} SHORT verbatim quotes lifted from the evidence.
summary: 2-3 sentences in the creator's register.
confidence: "high" only when many independent excerpts agree.
"""

_TONE_SECTION_PROMPT = """You are building the VOICE MODEL for a fitness creator — the section of their
"Creator Brain" that lets an agent write as them without sounding like a
generic assistant.

You are given EVIDENCE: excerpts from their own videos.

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
"Is motivational" is not.

Return JSON with exactly one top-level key "communication_tone" whose value is:
{{"summary": string, "points": string[], "evidence": string[], "confidence": "high"|"medium"|"low"}}

points: up to {point_limit} concrete voice instructions.
evidence: up to {evidence_limit} verbatim phrases that are unmistakably theirs —
these are the highest-value part of this section, so favour the most
characteristic lines over the most informative ones.
summary: 2-3 sentences describing the voice.
"""


def _evidence_payload(chunks: List[Any]) -> List[Dict[str, Any]]:
    """Shape retrieved chunks for the prompt, keeping source ids for tracing."""
    return [
        {
            "source": chunk.external_video_id or chunk.source_id,
            "relevance": round(float(chunk.similarity), 3),
            "text": chunk.text,
        }
        for chunk in chunks
    ]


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

    point_limit = _distilled_point_limit()
    evidence_limit = _distilled_evidence_limit()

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
            _TONE_SECTION_PROMPT.format(
                point_limit=point_limit, evidence_limit=evidence_limit
            )
            if is_tone
            else _RETRIEVAL_SECTION_PROMPT.format(
                section_key=key,
                section_title=title,
                point_limit=point_limit,
                evidence_limit=evidence_limit,
            )
        )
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
        new_section = _normalize_one_section(key, title, section_raw)

        # Same novelty gate as the merge path: a regenerate must not turn one
        # rule into three phrasings of it.
        novelty = await creator_brain_dedupe.filter_novel(
            new_section.get("points") or [], []
        )
        new_section["points"] = novelty.novel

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


def _debug_stats_carry(stats: Optional[Mapping[str, Any]]) -> Dict[str, Any]:
    """Keep scrape-1 debug fields after a run finishes so the UI can inspect them."""
    if not isinstance(stats, Mapping) or not stats.get("debug_mode"):
        return {}
    carry: Dict[str, Any] = {"debug_mode": True}
    for key in (
        "debug_log",
        "debug_video",
        "batch_size",
        "scraped_samples",
        "recent_snippets",
        "corpus_captions",
        "corpus_transcripts",
        "corpus_video_ids",
        "transcribe_queue",
        "last_section_key",
        "last_section_preview",
        "last_batch_section_previews",
        "last_batch_added_rules",
        "last_batch_rejected_duplicates",
        "last_batch_sections_touched",
    ):
        if key in stats:
            carry[key] = stats[key]
    return carry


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
                live_stats = (_row(coach_id) or {}).get("source_stats")
                done_stats = {
                    "stage": "done",
                    "sync_mode": str(stats.get("sync_mode") or ("initial" if initial else "incremental")),
                    "batch_size": _stats_batch_size(stats),
                    "videos_found": corpus["videos_found"],
                    "new_items": corpus["new_items"],
                    "captions": len(corpus["captions"]),
                    "transcribed": len(corpus["transcripts"]),
                    "total_ingested": next_ingestion["total_ingested"],
                    **_debug_stats_carry(
                        live_stats if isinstance(live_stats, Mapping) else stats
                    ),
                }
                _upsert(
                    coach_id,
                    {
                        "status": "active",
                        "sections": sections,
                        "error": None,
                        "generated_at": now,
                        "last_synced_at": now,
                        "ingestion_state": next_ingestion,
                        "source_stats": done_stats,
                    },
                )
                _append_debug_log(
                    coach_id,
                    "build_done",
                    detail={"total_ingested": next_ingestion["total_ingested"], "resumed": True},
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
            live_stats = (_row(coach_id) or {}).get("source_stats")
            _upsert(
                coach_id,
                {
                    "status": "active",
                    "error": None,
                    "last_synced_at": _now_iso(),
                    "source_stats": {
                        "stage": "done",
                        "sync_mode": "incremental",
                        "batch_size": _stats_batch_size(stats),
                        "videos_found": corpus["videos_found"],
                        "new_items": 0,
                        "captions": 0,
                        "transcribed": 0,
                        **_debug_stats_carry(
                            live_stats if isinstance(live_stats, Mapping) else stats
                        ),
                    },
                },
            )
            _append_debug_log(coach_id, "build_done", detail={"noop": True})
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
        live_stats = (_row(coach_id) or {}).get("source_stats")
        done_stats = {
            "stage": "done",
            "sync_mode": "initial" if initial else "incremental",
            "batch_size": _stats_batch_size(
                live_stats if isinstance(live_stats, Mapping) else stats
            ),
            "videos_found": corpus["videos_found"],
            "new_items": corpus["new_items"],
            "captions": len(corpus["captions"]),
            "transcribed": len(corpus["transcripts"]),
            "total_ingested": next_ingestion["total_ingested"],
            **_debug_stats_carry(live_stats if isinstance(live_stats, Mapping) else stats),
        }
        _upsert(
            coach_id,
            {
                "status": "active",
                "sections": sections,
                "error": None,
                "generated_at": now,
                "last_synced_at": now,
                "ingestion_state": next_ingestion,
                "source_stats": done_stats,
            },
        )
        _append_debug_log(
            coach_id,
            "build_done",
            detail={
                "total_ingested": next_ingestion["total_ingested"],
                "new_items": corpus["new_items"],
                "transcripts": len(corpus["transcripts"]),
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
    """Scheduler entry — disabled by default (manual Learn 10 more batches).

    Set CREATOR_BRAIN_AUTO_SYNC=1 to re-enable periodic background scrapes.
    """
    flag = (os.environ.get("CREATOR_BRAIN_AUTO_SYNC") or "").strip().lower()
    if flag not in ("1", "true", "yes", "on"):
        return 0

    try:
        rows = (
            get_coaching_supabase()
            .table(_TABLE)
            .select("coach_id, source_handle, status, sync_enabled, last_synced_at, generated_at, started_at")
            .eq("sync_enabled", True)
            .limit(50)
            .execute()
            .data
            or []
        )
    except Exception as exc:  # noqa: BLE001
        _LOG.warning("creator brain sync tick: could not list rows: %s", exc)
        return 0

    due = [row for row in rows if _sync_due(row)]
    processed = 0
    for row in due[: max(1, min(limit, 10))]:
        coach_id = str(row.get("coach_id") or "")
        handle = str(row.get("source_handle") or "").strip()
        if not coach_id or not handle:
            continue
        fresh = _row(coach_id)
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
