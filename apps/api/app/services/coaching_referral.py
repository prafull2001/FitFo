"""Trackable coaching referral links — create links, attribute checkouts, compute ARR."""

from __future__ import annotations

import re
import secrets
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Mapping, Optional

from app.services.coaching_db import SupabaseNotConfiguredError, get_coaching_supabase
from app.services.stripe_billing import default_coaching_price_cents

# Coaches/creators promoting coaching keep 70% of attributed ARR (coach dashboard).
COACH_REFERRAL_SHARE_BPS = 7000
# Public creator referrals: flat payout per paid conversion (beta program).
PUBLIC_REFERRAL_PAYOUT_CENTS = 2000
# Processing / card fees withheld from coach ARR share — actual rate is 0–5%.
COACH_PROCESSING_FEE_BPS_MAX = 500

_FORM_STEPS_ORDER = (
    "storefront_land",
    "email_field",
    "name_field",
    "phone_field",
    "checkout_start",
    "stripe_embedded",
    "payment_complete",
)

# Entitlement statuses that count toward ARR (paying or card-on-file presale).
_ARR_STATUSES = frozenset({"active", "past_due", "reserved"})

_PAID_TXN_STATUSES = frozenset({"paid", "partially_refunded"})

_TIMESERIES_DAYS = 30
_INTERACTIONS_DEFAULT_LIMIT = 250
_INTERACTIONS_MAX_LIMIT = 500


def client_ip_from_headers(
    *,
    x_forwarded_for: Optional[str] = None,
    x_real_ip: Optional[str] = None,
    remote_host: Optional[str] = None,
) -> Optional[str]:
    """Best-effort client IP from proxy headers."""
    if x_forwarded_for:
        first = x_forwarded_for.split(",")[0].strip()
        if first:
            return first[:64]
    if x_real_ip:
        clean = x_real_ip.strip()
        if clean:
            return clean[:64]
    if remote_host:
        clean = remote_host.strip()
        if clean:
            return clean[:64]
    return None


def _since_iso(days: Optional[int]) -> Optional[str]:
    """UTC ISO timestamp for filtering exports/analytics, or None for lifetime."""
    if days is None or days <= 0:
        return None
    since = datetime.now(timezone.utc) - timedelta(days=days)
    return since.isoformat()


def _in_period(value: Any, since_iso: Optional[str]) -> bool:
    if not since_iso:
        return True
    if not isinstance(value, str) or not value.strip():
        return False
    text = value.strip()
    if text.endswith("Z"):
        text = f"{text[:-1]}+00:00"
    try:
        parsed = datetime.fromisoformat(text)
    except ValueError:
        return True
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    try:
        since = datetime.fromisoformat(since_iso)
    except ValueError:
        return True
    if since.tzinfo is None:
        since = since.replace(tzinfo=timezone.utc)
    return parsed >= since

# Human-friendly short codes (no 0/O/1/I).
_CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"
_CODE_RE = re.compile(r"^[A-Za-z0-9]{4,24}$")


class ReferralLinkError(Exception):
    def __init__(self, code: str, message: str = "") -> None:
        super().__init__(message or code)
        self.code = code


def _normalize_code(raw: str) -> str:
    return raw.strip().upper()


def _generate_code(length: int = 8) -> str:
    return "".join(secrets.choice(_CODE_ALPHABET) for _ in range(length))


def _unique_code(supa: Any, *, attempts: int = 12) -> str:
    for _ in range(attempts):
        code = _generate_code()
        rows = (
            supa.table("coaching_referral_links")
            .select("id")
            .eq("code", code)
            .limit(1)
            .execute()
            .data
            or []
        )
        if not rows:
            return code
    raise ReferralLinkError("code_generation_failed")


def _first(result: Any) -> Optional[Dict[str, Any]]:
    data = getattr(result, "data", None)
    if isinstance(data, list):
        return data[0] if data else None
    return data


def _resolve_coach(supa: Any, handle: str) -> Dict[str, Any]:
    clean = handle.strip().lower().lstrip("@")
    if not clean:
        raise ReferralLinkError("coach_handle_required")
    coach = _first(
        supa.table("coaching_coaches")
        .select("id, handle, brand_name, name, active")
        .eq("handle", clean)
        .eq("active", True)
        .limit(1)
        .execute()
    )
    if not coach:
        raise ReferralLinkError("coach_not_found")
    return coach


def list_referral_coach_options() -> List[Dict[str, Any]]:
    """Every active coach with a public handle — one row per coach.

    Unlike list_public_coaches (Discover feed), this does not collapse duo
    communities or hide partner coaches. Referral links target a specific
    storefront URL (fitfo.app/<handle>), so Jacob and Nuno must both appear.
    """
    try:
        supa = get_coaching_supabase()
    except SupabaseNotConfiguredError:
        return []

    try:
        rows = (
            supa.table("coaching_coaches")
            .select("id, name, handle, brand_name, photo_url")
            .eq("active", True)
            .not_.is_("handle", "null")
            .neq("handle", "demo")
            .neq("handle", "coach")
            .order("name")
            .execute()
            .data
            or []
        )
    except Exception:
        return []

    out: List[Dict[str, Any]] = []
    for row in rows:
        handle = str(row.get("handle") or "").strip()
        if not handle:
            continue
        out.append(
            {
                "id": str(row["id"]),
                "handle": handle,
                "name": row.get("name") or handle,
                "brand_name": row.get("brand_name"),
                "avatar_url": row.get("photo_url"),
            }
        )
    return out


def find_link_by_code(code: str) -> Optional[Dict[str, Any]]:
    """Look up a referral link by its public code."""
    normalized = _normalize_code(code)
    if not _CODE_RE.match(normalized):
        return None
    try:
        supa = get_coaching_supabase()
    except SupabaseNotConfiguredError:
        return None
    return _first(
        supa.table("coaching_referral_links")
        .select("id, code, label, creator_name, creator_email, coach_id, coach_handle, created_at")
        .eq("code", normalized)
        .limit(1)
        .execute()
    )


def create_referral_link(
    *,
    label: str,
    creator_name: str,
    coach_handle: str,
    creator_email: Optional[str] = None,
) -> Dict[str, Any]:
    """Mint a new trackable referral link for a coach storefront."""
    clean_label = label.strip()
    clean_name = creator_name.strip()
    clean_email = (creator_email or "").strip().lower() or None

    if not clean_label:
        raise ReferralLinkError("label_required")
    if not clean_name:
        raise ReferralLinkError("creator_name_required")

    supa = get_coaching_supabase()
    coach = _resolve_coach(supa, coach_handle)
    code = _unique_code(supa)

    row = {
        "code": code,
        "label": clean_label,
        "creator_name": clean_name,
        "creator_email": clean_email,
        "coach_id": coach["id"],
        "coach_handle": coach["handle"],
    }
    inserted = supa.table("coaching_referral_links").insert(row).execute().data
    if not inserted:
        raise ReferralLinkError("create_failed")
    return _link_payload(inserted[0])


