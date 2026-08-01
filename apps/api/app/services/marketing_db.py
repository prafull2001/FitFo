"""Shared low-level access for the marketing engine (migration 235).

Everything in ``marketing_*`` goes through here: paging, settings, the audit
log, and the "is this deployed yet" probe. Keeping it in one module means the
engine, the routers, and the seeds all agree on table names and on what a
missing table means (a clear 503 telling the operator to run the migration,
never a 500 with a Postgres error in it).

Suppression deliberately lives elsewhere. Email suppression is
``email_opt_outs`` (231_campaigns.sql) and phone suppression is
``sms_opt_outs`` (166_telnyx_sms.sql), both shared with the blast paths. This
module reads them; it never keeps a third copy. A second suppression list is a
second chance to text somebody who said STOP.
"""

from __future__ import annotations

import logging
import re
from datetime import datetime, timezone
from typing import Any, Dict, Iterable, List, Optional, Sequence, Set

from app.services.supabase_db import get_supabase, normalize_phone_number

_LOG = logging.getLogger(__name__)

MIGRATION_FILE = (
    "235_marketing_engine.sql, then 236_marketing_modes.sql, "
    "237_marketing_chaining.sql and 238_marketing_workspace.sql"
)

# Table names, in one place so a rename is one edit.
T_CAMPAIGNS = "marketing_campaigns"
T_STEPS = "marketing_campaign_steps"
T_CONTACTS = "marketing_contacts"
T_LISTS = "marketing_lists"
T_LIST_MEMBERS = "marketing_list_members"
T_ENROLLMENTS = "marketing_enrollments"
T_SENDS = "marketing_sends"
T_EVENTS = "marketing_events"
T_LINKS = "marketing_links"
T_INBOUND = "marketing_inbound"
T_RATES = "marketing_country_rates"
T_USAGE = "marketing_daily_usage"
T_TEST_RECIPIENTS = "marketing_test_recipients"
T_SETTINGS = "marketing_settings"
T_AUDIT = "marketing_audit_log"
# 238 — the workspace tables: saved contact filters and the reusable
# template library (see marketing_segments.py / marketing_template_library.py).
T_SAVED_SEGMENTS = "marketing_saved_segments"
T_EMAIL_TEMPLATES = "marketing_email_templates"

PAGE_SIZE = 1000
IN_CHUNK = 100

_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


class MarketingTablesMissing(RuntimeError):
    """Raised when migration 235 has not been applied to this database."""


# ---------------------------------------------------------------------------
# Time / value helpers
# ---------------------------------------------------------------------------

def utc_now() -> datetime:
    return datetime.now(timezone.utc)


def utc_now_iso() -> str:
    return utc_now().isoformat()


def parse_utc(value: Any) -> Optional[datetime]:
    """Lenient ISO-8601 -> aware UTC datetime, or None."""
    if isinstance(value, datetime):
        return value if value.tzinfo else value.replace(tzinfo=timezone.utc)
    raw = str(value or "").strip()
    if not raw:
        return None
    if raw.endswith("Z"):
        raw = f"{raw[:-1]}+00:00"
    try:
        parsed = datetime.fromisoformat(raw)
    except ValueError:
        return None
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)


def clean_email(raw: Any) -> Optional[str]:
    value = str(raw or "").strip().lower()
    return value if value and _EMAIL_RE.match(value) else None


def clean_phone(raw: Any) -> Optional[str]:
    value = str(raw or "").strip()
    if not value:
        return None
    try:
        return normalize_phone_number(value)
    except ValueError:
        return None


def chunks(items: Sequence[Any], size: int = IN_CHUNK) -> Iterable[Sequence[Any]]:
    for start in range(0, len(items), size):
        yield items[start : start + size]


def coerce_int(value: Any, default: Optional[int] = None) -> Optional[int]:
    try:
        if value is None or value == "":
            return default
        return int(value)
    except (TypeError, ValueError):
        return default


