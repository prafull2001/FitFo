"""Segment math, per-country send pricing, and the daily carrier cap.

Three questions the dashboard has to answer before anybody spends money:

  1. How many segments is this message? (Carriers bill per segment, and one
     emoji silently halves the character budget.)
  2. What does it cost to send to this audience, given where they are?
  3. Are we about to blow through the daily cap the carriers impose on us?

Telnyx publishes no per-country pricing API — the only machine-readable feed
they offer (``telnyx.com/ai/pricing.json``) carries a single "from $0.004/msg"
headline. So ``marketing_country_rates`` is a **maintained snapshot**, seeded
here from Telnyx's published messaging pricing and editable in the dashboard,
with ``verified_on`` stamped on every row so a stale table is visible rather
than merely wrong. Cost figures are estimates for planning, not an invoice.
"""

from __future__ import annotations

import logging
import os
from datetime import date
from typing import Any, Dict, List, Optional, Tuple

from app.services import marketing_db as mdb
from app.services.supabase_db import get_supabase

_LOG = logging.getLogger(__name__)

# GSM-7 basic charset plus its extension chars. Anything outside this flips the
# whole message to UCS-2 and the per-segment budget drops from 160 to 70.
_GSM_CHARS = set(
    "@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?"
    "¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà"
    "^{}\\[~]|€"
)

