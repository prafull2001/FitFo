"""Sendblue inbound handling for the 2:1 (Jacob & Nuno) presale.

When a lead texts the Sendblue line, the webhook calls :func:`record_inbound`,
which matches them against ``coaching_2on1_presale_leads`` by phone, stamps the
pipeline status (``texted_in`` on first contact), and records the message so the
admin sheet shows a live inbox. The webhook then sends the setup-link auto-reply
via :mod:`app.services.sendblue`.

Everything here is best-effort and never raises: a Sendblue webhook must always
get a 2xx so it doesn't retry-storm.
"""

from __future__ import annotations

import logging
import re
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any, Mapping, Optional

from app.services.coaching_db import get_coaching_supabase

_LOG = logging.getLogger(__name__)

_TABLE = "coaching_2on1_presale_leads"

# Pipeline stages stamped on the lead row (see sql/071_coaching_2on1_sendblue.sql).
STATUS_TEXTED_IN = "texted_in"
STATUS_SENT_LINK = "sent_link"
STATUS_READY = "ready"
STATUS_PAID = "paid"
STATUS_NEEDS_HELP = "needs_help"

# The opt-in keyword we ask people to text. Matching is loose (anywhere in the
# message, case-insensitive) so "FITFO!", "fitfo" or "I'd like FITFO" all count.
OPT_IN_KEYWORD = "FITFO"


@dataclass(frozen=True)
class InboundResult:
    matched: bool
    lead_id: Optional[str]
    name: Optional[str]
    phone: str
    is_opt_in: bool
    first_contact: bool
    status: Optional[str]


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _digits(value: str) -> str:
    return re.sub(r"\D", "", value or "")


def phone_candidates(raw: str) -> list[str]:
    """Plausible stored forms of an inbound number, for an exact-match lookup.

    Leads are stored normalized to E.164 (+1XXXXXXXXXX), but we try a few
    variants so a non-normalized historical row still matches.
    """
    raw = (raw or "").strip()
    digits = _digits(raw)
    out: list[str] = []

    def add(v: str) -> None:
        if v and v not in out:
            out.append(v)

    add(raw)
    if digits:
        add(f"+{digits}")
        add(digits)
        # NANP 10-digit ↔ +1 form.
        if len(digits) == 10:
            add(f"+1{digits}")
        if len(digits) == 11 and digits.startswith("1"):
            add(f"+{digits}")
            add(digits[1:])
            add(f"+1{digits[1:]}")
    return out


def find_lead_by_phone(phone: str) -> Optional[Mapping[str, Any]]:
    """Look up a presale lead by inbound phone number (best-effort)."""
    supa = get_coaching_supabase()
    candidates = phone_candidates(phone)
    if not candidates:
        return None
    try:
        rows = (
            supa.table(_TABLE)
            .select("id, name, phone, pipeline_status, texted_in_at")
            .in_("phone", candidates)
            .limit(1)
            .execute()
            .data
            or []
        )
    except Exception:
        _LOG.warning("2on1-inbound: lead lookup failed", exc_info=True)
        return None
    return rows[0] if rows else None


def is_opt_in(content: str) -> bool:
    """True when the message contains the FITFO opt-in keyword."""
    return OPT_IN_KEYWORD.lower() in (content or "").lower()


def record_inbound(*, from_number: str, content: str) -> InboundResult:
    """Match the inbound to a lead and stamp pipeline status + last message.

    On first contact the lead moves to ``texted_in`` (or stays at a later stage
    if they're already further along). Always records the latest inbound text so
    the admin inbox can show it. Never raises.
    """
    phone = (from_number or "").strip()
    opt_in = is_opt_in(content)
    lead = find_lead_by_phone(phone)

    if not lead:
        _LOG.info(
            "2on1-inbound: no matching lead phone=%s opt_in=%s", phone, opt_in
        )
        return InboundResult(
            matched=False,
            lead_id=None,
            name=None,
            phone=phone,
            is_opt_in=opt_in,
            first_contact=False,
            status=None,
        )

    first_contact = not lead.get("texted_in_at")
    now = _now()
    patch: dict[str, Any] = {
        "last_inbound_at": now,
        "last_inbound_text": (content or "")[:1000],
    }
    if first_contact:
        patch["texted_in_at"] = now
    # Only advance into texted_in from an empty stage — never downgrade someone
    # already at sent_link/ready/paid back to texted_in on a later message.
    current = (lead.get("pipeline_status") or "").strip()
    if not current:
        patch["pipeline_status"] = STATUS_TEXTED_IN

    try:
        get_coaching_supabase().table(_TABLE).update(patch).eq(
            "id", lead["id"]
        ).execute()
    except Exception:
        _LOG.warning(
            "2on1-inbound: status update failed lead=%s", lead.get("id"), exc_info=True
        )

    status = patch.get("pipeline_status", current) or STATUS_TEXTED_IN
    return InboundResult(
        matched=True,
        lead_id=str(lead["id"]),
        name=lead.get("name"),
        phone=phone,
        is_opt_in=opt_in,
        first_contact=first_contact,
        status=status,
    )


def mark_link_sent(lead_id: str) -> None:
    """Stamp that the setup-link auto-reply was sent to this lead."""
    if not lead_id:
        return
    now = _now()
    try:
        get_coaching_supabase().table(_TABLE).update(
            {"pipeline_status": STATUS_SENT_LINK, "sendblue_replied_at": now}
        ).eq("id", lead_id).execute()
    except Exception:
        _LOG.warning(
            "2on1-inbound: mark_link_sent failed lead=%s", lead_id, exc_info=True
        )
