"""Unified SMS + email campaigns: audience resolution, sending, send log.

One audience engine feeding two channels. ``resolve_recipients`` turns an
audience spec (a segment name plus optional coach / community / manual list)
into a deduped recipient list, then ``run_campaign`` sends it over SMS
(Telnyx) or email (Resend) with the same idempotency and throttling contract
``sms_marketing.run_sms_blast`` established:

  * recipients upsert into ``campaign_send_log`` as ``queued`` keyed on
    (batch_key, channel, recipient) — re-running a batch never double-sends;
  * only still-queued rows are sent, so a crashed batch resumes safely;
  * sends are throttled because a fresh 10DLC brand has low carrier caps and
    a shared email domain has its own reputation ceiling.

Suppression is enforced in the query path, never at send time: SMS reads
``sms_opt_outs`` (shared with the older /admin/sms page) and email reads
``email_opt_outs``. An opted-out person is not merely skipped — they never
appear in a resolved audience or a recipient count.
"""

from __future__ import annotations

import logging
import os
import re
import time
from datetime import date, datetime, timedelta, timezone
from typing import Any, Dict, Iterable, List, Optional, Sequence, Set, Tuple

from app.services import email_send, sms_marketing, telnyx_sms
from app.services.supabase_db import get_supabase, normalize_phone_number

_LOG = logging.getLogger(__name__)

CHANNELS = ("sms", "email")

_PAGE_SIZE = 1000
_IN_CHUNK = 100

# Paging guard for the big activity tables. A campaign audience is not worth a
# multi-minute full-table walk; past this we log and use what we have.
_MAX_ACTIVITY_ROWS = 200_000

POWER_USER_WORKOUTS = 10


class Segment:
    """One targetable audience."""

    def __init__(
        self,
        key: str,
        label: str,
        description: str,
        *,
        needs: Optional[str] = None,
    ) -> None:
        self.key = key
        self.label = label
        self.description = description
        # "coach" / "community" / "manual" — the extra input the UI must collect.
        self.needs = needs

    def as_dict(self) -> Dict[str, Any]:
        return {
            "key": self.key,
            "label": self.label,
            "description": self.description,
            "needs": self.needs,
        }


SEGMENTS: Tuple[Segment, ...] = (
    Segment("all_users", "All users", "Everyone with an account."),
    Segment("paid", "Paid subscribers", "Active or trialing app subscription."),
    Segment("unpaid", "Free users", "Signed up, never paid or churned."),
    Segment(
        "power_users",
        "Power users",
        f"{POWER_USER_WORKOUTS}+ completed workouts.",
    ),
    Segment(
        "never_activated",
        "Never activated",
        "Signed up but never completed a workout.",
    ),
    Segment("active_7d", "Active last 7 days", "Opened the app in the last week."),
    Segment(
        "inactive_30d",
        "Dormant 30+ days",
        "No app activity in the last 30 days.",
    ),
    Segment(
        "coaching_all",
        "All coaching clients",
        "Every client on any coach's roster.",
    ),
    Segment(
        "coach_clients",
        "One coach's clients",
        "Roster for a specific coach.",
        needs="coach",
    ),
    Segment(
        "coach_paying",
        "One coach's paying clients",
        "Clients with active paid access to a coach.",
        needs="coach",
    ),
    Segment(
        "community_members",
        "A specific community",
        "Active members of one coaching community.",
        needs="community",
    ),
    Segment(
        "free_community",
        "Free community members",
        "Members of the in-app FitFo community.",
    ),
    Segment("leads", "Presale leads", "Waitlist/presale contacts with no account."),
    Segment(
        "manual",
        "Specific people",
        "Hand-picked recipients you search for or paste in.",
        needs="manual",
    ),
)

SEGMENT_KEYS = tuple(s.key for s in SEGMENTS)
_SEGMENTS_BY_KEY = {s.key: s for s in SEGMENTS}

_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def list_segments() -> List[Dict[str, Any]]:
    return [s.as_dict() for s in SEGMENTS]


# ---------------------------------------------------------------------------
# Small helpers
# ---------------------------------------------------------------------------

def _page_rows(
    table: str, fields: str, *, max_rows: int = 10**9
) -> List[Dict[str, Any]]:
    supa = get_supabase()
    out: List[Dict[str, Any]] = []
    offset = 0
    while offset < max_rows:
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
    _LOG.warning("campaigns: %s hit the %s-row paging cap", table, max_rows)
    return out