# Rates are all-in USD per outbound segment (Telnyx rate + typical carrier
# pass-through where one applies). ``enabled`` mirrors the live sending
# allowlist: only +1 is switched on until the messaging profile's allowed
# destinations are widened, because an unexpected international send is both a
# cost surprise and a toll-fraud vector.
#
# (code, name, dial prefix, sms, mms, rcs, carrier fee, enabled)
_SEED_RATES: Tuple[Tuple[str, str, str, float, float, float, float, bool], ...] = (
    ("US", "United States", "+1", 0.0040, 0.0200, 0.0060, 0.0042, True),
    ("CA", "Canada", "+1", 0.0055, 0.0250, 0.0075, 0.0000, True),
    ("GB", "United Kingdom", "+44", 0.0400, 0.0700, 0.0400, 0.0000, False),
    ("IE", "Ireland", "+353", 0.0600, 0.0900, 0.0600, 0.0000, False),
    ("AU", "Australia", "+61", 0.0450, 0.0800, 0.0450, 0.0000, False),
    ("NZ", "New Zealand", "+64", 0.0600, 0.0900, 0.0600, 0.0000, False),
    ("DE", "Germany", "+49", 0.0800, 0.1200, 0.0800, 0.0000, False),
    ("FR", "France", "+33", 0.0700, 0.1100, 0.0700, 0.0000, False),
    ("ES", "Spain", "+34", 0.0700, 0.1000, 0.0700, 0.0000, False),
    ("IT", "Italy", "+39", 0.0700, 0.1000, 0.0700, 0.0000, False),
    ("NL", "Netherlands", "+31", 0.0900, 0.1300, 0.0900, 0.0000, False),
    ("BE", "Belgium", "+32", 0.0900, 0.1300, 0.0900, 0.0000, False),
    ("PT", "Portugal", "+351", 0.0500, 0.0900, 0.0500, 0.0000, False),
    ("CH", "Switzerland", "+41", 0.0600, 0.1000, 0.0600, 0.0000, False),
    ("AT", "Austria", "+43", 0.0700, 0.1100, 0.0700, 0.0000, False),
    ("SE", "Sweden", "+46", 0.0600, 0.0900, 0.0600, 0.0000, False),
    ("NO", "Norway", "+47", 0.0600, 0.0900, 0.0600, 0.0000, False),
    ("DK", "Denmark", "+45", 0.0600, 0.0900, 0.0600, 0.0000, False),
    ("FI", "Finland", "+358", 0.0700, 0.1000, 0.0700, 0.0000, False),
    ("PL", "Poland", "+48", 0.0400, 0.0700, 0.0400, 0.0000, False),
    ("CZ", "Czechia", "+420", 0.0600, 0.0900, 0.0600, 0.0000, False),
    ("GR", "Greece", "+30", 0.0600, 0.0900, 0.0600, 0.0000, False),
    ("MX", "Mexico", "+52", 0.0300, 0.0600, 0.0300, 0.0000, False),
    ("BR", "Brazil", "+55", 0.0250, 0.0550, 0.0250, 0.0000, False),
    ("AR", "Argentina", "+54", 0.0400, 0.0700, 0.0400, 0.0000, False),
    ("CL", "Chile", "+56", 0.0400, 0.0700, 0.0400, 0.0000, False),
    ("CO", "Colombia", "+57", 0.0200, 0.0500, 0.0200, 0.0000, False),
    ("PE", "Peru", "+51", 0.0400, 0.0700, 0.0400, 0.0000, False),
    ("IN", "India", "+91", 0.0200, 0.0400, 0.0200, 0.0000, False),
    ("ID", "Indonesia", "+62", 0.0300, 0.0600, 0.0300, 0.0000, False),
    ("PH", "Philippines", "+63", 0.0250, 0.0500, 0.0250, 0.0000, False),
    ("MY", "Malaysia", "+60", 0.0250, 0.0500, 0.0250, 0.0000, False),
    ("SG", "Singapore", "+65", 0.0350, 0.0650, 0.0350, 0.0000, False),
    ("TH", "Thailand", "+66", 0.0250, 0.0500, 0.0250, 0.0000, False),
    ("VN", "Vietnam", "+84", 0.0350, 0.0650, 0.0350, 0.0000, False),
    ("JP", "Japan", "+81", 0.0600, 0.1000, 0.0600, 0.0000, False),
    ("KR", "South Korea", "+82", 0.0250, 0.0550, 0.0250, 0.0000, False),
    ("HK", "Hong Kong", "+852", 0.0500, 0.0800, 0.0500, 0.0000, False),
    ("TW", "Taiwan", "+886", 0.0500, 0.0800, 0.0500, 0.0000, False),
    ("AE", "United Arab Emirates", "+971", 0.0300, 0.0600, 0.0300, 0.0000, False),
    ("SA", "Saudi Arabia", "+966", 0.0300, 0.0600, 0.0300, 0.0000, False),
    ("IL", "Israel", "+972", 0.0200, 0.0500, 0.0200, 0.0000, False),
    ("TR", "Türkiye", "+90", 0.0250, 0.0550, 0.0250, 0.0000, False),
    ("ZA", "South Africa", "+27", 0.0250, 0.0550, 0.0250, 0.0000, False),
    ("NG", "Nigeria", "+234", 0.0350, 0.0650, 0.0350, 0.0000, False),
    ("KE", "Kenya", "+254", 0.0350, 0.0650, 0.0350, 0.0000, False),
    ("EG", "Egypt", "+20", 0.1000, 0.1400, 0.1000, 0.0000, False),
)

_SEED_SOURCE = "telnyx.com/pricing/messaging (published list rates)"
_SEED_VERIFIED_ON = "2026-07-31"

# Fallback when a destination has no rate row at all — deliberately on the
# expensive side so an unknown country never looks cheaper than it is.
_UNKNOWN_RATE_USD = 0.10

# Resend bills roughly this per email on its paid tiers.
EMAIL_COST_USD = 0.0004


# ---------------------------------------------------------------------------
# Segment math
# ---------------------------------------------------------------------------

