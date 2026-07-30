"""Audience segmentation + throttled SMS blasts over the Telnyx channel.

Audiences (deduped by phone, always filtered through ``sms_opt_outs``):
  * paid     — profiles with an active/trialing RevenueCat subscription
               (cancelled-but-not-yet-expired counts as paid).
  * unpaid   — profiles WITHOUT an active subscription (signed up, never paid
               or churned).
  * leads    — coaching presale/waitlist phones that never became profiles
               (coaching_presale_leads + coaching_2on1_presale_leads).
  * everyone — union of all of the above.

Blasts are idempotent per ``batch_key``: recipients are upserted into
``sms_send_log`` as ``queued`` (conflicts ignored), and only still-queued rows
are sent — re-running a crashed batch never double-texts anyone.

Sends are throttled (TELNYX_SEND_RATE_PER_SEC, default 1/sec) because a fresh
10DLC brand gets low carrier caps; blasting faster just gets messages dropped.
Recipients are US-only by default (SMS_MARKETING_ALLOWED_PREFIXES) to match
the Telnyx profile's allowed-destinations config and avoid toll-fraud surprises.
"""

from __future__ import annotations

import logging
import os
import re
import time
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Set

from app.services import telnyx_sms
from app.services.supabase_db import get_supabase, normalize_phone_number

_LOG = logging.getLogger(__name__)

AUDIENCES = ("paid", "unpaid", "leads", "everyone")

_PAGE_SIZE = 1000
_IN_CHUNK = 100

# GSM-7 basic charset (+ extension chars, which cost 2 septets but stay GSM).
_GSM_CHARS = set(
    "@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?"
    "¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑܧ¿abcdefghijklmnopqrstuvwxyzäöñüà"
    "^{}\\[~]|€"
)

_STOP_WORDS = {"stop", "stopall", "unsubscribe", "cancel", "end", "quit", "revoke", "optout"}
_START_WORDS = {"start", "unstop", "resume", "subscribe"}
_HELP_WORDS = {"help", "info"}


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


# ---------------------------------------------------------------------------
# Inbound keyword handling
# ---------------------------------------------------------------------------

def classify_inbound_keyword(body: Optional[str]) -> Optional[str]:
    """'stop' | 'start' | 'help' | None for an inbound message body.

    Carrier convention: the keyword must be (roughly) the whole message, not
    merely contained in it — "please don't stop texting me" is not an opt-out.
    """
    text = re.sub(r"[^a-z]", "", (body or "").strip().lower()[:40])
    if text in _STOP_WORDS:
        return "stop"
    if text in _START_WORDS:
        return "start"
    if text in _HELP_WORDS:
        return "help"
    return None


def record_opt_out(phone: str, *, source: str = "sms_stop", last_message: Optional[str] = None) -> None:
    supa = get_supabase()
    supa.table("sms_opt_outs").upsert(
        {
            "phone": phone,
            "opted_out_at": _utc_now_iso(),
            "source": source,
            "last_message": (last_message or "")[:500] or None,
        },
        on_conflict="phone",
    ).execute()


def clear_opt_out(phone: str) -> None:
    supa = get_supabase()
    supa.table("sms_opt_outs").delete().eq("phone", phone).execute()


def _all_opted_out_phones() -> Set[str]:
    supa = get_supabase()
    phones: Set[str] = set()
    offset = 0
    while True:
        result = (
            supa.table("sms_opt_outs")
            .select("phone")
            .range(offset, offset + _PAGE_SIZE - 1)
            .execute()
        )
        rows = result.data or []
        for row in rows:
            p = str(row.get("phone") or "").strip()
            if p:
                phones.add(p)
        if len(rows) < _PAGE_SIZE:
            return phones
        offset += _PAGE_SIZE


# ---------------------------------------------------------------------------
# Audience resolution
# ---------------------------------------------------------------------------

def _clean_phone(raw: Any) -> Optional[str]:
    value = str(raw or "").strip()
    if not value:
        return None
    try:
        return normalize_phone_number(value)
    except ValueError:
        return None


def _allowed_prefixes() -> List[str]:
    raw = (os.environ.get("SMS_MARKETING_ALLOWED_PREFIXES") or "+1").strip()
    return [p.strip() for p in raw.split(",") if p.strip()]


def _page_rows(table: str, fields: str) -> List[Dict[str, Any]]:
    supa = get_supabase()
    out: List[Dict[str, Any]] = []
    offset = 0
    while True:
        result = (
            supa.table(table)
            .select(fields)
            .range(offset, offset + _PAGE_SIZE - 1)
            .execute()
        )
        rows = result.data or []
        out.extend(rows)
        if len(rows) < _PAGE_SIZE:
            return out
        offset += _PAGE_SIZE


