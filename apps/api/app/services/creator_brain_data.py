"""Creator Brain scrape data layer — VC-cron style, durable per coach.

Tracks every TikTok URL we've scraped, a resume cursor (start/end/next), and a
100-video daily cap. Debug "scrape 1" validates the pipeline; the cron
continues from the last scraped URL up to the daily limit.

Primary store: ``coaching_creator_brain.data_scrape`` (Supabase jsonb).
Legacy file fallback under ``apps/api/data/`` is only used when the DB column
is missing (pre-migration) so local/dev keeps working.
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
from app.services.coaching_db import get_coaching_supabase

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
_EMPTY_CURSOR = {
    "next_index": 0,
    "last_url": None,
    "last_video_id": None,
    "start_index": 0,
    "end_index": 0,
}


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


def _require_coach_id(coach_id: Optional[str]) -> str:
    cleaned = str(coach_id or "").strip()
    if not cleaned:
        raise CreatorBrainDataError("coach_id_required")
    return cleaned


# ── Durable per-coach blob (Supabase) ───────────────────────────────────────


def _empty_blob() -> Dict[str, Any]:
    return {
        "urls": {},
        "cursor": dict(_EMPTY_CURSOR),
        "daily": {"date": _today_key(), "scraped_today": 0},
        # Creator Data cron is always-on once a TikTok handle exists.
        "autopilot": {"enabled": True, "running": False, "scraped_total": 0},
    }


def _normalize_urls(raw: Any) -> Dict[str, Dict[str, Any]]:
    if not isinstance(raw, dict):
        return {}
    out: Dict[str, Dict[str, Any]] = {}
    for key, value in raw.items():
        norm = _normalize_url(str(key))
        if norm and isinstance(value, dict):
            out[norm] = dict(value)
    return out


def _trim_urls(urls: Mapping[str, Mapping[str, Any]]) -> Dict[str, Dict[str, Any]]:
    items = sorted(
        ((_normalize_url(k), dict(v)) for k, v in urls.items() if _normalize_url(k)),
        key=lambda pair: str(pair[1].get("scraped_at") or ""),
        reverse=True,
    )[:_MAX_URL_HISTORY]
    return {k: v for k, v in items}


def _read_db_blob(coach_id: str) -> Optional[Dict[str, Any]]:
    try:
        rows = (
            get_coaching_supabase()
            .table("coaching_creator_brain")
            .select("data_scrape")
            .eq("coach_id", coach_id)
            .limit(1)
            .execute()
            .data
            or []
        )
    except Exception as exc:  # noqa: BLE001
        # Column missing until migration 230, or transient DB error.
        _LOG.info("creator brain data_scrape read falling back to files: %s", exc)
        return None
    if not rows:
        return _empty_blob()
    raw = rows[0].get("data_scrape")
    if not isinstance(raw, dict):
        return _empty_blob()
    blob = _empty_blob()
    blob["urls"] = _normalize_urls(raw.get("urls"))
    if isinstance(raw.get("cursor"), dict):
        blob["cursor"] = {**_EMPTY_CURSOR, **raw["cursor"]}
    if isinstance(raw.get("daily"), dict):
        blob["daily"] = dict(raw["daily"])
    if isinstance(raw.get("autopilot"), dict):
        blob["autopilot"] = {**blob["autopilot"], **raw["autopilot"]}
    return blob


def _write_db_blob(coach_id: str, blob: Mapping[str, Any]) -> bool:
    payload = {
        "coach_id": coach_id,
        "data_scrape": dict(blob),
        "updated_at": _now_iso(),
    }
    try:
        get_coaching_supabase().table("coaching_creator_brain").upsert(
            payload, on_conflict="coach_id"
        ).execute()
        return True
    except Exception as exc:  # noqa: BLE001
        _LOG.warning("creator brain data_scrape write failed, using files: %s", exc)
        return False


def _file_blob_for_handle(handle: Optional[str]) -> Dict[str, Any]:
    """Legacy global files — used only when DB column is unavailable."""
    blob = _empty_blob()
    cleaned = (handle or "").lstrip("@").strip().lower()
    urls = _load_json(_URLS_PATH, {})
    raw_urls = urls.get("urls") if isinstance(urls, dict) else {}
    if isinstance(raw_urls, dict):
        all_urls = _normalize_urls(raw_urls)
        if cleaned:
            blob["urls"] = {
                k: v
                for k, v in all_urls.items()
                if str(v.get("handle") or "").lower() == cleaned
            }
        else:
            blob["urls"] = all_urls
    if cleaned:
        cursors = _load_json(_CURSOR_PATH, {})
        handles = cursors.get("handles") if isinstance(cursors, dict) else {}
        if isinstance(handles, dict) and isinstance(handles.get(cleaned), dict):
            blob["cursor"] = {**_EMPTY_CURSOR, **handles[cleaned]}
    daily = _load_json(_STATE_PATH, {})
    if isinstance(daily, dict) and str(daily.get("date") or "") == _today_key():
        by_handle = daily.get("by_handle") if isinstance(daily.get("by_handle"), dict) else {}
        scraped = int(by_handle.get(cleaned) or 0) if cleaned else int(daily.get("scraped_today") or 0)
        blob["daily"] = {"date": _today_key(), "scraped_today": scraped}
    auto = _load_json(_AUTOPILOT_PATH, {})
    if isinstance(auto, dict):
        blob["autopilot"] = {**blob["autopilot"], **auto}
    return blob


def _save_file_blob(coach_id: str, handle: Optional[str], blob: Mapping[str, Any]) -> None:
    """Best-effort mirror to local files (dev / pre-migration)."""
    cleaned = (handle or "").lstrip("@").strip().lower()
    existing = _load_json(_URLS_PATH, {})
    urls = existing.get("urls") if isinstance(existing, dict) and isinstance(existing.get("urls"), dict) else {}
    # Replace this coach/handle's rows, keep others.
    kept = {
        k: v
        for k, v in urls.items()
        if isinstance(v, dict)
        and str(v.get("coach_id") or "") != coach_id
        and (not cleaned or str(v.get("handle") or "").lower() != cleaned)
    }
    kept.update(_trim_urls(blob.get("urls") if isinstance(blob.get("urls"), dict) else {}))
    _save_json(_URLS_PATH, {"urls": kept, "updated_at": _now_iso()})
    if cleaned:
        cursors = _load_json(_CURSOR_PATH, {})
        handles = cursors.get("handles") if isinstance(cursors, dict) and isinstance(cursors.get("handles"), dict) else {}
        handles[cleaned] = {**(blob.get("cursor") if isinstance(blob.get("cursor"), dict) else {}), "updated_at": _now_iso()}
        _save_json(_CURSOR_PATH, {"handles": handles, "updated_at": _now_iso()})
    daily = blob.get("daily") if isinstance(blob.get("daily"), dict) else {}
    state = _load_json(_STATE_PATH, {})
    if not isinstance(state, dict) or str(state.get("date") or "") != _today_key():
        state = {"date": _today_key(), "scraped_today": 0, "by_handle": {}}
    by_handle = state.get("by_handle") if isinstance(state.get("by_handle"), dict) else {}
    if cleaned:
        by_handle[cleaned] = int(daily.get("scraped_today") or 0)
    state["by_handle"] = by_handle
    state["scraped_today"] = sum(int(v or 0) for v in by_handle.values())
    state["date"] = _today_key()
    state["updated_at"] = _now_iso()
    _save_json(_STATE_PATH, state)
    auto = blob.get("autopilot") if isinstance(blob.get("autopilot"), dict) else {}
    _save_json(
        _AUTOPILOT_PATH,
        {**auto, "coach_id": coach_id, "handle": cleaned or auto.get("handle"), "updated_at": _now_iso()},
    )


def _load_blob(coach_id: str, *, handle: Optional[str] = None) -> Dict[str, Any]:
    db = _read_db_blob(coach_id)
    if db is not None:
        # One-time hydrate from Brain ingestion when Data history is empty.
        if not db["urls"]:
            seeded = _seed_urls_from_brain(coach_id, handle=handle or str(db.get("autopilot", {}).get("handle") or ""))
            if seeded:
                db["urls"] = seeded
                _persist_blob(coach_id, db, handle=handle)
        return db
    return _file_blob_for_handle(handle)


def _persist_blob(coach_id: str, blob: Dict[str, Any], *, handle: Optional[str] = None) -> None:
    blob = dict(blob)
    blob["urls"] = _trim_urls(blob.get("urls") if isinstance(blob.get("urls"), dict) else {})
    if not _write_db_blob(coach_id, blob):
        _save_file_blob(coach_id, handle, blob)


def _seed_urls_from_brain(coach_id: str, *, handle: str) -> Dict[str, Dict[str, Any]]:
    """Build URL history rows from Brain `ingestion_state` video ids."""
    cleaned = handle.lstrip("@").strip().lower()
    try:
        row = coaching_creator_brain._row(coach_id) or {}  # noqa: SLF001
    except Exception:  # noqa: BLE001
        return {}
    ingestion = row.get("ingestion_state") if isinstance(row.get("ingestion_state"), Mapping) else {}
    ids = ingestion.get("ingested_video_ids") if isinstance(ingestion.get("ingested_video_ids"), list) else []
    source_handle = str(row.get("source_handle") or cleaned or "").lstrip("@").strip().lower()
    if not source_handle:
        return {}
    out: Dict[str, Dict[str, Any]] = {}
    now = _now_iso()
    for vid in ids:
        video_id = str(vid or "").strip()
        if not video_id:
            continue
        url = _normalize_url(f"https://www.tiktok.com/@{source_handle}/video/{video_id}")
        if not url:
            continue
        out[url] = {
            "url": url,
            "handle": source_handle,
            "video_id": video_id,
            "coach_id": coach_id,
            "status": "brain_ingest",
            "transcript_chars": 0,
            "caption_chars": 0,
            "play_count": 0,
            "source": "brain",
            "scraped_at": now,
            "first_scraped_at": now,
        }
    return out


# ── URL history ─────────────────────────────────────────────────────────────


def load_url_history(*, coach_id: Optional[str] = None, handle: Optional[str] = None) -> Dict[str, Dict[str, Any]]:
    if coach_id:
        return dict(_load_blob(coach_id, handle=handle).get("urls") or {})
    return _normalize_urls((_load_json(_URLS_PATH, {}) or {}).get("urls"))


def save_url_history(
    urls: Mapping[str, Mapping[str, Any]],
    *,
    coach_id: Optional[str] = None,
    handle: Optional[str] = None,
) -> None:
    if not coach_id:
        _save_json(_URLS_PATH, {"urls": _trim_urls(urls), "updated_at": _now_iso()})
        return
    blob = _load_blob(coach_id, handle=handle)
    blob["urls"] = _trim_urls(urls)
    _persist_blob(coach_id, blob, handle=handle)


def is_url_scraped(
    url: str,
    history: Optional[Mapping[str, Any]] = None,
    *,
    coach_id: Optional[str] = None,
    handle: Optional[str] = None,
) -> bool:
    hist = history if history is not None else load_url_history(coach_id=coach_id, handle=handle)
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
    cid = str(coach_id or "").strip() or None
    history = load_url_history(coach_id=cid, handle=handle)
    prev = history.get(norm) or {}
    is_new = not bool(prev)
    history[norm] = {
        **prev,
        "url": norm,
        "handle": handle.lstrip("@").strip().lower(),
        "video_id": video_id or prev.get("video_id"),
        "coach_id": cid or prev.get("coach_id"),
        "status": status,
        "transcript_chars": int(transcript_chars or prev.get("transcript_chars") or 0),
        "caption_chars": int(caption_chars or prev.get("caption_chars") or 0),
        "play_count": int(play_count or prev.get("play_count") or 0),
        "source": source,
        "scraped_at": _now_iso(),
        "first_scraped_at": prev.get("first_scraped_at") or _now_iso(),
    }
    save_url_history(history, coach_id=cid, handle=handle)
    if count_toward_daily and is_new and cid:
        _record_daily_scrape(1, coach_id=cid, handle=handle)


def list_scraped_urls(
    *,
    handle: Optional[str] = None,
    coach_id: Optional[str] = None,
    limit: int = 100,
) -> List[Dict[str, Any]]:
    history = load_url_history(coach_id=coach_id, handle=handle)
    rows = list(history.values())
    if handle:
        key = handle.lstrip("@").strip().lower()
        rows = [r for r in rows if str(r.get("handle") or "").lower() == key]
    rows.sort(key=lambda r: str(r.get("scraped_at") or ""), reverse=True)
    return rows[: max(1, min(500, limit))]


# ── Cursor (start / end / next) ─────────────────────────────────────────────


def load_cursor(handle: str, *, coach_id: Optional[str] = None) -> Dict[str, Any]:
    cleaned = handle.lstrip("@").strip().lower()
    if coach_id:
        cursor = _load_blob(coach_id, handle=cleaned).get("cursor")
        if isinstance(cursor, dict):
            return {**_EMPTY_CURSOR, **cursor}
        return dict(_EMPTY_CURSOR)
    raw = _load_json(_CURSOR_PATH, {})
    handles = raw.get("handles") if isinstance(raw, dict) else None
    if isinstance(handles, dict) and cleaned in handles and isinstance(handles[cleaned], dict):
        return dict(handles[cleaned])
    return dict(_EMPTY_CURSOR)


def save_cursor(handle: str, cursor: Mapping[str, Any], *, coach_id: Optional[str] = None) -> None:
    cleaned = handle.lstrip("@").strip().lower()
    payload = {**dict(cursor), "updated_at": _now_iso()}
    if coach_id:
        blob = _load_blob(coach_id, handle=cleaned)
        blob["cursor"] = payload
        _persist_blob(coach_id, blob, handle=cleaned)
        return
    raw = _load_json(_CURSOR_PATH, {})
    handles = raw.get("handles") if isinstance(raw, dict) and isinstance(raw.get("handles"), dict) else {}
    handles[cleaned] = payload
    _save_json(_CURSOR_PATH, {"handles": handles, "updated_at": _now_iso()})


# ── Daily cap state ─────────────────────────────────────────────────────────


def _record_daily_scrape(count: int, *, coach_id: str, handle: Optional[str] = None) -> None:
    if count <= 0:
        return
    blob = _load_blob(coach_id, handle=handle)
    daily = blob.get("daily") if isinstance(blob.get("daily"), dict) else {}
    if str(daily.get("date") or "") != _today_key():
        daily = {"date": _today_key(), "scraped_today": 0}
    daily["scraped_today"] = int(daily.get("scraped_today") or 0) + count
    daily["date"] = _today_key()
    daily["updated_at"] = _now_iso()
    blob["daily"] = daily
    _persist_blob(coach_id, blob, handle=handle)


def _count_scraped_today_from_history(coach_id: str, *, handle: Optional[str] = None) -> int:
    today = _today_key()
    count = 0
    for row in load_url_history(coach_id=coach_id, handle=handle).values():
        if str(row.get("source") or "") == "brain":
            # Seeded Brain rows don't consume the Data-tab daily quota.
            continue
        stamp = str(row.get("first_scraped_at") or row.get("scraped_at") or "")
        if stamp.startswith(today):
            count += 1
    return count


def daily_progress(*, coach_id: Optional[str] = None, handle: Optional[str] = None) -> Dict[str, Any]:
    cap = _daily_cap()
    if not coach_id:
        return {
            "date": _today_key(),
            "daily_cap": cap,
            "scraped_today": 0,
            "remaining_today": cap,
            "by_handle": {},
        }
    blob = _load_blob(coach_id, handle=handle)
    daily = blob.get("daily") if isinstance(blob.get("daily"), dict) else {}
    if str(daily.get("date") or "") != _today_key():
        daily = {"date": _today_key(), "scraped_today": 0}
    scraped = int(daily.get("scraped_today") or 0)
    from_history = _count_scraped_today_from_history(coach_id, handle=handle)
    if scraped > from_history:
        scraped = from_history
        daily = {"date": _today_key(), "scraped_today": scraped, "updated_at": _now_iso()}
        blob["daily"] = daily
        _persist_blob(coach_id, blob, handle=handle)
    key = (handle or "").lstrip("@").strip().lower()
    return {
        "date": daily.get("date") or _today_key(),
        "daily_cap": cap,
        "scraped_today": scraped,
        "remaining_today": max(0, cap - scraped),
        "by_handle": {key: scraped} if key else {},
    }


# ── Autopilot (cron enable) ─────────────────────────────────────────────────


def _load_autopilot(*, coach_id: Optional[str] = None, handle: Optional[str] = None) -> Dict[str, Any]:
    if coach_id:
        auto = _load_blob(coach_id, handle=handle).get("autopilot")
        return dict(auto) if isinstance(auto, dict) else {"enabled": False}
    raw = _load_json(_AUTOPILOT_PATH, {"enabled": False})
    return raw if isinstance(raw, dict) else {"enabled": False}


def _save_autopilot(state: Mapping[str, Any], *, coach_id: Optional[str] = None, handle: Optional[str] = None) -> None:
    payload = dict(state)
    payload["updated_at"] = _now_iso()
    if coach_id:
        blob = _load_blob(coach_id, handle=handle or str(payload.get("handle") or ""))
        blob["autopilot"] = payload
        _persist_blob(coach_id, blob, handle=handle or str(payload.get("handle") or ""))
        return
    _save_json(_AUTOPILOT_PATH, payload)


def enable_data_cron(*, handle: Optional[str] = None, coach_id: Optional[str] = None) -> Dict[str, Any]:
    cid = _require_coach_id(coach_id)
    cleaned = (handle or "").lstrip("@").strip() or None
    state = _load_autopilot(coach_id=cid, handle=cleaned)
    state.update(
        {
            "enabled": True,
            "running": False,
            "note": "queued",
            "finished_reason": None,
            "handle": cleaned or state.get("handle"),
            "coach_id": cid,
            "scraped_total": int(state.get("scraped_total") or 0),
        }
    )
    _save_autopilot(state, coach_id=cid, handle=cleaned)
    return get_data_status(handle=cleaned, coach_id=cid)


def ensure_data_cron_enabled(
    *,
    coach_id: str,
    handle: Optional[str] = None,
) -> Dict[str, Any]:
    """Flip cron on when a TikTok handle is known (heals Cron off / stopped)."""
    cid = _require_coach_id(coach_id)
    cleaned = (handle or "").lstrip("@").strip() or None
    state = _load_autopilot(coach_id=cid, handle=cleaned)
    resolved = cleaned or str(state.get("handle") or "").lstrip("@").strip() or None
    if not resolved:
        return state
    if state.get("enabled") and not state.get("finished_reason"):
        return state
    state.update(
        {
            "enabled": True,
            "running": bool(state.get("running")),
            "note": state.get("note") if state.get("running") else "auto",
            "finished_reason": None,
            "handle": resolved,
            "coach_id": cid,
            "scraped_total": int(state.get("scraped_total") or 0),
        }
    )
    _save_autopilot(state, coach_id=cid, handle=resolved)
    return state


def disable_data_cron(
    reason: str = "",
    *,
    coach_id: Optional[str] = None,
    handle: Optional[str] = None,
) -> Dict[str, Any]:
    cid = str(coach_id or "").strip() or None
    cleaned = (handle or "").lstrip("@").strip() or None
    if not cid:
        # Legacy global file path.
        state = _load_autopilot()
        state["enabled"] = False
        state["running"] = False
        state["note"] = reason or "stopped"
        if reason:
            state["finished_reason"] = reason
        _save_autopilot(state)
        return get_data_status(handle=state.get("handle"), coach_id=state.get("coach_id"))
    state = _load_autopilot(coach_id=cid, handle=cleaned)
    state["enabled"] = False
    state["running"] = False
    state["note"] = reason or "stopped"
    if reason:
        state["finished_reason"] = reason
    _save_autopilot(state, coach_id=cid, handle=cleaned or state.get("handle"))
    return get_data_status(handle=cleaned or state.get("handle"), coach_id=cid)


def get_data_status(
    *,
    handle: Optional[str] = None,
    coach_id: Optional[str] = None,
) -> Dict[str, Any]:
    cid = str(coach_id or "").strip() or None
    resolved_handle = (handle or "").lstrip("@").strip()
    if cid and resolved_handle:
        ensure_data_cron_enabled(coach_id=cid, handle=resolved_handle)
    state = _load_autopilot(coach_id=cid, handle=resolved_handle or handle)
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

    resolved_handle = (
        resolved_handle or str(state.get("handle") or "")
    ).lstrip("@").strip()
    cursor = load_cursor(resolved_handle, coach_id=cid) if resolved_handle else dict(_EMPTY_CURSOR)
    history = list_scraped_urls(handle=resolved_handle or None, coach_id=cid, limit=50)
    progress = daily_progress(coach_id=cid, handle=resolved_handle or None)
    history_count = len(load_url_history(coach_id=cid, handle=resolved_handle or None))

    return {
        "enabled": bool(state.get("enabled")),
        "running": running,
        "note": state.get("note"),
        "finished_reason": state.get("finished_reason"),
        "handle": resolved_handle or None,
        "coach_id": cid or state.get("coach_id"),
        "scraped_total": int(state.get("scraped_total") or history_count),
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
        "url_history_count": history_count,
        "recent_urls": history,
        "announce_drafts": _announce_drafts_for_status(
            coach_id=cid, handle=resolved_handle
        )
        if cid
        else None,
    }


def _announce_drafts_for_status(
    *, coach_id: str, handle: Optional[str]
) -> Optional[Dict[str, Any]]:
    from app.services import creator_brain_announce

    return creator_brain_announce.get_announce_drafts(
        coach_id=coach_id, handle=handle
    )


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

    progress = daily_progress(coach_id=coach_id, handle=cleaned)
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
        # Explicit single-video debug/manual can still run when the daily counter
        # is stuck or misaligned; bulk cron (limit=None) stays blocked.
        if limit is None or int(limit) > 1:
            result.note = "daily cap reached — resumes tomorrow"
            return result
        remaining = 1

    cursor = load_cursor(cleaned, coach_id=coach_id)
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

    history = load_url_history(coach_id=coach_id, handle=cleaned)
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
        if is_url_scraped(url, history, coach_id=coach_id, handle=cleaned):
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
                coach_id=coach_id,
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
    progress = daily_progress(coach_id=coach_id, handle=cleaned)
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
        coach_id=coach_id,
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
    cleaned = handle.lstrip("@").strip()
    state = _load_autopilot(coach_id=coach_id, handle=cleaned)
    state.update(
        {
            "running": True,
            "note": "queued",
            "handle": cleaned or state.get("handle"),
            "coach_id": coach_id or state.get("coach_id"),
            "finished_reason": None,
            "scraped_total": int(state.get("scraped_total") or 0),
        }
    )
    _save_autopilot(state, coach_id=coach_id, handle=cleaned)
    return get_data_status(handle=cleaned, coach_id=coach_id)


def run_manual_data_pass(
    *,
    handle: str,
    coach_id: str,
    limit: Optional[int] = None,
) -> Dict[str, Any]:
    """One-shot scrape pass (does not require / toggle the cron enable flag)."""
    cleaned = handle.lstrip("@").strip()
    state = _load_autopilot(coach_id=coach_id, handle=cleaned)
    state.update(
        {
            "running": True,
            "note": "scraping",
            "handle": cleaned,
            "coach_id": coach_id,
            "finished_reason": None,
        }
    )
    _save_autopilot(state, coach_id=coach_id, handle=cleaned)
    try:
        result = asyncio.run(
            run_data_pass(
                handle=cleaned,
                coach_id=coach_id,
                limit=limit,
                dry_run=False,
                source="manual",
            )
        )
        state = _load_autopilot(coach_id=coach_id, handle=cleaned)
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
        _save_autopilot(state, coach_id=coach_id, handle=cleaned)
        try:
            from app.services import creator_brain_announce

            creator_brain_announce.maybe_enqueue_after_scrape(
                coach_id=coach_id,
                handle=cleaned,
                scraped=int(result.scraped or 0),
            )
        except Exception:  # noqa: BLE001
            _LOG.debug("announce enqueue after manual pass skipped", exc_info=True)
        return asdict(result)
    except Exception as exc:  # noqa: BLE001
        _LOG.exception("creator brain manual data pass failed")
        state = _load_autopilot(coach_id=coach_id, handle=cleaned)
        state["running"] = False
        state["note"] = f"error: {exc}"[:240]
        _save_autopilot(state, coach_id=coach_id, handle=cleaned)
        return {"note": state["note"], "error": str(exc)[:300]}


def run_data_cron_cycle(
    *,
    coach_id: Optional[str] = None,
    handle: Optional[str] = None,
    limit: Optional[int] = None,
) -> Optional[Dict[str, Any]]:
    """One autopilot cycle: process up to remaining daily quota for a coach."""
    # Prefer explicit args; otherwise fall back to legacy single-file autopilot.
    if not coach_id:
        legacy = _load_autopilot()
        if not legacy.get("enabled"):
            return None
        coach_id = str(legacy.get("coach_id") or "").strip() or None
        handle = str(legacy.get("handle") or handle or "").strip() or None
        if not coach_id:
            return {"note": "missing_handle_or_coach"}

    cleaned = (handle or "").lstrip("@").strip()
    state = _load_autopilot(coach_id=coach_id, handle=cleaned)
    resolved_handle = cleaned or str(state.get("handle") or "").strip()
    if not resolved_handle or not coach_id:
        return {"note": "missing_handle_or_coach"}
    # Always-on for connected TikTok handles — heal Cron off / stopped.
    if not state.get("enabled"):
        ensure_data_cron_enabled(coach_id=str(coach_id), handle=resolved_handle)
        state = _load_autopilot(coach_id=coach_id, handle=resolved_handle)
    if state.get("running"):
        status = get_data_status(handle=resolved_handle, coach_id=coach_id)
        if status.get("running"):
            return {"note": "already_running"}

    progress = daily_progress(coach_id=coach_id, handle=resolved_handle)
    if int(progress["remaining_today"]) <= 0:
        state["running"] = False
        state["note"] = "daily cap reached — resumes tomorrow"
        _save_autopilot(state, coach_id=coach_id, handle=resolved_handle)
        return {"note": state["note"], "daily": progress}

    state["running"] = True
    state["note"] = "scraping"
    state["handle"] = resolved_handle
    state["coach_id"] = coach_id
    _save_autopilot(state, coach_id=coach_id, handle=resolved_handle)

    try:
        result = asyncio.run(
            run_data_pass(
                handle=resolved_handle,
                coach_id=coach_id,
                limit=limit,
                dry_run=False,
                source="cron",
            )
        )
        state = _load_autopilot(coach_id=coach_id, handle=resolved_handle)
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
        _save_autopilot(state, coach_id=coach_id, handle=resolved_handle)
        try:
            from app.services import creator_brain_announce

            creator_brain_announce.maybe_enqueue_after_scrape(
                coach_id=str(coach_id),
                handle=resolved_handle,
                scraped=int(result.scraped or 0),
            )
        except Exception:  # noqa: BLE001
            _LOG.debug("announce enqueue after cron skipped", exc_info=True)
        return asdict(result)
    except Exception as exc:  # noqa: BLE001
        _LOG.exception("creator brain data cron failed")
        state = _load_autopilot(coach_id=coach_id, handle=resolved_handle)
        state["running"] = False
        state["note"] = f"error: {exc}"[:240]
        _save_autopilot(state, coach_id=coach_id, handle=resolved_handle)
        return {"note": state["note"], "error": str(exc)[:300]}


def _enabled_cron_coaches() -> List[Dict[str, str]]:
    """Every Creator Brain with a TikTok handle — cron runs automatically."""
    out: List[Dict[str, str]] = []
    try:
        rows = (
            get_coaching_supabase()
            .table("coaching_creator_brain")
            .select("coach_id, source_handle, data_scrape")
            .execute()
            .data
            or []
        )
        for row in rows:
            scrape = row.get("data_scrape") if isinstance(row.get("data_scrape"), dict) else {}
            auto = scrape.get("autopilot") if isinstance(scrape.get("autopilot"), dict) else {}
            cid = str(row.get("coach_id") or "").strip()
            handle = str(
                auto.get("handle") or row.get("source_handle") or ""
            ).lstrip("@").strip()
            if cid and handle:
                # Heal coaches who toggled Cron off or never enabled it.
                if not auto.get("enabled"):
                    try:
                        ensure_data_cron_enabled(coach_id=cid, handle=handle)
                    except Exception:  # noqa: BLE001
                        _LOG.debug(
                            "auto-enable data cron failed coach=%s", cid, exc_info=True
                        )
                out.append({"coach_id": cid, "handle": handle})
    except Exception as exc:  # noqa: BLE001
        _LOG.info("creator brain data cron coach scan failed: %s", exc)

    if not out:
        legacy = _load_autopilot()
        cid = str(legacy.get("coach_id") or "").strip()
        handle = str(legacy.get("handle") or "").lstrip("@").strip()
        if cid and handle:
            if not legacy.get("enabled"):
                try:
                    ensure_data_cron_enabled(coach_id=cid, handle=handle)
                except Exception:  # noqa: BLE001
                    pass
            out.append({"coach_id": cid, "handle": handle})
    return out


def data_cron_tick() -> None:
    """Scheduler hook — scrape every connected Creator Brain under the daily cap."""
    for row in _enabled_cron_coaches():
        status = get_data_status(handle=row["handle"], coach_id=row["coach_id"])
        if status.get("running"):
            continue
        run_data_cron_cycle(coach_id=row["coach_id"], handle=row["handle"])
