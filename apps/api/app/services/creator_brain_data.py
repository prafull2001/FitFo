"""Creator Brain scrape data layer — VC-cron style, file-backed under ``data/``.

Tracks every TikTok URL we've scraped, a per-handle resume cursor (start/end/
next), and a 100-video daily cap. Debug "scrape 1" validates the pipeline;
the cron continues from the last scraped URL up to the daily limit.

Files (under ``apps/api/data/``):
  - creator_brain_scrape_urls.json      history of scraped URLs
  - creator_brain_scrape_cursor.json    per-handle start/end/next indexes
  - creator_brain_scrape_state.json     day-keyed daily cap counter
  - creator_brain_data_autopilot.json   cron enable / running note
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import re
from dataclasses import asdict, dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Mapping, Optional

from app.services import apify_tiktok_profile, coaching_creator_brain, transcribe_only

_LOG = logging.getLogger(__name__)

_DATA_DIR = Path(__file__).resolve().parents[2] / "data"
_URLS_PATH = _DATA_DIR / "creator_brain_scrape_urls.json"
_CURSOR_PATH = _DATA_DIR / "creator_brain_scrape_cursor.json"
_STATE_PATH = _DATA_DIR / "creator_brain_scrape_state.json"
_AUTOPILOT_PATH = _DATA_DIR / "creator_brain_data_autopilot.json"

DEFAULT_DAILY_CAP = 100
_FETCH_WINDOW = 120
_AUTOPILOT_RUNNING_STALE_SEC = 3 * 3600
_MAX_URL_HISTORY = 5000


class CreatorBrainDataError(RuntimeError):
    pass


@dataclass
class DataPassResult:
    handle: str = ""
    coach_id: str = ""
    dry_run: bool = False
    start_index: int = 0
    end_index: int = 0
    next_index: int = 0
    start_url: Optional[str] = None
    end_url: Optional[str] = None
    next_url: Optional[str] = None
    videos_found: int = 0
    already_scraped: int = 0
    planned: int = 0
    scraped: int = 0
    transcribed: int = 0
    skipped: int = 0
    daily_cap: int = DEFAULT_DAILY_CAP
    scraped_today: int = 0
    remaining_today: int = DEFAULT_DAILY_CAP
    note: str = ""
    urls: List[str] = field(default_factory=list)
    sample: List[Dict[str, Any]] = field(default_factory=list)


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _today_key() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%d")


def _daily_cap() -> int:
    try:
        return max(1, min(500, int(os.environ.get("CREATOR_BRAIN_DAILY_CAP") or DEFAULT_DAILY_CAP)))
    except ValueError:
        return DEFAULT_DAILY_CAP


def _normalize_url(url: str) -> str:
    text = (url or "").strip()
    if not text:
        return ""
    text = text.split("?")[0].split("#")[0].rstrip("/")
    return text


def _load_json(path: Path, default: Any) -> Any:
    if not path.is_file():
        return default
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return data if data is not None else default
    except (json.JSONDecodeError, OSError):
        return default


def _save_json(path: Path, data: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, indent=2), encoding="utf-8")


# ── URL history ─────────────────────────────────────────────────────────────


def load_url_history() -> Dict[str, Dict[str, Any]]:
    raw = _load_json(_URLS_PATH, {})
    urls = raw.get("urls") if isinstance(raw, dict) else None
    if not isinstance(urls, dict):
        return {}
    out: Dict[str, Dict[str, Any]] = {}
    for key, value in urls.items():
        norm = _normalize_url(str(key))
        if norm and isinstance(value, dict):
            out[norm] = value
    return out


def save_url_history(urls: Mapping[str, Mapping[str, Any]]) -> None:
    # Keep newest entries if we overflow.
    items = sorted(
        ((_normalize_url(k), dict(v)) for k, v in urls.items() if _normalize_url(k)),
        key=lambda pair: str(pair[1].get("scraped_at") or ""),
        reverse=True,
    )[:_MAX_URL_HISTORY]
    _save_json(_URLS_PATH, {"urls": {k: v for k, v in items}, "updated_at": _now_iso()})


def is_url_scraped(url: str, history: Optional[Mapping[str, Any]] = None) -> bool:
    hist = history if history is not None else load_url_history()
    return _normalize_url(url) in hist


def record_scraped_url(
    url: str,
    *,
    handle: str,
    video_id: Optional[str] = None,
    coach_id: Optional[str] = None,
    status: str = "ingested",
    transcript_chars: int = 0,
    caption_chars: int = 0,
    play_count: int = 0,
    source: str = "cron",
    count_toward_daily: bool = True,
) -> None:
    norm = _normalize_url(url)
    if not norm:
        return
    history = load_url_history()
    prev = history.get(norm) or {}
    is_new = not bool(prev)
    history[norm] = {
        **prev,
        "url": norm,
        "handle": handle.lstrip("@").strip().lower(),
        "video_id": video_id or prev.get("video_id"),
        "coach_id": coach_id or prev.get("coach_id"),
        "status": status,
        "transcript_chars": int(transcript_chars or prev.get("transcript_chars") or 0),
        "caption_chars": int(caption_chars or prev.get("caption_chars") or 0),
        "play_count": int(play_count or prev.get("play_count") or 0),
        "source": source,
        "scraped_at": _now_iso(),
        "first_scraped_at": prev.get("first_scraped_at") or _now_iso(),
    }
    save_url_history(history)
    if count_toward_daily and is_new:
        _record_daily_scrape(1, handle=handle)


def list_scraped_urls(
    *,
    handle: Optional[str] = None,
    limit: int = 100,
) -> List[Dict[str, Any]]:
    history = load_url_history()
    rows = list(history.values())
    if handle:
        key = handle.lstrip("@").strip().lower()
        rows = [r for r in rows if str(r.get("handle") or "").lower() == key]
    rows.sort(key=lambda r: str(r.get("scraped_at") or ""), reverse=True)
    return rows[: max(1, min(500, limit))]


# ── Cursor (start / end / next) ─────────────────────────────────────────────


def load_cursor(handle: str) -> Dict[str, Any]:
    cleaned = handle.lstrip("@").strip().lower()
    raw = _load_json(_CURSOR_PATH, {})
    handles = raw.get("handles") if isinstance(raw, dict) else None
    if isinstance(handles, dict) and cleaned in handles and isinstance(handles[cleaned], dict):
        return dict(handles[cleaned])
    return {
        "next_index": 0,
        "last_url": None,
        "last_video_id": None,
        "start_index": 0,
        "end_index": 0,
    }


def save_cursor(handle: str, cursor: Mapping[str, Any]) -> None:
    cleaned = handle.lstrip("@").strip().lower()
    raw = _load_json(_CURSOR_PATH, {})
    handles = raw.get("handles") if isinstance(raw, dict) and isinstance(raw.get("handles"), dict) else {}
    handles[cleaned] = {
        **dict(cursor),
        "updated_at": _now_iso(),
    }
    _save_json(_CURSOR_PATH, {"handles": handles, "updated_at": _now_iso()})


# ── Daily cap state ─────────────────────────────────────────────────────────


def _load_daily_state() -> Dict[str, Any]:
    raw = _load_json(_STATE_PATH, {})
    if not isinstance(raw, dict):
        return {"date": _today_key(), "scraped_today": 0}
    if str(raw.get("date") or "") != _today_key():
        return {"date": _today_key(), "scraped_today": 0, "by_handle": {}}
    return raw


def _save_daily_state(state: Mapping[str, Any]) -> None:
    _save_json(_STATE_PATH, dict(state))


def _record_daily_scrape(count: int, *, handle: Optional[str] = None) -> None:
    if count <= 0:
        return
    state = _load_daily_state()
    state["scraped_today"] = int(state.get("scraped_today") or 0) + count
    by_handle = state.get("by_handle") if isinstance(state.get("by_handle"), dict) else {}
    if handle:
        key = handle.lstrip("@").strip().lower()
        by_handle[key] = int(by_handle.get(key) or 0) + count
        state["by_handle"] = by_handle
    state["date"] = _today_key()
    state["updated_at"] = _now_iso()
    _save_daily_state(state)


def _count_scraped_today_from_history() -> int:
    """How many URL history rows were first recorded today (UTC)."""
    today = _today_key()
    count = 0
    for row in load_url_history().values():
        # Prefer first_scraped_at so re-touches don't inflate the daily count.
        stamp = str(row.get("first_scraped_at") or row.get("scraped_at") or "")
        if stamp.startswith(today):
            count += 1
    return count


def daily_progress() -> Dict[str, Any]:
    state = _load_daily_state()
    cap = _daily_cap()
    scraped = int(state.get("scraped_today") or 0)
    # Reconcile phantom counters (e.g. daily bumped without durable URL rows).
    from_history = _count_scraped_today_from_history()
    if scraped > from_history:
        scraped = from_history
        state["scraped_today"] = scraped
        by_handle = state.get("by_handle") if isinstance(state.get("by_handle"), dict) else {}
        if by_handle:
            # Rebuild per-handle today counts from history so the UI stays consistent.
            rebuilt: Dict[str, int] = {}
            today = _today_key()
            for row in load_url_history().values():
                stamp = str(row.get("first_scraped_at") or row.get("scraped_at") or "")
                if not stamp.startswith(today):
                    continue
                key = str(row.get("handle") or "").lower()
                if key:
                    rebuilt[key] = int(rebuilt.get(key) or 0) + 1
            state["by_handle"] = rebuilt
        state["date"] = _today_key()
        state["updated_at"] = _now_iso()
        _save_daily_state(state)
    return {
        "date": state.get("date") or _today_key(),
        "daily_cap": cap,
        "scraped_today": scraped,
        "remaining_today": max(0, cap - scraped),
        "by_handle": state.get("by_handle") if isinstance(state.get("by_handle"), dict) else {},
    }


# ── Autopilot (cron enable) ─────────────────────────────────────────────────


def _load_autopilot() -> Dict[str, Any]:
    raw = _load_json(_AUTOPILOT_PATH, {"enabled": False})
    return raw if isinstance(raw, dict) else {"enabled": False}


def _save_autopilot(state: Mapping[str, Any]) -> None:
    payload = dict(state)
    payload["updated_at"] = _now_iso()
    _save_json(_AUTOPILOT_PATH, payload)


def enable_data_cron(*, handle: Optional[str] = None, coach_id: Optional[str] = None) -> Dict[str, Any]:
    state = _load_autopilot()
    state.update(
        {
            "enabled": True,
            "running": False,
            "note": "queued",
            "finished_reason": None,
            "handle": (handle or state.get("handle") or "").lstrip("@").strip() or None,
            "coach_id": coach_id or state.get("coach_id"),
            "scraped_total": int(state.get("scraped_total") or 0),
        }
    )
    _save_autopilot(state)
    return get_data_status(handle=state.get("handle"), coach_id=state.get("coach_id"))


def disable_data_cron(reason: str = "") -> Dict[str, Any]:
    state = _load_autopilot()
    state["enabled"] = False
    state["running"] = False
    state["note"] = reason or "stopped"
    if reason:
        state["finished_reason"] = reason
    _save_autopilot(state)
    return get_data_status(handle=state.get("handle"), coach_id=state.get("coach_id"))


def get_data_status(
    *,
    handle: Optional[str] = None,
    coach_id: Optional[str] = None,
) -> Dict[str, Any]:
    state = _load_autopilot()
    updated = state.get("updated_at")
    running = bool(state.get("running"))
    if running and updated:
        try:
            ts = datetime.fromisoformat(str(updated).replace("Z", "+00:00"))
            if ts.tzinfo is None:
                ts = ts.replace(tzinfo=timezone.utc)
            if (datetime.now(timezone.utc) - ts).total_seconds() > _AUTOPILOT_RUNNING_STALE_SEC:
                running = False
        except ValueError:
            running = False

    resolved_handle = (handle or state.get("handle") or "").lstrip("@").strip()
    cursor = load_cursor(resolved_handle) if resolved_handle else {}
    history = list_scraped_urls(handle=resolved_handle or None, limit=50)
    progress = daily_progress()

    return {
        "enabled": bool(state.get("enabled")),
        "running": running,
        "note": state.get("note"),
        "finished_reason": state.get("finished_reason"),
        "handle": resolved_handle or None,
        "coach_id": coach_id or state.get("coach_id"),
        "scraped_total": int(state.get("scraped_total") or 0),
        "updated_at": updated,
        "daily": progress,
        "cursor": {
            "start_index": int(cursor.get("start_index") or 0),
            "end_index": int(cursor.get("end_index") or 0),
            "next_index": int(cursor.get("next_index") or 0),
            "last_url": cursor.get("last_url"),
            "last_video_id": cursor.get("last_video_id"),
            "updated_at": cursor.get("updated_at"),
        },
        "url_history_count": len(load_url_history())
        if not resolved_handle
        else sum(1 for r in load_url_history().values() if str(r.get("handle") or "") == resolved_handle.lower()),
        "recent_urls": history,
    }


# ── Scrape pass (start → end, resume from last URL) ─────────────────────────


def _video_url(item: Mapping[str, Any]) -> Optional[str]:
    url = apify_tiktok_profile.pick_video_url(item)
    return _normalize_url(url) if url else None


def _play_count(item: Mapping[str, Any]) -> int:
    for key in ("playCount", "play_count", "plays", "viewCount"):
        try:
            return int(item.get(key) or 0)
        except (TypeError, ValueError):
            continue
    return 0


async def run_data_pass(
    *,
    handle: str,
    coach_id: str,
    limit: Optional[int] = None,
    dry_run: bool = False,
    source: str = "cron",
) -> DataPassResult:
    """Scrape the next unread TikTok URLs for a handle, up to the daily cap.

    Resume model (like Apollo start/end/next page):
      - ``next_index`` is where the previous run left off in the newest-first feed
      - this pass reports ``start_index`` / ``end_index`` / ``next_index``
      - URLs already in history are skipped; cursor still advances past them
    """
    cleaned = handle.lstrip("@").strip()
    if not cleaned or not re.fullmatch(r"[\w.\-]+", cleaned):
        raise CreatorBrainDataError("tiktok_handle_required")

    progress = daily_progress()
    remaining = int(progress["remaining_today"])
    cap = int(progress["daily_cap"])
    result = DataPassResult(
        handle=cleaned,
        coach_id=coach_id,
        dry_run=dry_run,
        daily_cap=cap,
        scraped_today=int(progress["scraped_today"]),
        remaining_today=remaining,
    )

    if remaining <= 0 and not dry_run:
        result.note = "daily cap reached — resumes tomorrow"
        return result

    cursor = load_cursor(cleaned)
    start_index = max(0, int(cursor.get("next_index") or 0))
    result.start_index = start_index

    target = remaining if limit is None else max(1, min(limit, remaining if not dry_run else limit))
    if dry_run:
        target = max(1, min(limit or 5, 20))

    # Preview only needs a thin window past the cursor — a full 120-item Apify
    # pull routinely exceeds the dashboard request budget.
    if dry_run:
        fetch_n = min(30, max(start_index + target + 10, 15))
        apify_timeout = float(os.environ.get("CREATOR_BRAIN_PREVIEW_TIMEOUT_SEC") or 75)
    else:
        fetch_n = min(_FETCH_WINDOW, max(start_index + target + 20, 40))
        apify_timeout = None
    try:
        videos = await apify_tiktok_profile.fetch_profile_videos(
            cleaned,
            results_per_page=fetch_n,
            timeout_sec=apify_timeout,
        )
    except Exception as exc:  # noqa: BLE001
        if dry_run:
            raise CreatorBrainDataError(
                f"Couldn't preview the next videos ({exc}). Try again in a moment."
            ) from exc
        raise
    result.videos_found = len(videos)
    if not videos:
        result.note = "no_videos_found"
        result.next_index = start_index
        return result

    # If the feed shrank / reset past our cursor, restart from 0 and rely on URL history.
    if start_index >= len(videos):
        start_index = 0
        result.start_index = 0

    history = load_url_history()
    window = videos[start_index:]
    planned_items: List[tuple[int, dict[str, Any], str]] = []
    scan_index = start_index
    already = 0

    for offset, item in enumerate(window):
        absolute = start_index + offset
        scan_index = absolute
        url = _video_url(item)
        if not url:
            continue
        if is_url_scraped(url, history):
            already += 1
            continue
        planned_items.append((absolute, item, url))
        if len(planned_items) >= target:
            break

    result.already_scraped = already
    result.planned = len(planned_items)

    if not planned_items:
        # Advanced past everything we can see — reset cursor to tip of feed.
        result.end_index = start_index
        result.next_index = 0
        result.note = "caught_up"
        if not dry_run:
            save_cursor(
                cleaned,
                {
                    "start_index": start_index,
                    "end_index": start_index,
                    "next_index": 0,
                    "last_url": cursor.get("last_url"),
                    "last_video_id": cursor.get("last_video_id"),
                },
            )
        return result

    result.start_url = planned_items[0][2]
    result.end_url = planned_items[-1][2]
    result.end_index = planned_items[-1][0]
    # Next run continues after the last planned index.
    result.next_index = result.end_index + 1
    if result.next_index < len(videos):
        result.next_url = _video_url(videos[result.next_index])

    if dry_run:
        result.sample = [
            {
                "index": idx,
                "url": url,
                "video_id": apify_tiktok_profile.pick_video_id(item),
                "caption": (apify_tiktok_profile.pick_caption(item) or "")[:180],
                "play_count": _play_count(item),
            }
            for idx, item, url in planned_items[:10]
        ]
        result.note = "dry_run"
        return result

    captions: List[str] = []
    transcripts: List[str] = []
    new_video_ids: List[str] = []

    for _idx, item, url in planned_items:
        vid = apify_tiktok_profile.pick_video_id(item)
        caption = apify_tiktok_profile.pick_caption(item) or ""
        if caption:
            captions.append(caption[:220])
        transcript_text = ""
        try:
            tr = await asyncio.wait_for(
                transcribe_only.transcribe_tiktok_url(url),
                timeout=float(os.environ.get("CREATOR_BRAIN_TRANSCRIBE_TIMEOUT_SEC") or 90),
            )
            transcript_text = (tr.text or "").strip()[:4000]
            if transcript_text:
                transcripts.append(transcript_text)
                result.transcribed += 1
        except Exception as exc:  # noqa: BLE001
            _LOG.info("creator brain data: transcript failed for %s: %s", url, exc)

        if vid:
            new_video_ids.append(vid)

        record_scraped_url(
            url,
            handle=cleaned,
            video_id=vid,
            coach_id=coach_id,
            status="transcribed" if transcript_text else "scraped",
            transcript_chars=len(transcript_text),
            caption_chars=len(caption),
            play_count=_play_count(item),
            source=source,
        )
        # record_scraped_url already bumps daily; avoid double-count by not calling again
        result.scraped += 1
        result.urls.append(url)
        result.scraped_today += 1
        result.remaining_today = max(0, cap - result.scraped_today)

    # Fix double daily count: record_scraped_url increments once each — good.
    # Recompute remaining from state for accuracy.
    progress = daily_progress()
    result.scraped_today = int(progress["scraped_today"])
    result.remaining_today = int(progress["remaining_today"])

    save_cursor(
        cleaned,
        {
            "start_index": result.start_index,
            "end_index": result.end_index,
            "next_index": result.next_index,
            "last_url": result.end_url,
            "last_video_id": new_video_ids[-1] if new_video_ids else cursor.get("last_video_id"),
            "last_pass_scraped": result.scraped,
        },
    )

    # Merge into the coach brain when we got any material.
    if captions or transcripts:
        try:
            await _merge_into_brain(
                coach_id=coach_id,
                handle=cleaned,
                captions=captions,
                transcripts=transcripts,
                new_video_ids=new_video_ids,
                videos_found=result.videos_found,
            )
            result.note = "merged_into_brain"
        except Exception as exc:  # noqa: BLE001
            _LOG.warning("creator brain data: distill merge failed: %s", exc)
            result.note = f"scraped_ok_merge_failed:{exc}"[:200]
    else:
        result.note = "scraped_no_transcripts"

    return result


async def _merge_into_brain(
    *,
    coach_id: str,
    handle: str,
    captions: List[str],
    transcripts: List[str],
    new_video_ids: List[str],
    videos_found: int,
) -> None:
    """Fold this pass's captions/transcripts into the coach Creator Brain."""
    row = coaching_creator_brain._row(coach_id) or {}  # noqa: SLF001
    existing_sections = row.get("sections") if isinstance(row.get("sections"), Mapping) else None
    ingestion_state = (
        row.get("ingestion_state") if isinstance(row.get("ingestion_state"), Mapping) else {}
    )
    initial = not bool(existing_sections)
    corpus = {
        "videos_found": videos_found,
        "new_items": len(new_video_ids) or max(len(captions), len(transcripts)),
        "captions": captions,
        "transcripts": transcripts,
        "new_video_ids": new_video_ids,
    }
    sections = await coaching_creator_brain._distill_sections_incremental(  # noqa: SLF001
        coach_id,
        handle,
        corpus,
        initial=initial,
        existing_sections=existing_sections,
    )
    next_ingestion = coaching_creator_brain._merge_ingestion_state(  # noqa: SLF001
        ingestion_state, new_video_ids
    )
    now = coaching_creator_brain._now_iso()  # noqa: SLF001
    coaching_creator_brain._upsert(  # noqa: SLF001
        coach_id,
        {
            "status": "active",
            "source_handle": handle,
            "sections": sections,
            "error": None,
            "generated_at": now,
            "last_synced_at": now,
            "ingestion_state": next_ingestion,
            "source_stats": {
                "stage": "done",
                "sync_mode": "data_cron" if not initial else "initial",
                "videos_found": videos_found,
                "new_items": corpus["new_items"],
                "captions": len(captions),
                "transcribed": len(transcripts),
                "total_ingested": next_ingestion["total_ingested"],
            },
        },
    )