def _link_payload(link: Mapping[str, Any], *, stats: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    from app.services.stripe_billing import public_web_url

    handle = str(link.get("coach_handle") or "").strip()
    code = str(link.get("code") or "")
    base = public_web_url().rstrip("/")
    url = f"{base}/{handle}?ref={code}" if handle and code else ""
    out: Dict[str, Any] = {
        "id": str(link["id"]),
        "code": code,
        "label": link.get("label"),
        "creator_name": link.get("creator_name"),
        "creator_email": link.get("creator_email"),
        "coach_id": str(link.get("coach_id") or ""),
        "coach_handle": handle,
        "url": url,
        "created_at": link.get("created_at"),
    }
    if stats is not None:
        out["stats"] = stats
    return out


def _empty_link_stats() -> Dict[str, Any]:
    return {
        "clicks": 0,
        "signups": 0,
        "payments": 0,
        "payment_volume_cents": 0,
        "active_subscribers": 0,
        "mrr_cents": 0,
        "arr_cents": 0,
        "your_cut_cents": 0,
        "share_bps": COACH_REFERRAL_SHARE_BPS,
    }


def record_referral_click(
    *,
    code: str,
    coach_handle: Optional[str] = None,
    referrer: Optional[str] = None,
    session_id: Optional[str] = None,
    device_type: Optional[str] = None,
    country_code: Optional[str] = None,
    region: Optional[str] = None,
    timezone: Optional[str] = None,
    duration_seconds: Optional[int] = None,
    ip_address: Optional[str] = None,
) -> bool:
    """Record a storefront visit with ?ref=<code>. Returns True when stored."""
    link = find_link_by_code(code)
    if not link:
        return False

    clean_handle = (coach_handle or "").strip().lower().lstrip("@") or None
    clean_referrer = (referrer or "").strip()[:500] or None
    clean_session = (session_id or "").strip()[:64] or None
    clean_device = (device_type or "").strip()[:32] or None
    clean_country = (country_code or "").strip().upper()[:8] or None
    clean_region = (region or "").strip()[:64] or None
    clean_tz = (timezone or "").strip()[:64] or None
    dwell = int(duration_seconds) if duration_seconds is not None and duration_seconds >= 0 else None
    clean_ip = (ip_address or "").strip()[:64] or None

    try:
        supa = get_coaching_supabase()
        row: Dict[str, Any] = {
            "referral_link_id": link["id"],
            "code": link["code"],
            "coach_handle": clean_handle,
            "referrer": clean_referrer,
        }
        if clean_session:
            row["session_id"] = clean_session
        if clean_device:
            row["device_type"] = clean_device
        if clean_country:
            row["country_code"] = clean_country
        if clean_region:
            row["region"] = clean_region
        if clean_tz:
            row["timezone"] = clean_tz
        if dwell is not None:
            row["duration_seconds"] = dwell
        if clean_ip:
            row["ip_address"] = clean_ip
        supa.table("coaching_referral_clicks").insert(row).execute()
        if clean_session:
            record_referral_event(
                code=code,
                session_id=clean_session,
                event_type="click",
                step="storefront_land",
                device_type=clean_device,
                country_code=clean_country,
                region=clean_region,
                timezone=clean_tz,
                duration_seconds=dwell,
                ip_address=clean_ip,
            )
        return True
    except Exception:
        return False


def record_referral_event(
    *,
    code: str,
    session_id: str,
    event_type: str,
    step: Optional[str] = None,
    duration_seconds: Optional[int] = None,
    device_type: Optional[str] = None,
    country_code: Optional[str] = None,
    region: Optional[str] = None,
    timezone: Optional[str] = None,
    metadata: Optional[Mapping[str, Any]] = None,
    ip_address: Optional[str] = None,
) -> bool:
    """Record a funnel event for a referral session."""
    link = find_link_by_code(code)
    if not link:
        return False

    clean_session = session_id.strip()[:64]
    if not clean_session:
        return False

    clean_type = (event_type or "").strip()[:40] or "event"
    clean_step = (step or "").strip()[:64] or None
    dwell = int(duration_seconds) if duration_seconds is not None and duration_seconds >= 0 else None
    clean_ip = (ip_address or "").strip()[:64] or None

    try:
        supa = get_coaching_supabase()
        supa.table("coaching_referral_events").insert(
            {
                "session_id": clean_session,
                "referral_link_id": link["id"],
                "code": link["code"],
                "event_type": clean_type,
                "step": clean_step,
                "duration_seconds": dwell,
                "device_type": (device_type or "").strip()[:32] or None,
                "country_code": (country_code or "").strip().upper()[:8] or None,
                "region": (region or "").strip()[:64] or None,
                "timezone": (timezone or "").strip()[:64] or None,
                "metadata": dict(metadata) if isinstance(metadata, Mapping) else {},
                "ip_address": clean_ip,
            }
        ).execute()
        return True
    except Exception:
        return False


def _converters_for_links(
    links: List[Mapping[str, Any]],
    *,
    payout_cents: int = PUBLIC_REFERRAL_PAYOUT_CENTS,
) -> List[Dict[str, Any]]:
    """Paid conversions attributed to referral links, with buyer names."""
    if not links:
        return []

    link_by_id = {str(link["id"]): link for link in links if link.get("id")}
    link_ids = list(link_by_id.keys())
    supa = get_coaching_supabase()

    entitlements: List[Dict[str, Any]] = []
    try:
        entitlements = (
            supa.table("coaching_entitlements")
            .select("id, referral_link_id, client_id, email, status, created_at, granted_at")
            .in_("referral_link_id", link_ids)
            .execute()
            .data
            or []
        )
    except Exception:
        return []

    ent_ids = [str(e["id"]) for e in entitlements if e.get("id")]
    if not ent_ids:
        return []

    paid_ent_ids: set[str] = set()
    paid_at_by_ent: Dict[str, str] = {}
    try:
        txn_rows = (
            supa.table("coaching_transactions")
            .select("entitlement_id, status, created_at")
            .in_("entitlement_id", ent_ids)
            .execute()
            .data
            or []
        )
        for row in txn_rows:
            if str(row.get("status") or "") not in _PAID_TXN_STATUSES:
                continue
            eid = str(row.get("entitlement_id") or "")
            if not eid:
                continue
            paid_ent_ids.add(eid)
            ts = str(row.get("created_at") or "")
            if ts and (eid not in paid_at_by_ent or ts < paid_at_by_ent[eid]):
                paid_at_by_ent[eid] = ts
    except Exception:
        pass

    client_ids = list(
        {str(e["client_id"]) for e in entitlements if e.get("client_id") and str(e["id"]) in paid_ent_ids}
    )
    clients_by_id: Dict[str, Dict[str, Any]] = {}
    if client_ids:
        try:
            client_rows = (
                supa.table("coaching_clients")
                .select("id, name, preferred_name, email")
                .in_("id", client_ids)
                .execute()
                .data
                or []
            )
            clients_by_id = {str(r["id"]): r for r in client_rows if r.get("id")}
        except Exception:
            clients_by_id = {}

    out: List[Dict[str, Any]] = []
    for ent in entitlements:
        eid = str(ent.get("id") or "")
        lid = str(ent.get("referral_link_id") or "")
        if eid not in paid_ent_ids or lid not in link_by_id:
            continue
        link = link_by_id[lid]
        client = clients_by_id.get(str(ent.get("client_id") or ""), {})
        name = (
            (client.get("preferred_name") or client.get("name") or "").strip()
            or (ent.get("email") or "").split("@")[0]
            or "Customer"
        )
        converted_at = paid_at_by_ent.get(eid) or ent.get("granted_at") or ent.get("created_at")
        out.append(
            {
                "entitlement_id": eid,
                "name": name,
                "email": ent.get("email"),
                "link_id": lid,
                "link_label": link.get("label"),
                "link_code": link.get("code"),
                "coach_handle": link.get("coach_handle"),
                "converted_at": converted_at,
                "payout_cents": payout_cents,
            }
        )

    out.sort(key=lambda row: str(row.get("converted_at") or ""), reverse=True)
    return out


def _filter_converters_since(
    converters: List[Dict[str, Any]],
    *,
    since_days: Optional[int] = None,
) -> List[Dict[str, Any]]:
    since_iso = _since_iso(since_days)
    if not since_iso:
        return converters
    return [row for row in converters if _in_period(row.get("converted_at"), since_iso)]


def _behavior_analytics_for_links(
    link_ids: List[str],
    *,
    since_days: Optional[int] = None,
) -> Dict[str, Any]:
    """Aggregate funnel telemetry for charts."""
    empty_steps = [
        {"step": step, "sessions": 0, "drop_pct": 0.0}
        for step in _FORM_STEPS_ORDER
    ]
    if not link_ids:
        return {
            "sessions": 0,
            "avg_dwell_seconds": 0.0,
            "devices": [],
            "countries": [],
            "form_steps": empty_steps,
            "hangups": [],
        }

    supa = get_coaching_supabase()
    since_iso = _since_iso(since_days)
    events: List[Dict[str, Any]] = []
    clicks: List[Dict[str, Any]] = []
    try:
        q = (
            supa.table("coaching_referral_events")
            .select(
                "session_id, event_type, step, duration_seconds, device_type, country_code, region, created_at"
            )
            .in_("referral_link_id", link_ids)
        )
        if since_iso:
            q = q.gte("created_at", since_iso)
        events = q.execute().data or []
    except Exception:
        events = []
    try:
        q = (
            supa.table("coaching_referral_clicks")
            .select(
                "session_id, duration_seconds, device_type, country_code, region, clicked_at"
            )
            .in_("referral_link_id", link_ids)
        )
        if since_iso:
            q = q.gte("clicked_at", since_iso)
        clicks = q.execute().data or []
    except Exception:
        clicks = []

    sessions = {
        str(row.get("session_id"))
        for row in events + clicks
        if row.get("session_id")
    }

    dwell_values: List[int] = []
    for row in events + clicks:
        dwell = row.get("duration_seconds")
        if isinstance(dwell, int) and dwell > 0:
            dwell_values.append(dwell)
        elif isinstance(dwell, float) and dwell > 0:
            dwell_values.append(int(dwell))

    device_counts: Dict[str, int] = {}
    country_counts: Dict[str, int] = {}
    for row in events + clicks:
        device = str(row.get("device_type") or "unknown").strip().lower() or "unknown"
        device_counts[device] = device_counts.get(device, 0) + 1
        country = str(row.get("country_code") or "unknown").strip().upper() or "unknown"
        country_counts[country] = country_counts.get(country, 0) + 1

    step_sessions: Dict[str, set[str]] = {step: set() for step in _FORM_STEPS_ORDER}
    for row in events:
        step = str(row.get("step") or "").strip()
        sid = str(row.get("session_id") or "")
        if step in step_sessions and sid:
            step_sessions[step].add(sid)
    # Clicks without events still count as storefront land.
    for row in clicks:
        sid = str(row.get("session_id") or "")
        if sid:
            step_sessions["storefront_land"].add(sid)

    form_steps: List[Dict[str, Any]] = []
    prev_count = 0
    for step in _FORM_STEPS_ORDER:
        count = len(step_sessions[step])
        drop_pct = 0.0
        if prev_count > 0:
            drop_pct = round(max(0.0, (prev_count - count) / prev_count * 100), 1)
        form_steps.append({"step": step, "sessions": count, "drop_pct": drop_pct})
        if count > 0:
            prev_count = count

    hangups = sorted(
        [s for s in form_steps if s["drop_pct"] >= 15 and s["sessions"] > 0],
        key=lambda item: item["drop_pct"],
        reverse=True,
    )[:3]

    return {
        "sessions": len(sessions),
        "avg_dwell_seconds": round(sum(dwell_values) / len(dwell_values), 1) if dwell_values else 0.0,
        "devices": [
            {"label": label, "count": count}
            for label, count in sorted(device_counts.items(), key=lambda x: x[1], reverse=True)
        ],
        "countries": [
            {"label": label, "count": count}
            for label, count in sorted(country_counts.items(), key=lambda x: x[1], reverse=True)
        ],
        "form_steps": form_steps,
        "hangups": hangups,
    }


def _coach_payout_estimate(gross_cut_cents: int) -> Dict[str, Any]:
    return {
        "gross_cut_cents": gross_cut_cents,
        "net_cut_low_cents": gross_cut_cents,
        "net_cut_high_cents": (gross_cut_cents * (10_000 - COACH_PROCESSING_FEE_BPS_MAX)) // 10_000,
        "processing_fee_bps_max": COACH_PROCESSING_FEE_BPS_MAX,
    }


def _apply_coach_payout_estimates(totals: Dict[str, Any]) -> Dict[str, Any]:
    gross = int(totals.get("your_cut_cents") or 0)
    totals = {**totals, **_coach_payout_estimate(gross)}
    return totals


def build_payout_csv(converters: List[Mapping[str, Any]], *, creator_email: str) -> str:
    import csv
    import io

    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(
        [
            "creator_email",
            "referral_code",
            "link_label",
            "coach_handle",
            "converter_name",
            "converter_email",
            "converted_at",
            "payout_usd",
        ]
    )
    for row in converters:
        writer.writerow(
            [
                creator_email,
                row.get("link_code"),
                row.get("link_label"),
                row.get("coach_handle"),
                row.get("name"),
                row.get("email"),
                row.get("converted_at"),
                f"{int(row.get('payout_cents') or PUBLIC_REFERRAL_PAYOUT_CENTS) / 100:.2f}",
            ]
        )
    return buf.getvalue()


def build_master_csv(
    *,
    links: List[Mapping[str, Any]],
    converters: List[Mapping[str, Any]],
    link_ids: List[str],
    owner_label: str,
    since_days: Optional[int] = None,
) -> str:
    import csv
    import io

    supa = get_coaching_supabase()
    since_iso = _since_iso(since_days)
    events: List[Dict[str, Any]] = []
    clicks: List[Dict[str, Any]] = []
    if link_ids:
        try:
            q = (
                supa.table("coaching_referral_events")
                .select(
                    "session_id, code, event_type, step, duration_seconds, device_type, "
                    "country_code, region, timezone, created_at"
                )
                .in_("referral_link_id", link_ids)
                .order("created_at", desc=False)
            )
            if since_iso:
                q = q.gte("created_at", since_iso)
            events = q.execute().data or []
        except Exception:
            events = []
        try:
            q = (
                supa.table("coaching_referral_clicks")
                .select(
                    "session_id, code, device_type, country_code, region, timezone, "
                    "duration_seconds, referrer, clicked_at"
                )
                .in_("referral_link_id", link_ids)
                .order("clicked_at", desc=False)
            )
            if since_iso:
                q = q.gte("clicked_at", since_iso)
            clicks = q.execute().data or []
        except Exception:
            clicks = []

    converters = _filter_converters_since(
        [dict(row) for row in converters],
        since_days=since_days,
    )

    link_labels = {str(l["id"]): l.get("label") for l in links if l.get("id")}

    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(
        [
            "row_type",
            "owner",
            "link_label",
            "code",
            "session_id",
            "event_type",
            "step",
            "duration_seconds",
            "device_type",
            "country_code",
            "region",
            "timezone",
            "referrer",
            "converter_name",
            "converter_email",
            "converted_at",
            "payout_usd",
            "timestamp",
        ]
    )
    for row in clicks:
        writer.writerow(
            [
                "click",
                owner_label,
                "",
                row.get("code"),
                row.get("session_id"),
                "click",
                "storefront_land",
                row.get("duration_seconds"),
                row.get("device_type"),
                row.get("country_code"),
                row.get("region"),
                row.get("timezone"),
                row.get("referrer"),
                "",
                "",
                "",
                "",
                row.get("clicked_at"),
            ]
        )
    for row in events:
        writer.writerow(
            [
                "event",
                owner_label,
                "",
                row.get("code"),
                row.get("session_id"),
                row.get("event_type"),
                row.get("step"),
                row.get("duration_seconds"),
                row.get("device_type"),
                row.get("country_code"),
                row.get("region"),
                row.get("timezone"),
                "",
                "",
                "",
                "",
                "",
                row.get("created_at"),
            ]
        )
    for row in converters:
        writer.writerow(
            [
                "conversion",
                owner_label,
                row.get("link_label"),
                row.get("link_code"),
                "",
                "conversion",
                "payment_complete",
                "",
                "",
                "",
                "",
                "",
                "",
                row.get("name"),
                row.get("email"),
                row.get("converted_at"),
                f"{int(row.get('payout_cents') or PUBLIC_REFERRAL_PAYOUT_CENTS) / 100:.2f}",
                row.get("converted_at"),
            ]
        )
    return buf.getvalue()


def _day_key(value: Any) -> Optional[str]:
    if not isinstance(value, str) or not value.strip():
        return None
    text = value.strip()
    if text.endswith("Z"):
        text = f"{text[:-1]}+00:00"
    try:
        parsed = datetime.fromisoformat(text)
    except ValueError:
        return text[:10] if len(text) >= 10 else None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc).date().isoformat()