def _parse_utc(value: Any) -> Optional[datetime]:
    raw = str(value or "").strip()
    if not raw:
        return None
    if raw.endswith("Z"):
        raw = f"{raw[:-1]}+00:00"
    try:
        parsed = datetime.fromisoformat(raw)
    except ValueError:
        return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed


def _paid_user_ids() -> Set[str]:
    """profiles.id set with an active/trialing (or unexpired-cancelled) sub."""
    now = datetime.now(timezone.utc)
    paid: Set[str] = set()
    for row in _page_rows(
        "revenuecat_users", "supabase_user_id, subscription_status, expires_at"
    ):
        uid = str(row.get("supabase_user_id") or "").strip()
        if not uid:
            continue
        status = str(row.get("subscription_status") or "").strip().lower()
        if status in ("active", "trialing"):
            paid.add(uid)
        elif status == "cancelled":
            expires_at = _parse_utc(row.get("expires_at"))
            if expires_at is not None and expires_at > now:
                paid.add(uid)
    return paid


def _all_profiles() -> List[Dict[str, Any]]:
    return _page_rows("profiles", "id, phone, sms_opt_in_at")


def _lead_phones() -> List[str]:
    """Presale/waitlist phones. Tables are optional — tolerate whatever exists."""
    phones: List[str] = []
    for table in ("coaching_presale_leads", "coaching_2on1_presale_leads"):
        try:
            for row in _page_rows(table, "phone"):
                value = str(row.get("phone") or "").strip()
                if value:
                    phones.append(value)
        except Exception:
            _LOG.info("sms_marketing: lead table %s unavailable, skipping", table)
    return phones


def resolve_audience(audience: str) -> List[Dict[str, Optional[str]]]:
    """[{phone, user_id}] for an audience — deduped, E.164, opt-outs and
    non-allowed country prefixes removed."""
    if audience not in AUDIENCES:
        raise ValueError(f"Unknown audience {audience!r}. Use one of {AUDIENCES}.")

    recipients: Dict[str, Optional[str]] = {}

    if audience in ("paid", "unpaid", "everyone"):
        paid_ids = _paid_user_ids() if audience != "everyone" else set()
        for row in _all_profiles():
            uid = str(row.get("id") or "").strip()
            phone = _clean_phone(row.get("phone"))
            if not uid or not phone:
                continue
            if not row.get("sms_opt_in_at"):
                continue
            if audience == "paid" and uid not in paid_ids:
                continue
            if audience == "unpaid" and uid in paid_ids:
                continue
            recipients.setdefault(phone, uid)

    if audience in ("leads", "everyone"):
        profile_phones: Set[str] = set(recipients)
        if audience == "leads":
            # Leads = people who are NOT already users.
            profile_phones = {
                p
                for p in (_clean_phone(r.get("phone")) for r in _all_profiles())
                if p
            }
        for raw in _lead_phones():
            phone = _clean_phone(raw)
            if phone and phone not in profile_phones:
                recipients.setdefault(phone, None)

    opted_out = _all_opted_out_phones()
    prefixes = _allowed_prefixes()
    return [
        {"phone": phone, "user_id": uid}
        for phone, uid in sorted(recipients.items())
        if phone not in opted_out and any(phone.startswith(p) for p in prefixes)
    ]


def audience_counts() -> Dict[str, int]:
    return {name: len(resolve_audience(name)) for name in AUDIENCES}


# ---------------------------------------------------------------------------
# Message math
# ---------------------------------------------------------------------------

