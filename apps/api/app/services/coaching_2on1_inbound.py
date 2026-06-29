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
    lead_ids: tuple[str, ...]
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


def find_leads_by_phone(phone: str) -> list[Mapping[str, Any]]:
    """All presale leads matching an inbound phone number (best-effort).

    Phone is NOT unique in this table — the same number can appear on multiple
    rows (duplicate signups, different stored formats like ``9145225446`` vs
    ``+19145225446``). We return every match, newest first, so the caller can
    decide deterministically instead of grabbing an arbitrary row.
    """
    supa = get_coaching_supabase()
    candidates = phone_candidates(phone)
    if not candidates:
        return []
    try:
        return (
            supa.table(_TABLE)
            .select("id, name, phone, pipeline_status, texted_in_at, created_at")
            .in_("phone", candidates)
            .order("created_at", desc=True)
            .execute()
            .data
            or []
        )
    except Exception:
        _LOG.warning("2on1-inbound: lead lookup failed", exc_info=True)
        return []


def _first_name(name: Optional[str]) -> str:
    return ((name or "").strip().split(" ") or [""])[0].strip()


def _unambiguous_first_name(leads: list[Mapping[str, Any]]) -> Optional[str]:
    """First name to greet with, only if every matching row agrees.

    If a number maps to multiple rows with different names (e.g. "Rohan" and
    "Josh Giddy" on the same line) we can't know who's actually texting, so we
    return ``None`` and the auto-reply stays generic rather than guessing wrong.
    """
    firsts: dict[str, str] = {}
    for lead in leads:
        first = _first_name(lead.get("name"))
        if first:
            firsts.setdefault(first.lower(), first)
    if len(firsts) == 1:
        return next(iter(firsts.values()))
    return None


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
    leads = find_leads_by_phone(phone)

    if not leads:
        _LOG.info(
            "2on1-inbound: no matching lead phone=%s opt_in=%s", phone, opt_in
        )
        return InboundResult(
            matched=False,
            lead_id=None,
            lead_ids=(),
            name=None,
            phone=phone,
            is_opt_in=opt_in,
            first_contact=False,
            status=None,
        )

    if len(leads) > 1:
        _LOG.warning(
            "2on1-inbound: %d leads share phone=%s names=%s — greeting generically",
            len(leads),
            phone,
            [lead.get("name") for lead in leads],
        )

    now = _now()
    supa = get_coaching_supabase()
    first_contact = any(not lead.get("texted_in_at") for lead in leads)
    # Stamp every row this number maps to so the admin inbox/pipeline stays
    # consistent regardless of which duplicate the human "is".
    for lead in leads:
        patch: dict[str, Any] = {
            "last_inbound_at": now,
            "last_inbound_text": (content or "")[:1000],
        }
        if not lead.get("texted_in_at"):
            patch["texted_in_at"] = now
        # Only advance into texted_in from an empty stage — never downgrade
        # someone already at sent_link/ready/paid on a later message.
        if not (lead.get("pipeline_status") or "").strip():
            patch["pipeline_status"] = STATUS_TEXTED_IN
        try:
            supa.table(_TABLE).update(patch).eq("id", lead["id"]).execute()
        except Exception:
            _LOG.warning(
                "2on1-inbound: status update failed lead=%s",
                lead.get("id"),
                exc_info=True,
            )

    primary = leads[0]  # most recent signup
    status = (primary.get("pipeline_status") or "").strip() or STATUS_TEXTED_IN
    return InboundResult(
        matched=True,
        lead_id=str(primary["id"]),
        lead_ids=tuple(str(lead["id"]) for lead in leads),
        name=_unambiguous_first_name(leads),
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