def _timeseries_days(count: int = _TIMESERIES_DAYS) -> List[str]:
    today = datetime.now(timezone.utc).date()
    return [(today - timedelta(days=offset)).isoformat() for offset in range(count - 1, -1, -1)]


def _timeseries_for_links(
    link_ids: List[str],
    *,
    since_days: Optional[int] = None,
) -> Dict[str, Any]:
    """Daily clicks, payments, and revenue for a rolling window."""
    window = since_days if since_days and since_days > 0 else _TIMESERIES_DAYS
    days = _timeseries_days(window)
    if not link_ids:
        return {
            "days": days,
            "clicks": [0] * len(days),
            "payments": [0] * len(days),
            "revenue_cents": [0] * len(days),
        }

    day_index = {day: idx for idx, day in enumerate(days)}
    since = f"{days[0]}T00:00:00+00:00"
    clicks = [0] * len(days)
    payments = [0] * len(days)
    revenue = [0] * len(days)

    supa = get_coaching_supabase()

    try:
        click_rows = (
            supa.table("coaching_referral_clicks")
            .select("clicked_at")
            .in_("referral_link_id", link_ids)
            .gte("clicked_at", since)
            .execute()
            .data
            or []
        )
        for row in click_rows:
            key = _day_key(row.get("clicked_at"))
            if key and key in day_index:
                clicks[day_index[key]] += 1
    except Exception:
        pass

    entitlements: List[Dict[str, Any]] = []
    try:
        entitlements = (
            supa.table("coaching_entitlements")
            .select("id, referral_link_id")
            .in_("referral_link_id", link_ids)
            .execute()
            .data
            or []
        )
    except Exception:
        entitlements = []

    ent_to_link = {
        str(row["id"]): str(row["referral_link_id"])
        for row in entitlements
        if row.get("id") and row.get("referral_link_id")
    }
    ent_ids = list(ent_to_link.keys())

    if ent_ids:
        try:
            txn_rows = (
                supa.table("coaching_transactions")
                .select("entitlement_id, gross_cents, status, created_at")
                .in_("entitlement_id", ent_ids)
                .gte("created_at", since)
                .execute()
                .data
                or []
            )
            for row in txn_rows:
                if str(row.get("status") or "") not in _PAID_TXN_STATUSES:
                    continue
                key = _day_key(row.get("created_at"))
                if not key or key not in day_index:
                    continue
                idx = day_index[key]
                payments[idx] += 1
                revenue[idx] += int(row.get("gross_cents") or 0)
        except Exception:
            pass

    return {
        "days": days,
        "clicks": clicks,
        "payments": payments,
        "revenue_cents": revenue,
    }