def _safe_page_rows(table: str, fields: str, **kwargs: Any) -> List[Dict[str, Any]]:
    """Page a table that may not exist in this environment."""
    try:
        return _page_rows(table, fields, **kwargs)
    except Exception:
        _LOG.info("campaigns: table %s unavailable, treating as empty", table)
        return []


def clean_phone(raw: Any) -> Optional[str]:
    value = str(raw or "").strip()
    if not value:
        return None
    try:
        return normalize_phone_number(value)
    except ValueError:
        return None


def clean_email(raw: Any) -> Optional[str]:
    value = str(raw or "").strip().lower()
    return value if value and _EMAIL_RE.match(value) else None


def _chunks(items: Sequence[Any], size: int = _IN_CHUNK) -> Iterable[Sequence[Any]]:
    for start in range(0, len(items), size):
        yield items[start : start + size]


# ---------------------------------------------------------------------------
# Suppression
# ---------------------------------------------------------------------------

def _opted_out_emails() -> Set[str]:
    rows = _safe_page_rows("email_opt_outs", "email")
    return {e for e in (clean_email(r.get("email")) for r in rows) if e}


def record_email_opt_out(
    email: str, *, source: str = "manual", reason: Optional[str] = None
) -> None:
    address = clean_email(email)
    if not address:
        raise ValueError("Enter a valid email address")
    get_supabase().table("email_opt_outs").upsert(
        {
            "email": address,
            "opted_out_at": _utc_now_iso(),
            "source": source,
            "last_reason": (reason or "")[:500] or None,
        },
        on_conflict="email",
    ).execute()


def clear_email_opt_out(email: str) -> None:
    get_supabase().table("email_opt_outs").delete().eq(
        "email", str(email or "").strip().lower()
    ).execute()


def list_email_opt_outs(
    *, search: Optional[str] = None, limit: int = 50, offset: int = 0
) -> Dict[str, Any]:
    query = get_supabase().table("email_opt_outs").select(
        "email, opted_out_at, source, last_reason", count="exact"
    )
    if search:
        query = query.ilike("email", f"%{search.strip()}%")
    result = (
        query.order("opted_out_at", desc=True)
        .range(offset, offset + limit - 1)
        .execute()
    )
    return {"total": result.count or 0, "rows": result.data or []}


# ---------------------------------------------------------------------------
# Segment membership (profile id sets)
# ---------------------------------------------------------------------------

def _paid_profile_ids() -> Set[str]:
    now = datetime.now(timezone.utc)
    paid: Set[str] = set()
    for row in _safe_page_rows(
        "revenuecat_users", "supabase_user_id, subscription_status, expires_at"
    ):
        uid = str(row.get("supabase_user_id") or "").strip()
        if not uid:
            continue
        status = str(row.get("subscription_status") or "").strip().lower()
        if status in ("active", "trialing"):
            paid.add(uid)
        elif status == "cancelled":
            expires = sms_marketing.parse_utc(row.get("expires_at"))
            if expires is not None and expires > now:
                paid.add(uid)
    return paid


def _workout_counts() -> Dict[str, int]:
    counts: Dict[str, int] = {}
    for row in _safe_page_rows(
        "completed_workouts", "user_id", max_rows=_MAX_ACTIVITY_ROWS
    ):
        uid = str(row.get("user_id") or "").strip()
        if uid:
            counts[uid] = counts.get(uid, 0) + 1
    return counts


def _active_profile_ids(days: int) -> Set[str]:
    """Profile ids with app activity in the last ``days`` days."""
    cutoff = (date.today() - timedelta(days=days)).isoformat()
    active: Set[str] = set()
    try:
        supa = get_supabase()
        offset = 0
        while offset < _MAX_ACTIVITY_ROWS:
            result = (
                supa.table("user_daily_activity")
                .select("user_id, activity_date")
                .gte("activity_date", cutoff)
                .range(offset, offset + _PAGE_SIZE - 1)
                .execute()
            )
            rows = result.data or []
            for row in rows:
                uid = str(row.get("user_id") or "").strip()
                if uid:
                    active.add(uid)
            if len(rows) < _PAGE_SIZE:
                break
            offset += _PAGE_SIZE
    except Exception:
        _LOG.info("campaigns: user_daily_activity unavailable, falling back to workouts")
        cutoff_ts = (datetime.now(timezone.utc) - timedelta(days=days)).isoformat()
        try:
            rows = (
                get_supabase()
                .table("completed_workouts")
                .select("user_id")
                .gte("completed_at", cutoff_ts)
                .limit(_MAX_ACTIVITY_ROWS)
                .execute()
                .data
                or []
            )
            for row in rows:
                uid = str(row.get("user_id") or "").strip()
                if uid:
                    active.add(uid)
        except Exception:
            _LOG.warning("campaigns: activity fallback failed", exc_info=True)
    return active