def truncate(value: Any, limit: int) -> Optional[str]:
    text = str(value or "").strip()
    return text[:limit] or None


# ---------------------------------------------------------------------------
# Paging
# ---------------------------------------------------------------------------

def page_rows(
    table: str,
    fields: str,
    *,
    filters: Optional[List[tuple]] = None,
    order: Optional[str] = None,
    desc: bool = False,
    max_rows: int = 200_000,
) -> List[Dict[str, Any]]:
    """Read every matching row, one PAGE_SIZE window at a time.

    ``filters`` is a list of (op, column, value) applied in order, e.g.
    ``[("eq", "status", "active"), ("lte", "next_due_at", now)]``.
    """
    supa = get_supabase()
    out: List[Dict[str, Any]] = []
    offset = 0
    while offset < max_rows:
        query = supa.table(table).select(fields)
        for op, column, value in filters or []:
            query = getattr(query, op)(column, value)
        if order:
            query = query.order(order, desc=desc)
        rows = (query.range(offset, offset + PAGE_SIZE - 1).execute().data) or []
        out.extend(rows)
        if len(rows) < PAGE_SIZE:
            return out
        offset += PAGE_SIZE
    _LOG.warning("marketing: %s hit the %s-row paging cap", table, max_rows)
    return out


def safe_page_rows(table: str, fields: str, **kwargs: Any) -> List[Dict[str, Any]]:
    """Page a table that may not exist in this environment."""
    try:
        return page_rows(table, fields, **kwargs)
    except Exception:
        _LOG.info("marketing: table %s unavailable, treating as empty", table)
        return []


def fetch_one(table: str, fields: str, *, filters: List[tuple]) -> Optional[Dict[str, Any]]:
    query = get_supabase().table(table).select(fields)
    for op, column, value in filters:
        query = getattr(query, op)(column, value)
    rows = query.limit(1).execute().data or []
    return rows[0] if rows else None


def count_rows(table: str, *, filters: Optional[List[tuple]] = None) -> int:
    query = get_supabase().table(table).select("id", count="exact")
    for op, column, value in filters or []:
        query = getattr(query, op)(column, value)
    result = query.limit(1).execute()
    return int(result.count or 0)


# ---------------------------------------------------------------------------
# Readiness
# ---------------------------------------------------------------------------

def tables_ready() -> bool:
    """True when migration 235 is applied and reachable."""
    try:
        get_supabase().table(T_CAMPAIGNS).select("id").limit(1).execute()
        get_supabase().table(T_SENDS).select("id").limit(1).execute()
        return True
    except Exception:
        return False


def require_tables() -> None:
    if not tables_ready():
        raise MarketingTablesMissing(
            f"Database migration required. Run apps/api/sql/{MIGRATION_FILE} "
            "in the Supabase SQL editor."
        )


# ---------------------------------------------------------------------------
# Settings
# ---------------------------------------------------------------------------

DEFAULT_SETTINGS: Dict[str, Any] = {
    "engine_enabled": False,
    "sms_daily_segment_cap": 2000,
    "email_daily_cap": 20000,
    "sms_carrier_verified": False,
    "inbound_forward_email": "support@fitfo.app",
    "inbound_forward_enabled": True,
    "read_time_tracking_enabled": True,
    "read_time_max_seconds": 12,
    "open_tracking_enabled": True,
    "click_tracking_enabled": True,
    "geo_tracking_enabled": True,
    "default_from_name": "FitFo",
    "default_from_email": "FitFo <noreply@fitfo.app>",
    "default_reply_to": "support@fitfo.app",
}