def _mrr_cents_for_entitlement(
    ent: Mapping[str, Any],
    *,
    offer_prices: Mapping[str, int],
    txn_prices: Mapping[str, int],
    coach_default_cents: int,
) -> int:
    ent_id = str(ent.get("id") or "")
    offer_id = str(ent.get("offer_id") or "")
    if ent_id and ent_id in txn_prices and txn_prices[ent_id] > 0:
        return txn_prices[ent_id]
    if offer_id and offer_id in offer_prices and offer_prices[offer_id] > 0:
        return offer_prices[offer_id]
    return coach_default_cents


def _stats_for_links(links: List[Mapping[str, Any]]) -> Dict[str, Dict[str, Any]]:
    """Compute signups, active subs, ARR, and 70% earnings per link id."""
    if not links:
        return {}

    link_ids = [str(link["id"]) for link in links]
    coach_ids = list({str(link["coach_id"]) for link in links if link.get("coach_id")})

    supa = get_coaching_supabase()

    entitlements: List[Dict[str, Any]] = []
    try:
        entitlements = (
            supa.table("coaching_entitlements")
            .select("id, referral_link_id, status, offer_id, coach_id")
            .in_("referral_link_id", link_ids)
            .execute()
            .data
            or []
        )
    except Exception:
        entitlements = []

    ent_ids = [str(e["id"]) for e in entitlements if e.get("id")]
    offer_ids = list({str(e["offer_id"]) for e in entitlements if e.get("offer_id")})

    offer_prices: Dict[str, int] = {}
    if offer_ids:
        try:
            rows = (
                supa.table("coaching_offers")
                .select("id, amount_cents, billing_interval")
                .in_("id", offer_ids)
                .execute()
                .data
                or []
            )
            for row in rows:
                cents = int(row.get("amount_cents") or 0)
                interval = str(row.get("billing_interval") or "month")
                if interval == "year" and cents > 0:
                    cents = cents // 12
                if cents > 0:
                    offer_prices[str(row["id"])] = cents
        except Exception:
            pass

    txn_prices: Dict[str, int] = {}
    payment_counts: Dict[str, int] = {lid: 0 for lid in link_ids}
    payment_volume: Dict[str, int] = {lid: 0 for lid in link_ids}
    if ent_ids:
        try:
            rows = (
                supa.table("coaching_transactions")
                .select("entitlement_id, gross_cents, kind, status")
                .in_("entitlement_id", ent_ids)
                .execute()
                .data
                or []
            )
            ent_to_link = {
                str(e["id"]): str(e.get("referral_link_id") or "")
                for e in entitlements
                if e.get("id")
            }
            for row in rows:
                eid = str(row.get("entitlement_id") or "")
                lid = ent_to_link.get(eid, "")
                if not lid or lid not in payment_counts:
                    continue
                status = str(row.get("status") or "")
                if status not in _PAID_TXN_STATUSES:
                    continue
                gross = int(row.get("gross_cents") or 0)
                payment_counts[lid] += 1
                payment_volume[lid] += gross
                if eid and eid not in txn_prices and gross > 0:
                    kind = str(row.get("kind") or "")
                    if kind in {"subscription_initial", "subscription_renewal", "one_time"}:
                        txn_prices[eid] = gross
        except Exception:
            pass

    click_counts: Dict[str, int] = {lid: 0 for lid in link_ids}
    try:
        click_rows = (
            supa.table("coaching_referral_clicks")
            .select("referral_link_id")
            .in_("referral_link_id", link_ids)
            .execute()
            .data
            or []
        )
        for row in click_rows:
            lid = str(row.get("referral_link_id") or "")
            if lid in click_counts:
                click_counts[lid] += 1
    except Exception:
        pass

    coach_defaults: Dict[str, int] = {cid: default_coaching_price_cents() for cid in coach_ids}
    if coach_ids:
        try:
            rows = (
                supa.table("coaching_offers")
                .select("coach_id, amount_cents, billing_interval")
                .in_("coach_id", coach_ids)
                .eq("active", True)
                .gt("amount_cents", 0)
                .order("amount_cents", desc=False)
                .execute()
                .data
                or []
            )
            for row in rows:
                cid = str(row.get("coach_id") or "")
                if cid and cid not in coach_defaults:
                    continue
                if cid in coach_defaults and coach_defaults[cid] != default_coaching_price_cents():
                    continue
                cents = int(row.get("amount_cents") or 0)
                interval = str(row.get("billing_interval") or "month")
                if interval == "year" and cents > 0:
                    cents = cents // 12
                if cents > 0:
                    coach_defaults[cid] = cents
        except Exception:
            pass

    stats_by_link: Dict[str, Dict[str, Any]] = {
        lid: _empty_link_stats() for lid in link_ids
    }

    for lid in link_ids:
        stats_by_link[lid]["clicks"] = click_counts.get(lid, 0)
        stats_by_link[lid]["payments"] = payment_counts.get(lid, 0)
        stats_by_link[lid]["payment_volume_cents"] = payment_volume.get(lid, 0)

    for ent in entitlements:
        lid = str(ent.get("referral_link_id") or "")
        if lid not in stats_by_link:
            continue
        stats_by_link[lid]["signups"] += 1
        status = str(ent.get("status") or "")
        if status not in _ARR_STATUSES:
            continue
        coach_id = str(ent.get("coach_id") or "")
        mrr = _mrr_cents_for_entitlement(
            ent,
            offer_prices=offer_prices,
            txn_prices=txn_prices,
            coach_default_cents=coach_defaults.get(coach_id, default_coaching_price_cents()),
        )
        stats_by_link[lid]["active_subscribers"] += 1
        stats_by_link[lid]["mrr_cents"] += mrr

    for lid, stats in stats_by_link.items():
        arr = int(stats["mrr_cents"]) * 12
        stats["arr_cents"] = arr
        stats["your_cut_cents"] = (arr * COACH_REFERRAL_SHARE_BPS) // 10_000

    return stats_by_link