def _coach_client_profile_ids(coach_id: str, *, paying_only: bool) -> Set[str]:
    supa = get_supabase()
    ids: Set[str] = set()
    if paying_only:
        rows = (
            supa.table("coaching_entitlements")
            .select("profile_id")
            .eq("coach_id", coach_id)
            .eq("access_active", True)
            .execute()
            .data
            or []
        )
    else:
        rows = (
            supa.table("coaching_clients")
            .select("profile_id, status")
            .eq("coach_id", coach_id)
            .in_("status", ["waitlist", "active", "paused"])
            .execute()
            .data
            or []
        )
    for row in rows:
        pid = str(row.get("profile_id") or "").strip()
        if pid:
            ids.add(pid)
    return ids


def _all_coaching_client_profile_ids() -> Set[str]:
    ids: Set[str] = set()
    for row in _safe_page_rows("coaching_clients", "profile_id, status"):
        if str(row.get("status") or "") in ("waitlist", "active", "paused"):
            pid = str(row.get("profile_id") or "").strip()
            if pid:
                ids.add(pid)
    return ids


def _community_member_profile_ids(community_id: str) -> Set[str]:
    """Active members of a coaching community.

    ``profile_id`` is nullable on member rows (coach/client rows carry only the
    foreign key), so unresolved rows are followed through coaching_clients and
    coaching_coaches — otherwise a community reads as far smaller than it is.
    """
    supa = get_supabase()
    rows = (
        supa.table("coaching_community_members")
        .select("profile_id, client_id, coach_id")
        .eq("community_id", community_id)
        .eq("status", "active")
        .execute()
        .data
        or []
    )
    ids: Set[str] = set()
    client_ids: List[str] = []
    coach_ids: List[str] = []
    for row in rows:
        pid = str(row.get("profile_id") or "").strip()
        if pid:
            ids.add(pid)
            continue
        cid = str(row.get("client_id") or "").strip()
        if cid:
            client_ids.append(cid)
            continue
        coach = str(row.get("coach_id") or "").strip()
        if coach:
            coach_ids.append(coach)

    for table, keys in (("coaching_clients", client_ids), ("coaching_coaches", coach_ids)):
        for chunk in _chunks(keys):
            if not chunk:
                continue
            found = (
                supa.table(table)
                .select("profile_id")
                .in_("id", list(chunk))
                .execute()
                .data
                or []
            )
            for row in found:
                pid = str(row.get("profile_id") or "").strip()
                if pid:
                    ids.add(pid)
    return ids


def _free_community_profile_ids() -> Set[str]:
    ids: Set[str] = set()
    for row in _safe_page_rows("community_members", "profile_id, status"):
        if str(row.get("status") or "") == "active":
            pid = str(row.get("profile_id") or "").strip()
            if pid:
                ids.add(pid)
    return ids


# ---------------------------------------------------------------------------
# Pickers for the dashboard
# ---------------------------------------------------------------------------

def list_coaches() -> List[Dict[str, Any]]:
    rows = (
        get_supabase()
        .table("coaching_coaches")
        .select("id, name, brand_name, handle, active")
        .eq("active", True)
        .execute()
        .data
        or []
    )
    out = [
        {
            "id": row["id"],
            "name": row.get("brand_name") or row.get("name") or "Coach",
            "handle": row.get("handle"),
        }
        for row in rows
        if row.get("id")
    ]
    return sorted(out, key=lambda c: str(c["name"]).lower())


