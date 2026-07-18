"""Sendblue message log for the 2:1 presale pipeline.

Every inbound/outbound text is persisted here. Classification intent is stamped
on the row (keyword sync, LLM async). Never raises on the webhook path.
"""

from __future__ import annotations

import logging
from datetime import datetime, timezone
from typing import Any, Mapping, Optional
from urllib.parse import quote

from app.services.coaching_db import get_coaching_supabase

_LOG = logging.getLogger(__name__)

_TABLE = "coaching_2on1_messages"
_LEADS = "coaching_2on1_presale_leads"


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def log_message(
    *,
    phone: str,
    direction: str,
    content: str,
    lead_id: Optional[str] = None,
    pipeline_status: Optional[str] = None,
    intent: Optional[str] = None,
    intent_source: Optional[str] = None,
    sendblue_handle: Optional[str] = None,
) -> Optional[str]:
    """Insert a message row. Returns the new row id, or None on failure."""
    phone = (phone or "").strip()
    body = (content or "").strip()
    if len(phone) < 7 or not body:
        return None
    row: dict[str, Any] = {
        "phone": phone,
        "direction": direction,
        "content": body[:4000],
    }
    if lead_id:
        row["lead_id"] = lead_id
    if pipeline_status:
        row["pipeline_status"] = pipeline_status
    if intent:
        row["intent"] = intent
    if intent_source:
        row["intent_source"] = intent_source
    if sendblue_handle:
        row["sendblue_handle"] = sendblue_handle
    try:
        res = get_coaching_supabase().table(_TABLE).insert(row).execute()
        created = res.data or []
        return str(created[0]["id"]) if created else None
    except Exception:
        _LOG.warning("2on1-messages: log failed phone=%s dir=%s", phone, direction, exc_info=True)
        return None


def stamp_message_intent(
    *,
    message_id: str,
    intent: str,
    intent_source: str,
    pipeline_status: Optional[str] = None,
) -> None:
    """Update a message row after async LLM classification."""
    if not message_id:
        return
    patch: dict[str, Any] = {"intent": intent, "intent_source": intent_source}
    if pipeline_status:
        patch["pipeline_status"] = pipeline_status
    try:
        get_coaching_supabase().table(_TABLE).update(patch).eq("id", message_id).execute()
    except Exception:
        _LOG.warning("2on1-messages: stamp intent failed id=%s", message_id, exc_info=True)


def stamp_lead_intent(*, lead_ids: tuple[str, ...], intent: str) -> None:
    """Mirror the latest inbound intent onto lead rows for the admin sheet."""
    if not lead_ids or not intent:
        return
    try:
        supa = get_coaching_supabase()
        for lead_id in lead_ids:
            supa.table(_LEADS).update({"last_inbound_intent": intent}).eq("id", lead_id).execute()
    except Exception:
        _LOG.warning("2on1-messages: stamp lead intent failed", exc_info=True)


def list_recent_messages(*, phone: str, limit: int = 12) -> list[dict[str, Any]]:
    """Recent inbound/outbound thread for this phone, oldest first."""
    phone = (phone or "").strip()
    if len(phone) < 7:
        return []
    try:
        rows = (
            get_coaching_supabase()
            .table(_TABLE)
            .select(
                "id, lead_id, phone, direction, content, pipeline_status, intent, "
                "intent_source, created_at"
            )
            .eq("phone", phone)
            .order("created_at", desc=True)
            .limit(max(1, min(limit, 50)))
            .execute()
            .data
            or []
        )
    except Exception:
        _LOG.warning("2on1-messages: list failed phone=%s", phone, exc_info=True)
        return []
    return list(reversed(rows))


def outreach_counts_for_leads(
    leads: list[Mapping[str, Any]],
) -> dict[str, dict[str, int]]:
    """Outbound/inbound message counts keyed by lead id.

    Falls back to phone matching when ``lead_id`` is null on older rows.
    """
    lead_ids = [str(row["id"]) for row in leads if row.get("id")]
    phones = {
        str(row.get("phone") or "").strip()
        for row in leads
        if (row.get("phone") or "").strip()
    }
    if not lead_ids and not phones:
        return {}

    out: dict[str, dict[str, int]] = {
        lid: {"outbound": 0, "inbound": 0, "total": 0} for lid in lead_ids
    }
    phone_to_lead = {
        str(row.get("phone") or "").strip(): str(row["id"])
        for row in leads
        if row.get("id") and (row.get("phone") or "").strip()
    }

    try:
        supa = get_coaching_supabase()
        rows: list[dict[str, Any]] = []
        if lead_ids:
            chunk = 200
            for i in range(0, len(lead_ids), chunk):
                part = (
                    supa.table(_TABLE)
                    .select("lead_id, phone, direction")
                    .in_("lead_id", lead_ids[i : i + chunk])
                    .execute()
                    .data
                    or []
                )
                rows.extend(part)
        # Phone-only rows (lead_id null) for older messages. Skip when every
        # lead already has an id — Growth JN lists are always id-keyed and this
        # second pass was a major cost on large cohorts.
        if phones and len(lead_ids) < len(leads):
            phone_list = sorted(phones)
            chunk = 100
            for i in range(0, len(phone_list), chunk):
                part = (
                    supa.table(_TABLE)
                    .select("lead_id, phone, direction")
                    .in_("phone", phone_list[i : i + chunk])
                    .is_("lead_id", "null")
                    .execute()
                    .data
                    or []
                )
                rows.extend(part)
    except Exception:
        _LOG.warning("2on1-messages: outreach counts failed", exc_info=True)
        return out

    for row in rows:
        lead_id = str(row.get("lead_id") or "").strip()
        if not lead_id:
            lead_id = phone_to_lead.get(str(row.get("phone") or "").strip(), "")
        if not lead_id or lead_id not in out:
            continue
        direction = str(row.get("direction") or "").strip().lower()
        if direction == "outbound":
            out[lead_id]["outbound"] += 1
        elif direction == "inbound":
            out[lead_id]["inbound"] += 1
        out[lead_id]["total"] += 1
    return out