def record_debug_video(
    *,
    url: str,
    handle: str,
    coach_id: str,
    video_id: Optional[str] = None,
    transcript_chars: int = 0,
    caption_chars: int = 0,
    play_count: int = 0,
) -> None:
    """Hook for the scrape-1 debug UI — same URL history as the cron."""
    record_scraped_url(
        url,
        handle=handle,
        video_id=video_id,
        coach_id=coach_id,
        status="debug",
        transcript_chars=transcript_chars,
        caption_chars=caption_chars,
        play_count=play_count,
        source="debug",
    )


# ── Manual / cron runners ───────────────────────────────────────────────────


def mark_data_pass_queued(*, handle: str, coach_id: str) -> Dict[str, Any]:
    """Flip running=true immediately so the Data tab poll shows activity."""
    state = _load_autopilot()
    state.update(
        {
            "running": True,
            "note": "queued",
            "handle": handle.lstrip("@").strip() or state.get("handle"),
            "coach_id": coach_id or state.get("coach_id"),
            "finished_reason": None,
            "scraped_total": int(state.get("scraped_total") or 0),
        }
    )
    _save_autopilot(state)
    return get_data_status(handle=handle, coach_id=coach_id)


def run_manual_data_pass(
    *,
    handle: str,
    coach_id: str,
    limit: Optional[int] = None,
) -> Dict[str, Any]:
    """One-shot scrape pass (does not require / toggle the cron enable flag)."""
    state = _load_autopilot()
    state.update(
        {
            "running": True,
            "note": "scraping",
            "handle": handle.lstrip("@").strip(),
            "coach_id": coach_id,
            "finished_reason": None,
        }
    )
    _save_autopilot(state)
    try:
        result = asyncio.run(
            run_data_pass(
                handle=handle,
                coach_id=coach_id,
                limit=limit,
                dry_run=False,
                source="manual",
            )
        )
        state = _load_autopilot()
        state["scraped_total"] = int(state.get("scraped_total") or 0) + int(result.scraped)
        if result.note == "caught_up" and result.scraped == 0:
            state["note"] = "caught up — waiting for new posts"
        elif result.remaining_today <= 0:
            state["note"] = "daily cap reached — resumes tomorrow"
        else:
            state["note"] = (
                f"scraped {result.scraped} "
                f"(indexes {result.start_index}-{result.end_index}, next={result.next_index})"
            )
        state["running"] = False
        state["last_result"] = asdict(result)
        _save_autopilot(state)
        return asdict(result)
    except Exception as exc:  # noqa: BLE001
        _LOG.exception("creator brain manual data pass failed")
        state = _load_autopilot()
        state["running"] = False
        state["note"] = f"error: {exc}"[:240]
        _save_autopilot(state)
        return {"note": state["note"], "error": str(exc)[:300]}