def list_communities() -> List[Dict[str, Any]]:
    """Active communities, labelled by coach.

    Most communities keep the default name "Coaching Community", so the coach
    name is what actually distinguishes them in a picker.
    """
    rows = (
        get_supabase()
        .table("coaching_communities")
        .select("id, name, coach_id, status")
        .eq("status", "active")
        .execute()
        .data
        or []
    )
    coach_names = {c["id"]: c["name"] for c in list_coaches()}
    out = []
    for row in rows:
        if not row.get("id"):
            continue
        name = row.get("name") or "Community"
        coach = coach_names.get(str(row.get("coach_id") or ""))
        out.append(
            {
                "id": row["id"],
                "name": f"{name} — {coach}" if coach else name,
                "coach_id": row.get("coach_id"),
            }
        )
    return sorted(out, key=lambda c: str(c["name"]).lower())


def search_people(query: str, *, limit: int = 20) -> List[Dict[str, Any]]:
    """Find people to message individually or add to a manual audience."""
    term = (query or "").strip()
    if len(term) < 2:
        return []
    supa = get_supabase()
    pattern = f"%{term}%"
    clauses = [
        f"full_name.ilike.{pattern}",
        f"username.ilike.{pattern}",
        f"email.ilike.{pattern}",
        f"phone.ilike.{pattern}",
    ]
    try:
        rows = (
            supa.table("profiles")
            .select("id, full_name, username, email, phone, sms_opt_in_at")
            .or_(",".join(clauses))
            .limit(limit)
            .execute()
            .data
            or []
        )
    except Exception:
        _LOG.warning("campaigns: people search failed for %r", term, exc_info=True)
        return []
    return [
        {
            "profile_id": row.get("id"),
            "name": row.get("full_name") or row.get("username") or "—",
            "username": row.get("username"),
            "email": clean_email(row.get("email")),
            "phone": clean_phone(row.get("phone")),
            "sms_opt_in": bool(row.get("sms_opt_in_at")),
        }
        for row in rows
    ]


# ---------------------------------------------------------------------------
# Audience resolution
# ---------------------------------------------------------------------------

def describe_audience(spec: Dict[str, Any]) -> str:
    """Human-readable label stored with the campaign for the history view."""
    segment = str(spec.get("segment") or "")
    meta = _SEGMENTS_BY_KEY.get(segment)
    label = meta.label if meta else segment
    if segment in ("coach_clients", "coach_paying"):
        coach_id = str(spec.get("coach_id") or "")
        name = next(
            (c["name"] for c in list_coaches() if c["id"] == coach_id), coach_id[:8]
        )
        return f"{label} — {name}"
    if segment == "community_members":
        community_id = str(spec.get("community_id") or "")
        name = next(
            (c["name"] for c in list_communities() if c["id"] == community_id),
            community_id[:8],
        )
        return f"{label} — {name}"
    if segment == "manual":
        count = len(spec.get("profile_ids") or []) + len(spec.get("recipients") or [])
        return f"{label} ({count})"
    return label


def _segment_profile_ids(spec: Dict[str, Any]) -> Optional[Set[str]]:
    """Profile ids for a segment, or None when the segment means 'all profiles'."""
    segment = str(spec.get("segment") or "").strip()
    if segment not in SEGMENT_KEYS:
        raise ValueError(f"Unknown segment {segment!r}. Use one of {SEGMENT_KEYS}.")

    if segment in ("all_users", "leads"):
        return None
    if segment == "paid":
        return _paid_profile_ids()
    if segment == "unpaid":
        return None  # handled as a subtraction below
    if segment == "power_users":
        return {
            uid
            for uid, count in _workout_counts().items()
            if count >= POWER_USER_WORKOUTS
        }
    if segment == "never_activated":
        return None  # subtraction
    if segment == "active_7d":
        return _active_profile_ids(7)
    if segment == "inactive_30d":
        return None  # subtraction
    if segment == "coaching_all":
        return _all_coaching_client_profile_ids()
    if segment in ("coach_clients", "coach_paying"):
        coach_id = str(spec.get("coach_id") or "").strip()
        if not coach_id:
            raise ValueError("Pick a coach for this audience.")
        return _coach_client_profile_ids(
            coach_id, paying_only=segment == "coach_paying"
        )
    if segment == "community_members":
        community_id = str(spec.get("community_id") or "").strip()
        if not community_id:
            raise ValueError("Pick a community for this audience.")
        return _community_member_profile_ids(community_id)
    if segment == "free_community":
        return _free_community_profile_ids()
    if segment == "manual":
        return {str(p).strip() for p in (spec.get("profile_ids") or []) if str(p).strip()}
    return None