def list_referral_links(
    *,
    creator_email: Optional[str] = None,
    coach_handle: Optional[str] = None,
    code: Optional[str] = None,
) -> List[Dict[str, Any]]:
    supa = get_coaching_supabase()
    q = supa.table("coaching_referral_links").select(
        "id, code, label, creator_name, creator_email, coach_id, coach_handle, created_at"
    )
    if code:
        q = q.eq("code", _normalize_code(code))
    elif creator_email:
        q = q.eq("creator_email", creator_email.strip().lower())
    elif coach_handle:
        clean_handle = coach_handle.strip().lower().lstrip("@")
        if not clean_handle:
            return []
        q = q.eq("coach_handle", clean_handle)
    else:
        return []

    rows = q.order("created_at", desc=True).limit(200).execute().data or []
    stats = _stats_for_links(rows)
    return [_link_payload(row, stats=stats.get(str(row["id"]))) for row in rows]


def _sum_link_totals(links: List[Dict[str, Any]]) -> Dict[str, Any]:
    totals = {
        **_empty_link_stats(),
        "link_count": len(links),
    }
    for link in links:
        stats = link.get("stats") or {}
        totals["clicks"] += int(stats.get("clicks") or 0)
        totals["signups"] += int(stats.get("signups") or 0)
        totals["payments"] += int(stats.get("payments") or 0)
        totals["payment_volume_cents"] += int(stats.get("payment_volume_cents") or 0)
        totals["active_subscribers"] += int(stats.get("active_subscribers") or 0)
        totals["mrr_cents"] += int(stats.get("mrr_cents") or 0)
        totals["arr_cents"] += int(stats.get("arr_cents") or 0)
        totals["your_cut_cents"] += int(stats.get("your_cut_cents") or 0)
    return totals


def _funnel_from_totals(totals: Mapping[str, Any]) -> Dict[str, Any]:
    clicks = int(totals.get("clicks") or 0)
    signups = int(totals.get("signups") or 0)
    payments = int(totals.get("payments") or 0)
    return {
        "clicks": clicks,
        "signups": signups,
        "payments": payments,
        "click_to_signup_pct": round((signups / clicks * 100) if clicks else 0.0, 1),
        "signup_to_payment_pct": round((payments / signups * 100) if signups else 0.0, 1),
    }


