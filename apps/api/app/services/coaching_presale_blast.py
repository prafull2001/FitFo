"""Launch-day SMS + email blasts for per-coach presale waitlists.

Texts everyone in ``coaching_presale_leads`` for a coach (pooled across their
equal-community partners, same as the admin presale panel). Sends via Twilio and
stamps ``notified_at`` so re-runs can skip people already texted. Email blasts
use Resend and stamp ``email_notified_at`` separately.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass
from typing import Any, List, Mapping, Optional

from app.services import twilio_sms
from app.services.coaching_db import get_coaching_supabase
from app.services.coaching_public import fetch_community_presale_leads

_LOG = logging.getLogger(__name__)

_TABLE = "coaching_presale_leads"


@dataclass(frozen=True)
class PresaleBlastAudience:
    total: int
    pending: int
    notified: int


@dataclass(frozen=True)
class PresaleBlastResult:
    candidates: int
    sent: int
    failed: int
    dry_run: bool
    queued: bool


def audience_to_dict(a: PresaleBlastAudience) -> Mapping[str, Any]:
    return {"total": a.total, "pending": a.pending, "notified": a.notified}


def result_to_dict(r: PresaleBlastResult) -> Mapping[str, Any]:
    return {
        "candidates": r.candidates,
        "sent": r.sent,
        "failed": r.failed,
        "dry_run": r.dry_run,
        "queued": r.queued,
    }


def get_audience(coach_id: str) -> PresaleBlastAudience:
    rows = fetch_community_presale_leads(coach_id)
    total = len(rows)
    notified = sum(1 for r in rows if r.get("notified_at"))
    return PresaleBlastAudience(total=total, pending=total - notified, notified=notified)


def _fetch_leads(
    coach_id: str, *, only_pending: bool, limit: Optional[int]
) -> List[Mapping[str, Any]]:
    rows = fetch_community_presale_leads(coach_id)
    if only_pending:
        rows = [r for r in rows if not r.get("notified_at")]
    if limit is not None:
        rows = rows[:limit]
    return rows


def count_candidates(
    coach_id: str, *, only_pending: bool, limit: Optional[int]
) -> int:
    return len(_fetch_leads(coach_id, only_pending=only_pending, limit=limit))


def _personalize(message: str, name: Optional[str]) -> str:
    if "{name}" not in message:
        return message
    first = ((name or "").strip().split(" ") or [""])[0].lower()
    return message.replace("{name}", first or "there")


def run_blast(
    coach_id: str,
    *,
    message: str,
    only_pending: bool,
    limit: Optional[int],
) -> int:
    """Text every targeted lead and stamp ``notified_at``. Best-effort."""
    leads = _fetch_leads(coach_id, only_pending=only_pending, limit=limit)
    if not leads:
        _LOG.info("presale-blast: no leads coach=%s", coach_id)
        return 0

    supa = get_coaching_supabase()
    sent = 0
    failed = 0
    for lead in leads:
        phone = (lead.get("phone") or "").strip()
        if len(phone) < 7:
            continue
        try:
            twilio_sms.send_sms(to=phone, body=_personalize(message, lead.get("name")))
        except Exception:
            failed += 1
            _LOG.warning(
                "presale-blast: send failed coach=%s lead=%s", coach_id, lead.get("id")
            )
            continue
        sent += 1
        try:
            supa.table(_TABLE).update({"notified_at": "now()"}).eq(
                "id", lead["id"]
            ).execute()
        except Exception:
            _LOG.warning(
                "presale-blast: mark-notified failed coach=%s lead=%s",
                coach_id,
                lead.get("id"),
            )

    _LOG.info(
        "presale-blast: coach=%s candidates=%s sent=%s failed=%s",
        coach_id,
        len(leads),
        sent,
        failed,
    )
    return sent


def _fetch_email_leads(
    coach_id: str, *, only_pending: bool, limit: Optional[int]
) -> List[Mapping[str, Any]]:
    rows = fetch_community_presale_leads(coach_id)
    rows = [r for r in rows if "@" in str(r.get("email") or "")]
    if only_pending:
        rows = [r for r in rows if not r.get("email_notified_at")]
    if limit is not None:
        rows = rows[:limit]
    return rows


def count_email_candidates(
    coach_id: str, *, only_pending: bool, limit: Optional[int]
) -> int:
    return len(_fetch_email_leads(coach_id, only_pending=only_pending, limit=limit))


def run_email_blast(
    coach_id: str,
    *,
    message: str,
    coach_label: str,
    only_pending: bool,
    limit: Optional[int],
) -> tuple[int, int]:
    """Email every targeted lead via Resend and stamp ``email_notified_at``.

    Returns (sent, failed). Never raises.
    """
    from app.services import coaching_emails

    leads = _fetch_email_leads(coach_id, only_pending=only_pending, limit=limit)
    if not leads:
        _LOG.info("presale email-blast: no leads coach=%s", coach_id)
        return 0, 0

    supa = get_coaching_supabase()
    sent = 0
    failed = 0
    for lead in leads:
        addr = str(lead.get("email") or "").strip().lower()
        if "@" not in addr:
            continue
        body = _personalize(message, lead.get("name"))
        if not coaching_emails.send_coach_presale_launch_blast(
            buyer_email=addr,
            body_text=body,
            coach_label=coach_label,
            name=lead.get("name"),
        ):
            failed += 1
            continue
        sent += 1
        try:
            supa.table(_TABLE).update({"email_notified_at": "now()"}).eq(
                "id", lead["id"]
            ).execute()
        except Exception:
            _LOG.warning(
                "presale email-blast: mark-notified failed coach=%s lead=%s",
                coach_id,
                lead.get("id"),
            )

    _LOG.info(
        "presale email-blast: coach=%s candidates=%s sent=%s failed=%s",
        coach_id,
        len(leads),
        sent,
        failed,
    )
    return sent, failed