def _excluded_profile_ids(segment: str) -> Set[str]:
    """Ids to subtract for the 'everyone except…' segments."""
    if segment == "unpaid":
        return _paid_profile_ids()
    if segment == "never_activated":
        return set(_workout_counts())
    if segment == "inactive_30d":
        return _active_profile_ids(30)
    return set()


def resolve_recipients(channel: str, spec: Dict[str, Any]) -> List[Dict[str, Any]]:
    """[{recipient, profile_id, name}] — deduped, valid, suppression applied.

    SMS additionally requires marketing consent (``profiles.sms_opt_in_at``)
    and an allowed country prefix; email requires a syntactically valid address.
    """
    if channel not in CHANNELS:
        raise ValueError(f"channel must be one of {CHANNELS}")

    segment = str(spec.get("segment") or "").strip()
    include_ids = _segment_profile_ids(spec)
    exclude_ids = _excluded_profile_ids(segment)

    # by recipient -> {profile_id, name}
    found: Dict[str, Dict[str, Any]] = {}

    if segment != "leads":
        for row in _page_rows("profiles", "id, full_name, username, phone, email, sms_opt_in_at"):
            uid = str(row.get("id") or "").strip()
            if not uid:
                continue
            if include_ids is not None and uid not in include_ids:
                continue
            if uid in exclude_ids:
                continue
            if channel == "sms":
                if not row.get("sms_opt_in_at"):
                    continue
                recipient = clean_phone(row.get("phone"))
            else:
                recipient = clean_email(row.get("email"))
            if not recipient:
                continue
            found.setdefault(
                recipient,
                {
                    "profile_id": uid,
                    "name": row.get("full_name") or row.get("username") or None,
                },
            )

    if segment in ("leads", "all_users"):
        lead_fields = "phone" if channel == "sms" else "email"
        for table in ("coaching_presale_leads", "coaching_2on1_presale_leads"):
            for row in _safe_page_rows(table, f"{lead_fields}, name"):
                recipient = (
                    clean_phone(row.get("phone"))
                    if channel == "sms"
                    else clean_email(row.get("email"))
                )
                if recipient:
                    found.setdefault(
                        recipient, {"profile_id": None, "name": row.get("name")}
                    )

    if segment == "manual":
        for raw in spec.get("recipients") or []:
            recipient = (
                clean_phone(raw) if channel == "sms" else clean_email(raw)
            )
            if recipient:
                found.setdefault(recipient, {"profile_id": None, "name": None})

    # Suppression + channel-specific eligibility, applied in the query path so
    # an opted-out person never even shows up in a count.
    if channel == "sms":
        suppressed = sms_marketing.opted_out_phones()
        prefixes = sms_marketing.allowed_prefixes()
        eligible = [
            (r, meta)
            for r, meta in found.items()
            if r not in suppressed and any(r.startswith(p) for p in prefixes)
        ]
    else:
        suppressed = _opted_out_emails()
        eligible = [(r, meta) for r, meta in found.items() if r not in suppressed]

    return [
        {"recipient": r, "profile_id": meta["profile_id"], "name": meta["name"]}
        for r, meta in sorted(eligible, key=lambda item: item[0])
    ]


def audience_preview(
    channel: str, spec: Dict[str, Any], *, sample: int = 8
) -> Dict[str, Any]:
    """Recipient count + a small sample, for the dashboard. Sends nothing."""
    recipients = resolve_recipients(channel, spec)
    return {
        "channel": channel,
        "audience_label": describe_audience(spec),
        "recipients": len(recipients),
        "sample": recipients[:sample],
    }


# ---------------------------------------------------------------------------
# Cost / segment math
# ---------------------------------------------------------------------------

def estimate_cost_usd(channel: str, *, recipients: int, body: str) -> float:
    if channel == "sms":
        return round(recipients * sms_marketing.estimate_segments(body) * 0.008, 2)
    # Resend bills roughly $0.0004/email on the paid tiers.
    return round(recipients * 0.0004, 2)


# ---------------------------------------------------------------------------
# Sending
# ---------------------------------------------------------------------------

def channel_configured(channel: str) -> bool:
    return (
        telnyx_sms.sms_configured() if channel == "sms" else email_send.email_configured()
    )


def _send_delay_seconds(channel: str) -> float:
    if channel == "sms":
        return sms_marketing.send_delay_seconds()
    try:
        rate = float((os.environ.get("CAMPAIGN_EMAIL_RATE_PER_SEC") or "5").strip())
    except ValueError:
        rate = 5.0
    return 1.0 / rate if rate > 0 else 0.2