def get_referral_dashboard(
    *,
    creator_email: Optional[str] = None,
    link_id: Optional[str] = None,
) -> Dict[str, Any]:
    """Aggregate dashboard for a creator's referral links."""
    email = (creator_email or "").strip().lower()
    if not email:
        raise ReferralLinkError("creator_email_required")

    links = list_referral_links(creator_email=email)
    if link_id:
        links = [link for link in links if str(link.get("id")) == str(link_id)]
    link_ids = [str(link["id"]) for link in links]
    totals = _sum_link_totals(links)
    timeseries = _timeseries_for_links(link_ids)
    converters = _converters_for_links(links)
    analytics = _behavior_analytics_for_links(link_ids)

    return {
        "view": "creator",
        "scope": "link" if link_id else "all",
        "scoped_link_id": link_id,
        "creator_email": email,
        "payout_model": "flat_per_conversion",
        "payout_per_conversion_cents": PUBLIC_REFERRAL_PAYOUT_CENTS,
        "total_payout_cents": len(converters) * PUBLIC_REFERRAL_PAYOUT_CENTS,
        "converters": converters,
        "analytics": analytics,
        "share_bps": COACH_REFERRAL_SHARE_BPS,
        "share_percent": COACH_REFERRAL_SHARE_BPS / 100,
        "totals": totals,
        "funnel": _funnel_from_totals(totals),
        "timeseries": timeseries,
        "links": links,
    }


def get_coach_referral_dashboard(
    *,
    coach_handle: str,
    viewer_email: str,
    link_id: Optional[str] = None,
) -> Dict[str, Any]:
    """Coach storefront view: own promo links vs other creators' links to this page."""
    clean_handle = coach_handle.strip().lower().lstrip("@")
    email = viewer_email.strip().lower()
    if not clean_handle:
        raise ReferralLinkError("coach_handle_required")
    if not email:
        raise ReferralLinkError("creator_email_required")

    all_links = list_referral_links(coach_handle=clean_handle)
    if link_id:
        all_links = [link for link in all_links if str(link.get("id")) == str(link_id)]

    own_links = [
        link
        for link in all_links
        if (link.get("creator_email") or "").strip().lower() == email
    ]
    partner_links = [
        link
        for link in all_links
        if (link.get("creator_email") or "").strip().lower() != email
    ]

    if link_id:
        own_links = [link for link in own_links if str(link.get("id")) == str(link_id)]
        partner_links = [link for link in partner_links if str(link.get("id")) == str(link_id)]

    own_totals = _sum_link_totals(own_links)
    partner_totals = _sum_link_totals(partner_links)
    combined_totals = _sum_link_totals(all_links)

    own_link_ids = [str(link["id"]) for link in own_links]
    all_link_ids = [str(link["id"]) for link in all_links]
    analytics = _behavior_analytics_for_links(all_link_ids)

    payload: Dict[str, Any] = {
        "view": "coach",
        "scope": "link" if link_id else "all",
        "scoped_link_id": link_id,
        "coach_handle": clean_handle,
        "viewer_email": email,
        "payout_model": "arr_share",
        "processing_fee_bps_max": COACH_PROCESSING_FEE_BPS_MAX,
        "share_bps": COACH_REFERRAL_SHARE_BPS,
        "share_percent": COACH_REFERRAL_SHARE_BPS / 100,
        "totals": combined_totals,
        "funnel": _funnel_from_totals(combined_totals),
        "timeseries": _timeseries_for_links(all_link_ids),
        "analytics": analytics,
        "links": own_links,
        "partner_links": partner_links,
    }

    if link_id:
        return payload

    payload.update(
        {
            "own_totals": _apply_coach_payout_estimates(own_totals),
            "partner_totals": partner_totals,
            "own_funnel": _funnel_from_totals(own_totals),
            "partner_funnel": _funnel_from_totals(partner_totals),
            "own_timeseries": _timeseries_for_links(own_link_ids),
        }
    )
    return payload


def resolve_referral_link_id(code: Optional[str]) -> Optional[str]:
    """Resolve a checkout referral code to a link id, or None if invalid."""
    if not code:
        return None
    link = find_link_by_code(code)
    return str(link["id"]) if link else None


def stamp_entitlement_referral(
    entitlement_id: str,
    referral_code: Optional[str],
) -> None:
    """Attach a referral link to an entitlement after checkout."""
    link_id = resolve_referral_link_id(referral_code)
    if not link_id:
        return
    try:
        supa = get_coaching_supabase()
        supa.table("coaching_entitlements").update(
            {"referral_link_id": link_id}
        ).eq("id", entitlement_id).execute()
    except Exception:
        pass


def export_creator_payout_csv(
    *,
    creator_email: str,
    since_days: Optional[int] = None,
    link_id: Optional[str] = None,
) -> str:
    email = creator_email.strip().lower()
    links = list_referral_links(creator_email=email)
    if link_id:
        links = [link for link in links if str(link.get("id")) == str(link_id)]
    converters = _filter_converters_since(
        _converters_for_links(links),
        since_days=since_days,
    )
    return build_payout_csv(converters, creator_email=email)


def export_dashboard_master_csv(
    *,
    creator_email: Optional[str] = None,
    coach_handle: Optional[str] = None,
    viewer_email: Optional[str] = None,
    since_days: Optional[int] = None,
    link_id: Optional[str] = None,
) -> str:
    if coach_handle and viewer_email:
        dashboard = get_coach_referral_dashboard(
            coach_handle=coach_handle,
            viewer_email=viewer_email,
            link_id=link_id,
        )
        all_links = (dashboard.get("links") or []) + (dashboard.get("partner_links") or [])
        if link_id:
            all_links = [link for link in all_links if str(link.get("id")) == str(link_id)]
        link_ids = [str(link["id"]) for link in all_links if link.get("id")]
        owner = f"coach:{dashboard.get('coach_handle')}"
        converters = _converters_for_links(all_links)
    elif creator_email:
        dashboard = get_referral_dashboard(creator_email=creator_email, link_id=link_id)
        all_links = dashboard.get("links") or []
        link_ids = [str(link["id"]) for link in all_links if link.get("id")]
        owner = dashboard.get("creator_email") or creator_email
        converters = dashboard.get("converters") or []
    else:
        raise ReferralLinkError("creator_email_required")

    return build_master_csv(
        links=all_links,
        converters=converters,
        link_ids=link_ids,
        owner_label=str(owner),
        since_days=since_days,
    )


def export_admin_master_csv(
    *,
    creator_email: Optional[str] = None,
    coach_handle: Optional[str] = None,
    viewer_email: Optional[str] = None,
    link_id: Optional[str] = None,
    all_links: bool = False,
    since_days: Optional[int] = None,
) -> str:
    """Admin CSV export for any scope (master, coach page, creator, coach-as-creator)."""
    if creator_email or (coach_handle and viewer_email):
        return export_dashboard_master_csv(
            creator_email=creator_email,
            coach_handle=coach_handle,
            viewer_email=viewer_email,
            link_id=link_id,
            since_days=since_days,
        )
    if coach_handle:
        dashboard = get_admin_coach_referral_dashboard(coach_handle)
        all_links_rows = dashboard.get("links") or []
        if link_id:
            all_links_rows = [
                link for link in all_links_rows if str(link.get("id")) == str(link_id)
            ]
        link_ids = [str(link["id"]) for link in all_links_rows if link.get("id")]
        converters = _filter_converters_since(
            dashboard.get("converters") or [],
            since_days=since_days,
        )
        return build_master_csv(
            links=all_links_rows,
            converters=converters,
            link_ids=link_ids,
            owner_label=f"coach:{dashboard.get('coach_handle')}",
            since_days=since_days,
        )
    if all_links or not (creator_email or coach_handle or link_id):
        links = list_all_referral_links()
        if link_id:
            links = [link for link in links if str(link.get("id")) == str(link_id)]
        link_ids = [str(link["id"]) for link in links if link.get("id")]
        converters = _filter_converters_since(
            _converters_for_links(links),
            since_days=since_days,
        )
        return build_master_csv(
            links=links,
            converters=converters,
            link_ids=link_ids,
            owner_label="admin:all",
            since_days=since_days,
        )
    raise ReferralLinkError("creator_email_required")


