"""Launch-day SMS + email blasts for per-coach presale waitlists.

Texts everyone in ``coaching_presale_leads`` for a coach (pooled across their
equal-community partners, same as the admin presale panel). Sends via Twilio and
stamps ``notified_at`` so re-runs can skip people already texted. Email blasts
use Resend and stamp ``email_notified_at`` separately.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass
from datetime import datetime, timezone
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
    coach_id: str,
    *,
    only_pending: bool,
    limit: Optional[int],
    source: Optional[str] = None,
    webinar_audience: Optional[str] = None,
    session_id: Optional[str] = None,
) -> List[Mapping[str, Any]]:
    if webinar_audience:
        from app.services import coaching_webinar_funnel

        rows = coaching_webinar_funnel.resolve_webinar_blast_leads(
            coach_id=coach_id,
            session_id=session_id,
            audience=webinar_audience,
        )
    else:
        rows = fetch_community_presale_leads(coach_id)
        if source:
            needle = source.strip().lower()
            rows = [r for r in rows if str(r.get("source") or "").strip().lower() == needle]
    if only_pending:
        rows = [r for r in rows if not r.get("notified_at")]
    if limit is not None:
        rows = rows[:limit]
    return rows


def count_candidates(
    coach_id: str,
    *,
    only_pending: bool,
    limit: Optional[int],
    source: Optional[str] = None,
    webinar_audience: Optional[str] = None,
    session_id: Optional[str] = None,
) -> int:
    return len(
        _fetch_leads(
            coach_id,
            only_pending=only_pending,
            limit=limit,
            source=source,
            webinar_audience=webinar_audience,
            session_id=session_id,
        )
    )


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
    source: Optional[str] = None,
    webinar_audience: Optional[str] = None,
    session_id: Optional[str] = None,
) -> int:
    """Text every targeted lead and stamp ``notified_at``. Best-effort."""
    leads = _fetch_leads(
        coach_id,
        only_pending=only_pending,
        limit=limit,
        source=source,
        webinar_audience=webinar_audience,
        session_id=session_id,
    )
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


def _lead_has_card(lead: Mapping[str, Any]) -> bool:
    # Customer id alone is not a reusable payment_method (deposit checkout).
    return bool(lead.get("card_saved_at"))


def _fetch_no_card_leads(
    coach_id: str, *, limit: Optional[int]
) -> List[Mapping[str, Any]]:
    rows = [
        r
        for r in fetch_community_presale_leads(coach_id)
        if not _lead_has_card(r)
    ]
    if limit is not None:
        rows = rows[:limit]
    return rows


def count_no_card_candidates(coach_id: str, *, limit: Optional[int] = None) -> int:
    return len(_fetch_no_card_leads(coach_id, limit=limit))


def no_card_channel_counts(
    coach_id: str, *, limit: Optional[int] = None
) -> Mapping[str, int]:
    leads = _fetch_no_card_leads(coach_id, limit=limit)
    with_phone = sum(1 for r in leads if len(str(r.get("phone") or "").strip()) >= 7)
    with_email = sum(1 for r in leads if "@" in str(r.get("email") or "").strip())
    return {
        "candidates": len(leads),
        "with_phone": with_phone,
        "with_email": with_email,
    }


def default_reserve_retry_sms(*, coach_label: str, reserve_url: str) -> str:
    label = (coach_label or "your coach").strip() or "your coach"
    url = (reserve_url or "").strip()
    return (
        f"{{name}} — Jesse here via FitFo. Your spot with {label} didn't fully save "
        f"(sorry). Lock it in now ($1 today): {url}\n\nreply STOP to opt out."
    )


def run_reserve_retry_blast(
    coach_id: str,
    *,
    coach_label: str,
    reserve_url: str,
    sms_message: Optional[str] = None,
    limit: Optional[int] = None,
) -> Mapping[str, Any]:
    """SMS + email leads who never got card-down. Best-effort; never raises."""
    from app.services import coaching_emails

    leads = _fetch_no_card_leads(coach_id, limit=limit)
    if not leads:
        _LOG.info("presale reserve-retry: no no-card leads coach=%s", coach_id)
        return {
            "candidates": 0,
            "sms_sent": 0,
            "sms_failed": 0,
            "email_sent": 0,
            "email_failed": 0,
        }

    message = (sms_message or "").strip() or default_reserve_retry_sms(
        coach_label=coach_label, reserve_url=reserve_url
    )
    supa = get_coaching_supabase()
    sms_sent = sms_failed = email_sent = email_failed = 0

    for lead in leads:
        phone = (lead.get("phone") or "").strip()
        if len(phone) >= 7:
            try:
                twilio_sms.send_sms(
                    to=phone, body=_personalize(message, lead.get("name"))
                )
                sms_sent += 1
                try:
                    # Use ISO timestamp — PostgREST rejects the SQL literal ``now()``
                    # inside a JSON body.
                    supa.table(_TABLE).update(
                        {"notified_at": datetime.now(timezone.utc).isoformat()}
                    ).eq("id", lead["id"]).execute()
                except Exception:
                    _LOG.warning(
                        "presale reserve-retry: mark sms notified failed lead=%s",
                        lead.get("id"),
                    )
            except Exception:
                sms_failed += 1
                _LOG.warning(
                    "presale reserve-retry: sms failed lead=%s", lead.get("id")
                )

        addr = str(lead.get("email") or "").strip().lower()
        if "@" in addr:
            if coaching_emails.send_coach_presale_reserve_retry(
                buyer_email=addr,
                coach_label=coach_label,
                reserve_url=reserve_url,
                name=lead.get("name"),
            ):
                email_sent += 1
                try:
                    supa.table(_TABLE).update(
                        {"email_notified_at": datetime.now(timezone.utc).isoformat()}
                    ).eq("id", lead["id"]).execute()
                except Exception:
                    _LOG.warning(
                        "presale reserve-retry: mark email notified failed lead=%s",
                        lead.get("id"),
                    )
            else:
                email_failed += 1

    _LOG.info(
        "presale reserve-retry: coach=%s candidates=%s sms=%s/%s email=%s/%s",
        coach_id,
        len(leads),
        sms_sent,
        sms_failed,
        email_sent,
        email_failed,
    )
    return {
        "candidates": len(leads),
        "sms_sent": sms_sent,
        "sms_failed": sms_failed,
        "email_sent": email_sent,
        "email_failed": email_failed,
    }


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