def run_data_cron_cycle(*, limit: Optional[int] = None) -> Optional[Dict[str, Any]]:
    """One autopilot cycle: process up to remaining daily quota for the enabled handle."""
    state = _load_autopilot()
    if not state.get("enabled"):
        return None
    if state.get("running"):
        status = get_data_status(handle=state.get("handle"), coach_id=state.get("coach_id"))
        if status.get("running"):
            return {"note": "already_running"}

    handle = str(state.get("handle") or "").strip()
    coach_id = str(state.get("coach_id") or "").strip()
    if not handle or not coach_id:
        disable_data_cron("missing_handle_or_coach")
        return {"note": "missing_handle_or_coach"}

    progress = daily_progress()
    if int(progress["remaining_today"]) <= 0:
        state["running"] = False
        state["note"] = "daily cap reached — resumes tomorrow"
        _save_autopilot(state)
        return {"note": state["note"], "daily": progress}

    state["running"] = True
    state["note"] = "scraping"
    _save_autopilot(state)

    try:
        result = asyncio.run(
            run_data_pass(
                handle=handle,
                coach_id=coach_id,
                limit=limit,
                dry_run=False,
                source="cron",
            )
        )
        state = _load_autopilot()
        state["scraped_total"] = int(state.get("scraped_total") or 0) + int(result.scraped)
        state["last_result"] = asdict(result)
        if result.note == "caught_up" and result.scraped == 0:
            state["note"] = "caught up — waiting for new posts"
        elif result.remaining_today <= 0:
            state["note"] = "daily cap reached — resumes tomorrow"
        else:
            state["note"] = (
                f"scraped {result.scraped} "
                f"(indexes {result.start_index}-{result.end_index}, next={result.next_index})"
            )
        state["running"] = False
        _save_autopilot(state)
        return asdict(result)
    except Exception as exc:  # noqa: BLE001
        _LOG.exception("creator brain data cron failed")
        state = _load_autopilot()
        state["running"] = False
        state["note"] = f"error: {exc}"[:240]
        _save_autopilot(state)
        return {"note": state["note"], "error": str(exc)[:300]}


def data_cron_tick() -> None:
    """Scheduler hook — resume when enabled and under the daily cap."""
    state = _load_autopilot()
    if not state.get("enabled"):
        return
    status = get_data_status(handle=state.get("handle"), coach_id=state.get("coach_id"))
    if status.get("running"):
        return
    run_data_cron_cycle()
