"""Launch-day SMS blast for the 2:1 coaching presale list.

Texts everyone who signed up at fitfo.app/coaching/jacob-and-nuno (the
``coaching_2on1_presale_leads`` table) that the program is live. Sends via
Twilio (see ``twilio_sms``) and stamps ``notified_at`` per lead so re-runs can
skip people already texted.

Like the push broadcasts, a real send fans out in a FastAPI BackgroundTask so
the HTTP request returns immediately instead of blocking on Twilio.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass
from typing import Any, List, Mapping, Optional

from app.services import twilio_sms
from app.services.coaching_db import fetch_all_rows, get_coaching_supabase

_LOG = logging.getLogger(__name__)

_TABLE = "coaching_2on1_presale_leads"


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


def get_audience() -> PresaleBlastAudience:
    """Total signups, how many are still un-texted, and how many were notified."""
    supa = get_coaching_supabase()
    rows = fetch_all_rows(lambda: supa.table(_TABLE).select("id, notified_at"))
    total = len(rows)
    notified = sum(1 for r in rows if r.get("notified_at"))
    return PresaleBlastAudience(total=total, pending=total - notified, notified=notified)


def get_audience_for_source(source: str) -> PresaleBlastAudience:
    """Audience scoped to one offer slug (e.g. jacob-and-nuno)."""
    rows = _fetch_leads(only_pending=False, limit=None, source=source)
    total = len(rows)
    notified = sum(1 for r in rows if r.get("notified_at"))
    return PresaleBlastAudience(total=total, pending=total - notified, notified=notified)


def list_leads_for_source(source: str, *, limit: Optional[int] = None) -> List[Mapping[str, Any]]:
    """Presale signups for one offer, newest first."""
    return _run_leads_for_source(source, limit=limit)


def _run_leads_for_source(source: str, *, limit: Optional[int] = None) -> List[Mapping[str, Any]]:
    supa = get_coaching_supabase()

    def _run(columns: str) -> List[Mapping[str, Any]]:
        def _query():
            q = (
                supa.table(_TABLE)
                .select(columns)
                .eq("source", source)
                .order("created_at", desc=True)
            )
            if limit:
                q = q.limit(limit)
            return q

        if limit:
            return _query().execute().data or []
        return fetch_all_rows(_query)

    try:
        return _run(
            "id, name, phone, email, source, notified_at, email_notified_at, "
            "email_confirmation_sent_at, card_saved_at, created_at, "
            "pipeline_status, texted_in_at, last_inbound_at, last_inbound_text, "
            "last_inbound_intent, launch_opened_at, ios_clicked_at, android_clicked_at, "
            "launch_paid_at, launch_subscription_id, community_access_code, "
            "code_redeemed_at, redeemed_profile_id, "
            "payment_provider, commas_checkout_session_id, commas_subscription_id"
        )
    except Exception:
        _LOG.warning("2on1 list_leads_for_source: provider columns missing (198 pending?)")
    try:
        return _run(
            "id, name, phone, email, source, notified_at, email_notified_at, "
            "email_confirmation_sent_at, card_saved_at, created_at, "
            "pipeline_status, texted_in_at, last_inbound_at, last_inbound_text, "
            "last_inbound_intent, launch_opened_at, ios_clicked_at, android_clicked_at, "
            "launch_paid_at, launch_subscription_id, community_access_code, "
            "code_redeemed_at, redeemed_profile_id"
        )
    except Exception:
        _LOG.warning("2on1 list_leads_for_source: launch columns missing (072 pending?)")
    try:
        return _run(
            "id, name, phone, email, source, notified_at, email_notified_at, "
            "email_confirmation_sent_at, card_saved_at, created_at, "
            "pipeline_status, texted_in_at, last_inbound_at, last_inbound_text, "
            "last_inbound_intent"
        )
    except Exception:
        return _run(
            "id, name, phone, email, source, notified_at, card_saved_at, created_at"
        )


def list_leads(*, limit: Optional[int] = None) -> List[Mapping[str, Any]]:
    """Every presale signup with the columns the admin table renders.

    Newest first so the most recent signups are at the top. ``notified_at`` lets
    the UI flag who has already been texted.
    """
    supa = get_coaching_supabase()

    def _run(columns: str) -> List[Mapping[str, Any]]:
        def _query():
            q = supa.table(_TABLE).select(columns).order("created_at", desc=True)
            if limit:
                q = q.limit(limit)
            return q

        if limit:
            return _query().execute().data or []
        return fetch_all_rows(_query)

    # Include the Sendblue inbound + launch-funnel columns when present; fall back
    # to narrower sets if the 071/072 migrations haven't run yet so the admin sheet
    # still loads.
    try:
        return _run(
            "id, name, phone, email, source, notified_at, email_notified_at, "
            "email_confirmation_sent_at, card_saved_at, created_at, audience_quiz, "
            "pipeline_status, texted_in_at, last_inbound_at, last_inbound_text, "
            "last_inbound_intent, launch_opened_at, ios_clicked_at, android_clicked_at, "
            "launch_paid_at, launch_subscription_id, community_access_code, "
            "code_redeemed_at, redeemed_profile_id, "
            "payment_provider, commas_checkout_session_id, commas_subscription_id"
        )
    except Exception:
        _LOG.warning("2on1 list_leads: provider columns missing (198 pending?)")

    try:
        return _run(
            "id, name, phone, email, source, notified_at, email_notified_at, "
            "email_confirmation_sent_at, card_saved_at, created_at, audience_quiz, "
            "pipeline_status, texted_in_at, last_inbound_at, last_inbound_text, "
            "last_inbound_intent, launch_opened_at, ios_clicked_at, android_clicked_at, "
            "launch_paid_at, launch_subscription_id, community_access_code, "
            "code_redeemed_at, redeemed_profile_id"
        )
    except Exception:
        _LOG.warning("2on1 list_leads: launch columns missing (072 pending?)")

    try:
        return _run(
            "id, name, phone, email, source, notified_at, email_notified_at, "
            "email_confirmation_sent_at, card_saved_at, created_at, "
            "pipeline_status, texted_in_at, last_inbound_at, last_inbound_text, "
            "last_inbound_intent"
        )
    except Exception:
        _LOG.warning("2on1 list_leads: inbound columns missing (migration pending?)")
        return _run(
            "id, name, phone, email, source, notified_at, card_saved_at, created_at"
        )


def _fetch_leads(
    *, only_pending: bool, limit: Optional[int], source: Optional[str] = None
) -> List[Mapping[str, Any]]:
    supa = get_coaching_supabase()

    def _query():
        query = supa.table(_TABLE).select("id, name, phone, notified_at")
        if only_pending:
            query = query.is_("notified_at", "null")
        if source:
            query = query.eq("source", source)
        query = query.order("created_at", desc=False)
        if limit:
            query = query.limit(limit)
        return query

    if limit:
        return _query().execute().data or []
    return fetch_all_rows(_query)


def count_candidates(
    *, only_pending: bool, limit: Optional[int], source: Optional[str] = None
) -> int:
    """Audience size for the given filters (used by the dry-run preview)."""
    return len(_fetch_leads(only_pending=only_pending, limit=limit, source=source))


def _personalize(message: str, name: Optional[str]) -> str:
    """Replace ``{name}`` with the lead's first name (falls back to 'there')."""
    if "{name}" not in message:
        return message
    first = ((name or "").strip().split(" ") or [""])[0].lower()
    return message.replace("{name}", first or "there")


