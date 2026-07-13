"""Trackable coaching referral links — create links, attribute checkouts, compute ARR."""

from __future__ import annotations

import re
import secrets
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Mapping, Optional

from app.services.coaching_db import SupabaseNotConfiguredError, get_coaching_supabase
from app.services.stripe_billing import default_coaching_price_cents

# Coaches/creators promoting coaching keep 70% of attributed ARR.
COACH_REFERRAL_SHARE_BPS = 7000

# Entitlement statuses that count toward ARR (paying or card-on-file presale).
_ARR_STATUSES = frozenset({"active", "past_due", "reserved"})

_PAID_TXN_STATUSES = frozenset({"paid", "partially_refunded"})

_TIMESERIES_DAYS = 30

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
) -> bool:
    """Record a storefront visit with ?ref=<code>. Returns True when stored."""
    link = find_link_by_code(code)
    if not link:
        return False

    clean_handle = (coach_handle or "").strip().lower().lstrip("@") or None
    clean_referrer = (referrer or "").strip()[:500] or None

    try:
        supa = get_coaching_supabase()
        supa.table("coaching_referral_clicks").insert(
            {
                "referral_link_id": link["id"],
                "code": link["code"],
                "coach_handle": clean_handle,
                "referrer": clean_referrer,
            }
        ).execute()
        return True
    except Exception:
        return False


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


def _timeseries_for_links(link_ids: List[str]) -> Dict[str, Any]:
    """Daily clicks, payments, and revenue for the last 30 days."""
    days = _timeseries_days()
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
) -> Dict[str, Any]:
    """Aggregate dashboard for a creator's referral links."""
    email = (creator_email or "").strip().lower()
    if not email:
        raise ReferralLinkError("creator_email_required")

    links = list_referral_links(creator_email=email)
    link_ids = [str(link["id"]) for link in links]
    totals = _sum_link_totals(links)
    timeseries = _timeseries_for_links(link_ids)

    return {
        "view": "creator",
        "creator_email": email,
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
) -> Dict[str, Any]:
    """Coach storefront view: own promo links vs other creators' links to this page."""
    clean_handle = coach_handle.strip().lower().lstrip("@")
    email = viewer_email.strip().lower()
    if not clean_handle:
        raise ReferralLinkError("coach_handle_required")
    if not email:
        raise ReferralLinkError("creator_email_required")

    all_links = list_referral_links(coach_handle=clean_handle)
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

    own_totals = _sum_link_totals(own_links)
    partner_totals = _sum_link_totals(partner_links)
    combined_totals = _sum_link_totals(all_links)

    own_link_ids = [str(link["id"]) for link in own_links]
    all_link_ids = [str(link["id"]) for link in all_links]

    return {
        "view": "coach",
        "coach_handle": clean_handle,
        "viewer_email": email,
        "share_bps": COACH_REFERRAL_SHARE_BPS,
        "share_percent": COACH_REFERRAL_SHARE_BPS / 100,
        "totals": combined_totals,
        "own_totals": own_totals,
        "partner_totals": partner_totals,
        "funnel": _funnel_from_totals(combined_totals),
        "own_funnel": _funnel_from_totals(own_totals),
        "partner_funnel": _funnel_from_totals(partner_totals),
        "timeseries": _timeseries_for_links(all_link_ids),
        "own_timeseries": _timeseries_for_links(own_link_ids),
        "links": own_links,
        "partner_links": partner_links,
    }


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