def _interaction_identity(row: Mapping[str, Any]) -> str:
    ip = str(row.get("ip_address") or "").strip()
    if ip:
        return ip
    session = str(row.get("session_id") or "").strip()
    if session:
        return f"sess:{session[:10]}"
    return "unknown"


def _interaction_line_fields(row: Mapping[str, Any]) -> Dict[str, Any]:
    geo_parts = [
        str(row.get("country_code") or "").strip().upper(),
        str(row.get("region") or "").strip(),
    ]
    geo = "/".join(part for part in geo_parts if part) or None
    return {
        "id": str(row.get("id") or ""),
        "kind": str(row.get("kind") or "event"),
        "occurred_at": row.get("occurred_at"),
        "identity": _interaction_identity(row),
        "ip_address": row.get("ip_address"),
        "session_id": row.get("session_id"),
        "code": row.get("code"),
        "link_label": row.get("link_label"),
        "device_type": row.get("device_type"),
        "country_code": row.get("country_code"),
        "region": row.get("region"),
        "timezone": row.get("timezone"),
        "event_type": row.get("event_type"),
        "step": row.get("step"),
        "duration_seconds": row.get("duration_seconds"),
        "referrer": row.get("referrer"),
        "geo": geo,
    }


def list_referral_interactions(
    *,
    creator_email: Optional[str] = None,
    coach_handle: Optional[str] = None,
    viewer_email: Optional[str] = None,
    link_id: Optional[str] = None,
    limit: int = _INTERACTIONS_DEFAULT_LIMIT,
) -> Dict[str, Any]:
    """Recent clicks + funnel events for the current dashboard scope."""
    limit = max(1, min(limit, _INTERACTIONS_MAX_LIMIT))
    all_links: List[Dict[str, Any]] = []

    if coach_handle:
        if not viewer_email:
            raise ReferralLinkError("creator_email_required")
        dashboard = get_coach_referral_dashboard(
            coach_handle=coach_handle,
            viewer_email=viewer_email,
            link_id=link_id,
        )
        all_links = (dashboard.get("links") or []) + (dashboard.get("partner_links") or [])
    elif creator_email:
        dashboard = get_referral_dashboard(creator_email=creator_email, link_id=link_id)
        all_links = dashboard.get("links") or []
    else:
        raise ReferralLinkError("creator_email_required")

    if link_id:
        all_links = [link for link in all_links if str(link.get("id")) == str(link_id)]

    link_ids = [str(link["id"]) for link in all_links if link.get("id")]
    link_labels = {str(link["id"]): link.get("label") for link in all_links if link.get("id")}

    if not link_ids:
        return {"interactions": [], "total": 0}

    supa = get_coaching_supabase()
    merged: List[Dict[str, Any]] = []

    try:
        clicks = (
            supa.table("coaching_referral_clicks")
            .select(
                "id, referral_link_id, code, session_id, device_type, country_code, region, "
                "timezone, duration_seconds, referrer, ip_address, clicked_at"
            )
            .in_("referral_link_id", link_ids)
            .order("clicked_at", desc=True)
            .limit(limit)
            .execute()
            .data
            or []
        )
        for row in clicks:
            merged.append(
                {
                    **row,
                    "kind": "click",
                    "event_type": "click",
                    "step": "storefront_land",
                    "occurred_at": row.get("clicked_at"),
                    "link_label": link_labels.get(str(row.get("referral_link_id"))),
                }
            )
    except Exception:
        pass

    try:
        events = (
            supa.table("coaching_referral_events")
            .select(
                "id, referral_link_id, code, session_id, event_type, step, duration_seconds, "
                "device_type, country_code, region, timezone, ip_address, created_at"
            )
            .in_("referral_link_id", link_ids)
            .order("created_at", desc=True)
            .limit(limit)
            .execute()
            .data
            or []
        )
        for row in events:
            merged.append(
                {
                    **row,
                    "kind": "event",
                    "occurred_at": row.get("created_at"),
                    "link_label": link_labels.get(str(row.get("referral_link_id"))),
                }
            )
    except Exception:
        pass

    merged.sort(
        key=lambda row: str(row.get("occurred_at") or ""),
        reverse=True,
    )
    trimmed = merged[:limit]
    return {
        "interactions": [_interaction_line_fields(row) for row in trimmed],
        "total": len(trimmed),
    }


def list_all_referral_links(*, limit: int = 1000) -> List[Dict[str, Any]]:
    """Admin: every coaching referral link in the system."""
    supa = get_coaching_supabase()
    rows = (
        supa.table("coaching_referral_links")
        .select(
            "id, code, label, creator_name, creator_email, coach_id, coach_handle, created_at"
        )
        .order("created_at", desc=True)
        .limit(max(1, min(limit, 2000)))
        .execute()
        .data
        or []
    )
    stats = _stats_for_links(rows)
    return [_link_payload(row, stats=stats.get(str(row["id"]))) for row in rows]


def _interactions_for_link_ids(
    link_ids: List[str],
    link_labels: Mapping[str, Optional[str]],
    *,
    limit: int,
) -> Dict[str, Any]:
    if not link_ids:
        return {"interactions": [], "total": 0}

    supa = get_coaching_supabase()
    merged: List[Dict[str, Any]] = []

    try:
        clicks = (
            supa.table("coaching_referral_clicks")
            .select(
                "id, referral_link_id, code, session_id, device_type, country_code, region, "
                "timezone, duration_seconds, referrer, ip_address, clicked_at"
            )
            .in_("referral_link_id", link_ids)
            .order("clicked_at", desc=True)
            .limit(limit)
            .execute()
            .data
            or []
        )
        for row in clicks:
            merged.append(
                {
                    **row,
                    "kind": "click",
                    "event_type": "click",
                    "step": "storefront_land",
                    "occurred_at": row.get("clicked_at"),
                    "link_label": link_labels.get(str(row.get("referral_link_id"))),
                }
            )
    except Exception:
        pass

    try:
        events = (
            supa.table("coaching_referral_events")
            .select(
                "id, referral_link_id, code, session_id, event_type, step, duration_seconds, "
                "device_type, country_code, region, timezone, ip_address, created_at"
            )
            .in_("referral_link_id", link_ids)
            .order("created_at", desc=True)
            .limit(limit)
            .execute()
            .data
            or []
        )
        for row in events:
            merged.append(
                {
                    **row,
                    "kind": "event",
                    "occurred_at": row.get("created_at"),
                    "link_label": link_labels.get(str(row.get("referral_link_id"))),
                }
            )
    except Exception:
        pass

    merged.sort(key=lambda row: str(row.get("occurred_at") or ""), reverse=True)
    trimmed = merged[:limit]
    return {
        "interactions": [_interaction_line_fields(row) for row in trimmed],
        "total": len(trimmed),
    }