def estimate_segments(body: str) -> int:
    """SMS segment count (GSM-7: 160/153 per part; any unicode: 70/67)."""
    text = body or ""
    if not text:
        return 0
    if all(ch in _GSM_CHARS for ch in text):
        return 1 if len(text) <= 160 else -(-len(text) // 153)
    return 1 if len(text) <= 70 else -(-len(text) // 67)


# ---------------------------------------------------------------------------
# Blast runner
# ---------------------------------------------------------------------------

def _send_delay_seconds() -> float:
    try:
        rate = float((os.environ.get("TELNYX_SEND_RATE_PER_SEC") or "1").strip())
    except ValueError:
        rate = 1.0
    return 1.0 / rate if rate > 0 else 1.0


def run_sms_blast(
    *,
    batch_key: str,
    audience: str,
    body: str,
    limit: Optional[int] = None,
    dry_run: bool = False,
) -> Dict[str, Any]:
    """Resolve the audience and send ``body`` to each phone, logging every send.

    Returns a summary dict. ``dry_run=True`` resolves + estimates only.
    """
    recipients = resolve_audience(audience)
    if limit is not None:
        recipients = recipients[: max(limit, 0)]

    segments = estimate_segments(body)
    summary: Dict[str, Any] = {
        "batch_key": batch_key,
        "audience": audience,
        "recipients": len(recipients),
        "segments_per_message": segments,
        # ~$0.004 Telnyx + ~$0.003-0.0045 carrier passthrough, per segment.
        "estimated_cost_usd": round(len(recipients) * segments * 0.008, 2),
        "dry_run": dry_run,
        "sent": 0,
        "failed": 0,
        "skipped": 0,
    }
    if dry_run:
        return summary

    if not recipients:
        return summary

    supa = get_supabase()
    supa.table("sms_send_log").upsert(
        [
            {
                "batch_key": batch_key,
                "phone": r["phone"],
                "user_id": r["user_id"],
                "body": body,
                "status": "queued",
            }
            for r in recipients
        ],
        on_conflict="batch_key,phone",
        ignore_duplicates=True,
    ).execute()

    queued: List[Dict[str, Any]] = []
    offset = 0
    while True:
        result = (
            supa.table("sms_send_log")
            .select("id, phone")
            .eq("batch_key", batch_key)
            .eq("status", "queued")
            .range(offset, offset + _PAGE_SIZE - 1)
            .execute()
        )
        rows = result.data or []
        queued.extend(rows)
        if len(rows) < _PAGE_SIZE:
            break
        offset += _PAGE_SIZE

    summary["skipped"] = len(recipients) - len(queued)
    delay = _send_delay_seconds()

    for row in queued:
        row_id = row["id"]
        phone = row["phone"]
        try:
            message = telnyx_sms.send_sms(to=phone, body=body)
            supa.table("sms_send_log").update(
                {
                    "status": "sent",
                    "telnyx_message_id": str(message.get("id") or "") or None,
                    "updated_at": _utc_now_iso(),
                }
            ).eq("id", row_id).execute()
            summary["sent"] += 1
        except Exception as exc:
            _LOG.warning("sms blast send failed batch=%s to=%s: %s", batch_key, phone, exc)
            try:
                supa.table("sms_send_log").update(
                    {
                        "status": "failed",
                        "error": str(exc)[:500],
                        "updated_at": _utc_now_iso(),
                    }
                ).eq("id", row_id).execute()
            except Exception:
                _LOG.exception("sms blast: failed to record failure for %s", phone)
            summary["failed"] += 1
        time.sleep(delay)

    _LOG.info(
        "sms blast done batch=%s audience=%s sent=%s failed=%s skipped=%s",
        batch_key,
        audience,
        summary["sent"],
        summary["failed"],
        summary["skipped"],
    )
    return summary


def run_sms_blast_bg(**kwargs: Any) -> None:
    """BackgroundTasks wrapper — never raises."""
    try:
        run_sms_blast(**kwargs)
    except Exception:
        _LOG.exception("sms blast crashed batch=%s", kwargs.get("batch_key"))


def batch_status(batch_key: str) -> Dict[str, Any]:
    """Summary of a blast batch from sms_send_log."""
    supa = get_supabase()
    counts: Dict[str, int] = {}
    offset = 0
    while True:
        result = (
            supa.table("sms_send_log")
            .select("status")
            .eq("batch_key", batch_key)
            .range(offset, offset + _PAGE_SIZE - 1)
            .execute()
        )
        rows = result.data or []
        for row in rows:
            status = str(row.get("status") or "unknown")
            counts[status] = counts.get(status, 0) + 1
        if len(rows) < _PAGE_SIZE:
            break
        offset += _PAGE_SIZE
    return {"batch_key": batch_key, "total": sum(counts.values()), "by_status": counts}


def update_delivery_status(
    *,
    telnyx_message_id: str,
    status: str,
    error: Optional[str] = None,
) -> None:
    """Apply a message.finalized delivery receipt to the send log."""
    if not telnyx_message_id:
        return
    supa = get_supabase()
    patch: Dict[str, Any] = {"status": status, "updated_at": _utc_now_iso()}
    if error:
        patch["error"] = error[:500]
    supa.table("sms_send_log").update(patch).eq(
        "telnyx_message_id", telnyx_message_id
    ).execute()


# ---------------------------------------------------------------------------
# Admin dashboard listings
# ---------------------------------------------------------------------------

# Batches are aggregated by scanning sms_send_log newest-first; cap the scan so
# a huge history can't turn the batches endpoint into a full-table walk.
_BATCH_SCAN_MAX_ROWS = 10_000


def recent_batches(limit: int = 15) -> List[Dict[str, Any]]:
    """Newest blasts first: per-batch status rollup + body preview."""
    supa = get_supabase()
    batches: Dict[str, Dict[str, Any]] = {}
    order: List[str] = []
    offset = 0
    while offset < _BATCH_SCAN_MAX_ROWS:
        result = (
            supa.table("sms_send_log")
            .select("batch_key, status, body, created_at, updated_at")
            .order("created_at", desc=True)
            .range(offset, offset + _PAGE_SIZE - 1)
            .execute()
        )
        rows = result.data or []
        for row in rows:
            key = str(row.get("batch_key") or "")
            if not key:
                continue
            entry = batches.get(key)
            if entry is None:
                if len(order) >= limit:
                    # Past the newest `limit` batches — keep scanning only to
                    # finish counting rows of batches already tracked.
                    continue
                entry = {
                    "batch_key": key,
                    "body": str(row.get("body") or ""),
                    "first_created_at": row.get("created_at"),
                    "last_updated_at": row.get("updated_at"),
                    "total": 0,
                    "by_status": {},
                }
                batches[key] = entry
                order.append(key)
            entry["total"] += 1
            status = str(row.get("status") or "unknown")
            entry["by_status"][status] = entry["by_status"].get(status, 0) + 1
            created = row.get("created_at")
            if created and (entry["first_created_at"] or "") > created:
                entry["first_created_at"] = created
            updated = row.get("updated_at")
            if updated and (entry["last_updated_at"] or "") < updated:
                entry["last_updated_at"] = updated
        if len(rows) < _PAGE_SIZE:
            break
        offset += _PAGE_SIZE
    return [batches[key] for key in order]


def list_send_log(
    *,
    batch_key: str,
    status: Optional[str] = None,
    limit: int = 50,
    offset: int = 0,
) -> Dict[str, Any]:
    """Rows for one batch (detail/failures view), newest first."""
    supa = get_supabase()
    query = (
        supa.table("sms_send_log")
        .select(
            "phone, user_id, status, telnyx_message_id, error, created_at, updated_at",
            count="exact",
        )
        .eq("batch_key", batch_key)
    )
    if status:
        query = query.eq("status", status)
    result = (
        query.order("updated_at", desc=True).range(offset, offset + limit - 1).execute()
    )
    return {"total": result.count or 0, "rows": result.data or []}


def list_opt_outs(
    *, search: Optional[str] = None, limit: int = 50, offset: int = 0
) -> Dict[str, Any]:
    supa = get_supabase()
    query = supa.table("sms_opt_outs").select(
        "phone, opted_out_at, source, last_message", count="exact"
    )
    if search:
        query = query.ilike("phone", f"%{search.strip()}%")
    result = (
        query.order("opted_out_at", desc=True)
        .range(offset, offset + limit - 1)
        .execute()
    )
    return {"total": result.count or 0, "rows": result.data or []}


def list_inbound(*, limit: int = 50, offset: int = 0) -> Dict[str, Any]:
    supa = get_supabase()
    result = (
        supa.table("sms_inbound_messages")
        .select("phone, to_number, body, keyword, received_at", count="exact")
        .order("received_at", desc=True)
        .range(offset, offset + limit - 1)
        .execute()
    )
    return {"total": result.count or 0, "rows": result.data or []}


def tables_ready() -> bool:
    """True when migration 166's tables are reachable."""
    try:
        get_supabase().table("sms_opt_outs").select("phone").limit(1).execute()
        return True
    except Exception:
        return False


# ---------------------------------------------------------------------------
# Public surface for other senders
# ---------------------------------------------------------------------------
# The campaigns service sends from the same 10DLC number, so it must reuse this
# module's suppression list, country allowlist, and throttle rather than
# re-deriving them — divergence here means texting someone who said STOP.

def opted_out_phones() -> Set[str]:
    """Every suppressed phone number, E.164."""
    return _all_opted_out_phones()


def allowed_prefixes() -> List[str]:
    """Country prefixes marketing sends are allowed to reach."""
    return _allowed_prefixes()


def send_delay_seconds() -> float:
    """Seconds to sleep between sends, from TELNYX_SEND_RATE_PER_SEC."""
    return _send_delay_seconds()


def parse_utc(value: Any) -> Optional[datetime]:
    """Lenient ISO-8601 -> aware UTC datetime, or None."""
    return _parse_utc(value)