def run_blast(
    *,
    message: str,
    only_pending: bool,
    limit: Optional[int],
    source: Optional[str] = None,
) -> int:
    """Text every targeted lead and stamp ``notified_at``. Best-effort.

    Sends sequentially and never raises so one bad number can't abort the run.
    Returns the count successfully sent.
    """
    leads = _fetch_leads(only_pending=only_pending, limit=limit, source=source)
    if not leads:
        _LOG.info("2on1-blast: no leads to text")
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
            _LOG.warning("2on1-blast: send failed lead=%s", lead.get("id"))
            continue
        sent += 1
        try:
            supa.table(_TABLE).update({"notified_at": "now()"}).eq(
                "id", lead["id"]
            ).execute()
        except Exception:
            _LOG.warning("2on1-blast: mark-notified failed lead=%s", lead.get("id"))

    _LOG.info(
        "2on1-blast: candidates=%s sent=%s failed=%s", len(leads), sent, failed
    )
    return sent


def _lead_has_card_on_file(row: Mapping[str, Any]) -> bool:
    return bool(row.get("card_saved_at") or row.get("launch_paid_at"))


def _fetch_email_leads(
    *,
    only_pending: bool,
    only_no_card: bool,
    limit: Optional[int],
    source: Optional[str] = None,
) -> List[Mapping[str, Any]]:
    """Leads with an email address — for Resend launch blasts."""
    supa = get_coaching_supabase()

    def _build_query(*, with_notified_col: bool, with_card_cols: bool):
        cols = ["id", "name", "email"]
        if with_notified_col:
            cols.append("email_notified_at")
        if with_card_cols:
            cols.extend(["card_saved_at", "launch_paid_at"])
        query = supa.table(_TABLE).select(", ".join(cols)).not_.is_("email", "null")
        if only_pending and with_notified_col:
            query = query.is_("email_notified_at", "null")
        if only_no_card and with_card_cols:
            query = query.is_("card_saved_at", "null").is_("launch_paid_at", "null")
        if source:
            query = query.eq("source", source)
        query = query.order("created_at", desc=False)
        if limit:
            query = query.limit(limit)
        return query

    def _load(*, with_notified_col: bool, with_card_cols: bool) -> List[Mapping[str, Any]]:
        if limit:
            return _build_query(
                with_notified_col=with_notified_col,
                with_card_cols=with_card_cols,
            ).execute().data or []
        return fetch_all_rows(
            lambda: _build_query(
                with_notified_col=with_notified_col,
                with_card_cols=with_card_cols,
            )
        )

    rows: List[Mapping[str, Any]] = []
    try:
        rows = _load(with_notified_col=True, with_card_cols=True)
    except Exception:
        _LOG.warning("2on1 email-blast: email/card columns missing — falling back")
        try:
            rows = _load(with_notified_col=True, with_card_cols=False)
        except Exception:
            rows = _load(with_notified_col=False, with_card_cols=False)

    filtered: List[Mapping[str, Any]] = []
    for row in rows:
        if "@" not in str(row.get("email") or ""):
            continue
        if only_no_card and _lead_has_card_on_file(row):
            continue
        filtered.append(row)
    return filtered