def estimate_segments(body: str) -> int:
    """SMS segment count (GSM-7: 160 then 153; UCS-2: 70 then 67)."""
    text = body or ""
    if not text:
        return 0
    if all(ch in _GSM_CHARS for ch in text):
        return 1 if len(text) <= 160 else -(-len(text) // 153)
    return 1 if len(text) <= 70 else -(-len(text) // 67)


def non_gsm_characters(body: str) -> List[str]:
    """The specific characters forcing a message into UCS-2.

    Showing "the ’ and the 🎯" is actionable; showing "unicode detected" is not.
    """
    seen: List[str] = []
    for ch in body or "":
        if ch not in _GSM_CHARS and ch not in seen:
            seen.append(ch)
    return seen


def describe_message(body: str) -> Dict[str, Any]:
    """Everything the composer shows under an SMS body field."""
    text = body or ""
    offenders = non_gsm_characters(text)
    encoding = "GSM-7" if not offenders else "UCS-2 (unicode)"
    per_segment = 160 if not offenders else 70
    segments = estimate_segments(text)
    return {
        "characters": len(text),
        "encoding": encoding,
        "segments": segments,
        "chars_per_segment": per_segment,
        "non_gsm_characters": offenders,
        "chars_until_next_segment": (
            max(0, (per_segment if segments <= 1 else (153 if not offenders else 67) * segments) - len(text))
        ),
    }


# ---------------------------------------------------------------------------
# Country rates
# ---------------------------------------------------------------------------

def seed_country_rates(*, overwrite: bool = False) -> Dict[str, Any]:
    """Insert the seeded rate table. Existing rows are left alone by default
    so a hand-corrected rate is never silently reverted by a redeploy."""
    supa = get_supabase()
    rows = [
        {
            "country_code": code,
            "country_name": name,
            "dial_prefix": prefix,
            "sms_usd": sms,
            "mms_usd": mms,
            "rcs_usd": rcs,
            "carrier_fee_usd": fee,
            "enabled": enabled,
            "source": _SEED_SOURCE,
            "verified_on": _SEED_VERIFIED_ON,
            "updated_at": mdb.utc_now_iso(),
        }
        for code, name, prefix, sms, mms, rcs, fee, enabled in _SEED_RATES
    ]
    if overwrite:
        supa.table(mdb.T_RATES).upsert(rows, on_conflict="country_code").execute()
        return {"seeded": len(rows), "mode": "overwrite"}

    existing = {
        str(r.get("country_code"))
        for r in (supa.table(mdb.T_RATES).select("country_code").execute().data or [])
    }
    fresh = [r for r in rows if r["country_code"] not in existing]
    if fresh:
        supa.table(mdb.T_RATES).insert(fresh).execute()
    return {"seeded": len(fresh), "skipped": len(rows) - len(fresh), "mode": "insert-missing"}


def list_country_rates(*, enabled_only: bool = False) -> List[Dict[str, Any]]:
    """Stored rates, falling back to the built-in table.

    Tolerates the table not existing at all: cost estimates and the pricing
    panel are useful before migration 235 is applied, and they are the thing an
    operator consults *while* deciding whether to roll this out.
    """
    try:
        query = get_supabase().table(mdb.T_RATES).select("*")
        if enabled_only:
            query = query.eq("enabled", True)
        rows = query.order("country_name").execute().data or []
    except Exception:
        _LOG.info("marketing: country rate table unavailable, using seeded values")
        rows = []

    if not rows:
        # Nothing stored (or nothing deployed) — show the built-in table so the
        # pricing panel is never an empty box the operator cannot act on.
        return [
            {
                "country_code": code,
                "country_name": name,
                "dial_prefix": prefix,
                "sms_usd": sms,
                "mms_usd": mms,
                "rcs_usd": rcs,
                "carrier_fee_usd": fee,
                "enabled": enabled,
                "source": _SEED_SOURCE,
                "verified_on": _SEED_VERIFIED_ON,
                "unsaved": True,
            }
            for code, name, prefix, sms, mms, rcs, fee, enabled in _SEED_RATES
            if enabled or not enabled_only
        ]
    return rows


def upsert_country_rate(payload: Dict[str, Any], *, actor: Optional[str] = None) -> Dict[str, Any]:
    code = str(payload.get("country_code") or "").strip().upper()
    if len(code) != 2 or not code.isalpha():
        raise ValueError("country_code must be a 2-letter ISO code.")
    row = {
        "country_code": code,
        "country_name": str(payload.get("country_name") or code).strip(),
        "dial_prefix": str(payload.get("dial_prefix") or "").strip() or None,
        "sms_usd": payload.get("sms_usd"),
        "mms_usd": payload.get("mms_usd"),
        "rcs_usd": payload.get("rcs_usd"),
        "carrier_fee_usd": payload.get("carrier_fee_usd") or 0,
        "enabled": bool(payload.get("enabled")),
        "notes": mdb.truncate(payload.get("notes"), 500),
        "source": mdb.truncate(payload.get("source"), 200) or "manual",
        "verified_on": payload.get("verified_on") or date.today().isoformat(),
        "updated_at": mdb.utc_now_iso(),
    }
    get_supabase().table(mdb.T_RATES).upsert(row, on_conflict="country_code").execute()
    mdb.record_audit(
        actor=actor,
        action="rate.upsert",
        entity_type="country_rate",
        entity_id=code,
        summary=f"{code} sms={row['sms_usd']} enabled={row['enabled']}",
        after=row,
    )
    return row


def seeded_rate_map() -> Dict[str, Dict[str, Any]]:
    """The built-in rate table, with no database access at all.

    Exists so cost maths can be exercised — in tests, and in any environment
    without a reachable database — without a network round trip. Every unit
    test that touches pricing should pass this in explicitly rather than let
    :func:`_rate_map` reach for Supabase.
    """
    return {
        code: {
            "country_code": code,
            "country_name": name,
            "dial_prefix": prefix,
            "sms_usd": sms,
            "mms_usd": mms,
            "rcs_usd": rcs,
            "carrier_fee_usd": fee,
            "enabled": enabled,
        }
        for code, name, prefix, sms, mms, rcs, fee, enabled in _SEED_RATES
    }


def _rate_map() -> Dict[str, Dict[str, Any]]:
    try:
        rows = get_supabase().table(mdb.T_RATES).select("*").execute().data or []
    except Exception:
        rows = []
    if not rows:
        return seeded_rate_map()
    return {str(r.get("country_code") or "").upper(): r for r in rows}


# Canadian NANP area codes. The US and Canada share the +1 prefix, so prefix
# matching alone cannot tell them apart — and it matters here, because the
# all-in US rate (~$0.0082 with carrier fees) is about 50% higher than Canada's
# (~$0.0055). Without this, every US number would price as whichever of the two
# rows happened to sort first, understating a US campaign by a third.
_CA_AREA_CODES = frozenset(
    {
        "204", "226", "236", "249", "250", "263", "289", "306", "343", "354",
        "365", "367", "368", "382", "403", "416", "418", "428", "431", "437",
        "438", "450", "468", "474", "506", "514", "519", "548", "579", "581",
        "584", "587", "604", "613", "639", "647", "672", "683", "705", "709",
        "742", "753", "778", "780", "782", "807", "819", "825", "867", "873",
        "902", "905",
    }
)


def country_for_phone(phone: str, rates: Optional[Dict[str, Dict[str, Any]]] = None) -> Optional[str]:
    """Best-effort ISO country for an E.164 number.

    Longest prefix wins, so +1242 (Bahamas) resolves ahead of +1 once such a
    row exists. Ties are broken deterministically by country code rather than
    by dict order, and the US/Canada tie is resolved by area code.
    """
    number = str(phone or "").strip()
    if not number.startswith("+"):
        return None
    table = rates if rates is not None else _rate_map()

    matches: List[tuple] = []
    for code, row in table.items():
        prefix = str(row.get("dial_prefix") or "").strip()
        if prefix and number.startswith(prefix):
            matches.append((len(prefix), code))
    if not matches:
        return None

    longest = max(length for length, _ in matches)
    candidates = sorted(code for length, code in matches if length == longest)

    if set(candidates) >= {"CA", "US"}:
        area_code = number[2:5]
        return "CA" if area_code in _CA_AREA_CODES else "US"
    return candidates[0]


def rate_for(
    country_code: Optional[str],
    *,
    message_type: str = "sms",
    rates: Optional[Dict[str, Dict[str, Any]]] = None,
) -> float:
    """All-in USD per segment for a destination, carrier fee included."""
    table = rates if rates is not None else _rate_map()
    row = table.get(str(country_code or "").upper())
    if not row:
        return _UNKNOWN_RATE_USD
    column = {"sms": "sms_usd", "mms": "mms_usd", "rcs": "rcs_usd"}.get(message_type, "sms_usd")
    base = row.get(column)
    if base in (None, ""):
        base = row.get("sms_usd") or _UNKNOWN_RATE_USD
    try:
        return float(base) + float(row.get("carrier_fee_usd") or 0)
    except (TypeError, ValueError):
        return _UNKNOWN_RATE_USD


def estimate_campaign_cost(
    *,
    channel: str,
    body: str = "",
    recipients: Optional[List[Dict[str, Any]]] = None,
    recipient_count: Optional[int] = None,
    message_type: str = "sms",
    steps: int = 1,
) -> Dict[str, Any]:
    """Cost projection for one send, or for a whole multi-step sequence.

    Breaks down by country when the recipient list is available, because "$8.50
    per 1,000" stops being true the moment one UK number is in the audience.
    """
    steps = max(1, int(steps or 1))
    if channel == "email":
        count = recipient_count if recipient_count is not None else len(recipients or [])
        per_message = EMAIL_COST_USD
        return {
            "channel": "email",
            "recipients": count,
            "steps": steps,
            "segments_per_message": None,
            "cost_per_message_usd": round(per_message, 5),
            "total_usd": round(count * per_message * steps, 2),
            "by_country": [],
            "unknown_country_recipients": 0,
        }

    segments = estimate_segments(body)
    rates = _rate_map()

    if recipients is None:
        count = recipient_count or 0
        per_segment = rate_for("US", message_type=message_type, rates=rates)
        return {
            "channel": "sms",
            "recipients": count,
            "steps": steps,
            "segments_per_message": segments,
            "cost_per_message_usd": round(per_segment * segments, 5),
            "total_usd": round(count * segments * per_segment * steps, 2),
            "by_country": [],
            "unknown_country_recipients": 0,
            "assumed_country": "US",
        }

    buckets: Dict[str, Dict[str, Any]] = {}
    unknown = 0
    for entry in recipients:
        phone = entry.get("recipient") or entry.get("phone")
        code = (entry.get("country") or country_for_phone(str(phone or ""), rates) or "").upper()
        if not code:
            unknown += 1
            code = "??"
        bucket = buckets.setdefault(
            code,
            {
                "country_code": code,
                "country_name": (rates.get(code) or {}).get("country_name") or "Unknown",
                "recipients": 0,
                "rate_usd": rate_for(code, message_type=message_type, rates=rates),
                "enabled": bool((rates.get(code) or {}).get("enabled")),
            },
        )
        bucket["recipients"] += 1

    total = 0.0
    for bucket in buckets.values():
        bucket["segments"] = bucket["recipients"] * segments * steps
        bucket["cost_usd"] = round(bucket["segments"] * bucket["rate_usd"], 4)
        total += bucket["cost_usd"]

    ordered = sorted(buckets.values(), key=lambda b: -b["cost_usd"])
    return {
        "channel": "sms",
        "recipients": len(recipients),
        "steps": steps,
        "segments_per_message": segments,
        "cost_per_message_usd": round(
            (total / max(1, len(recipients) * steps)) if recipients else 0, 5
        ),
        "total_usd": round(total, 2),
        "by_country": ordered,
        "unknown_country_recipients": unknown,
        "blocked_countries": [b["country_code"] for b in ordered if not b["enabled"] and b["country_code"] != "??"],
    }


# ---------------------------------------------------------------------------
# Daily cap
# ---------------------------------------------------------------------------

def _today() -> str:
    return date.today().isoformat()


def usage_today(channel: str) -> Dict[str, Any]:
    try:
        row = mdb.fetch_one(
            mdb.T_USAGE,
            "usage_date, channel, messages, segments, cost_usd",
            filters=[("eq", "usage_date", _today()), ("eq", "channel", channel)],
        )
    except Exception:
        row = None
    return row or {
        "usage_date": _today(),
        "channel": channel,
        "messages": 0,
        "segments": 0,
        "cost_usd": 0,
    }


def daily_cap(channel: str) -> int:
    settings = mdb.get_settings()
    if channel == "sms":
        return int(settings.get("sms_daily_segment_cap") or 0)
    return int(settings.get("email_daily_cap") or 0)


def cap_status(channel: str) -> Dict[str, Any]:
    """How much of today's carrier budget is left.

    For SMS the cap counts *segments*, not messages — T-Mobile's 2,000/day
    limit for an unvetted brand is a segment limit, so a two-segment message
    burns two. Past the cap T-Mobile drops messages silently, which is why the
    engine refuses to send rather than trusting the provider to tell us.
    """
    usage = usage_today(channel)
    cap = daily_cap(channel)
    used = int(usage.get("segments" if channel == "sms" else "messages") or 0)
    remaining = max(0, cap - used) if cap else None
    return {
        "channel": channel,
        "date": _today(),
        "cap": cap or None,
        "used": used,
        "remaining": remaining,
        "messages_sent": int(usage.get("messages") or 0),
        "cost_usd": float(usage.get("cost_usd") or 0),
        "unit": "segments" if channel == "sms" else "messages",
        "exhausted": bool(cap and used >= cap),
        "carrier_verified": bool(mdb.get_settings().get("sms_carrier_verified")),
    }


def has_capacity(channel: str, *, segments: int = 1) -> bool:
    status = cap_status(channel)
    if not status["cap"]:
        return True
    return status["used"] + max(1, segments) <= status["cap"]


def record_usage(channel: str, *, messages: int = 1, segments: int = 1, cost_usd: float = 0.0) -> None:
    """Increment today's counters. Read-modify-write is safe enough here: the
    scheduler runs single-instance (``max_instances=1``) and the counter is a
    guardrail, not an invoice."""
    try:
        current = usage_today(channel)
        get_supabase().table(mdb.T_USAGE).upsert(
            {
                "usage_date": _today(),
                "channel": channel,
                "messages": int(current.get("messages") or 0) + messages,
                "segments": int(current.get("segments") or 0) + segments,
                "cost_usd": round(float(current.get("cost_usd") or 0) + cost_usd, 5),
                "updated_at": mdb.utc_now_iso(),
            },
            on_conflict="usage_date,channel",
        ).execute()
    except Exception:
        _LOG.warning("marketing: usage counter update failed for %s", channel, exc_info=True)


def usage_history(*, days: int = 30) -> List[Dict[str, Any]]:
    rows = mdb.safe_page_rows(
        mdb.T_USAGE,
        "usage_date, channel, messages, segments, cost_usd",
        order="usage_date",
        desc=True,
        max_rows=days * 2 + 10,
    )
    return rows[: days * 2]


def allowed_prefixes() -> List[str]:
    """Country prefixes the live sending profile permits, from the same env
    var the blast path reads — divergence here means the estimate says yes and
    the send says no."""
    raw = (os.environ.get("SMS_MARKETING_ALLOWED_PREFIXES") or "+1").strip()
    return [p.strip() for p in raw.split(",") if p.strip()]
