"""Inbound replies: capture, attribute, and forward to the support inbox.

Somebody replying to a marketing text is the highest-intent event this system
produces, and until now those replies landed in ``sms_inbound_messages`` where
nobody reads them. Every inbound message is now:

  1. logged with the contact and campaign it belongs to (matched by phone or
     address, so a reply shows up against the person's history);
  2. forwarded to the support inbox as a real email, with the reply-to set to
     the sender so hitting Reply in the inbox answers the person directly;
  3. left in an ``open``/``closed`` state so the dashboard can work it like a
     queue.

Keyword traffic (STOP/START/HELP) is logged too but not forwarded by default —
those are handled automatically by the Telnyx webhook, and forwarding them
would bury the real replies under opt-out noise.
"""

from __future__ import annotations

import logging
from typing import Any, Dict, List, Optional

from app.services import email_send, marketing_contacts, marketing_db as mdb
from app.services.supabase_db import get_supabase

_LOG = logging.getLogger(__name__)

_MAX_FORWARD_ATTEMPTS = 3


def record_inbound(
    *,
    channel: str,
    from_address: str,
    body: Optional[str],
    to_address: Optional[str] = None,
    subject: Optional[str] = None,
    keyword: Optional[str] = None,
    provider: Optional[str] = None,
    provider_message_id: Optional[str] = None,
    meta: Optional[Dict[str, Any]] = None,
) -> Optional[Dict[str, Any]]:
    """Log one inbound message and queue it for forwarding.

    Returns the stored row, or None when the tables are not deployed — an
    inbound webhook must keep returning 200 whatever the state of this feature,
    or the provider starts retrying and eventually disables the endpoint.
    """
    if not mdb.tables_ready():
        return None

    sender = (
        mdb.clean_phone(from_address) if channel == "sms" else mdb.clean_email(from_address)
    ) or str(from_address or "").strip()

    contact = marketing_contacts.find_contact(
        email=from_address if channel == "email" else None,
        phone=from_address if channel == "sms" else None,
    )
    campaign_id, send_id = _attribute(contact, channel)

    # Keyword traffic is handled by the provider webhook; forwarding STOP
    # confirmations would bury the replies that need a human.
    forward_status = "skipped" if keyword else "pending"

    row = {
        "channel": channel,
        "from_address": sender,
        "to_address": mdb.truncate(to_address, 200),
        "subject": mdb.truncate(subject, 300),
        "body": mdb.truncate(body, 4000),
        "keyword": keyword,
        "contact_id": str(contact["id"]) if contact else None,
        "campaign_id": campaign_id,
        "send_id": send_id,
        "provider": provider,
        "provider_message_id": mdb.truncate(provider_message_id, 200),
        "forward_status": forward_status,
        "handled_status": "closed" if keyword else "open",
    }
    if meta:
        row["meta"] = meta

    try:
        created = get_supabase().table(mdb.T_INBOUND).insert(row).execute().data or []
    except Exception:
        _LOG.warning("marketing: could not log inbound from %s", sender, exc_info=True)
        return None
    return created[0] if created else None


def _attribute(contact: Optional[Dict[str, Any]], channel: str) -> tuple:
    """Best guess at which campaign a reply is answering: their last send."""
    if not contact:
        return None, None
    try:
        row = (
            get_supabase()
            .table(mdb.T_SENDS)
            .select("id, campaign_id")
            .eq("contact_id", str(contact["id"]))
            .eq("channel", channel)
            .order("created_at", desc=True)
            .limit(1)
            .execute()
            .data
            or []
        )
    except Exception:
        return None, None
    if not row:
        return None, None
    return row[0].get("campaign_id"), row[0].get("id")


def forward_pending(*, limit: int = 50) -> Dict[str, Any]:
    """Email every un-forwarded inbound message to the support inbox."""
    settings = mdb.get_settings()
    if not settings.get("inbound_forward_enabled"):
        return {"forwarded": 0, "reason": "forwarding disabled"}

    destination = str(settings.get("inbound_forward_email") or "").strip()
    if not destination or not email_send.email_configured():
        return {"forwarded": 0, "reason": "no destination or email not configured"}

    rows = (
        get_supabase()
        .table(mdb.T_INBOUND)
        .select("*")
        .eq("forward_status", "pending")
        .order("received_at")
        .limit(limit)
        .execute()
        .data
        or []
    )

    forwarded = failed = 0
    supa = get_supabase()
    for row in rows:
        if int(row.get("forward_attempts") or 0) >= _MAX_FORWARD_ATTEMPTS:
            supa.table(mdb.T_INBOUND).update(
                {"forward_status": "failed", "forward_error": "attempt limit reached"}
            ).eq("id", row["id"]).execute()
            continue
        try:
            email_send.send_email(
                to=destination,
                subject=_forward_subject(row),
                html=_forward_html(row),
                text=_forward_text(row),
                # Replying in the support inbox answers the person directly,
                # but only for email replies — an SMS sender has no address to
                # reply to, and setting a fake one would bounce.
                reply_to=row["from_address"] if row.get("channel") == "email" else None,
            )
            supa.table(mdb.T_INBOUND).update(
                {
                    "forward_status": "forwarded",
                    "forwarded_to": destination,
                    "forwarded_at": mdb.utc_now_iso(),
                    "forward_attempts": int(row.get("forward_attempts") or 0) + 1,
                    "forward_error": None,
                }
            ).eq("id", row["id"]).execute()
            forwarded += 1
        except Exception as exc:
            _LOG.warning("marketing: inbound forward failed for %s: %s", row.get("id"), exc)
            supa.table(mdb.T_INBOUND).update(
                {
                    "forward_attempts": int(row.get("forward_attempts") or 0) + 1,
                    "forward_error": mdb.truncate(str(exc), 500),
                }
            ).eq("id", row["id"]).execute()
            failed += 1

    return {"forwarded": forwarded, "failed": failed, "destination": destination}