def _rollup_people_from_links(links: List[Dict[str, Any]]) -> Dict[str, List[Dict[str, Any]]]:
    creators: Dict[str, Dict[str, Any]] = {}
    coaches: Dict[str, Dict[str, Any]] = {}

    for link in links:
        stats = link.get("stats") or {}
        email = (link.get("creator_email") or "").strip().lower()
        creator_key = email or f"anon:{(link.get('creator_name') or 'unknown').strip().lower()}"
        if creator_key not in creators:
            creators[creator_key] = {
                "key": creator_key,
                "creator_email": email or None,
                "creator_name": link.get("creator_name"),
                "link_count": 0,
                "clicks": 0,
                "payments": 0,
                "arr_cents": 0,
            }
        creators[creator_key]["link_count"] += 1
        creators[creator_key]["clicks"] += int(stats.get("clicks") or 0)
        creators[creator_key]["payments"] += int(stats.get("payments") or 0)
        creators[creator_key]["arr_cents"] += int(stats.get("arr_cents") or 0)

        handle = str(link.get("coach_handle") or "").strip().lower()
        if handle:
            if handle not in coaches:
                coaches[handle] = {
                    "coach_handle": handle,
                    "link_count": 0,
                    "clicks": 0,
                    "payments": 0,
                    "arr_cents": 0,
                    "creator_count": 0,
                }
            coaches[handle]["link_count"] += 1
            coaches[handle]["clicks"] += int(stats.get("clicks") or 0)
            coaches[handle]["payments"] += int(stats.get("payments") or 0)
            coaches[handle]["arr_cents"] += int(stats.get("arr_cents") or 0)

    for handle, row in coaches.items():
        creators_on_coach = {
            (link.get("creator_email") or link.get("creator_name") or "anon")
            for link in links
            if str(link.get("coach_handle") or "").strip().lower() == handle
        }
        row["creator_count"] = len(creators_on_coach)

    creator_rows = sorted(
        creators.values(),
        key=lambda row: (row["payments"], row["clicks"]),
        reverse=True,
    )
    coach_rows = sorted(
        coaches.values(),
        key=lambda row: (row["payments"], row["clicks"]),
        reverse=True,
    )
    return {"creators": creator_rows, "coaches": coach_rows}


def get_admin_referrals_master() -> Dict[str, Any]:
    """Master admin view — all links, all stats, all converters."""
    links = list_all_referral_links()
    link_ids = [str(link["id"]) for link in links if link.get("id")]
    totals = _sum_link_totals(links)
    converters = _converters_for_links(links)
    people = _rollup_people_from_links(links)

    return {
        "view": "admin_master",
        "scope": "all",
        "payout_model": "mixed",
        "payout_per_conversion_cents": PUBLIC_REFERRAL_PAYOUT_CENTS,
        "total_payout_cents": len(converters) * PUBLIC_REFERRAL_PAYOUT_CENTS,
        "share_bps": COACH_REFERRAL_SHARE_BPS,
        "share_percent": COACH_REFERRAL_SHARE_BPS / 100,
        "totals": totals,
        "funnel": _funnel_from_totals(totals),
        "timeseries": _timeseries_for_links(link_ids),
        "analytics": _behavior_analytics_for_links(link_ids),
        "links": links,
        "converters": converters,
        "creators": people["creators"],
        "coaches": people["coaches"],
    }


def get_admin_coach_referral_dashboard(coach_handle: str) -> Dict[str, Any]:
    """Admin view of every referral link pointing at a coach page."""
    clean_handle = coach_handle.strip().lower().lstrip("@")
    if not clean_handle:
        raise ReferralLinkError("coach_handle_required")

    links = list_referral_links(coach_handle=clean_handle)
    link_ids = [str(link["id"]) for link in links if link.get("id")]
    totals = _sum_link_totals(links)
    converters = _converters_for_links(links)

    return {
        "view": "admin_coach",
        "scope": "coach",
        "coach_handle": clean_handle,
        "payout_model": "arr_share",
        "processing_fee_bps_max": COACH_PROCESSING_FEE_BPS_MAX,
        "share_bps": COACH_REFERRAL_SHARE_BPS,
        "share_percent": COACH_REFERRAL_SHARE_BPS / 100,
        "totals": totals,
        "funnel": _funnel_from_totals(totals),
        "timeseries": _timeseries_for_links(link_ids),
        "analytics": _behavior_analytics_for_links(link_ids),
        "links": links,
        "converters": converters,
    }


def get_admin_referrals_dashboard(
    *,
    creator_email: Optional[str] = None,
    coach_handle: Optional[str] = None,
    viewer_email: Optional[str] = None,
    link_id: Optional[str] = None,
) -> Dict[str, Any]:
    """Admin drill-down: creator, coach (own+partner split), or master."""
    if coach_handle and viewer_email:
        dashboard = get_coach_referral_dashboard(
            coach_handle=coach_handle,
            viewer_email=viewer_email,
            link_id=link_id,
        )
        dashboard["view"] = "admin_coach_viewer"
        return dashboard
    if coach_handle:
        return get_admin_coach_referral_dashboard(coach_handle)
    if creator_email:
        dashboard = get_referral_dashboard(creator_email=creator_email, link_id=link_id)
        dashboard["view"] = "admin_creator"
        return dashboard
    return get_admin_referrals_master()


def list_admin_referral_interactions(
    *,
    creator_email: Optional[str] = None,
    coach_handle: Optional[str] = None,
    viewer_email: Optional[str] = None,
    link_id: Optional[str] = None,
    all_links: bool = False,
    limit: int = _INTERACTIONS_DEFAULT_LIMIT,
) -> Dict[str, Any]:
    """Admin interactions list — master, scoped creator/coach, or single link."""
    limit = max(1, min(limit, _INTERACTIONS_MAX_LIMIT))

    if all_links or (not creator_email and not coach_handle and not link_id):
        links = list_all_referral_links()
        if link_id:
            links = [link for link in links if str(link.get("id")) == str(link_id)]
        link_ids = [str(link["id"]) for link in links if link.get("id")]
        link_labels = {str(link["id"]): link.get("label") for link in links if link.get("id")}
        return _interactions_for_link_ids(link_ids, link_labels, limit=limit)

    if coach_handle and viewer_email:
        return list_referral_interactions(
            coach_handle=coach_handle,
            viewer_email=viewer_email,
            link_id=link_id,
            limit=limit,
        )
    if coach_handle:
        links = list_referral_links(coach_handle=coach_handle.strip().lower().lstrip("@"))
        if link_id:
            links = [link for link in links if str(link.get("id")) == str(link_id)]
        link_ids = [str(link["id"]) for link in links if link.get("id")]
        link_labels = {str(link["id"]): link.get("label") for link in links if link.get("id")}
        return _interactions_for_link_ids(link_ids, link_labels, limit=limit)
    if creator_email:
        return list_referral_interactions(
            creator_email=creator_email,
            link_id=link_id,
            limit=limit,
        )

    return {"interactions": [], "total": 0}