def count_email_candidates(
    *,
    only_pending: bool,
    only_no_card: bool = True,
    limit: Optional[int],
    source: Optional[str] = None,
) -> int:
    return len(
        _fetch_email_leads(
            only_pending=only_pending,
            only_no_card=only_no_card,
            limit=limit,
            source=source,
        )
    )


def run_email_blast(
    *,
    only_pending: bool,
    only_no_card: bool = True,
    limit: Optional[int],
    source: Optional[str] = None,
) -> tuple[int, int]:
    """Email every targeted lead via Resend and stamp ``email_notified_at``.

    Returns (sent, failed). Never raises.
    """
    from app.services import coaching_emails

    leads = _fetch_email_leads(
        only_pending=only_pending,
        only_no_card=only_no_card,
        limit=limit,
        source=source,
    )
    if not leads:
        _LOG.info("2on1 email-blast: no leads to email")
        return 0, 0

    supa = get_coaching_supabase()
    sent = 0
    failed = 0
    for lead in leads:
        addr = str(lead.get("email") or "").strip().lower()
        if "@" not in addr:
            continue
        if not coaching_emails.send_2on1_presale_launch_blast(
            buyer_email=addr, body_text="", name=lead.get("name")
        ):
            failed += 1
            continue
        sent += 1
        try:
            supa.table(_TABLE).update({"email_notified_at": "now()"}).eq(
                "id", lead["id"]
            ).execute()
        except Exception:
            _LOG.warning("2on1 email-blast: mark-notified failed lead=%s", lead.get("id"))

    _LOG.info(
        "2on1 email-blast: candidates=%s sent=%s failed=%s",
        len(leads),
        sent,
        failed,
    )
    return sent, failed