def render_email_html(body: str, *, subject: str) -> str:
    """Plain-text campaign body -> simple branded HTML with an unsubscribe line."""
    paragraphs = "".join(
        f'<p style="margin:0 0 16px;font-size:16px;line-height:1.6;color:#111">{line}</p>'
        for line in (body or "").split("\n")
        if line.strip()
    )
    return (
        '<div style="margin:0;padding:24px;background:#f6f6f6;font-family:'
        '-apple-system,BlinkMacSystemFont,\'Segoe UI\',Helvetica,Arial,sans-serif">'
        '<div style="max-width:560px;margin:0 auto;background:#fff;border-radius:12px;padding:32px">'
        '<p style="margin:0 0 24px;font-size:13px;font-weight:700;letter-spacing:.08em;'
        'text-transform:uppercase;color:#f0642b">FitFo</p>'
        f"{paragraphs}"
        '<p style="margin:32px 0 0;padding-top:16px;border-top:1px solid #eee;'
        'font-size:12px;line-height:1.5;color:#888">'
        "You're receiving this because you have a FitFo account. "
        'Reply with "unsubscribe" to stop receiving these emails.'
        "</p></div></div>"
    )


def send_one(
    *,
    channel: str,
    recipient: str,
    body: str,
    subject: Optional[str] = None,
) -> Dict[str, Any]:
    """Send a single message to one person. Raises on failure."""
    if channel == "sms":
        phone = clean_phone(recipient)
        if not phone:
            raise ValueError("Enter a valid phone number")
        if phone in sms_marketing.opted_out_phones():
            raise ValueError("That number has opted out of FitFo texts.")
        message = telnyx_sms.send_sms(to=phone, body=body)
        return {"recipient": phone, "provider_message_id": message.get("id")}

    address = clean_email(recipient)
    if not address:
        raise ValueError("Enter a valid email address")
    if address in _opted_out_emails():
        raise ValueError("That address has unsubscribed from FitFo email.")
    if not (subject or "").strip():
        raise ValueError("Email needs a subject.")
    result = email_send.send_email(
        to=address,
        subject=subject.strip(),
        html=render_email_html(body, subject=subject.strip()),
        text=body,
    )
    return {"recipient": address, "provider_message_id": result.get("id")}


def _record_campaign(
    *,
    batch_key: str,
    channel: str,
    spec: Dict[str, Any],
    subject: Optional[str],
    body: str,
    recipient_count: int,
    name: Optional[str] = None,
) -> None:
    try:
        get_supabase().table("campaigns").upsert(
            {
                "batch_key": batch_key,
                "name": name,
                "channel": channel,
                "audience": spec,
                "audience_label": describe_audience(spec),
                "subject": subject,
                "body": body,
                "status": "sending",
                "recipient_count": recipient_count,
                "updated_at": _utc_now_iso(),
            },
            on_conflict="batch_key",
        ).execute()
    except Exception:
        _LOG.warning("campaigns: could not record campaign %s", batch_key, exc_info=True)


def _mark_campaign_status(batch_key: str, status: str) -> None:
    try:
        get_supabase().table("campaigns").update(
            {"status": status, "updated_at": _utc_now_iso()}
        ).eq("batch_key", batch_key).execute()
    except Exception:
        _LOG.warning("campaigns: could not update status for %s", batch_key)