def _forward_subject(row: Dict[str, Any]) -> str:
    channel = "Text" if row.get("channel") == "sms" else "Email"
    return f"[FitFo {channel} reply] {row.get('from_address')}"


def _forward_html(row: Dict[str, Any]) -> str:
    import html as html_lib

    body = html_lib.escape(str(row.get("body") or "(no text)"))
    meta_rows = "".join(
        f'<tr><td style="padding:4px 12px 4px 0;color:#71717a;font-size:13px">{label}</td>'
        f'<td style="padding:4px 0;font-size:13px;color:#18181b">{html_lib.escape(str(value))}</td></tr>'
        for label, value in (
            ("From", row.get("from_address")),
            ("To", row.get("to_address") or "—"),
            ("Channel", row.get("channel")),
            ("Received", row.get("received_at")),
            ("Campaign", row.get("campaign_id") or "unattributed"),
        )
        if value is not None
    )
    return (
        '<div style="font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Helvetica,Arial,'
        'sans-serif;max-width:640px">'
        '<p style="margin:0 0 16px;font-size:13px;font-weight:700;letter-spacing:.08em;'
        'text-transform:uppercase;color:#ff5a14">FitFo inbound reply</p>'
        f'<table style="margin:0 0 20px">{meta_rows}</table>'
        '<div style="padding:16px 18px;background:#f4f4f5;border-radius:12px;font-size:15px;'
        f'line-height:1.6;white-space:pre-wrap;color:#18181b">{body}</div>'
        "</div>"
    )


def _forward_text(row: Dict[str, Any]) -> str:
    return (
        f"FitFo inbound {row.get('channel')} reply\n"
        f"From: {row.get('from_address')}\n"
        f"To: {row.get('to_address') or '-'}\n"
        f"Received: {row.get('received_at')}\n\n"
        f"{row.get('body') or '(no text)'}"
    )


def list_inbound(
    *,
    channel: Optional[str] = None,
    handled_status: Optional[str] = None,
    search: Optional[str] = None,
    limit: int = 50,
    offset: int = 0,
) -> Dict[str, Any]:
    query = get_supabase().table(mdb.T_INBOUND).select("*", count="exact")
    if channel:
        query = query.eq("channel", channel)
    if handled_status:
        query = query.eq("handled_status", handled_status)
    if search:
        query = query.ilike("from_address", f"%{search.strip()}%")
    result = (
        query.order("received_at", desc=True).range(offset, offset + limit - 1).execute()
    )
    rows = result.data or []
    contacts = marketing_contacts.contacts_by_ids(
        [str(r["contact_id"]) for r in rows if r.get("contact_id")]
    )
    for row in rows:
        row["contact"] = contacts.get(str(row.get("contact_id") or ""))
    return {"total": result.count or 0, "rows": rows}


def set_handled(inbound_id: str, *, status: str, actor: Optional[str] = None) -> Dict[str, Any]:
    if status not in ("open", "closed"):
        raise ValueError("status must be 'open' or 'closed'.")
    rows = (
        get_supabase()
        .table(mdb.T_INBOUND)
        .update(
            {
                "handled_status": status,
                "handled_by": actor,
                "handled_at": mdb.utc_now_iso(),
            }
        )
        .eq("id", inbound_id)
        .execute()
        .data
        or []
    )
    return rows[0] if rows else {}


def retry_forward(inbound_id: str) -> Dict[str, Any]:
    get_supabase().table(mdb.T_INBOUND).update(
        {"forward_status": "pending", "forward_attempts": 0, "forward_error": None}
    ).eq("id", inbound_id).execute()
    return forward_pending(limit=5)


def inbound_summary() -> Dict[str, Any]:
    rows = mdb.safe_page_rows(
        mdb.T_INBOUND, "channel, keyword, forward_status, handled_status", max_rows=5000
    )
    summary = {
        "total": len(rows),
        "open": sum(1 for r in rows if r.get("handled_status") == "open"),
        "pending_forward": sum(1 for r in rows if r.get("forward_status") == "pending"),
        "failed_forward": sum(1 for r in rows if r.get("forward_status") == "failed"),
        "by_channel": {},
        "by_keyword": {},
    }
    for row in rows:
        channel = str(row.get("channel") or "unknown")
        summary["by_channel"][channel] = summary["by_channel"].get(channel, 0) + 1
        keyword = str(row.get("keyword") or "reply")
        summary["by_keyword"][keyword] = summary["by_keyword"].get(keyword, 0) + 1
    return summary
