"""Saved contact filters (`marketing_saved_segments`, migration 238).

`marketing_contacts.list_contacts()` grew a real filter vocabulary — tags,
country, source, coach, attributes — once §6-G3 needed it, but a filter you
have to rebuild every time you open the Audience workspace is a filter
nobody uses twice. This module is the "save this filter with a name" half of
that gap: CRUD over a named, reusable set of `list_contacts` keyword
arguments, plus :func:`run_segment` to apply them and refresh the cached
count.

``filters`` is stored exactly as given, not validated key-by-key against a
fixed schema — the migration's own comment on this column says why: a new
filter dimension on `list_contacts` should not require a migration here too.
"""

from __future__ import annotations

import logging
import re
from typing import Any, Dict, List, Optional

from app.services import marketing_db as mdb
from app.services.supabase_db import get_supabase

_LOG = logging.getLogger(__name__)

_KEY_RE = re.compile(r"^[a-z0-9][a-z0-9._-]{1,60}$")

# Keyword arguments list_contacts() actually understands. Anything else in a
# stored filter blob is inert rather than an error — the field just never
# gets forwarded.
_FILTER_KEYS = {
    "list_id",
    "campaign_id",
    "search",
    "email_status",
    "sms_status",
    "tags",
    "country",
    "source",
    "coach_id",
    "attributes",
}


def _slugify(name: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", str(name or "").lower()).strip("-")[:60] or "segment"


def _clean_filters(filters: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    """Drop unknown keys and blank values, but do not otherwise validate —
    that is ``list_contacts``'s job, run fresh every time the segment is used."""
    if not filters:
        return {}
    return {k: v for k, v in filters.items() if k in _FILTER_KEYS and v not in (None, "", [])}


# ---------------------------------------------------------------------------
# Reads
# ---------------------------------------------------------------------------

def list_segments() -> List[Dict[str, Any]]:
    return mdb.safe_page_rows(mdb.T_SAVED_SEGMENTS, "*", order="created_at", desc=True)


def get_segment(segment_id: str) -> Optional[Dict[str, Any]]:
    return mdb.fetch_one(mdb.T_SAVED_SEGMENTS, "*", filters=[("eq", "id", segment_id)])


def get_segment_by_key(key: str) -> Optional[Dict[str, Any]]:
    return mdb.fetch_one(
        mdb.T_SAVED_SEGMENTS, "*", filters=[("eq", "key", str(key).strip().lower())]
    )


def require_segment(segment_id: str) -> Dict[str, Any]:
    segment = get_segment(segment_id)
    if not segment:
        raise ValueError("Segment not found.")
    return segment


# ---------------------------------------------------------------------------
# Writes
# ---------------------------------------------------------------------------

def create_segment(
    *,
    key: Optional[str] = None,
    name: str,
    description: Optional[str] = None,
    filters: Optional[Dict[str, Any]] = None,
    actor: Optional[str] = None,
) -> Dict[str, Any]:
    nm = str(name or "").strip()
    if not nm:
        raise ValueError("A segment needs a name.")
    slug = str(key or "").strip().lower() or _slugify(nm)
    if not _KEY_RE.match(slug):
        raise ValueError("Key must be lowercase letters, numbers, dots, dashes or underscores.")
    if get_segment_by_key(slug):
        raise ValueError(f"A segment with key {slug!r} already exists.")

    row = {
        "key": slug,
        "name": nm,
        "description": description,
        "filters": _clean_filters(filters),
        "created_by": actor,
    }
    created = get_supabase().table(mdb.T_SAVED_SEGMENTS).insert(row).execute().data or []
    result = created[0] if created else row
    mdb.record_audit(
        actor=actor,
        action="segment.create",
        entity_type="segment",
        entity_id=result.get("id"),
        summary=nm,
    )
    return result


def update_segment(
    segment_id: str, patch: Dict[str, Any], *, actor: Optional[str] = None
) -> Dict[str, Any]:
    before = require_segment(segment_id)
    allowed = {"name", "description", "filters"}
    clean = {k: v for k, v in patch.items() if k in allowed}
    if "name" in clean and not str(clean["name"] or "").strip():
        raise ValueError("A segment needs a name.")
    if "filters" in clean:
        clean["filters"] = _clean_filters(clean["filters"])
    if not clean:
        raise ValueError("Nothing to update.")
    clean["updated_at"] = mdb.utc_now_iso()
    rows = (
        get_supabase().table(mdb.T_SAVED_SEGMENTS).update(clean).eq("id", segment_id).execute().data
        or []
    )
    mdb.record_audit(
        actor=actor,
        action="segment.update",
        entity_type="segment",
        entity_id=segment_id,
        summary=", ".join(sorted(clean)),
        before={k: before.get(k) for k in clean if k in before},
        after=clean,
    )
    return rows[0] if rows else {}


def delete_segment(segment_id: str, *, actor: Optional[str] = None) -> Dict[str, Any]:
    segment = require_segment(segment_id)
    get_supabase().table(mdb.T_SAVED_SEGMENTS).delete().eq("id", segment_id).execute()
    mdb.record_audit(
        actor=actor,
        action="segment.delete",
        entity_type="segment",
        entity_id=segment_id,
        summary=str(segment.get("name")),
    )
    return {"deleted": True, "id": segment_id}


def run_segment(
    segment_id: str, *, limit: int = 50, offset: int = 0, actor: Optional[str] = None
) -> Dict[str, Any]:
    """Apply a saved segment's stored filters right now and refresh its cached size.

    ``last_count``/``last_run_at`` are the same trade-off as
    ``marketing_lists.segment_synced_at``: a snapshot refreshed on demand, not
    a live view — cheap to show, stale-but-labelled beats recomputing a
    21,000-row scan on every Audience page load.
    """
    from app.services import marketing_contacts

    segment = require_segment(segment_id)
    filters = segment.get("filters") or {}
    result = marketing_contacts.list_contacts(
        list_id=filters.get("list_id"),
        campaign_id=filters.get("campaign_id"),
        search=filters.get("search"),
        email_status=filters.get("email_status"),
        sms_status=filters.get("sms_status"),
        tags=filters.get("tags"),
        country=filters.get("country"),
        source=filters.get("source"),
        coach_id=filters.get("coach_id"),
        attributes=filters.get("attributes"),
        limit=limit,
        offset=offset,
    )
    now = mdb.utc_now_iso()
    try:
        get_supabase().table(mdb.T_SAVED_SEGMENTS).update(
            {"last_count": result["total"], "last_run_at": now, "updated_at": now}
        ).eq("id", segment_id).execute()
    except Exception:
        _LOG.warning("marketing: could not stamp segment run for %s", segment_id, exc_info=True)
    mdb.record_audit(
        actor=actor,
        action="segment.run",
        entity_type="segment",
        entity_id=segment_id,
        summary=f"count={result.get('total')}",
    )
    segment["last_count"] = result.get("total")
    segment["last_run_at"] = now
    return {"segment": segment, "contacts": result}