def run_campaign(
    *,
    batch_key: str,
    channel: str,
    spec: Dict[str, Any],
    body: str,
    subject: Optional[str] = None,
    limit: Optional[int] = None,
    dry_run: bool = False,
    name: Optional[str] = None,
) -> Dict[str, Any]:
    """Resolve the audience and send. ``dry_run`` resolves + estimates only."""
    if channel not in CHANNELS:
        raise ValueError(f"channel must be one of {CHANNELS}")
    if channel == "email" and not (subject or "").strip():
        raise ValueError("Email campaigns need a subject.")

    recipients = resolve_recipients(channel, spec)
    if limit is not None:
        recipients = recipients[: max(limit, 0)]

    summary: Dict[str, Any] = {
        "batch_key": batch_key,
        "channel": channel,
        "audience_label": describe_audience(spec),
        "recipients": len(recipients),
        "segments_per_message": (
            sms_marketing.estimate_segments(body) if channel == "sms" else None
        ),
        "estimated_cost_usd": estimate_cost_usd(
            channel, recipients=len(recipients), body=body
        ),
        "dry_run": dry_run,
        "sent": 0,
        "failed": 0,
        "skipped": 0,
    }
    if dry_run or not recipients:
        return summary

    supa = get_supabase()
    _record_campaign(
        batch_key=batch_key,
        channel=channel,
        spec=spec,
        subject=subject,
        body=body,
        recipient_count=len(recipients),
        name=name,
    )

    supa.table("campaign_send_log").upsert(
        [
            {
                "batch_key": batch_key,
                "channel": channel,
                "recipient": r["recipient"],
                "user_id": r["profile_id"],
                "subject": subject,
                "body": body,
                "status": "queued",
            }
            for r in recipients
        ],
        on_conflict="batch_key,channel,recipient",
        ignore_duplicates=True,
    ).execute()

    queued: List[Dict[str, Any]] = []
    offset = 0
    while True:
        result = (
            supa.table("campaign_send_log")
            .select("id, recipient")
            .eq("batch_key", batch_key)
            .eq("channel", channel)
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
    delay = _send_delay_seconds(channel)

    for row in queued:
        try:
            sent = send_one(
                channel=channel,
                recipient=row["recipient"],
                body=body,
                subject=subject,
            )
            supa.table("campaign_send_log").update(
                {
                    "status": "sent",
                    "provider_message_id": str(sent.get("provider_message_id") or "")
                    or None,
                    "updated_at": _utc_now_iso(),
                }
            ).eq("id", row["id"]).execute()
            summary["sent"] += 1
        except Exception as exc:
            _LOG.warning(
                "campaign send failed batch=%s to=%s: %s",
                batch_key,
                row["recipient"],
                exc,
            )
            try:
                supa.table("campaign_send_log").update(
                    {
                        "status": "failed",
                        "error": str(exc)[:500],
                        "updated_at": _utc_now_iso(),
                    }
                ).eq("id", row["id"]).execute()
            except Exception:
                _LOG.exception("campaigns: could not record failure")
            summary["failed"] += 1
        time.sleep(delay)

    _mark_campaign_status(batch_key, "failed" if summary["sent"] == 0 else "sent")
    _LOG.info(
        "campaign done batch=%s channel=%s sent=%s failed=%s skipped=%s",
        batch_key,
        channel,
        summary["sent"],
        summary["failed"],
        summary["skipped"],
    )
    return summary


def run_campaign_bg(**kwargs: Any) -> None:
    """BackgroundTasks wrapper — never raises."""
    try:
        run_campaign(**kwargs)
    except Exception:
        _LOG.exception("campaign crashed batch=%s", kwargs.get("batch_key"))
        _mark_campaign_status(str(kwargs.get("batch_key") or ""), "failed")


# ---------------------------------------------------------------------------
# History / status
# ---------------------------------------------------------------------------

def batch_status(batch_key: str) -> Dict[str, Any]:
    supa = get_supabase()
    counts: Dict[str, int] = {}
    offset = 0
    while True:
        result = (
            supa.table("campaign_send_log")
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


def list_campaigns(limit: int = 25) -> List[Dict[str, Any]]:
    """Campaign history, newest first, each with its delivery rollup."""
    try:
        rows = (
            get_supabase()
            .table("campaigns")
            .select(
                "batch_key, name, channel, audience_label, subject, body, status, "
                "recipient_count, created_at, updated_at"
            )
            .order("created_at", desc=True)
            .limit(limit)
            .execute()
            .data
            or []
        )
    except Exception:
        _LOG.info("campaigns: campaigns table unavailable")
        return []
    for row in rows:
        row["by_status"] = batch_status(row["batch_key"])["by_status"]
    return rows


def list_send_log(
    *,
    batch_key: str,
    status: Optional[str] = None,
    limit: int = 50,
    offset: int = 0,
) -> Dict[str, Any]:
    query = (
        get_supabase()
        .table("campaign_send_log")
        .select(
            "recipient, channel, user_id, status, provider_message_id, error, "
            "created_at, updated_at",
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


def tables_ready() -> bool:
    """True when migration 230's tables are reachable."""
    try:
        get_supabase().table("campaign_send_log").select("id").limit(1).execute()
        get_supabase().table("email_opt_outs").select("email").limit(1).execute()
        return True
    except Exception:
        return False