def get_settings() -> Dict[str, Any]:
    """Global knobs, with every default filled in.

    Falls back to DEFAULT_SETTINGS wholesale when the table is unreachable, so
    a missing migration degrades to "engine off" rather than a crash loop in
    the scheduler.
    """
    merged = dict(DEFAULT_SETTINGS)
    try:
        row = fetch_one(T_SETTINGS, "key, value", filters=[("eq", "key", "global")])
    except Exception:
        _LOG.info("marketing: settings unavailable, using defaults")
        return merged
    stored = (row or {}).get("value")
    if isinstance(stored, dict):
        merged.update({k: v for k, v in stored.items() if v is not None})
    return merged


def update_settings(patch: Dict[str, Any], *, actor: Optional[str] = None) -> Dict[str, Any]:
    """Merge ``patch`` into the global settings blob and return the result."""
    current = get_settings()
    before = dict(current)
    unknown = [k for k in patch if k not in DEFAULT_SETTINGS]
    if unknown:
        raise ValueError(f"Unknown setting(s): {', '.join(sorted(unknown))}")
    current.update(patch)
    get_supabase().table(T_SETTINGS).upsert(
        {
            "key": "global",
            "value": current,
            "updated_by": actor,
            "updated_at": utc_now_iso(),
        },
        on_conflict="key",
    ).execute()
    record_audit(
        actor=actor,
        action="settings.update",
        entity_type="settings",
        entity_id="global",
        summary=", ".join(sorted(patch)),
        before=before,
        after=current,
    )
    return current


# ---------------------------------------------------------------------------
# Suppression (read-through to the shared lists)
# ---------------------------------------------------------------------------

def suppressed_emails() -> Set[str]:
    rows = safe_page_rows("email_opt_outs", "email")
    return {e for e in (clean_email(r.get("email")) for r in rows) if e}


def suppressed_phones() -> Set[str]:
    rows = safe_page_rows("sms_opt_outs", "phone")
    return {p for p in (str(r.get("phone") or "").strip() for r in rows) if p}


def is_email_suppressed(email: str) -> bool:
    address = clean_email(email)
    if not address:
        return True
    try:
        row = fetch_one("email_opt_outs", "email", filters=[("eq", "email", address)])
    except Exception:
        _LOG.warning("marketing: email suppression check failed for %s", address)
        # Fail closed: if we cannot prove somebody is contactable, do not send.
        return True
    return row is not None


def is_phone_suppressed(phone: str) -> bool:
    number = clean_phone(phone)
    if not number:
        return True
    try:
        row = fetch_one("sms_opt_outs", "phone", filters=[("eq", "phone", number)])
    except Exception:
        _LOG.warning("marketing: phone suppression check failed for %s", number)
        return True
    return row is not None


# ---------------------------------------------------------------------------
# Audit log
# ---------------------------------------------------------------------------

def record_audit(
    *,
    actor: Optional[str],
    action: str,
    entity_type: str,
    entity_id: Optional[str] = None,
    summary: Optional[str] = None,
    before: Optional[Dict[str, Any]] = None,
    after: Optional[Dict[str, Any]] = None,
) -> None:
    """Append to the audit trail. Never raises — an audit failure must not
    roll back the change it was describing."""
    try:
        get_supabase().table(T_AUDIT).insert(
            {
                "actor": actor or "admin",
                "action": action,
                "entity_type": entity_type,
                "entity_id": str(entity_id) if entity_id else None,
                "summary": truncate(summary, 500),
                "before": before,
                "after": after,
            }
        ).execute()
    except Exception:
        _LOG.warning("marketing: audit write failed for %s", action, exc_info=True)


def list_audit(
    *,
    entity_type: Optional[str] = None,
    entity_id: Optional[str] = None,
    limit: int = 50,
) -> List[Dict[str, Any]]:
    query = (
        get_supabase()
        .table(T_AUDIT)
        .select("id, actor, action, entity_type, entity_id, summary, created_at")
    )
    if entity_type:
        query = query.eq("entity_type", entity_type)
    if entity_id:
        query = query.eq("entity_id", entity_id)
    return query.order("created_at", desc=True).limit(limit).execute().data or []
