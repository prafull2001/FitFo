"""me-cohort port — read-only coach dashboard hydrator.

Faithful core of apps/coaching/app/supabase/functions/me-cohort/index.ts:
  - overview: coach + enriched client roster (adherence, weight, workouts,
    last activity, weekly check-ins, review flags) + headline stats.
  - deep-dive (?client_id=): one client's snapshot.

The original returns ~30 secondary arrays (community queue, outreach, funnel
metrics, analytics, …). To keep a stable contract for the frontend while we port
incrementally, those are returned as empty defaults here and filled in later
slices. Everything is read-only.
"""

from __future__ import annotations

import logging
import re
from datetime import date, datetime, timedelta, timezone
from typing import Any, Dict, List, Mapping, Optional

from app.services import coaching_chat_store, coaching_public, supabase_db
from app.services.coaching_analytics import build_coach_analytics
from app.services.coaching_db import get_coaching_supabase
from app.services.coaching_programs import _client_display_name

_LOG = logging.getLogger(__name__)

_JACOB_NUNO_HANDLES = frozenset({"jacob", "nuno", "jacoboestreichercoaching", "nunoliftz"})
_JACOB_NUNO_EMAILS = frozenset({"jacob@fitfo.app", "nuno@fitfo.app"})
_JACOB_NUNO_2ON1_SOURCE = "jacob-and-nuno"
_JACOB_NUNO_LAUNCH_PRICE_CENTS = 10_000  # $100/mo launch offer

_jacob_nuno_coach_ids_cache: Optional[frozenset[str]] = None
_backfill_last_run_at: Optional[datetime] = None
_BACKFILL_MIN_INTERVAL = timedelta(minutes=30)

_HUB_CHECKIN_COLS = (
    "id, client_id, coach_id, profile_id, weight, notes, photo_urls, "
    "week_start_date, submitted_at, created_at"
)
_LEGACY_WEEKLY_COLS = (
    "id, client_id, week_start, submitted_at, weight_lbs, "
    "adherence_nutrition_pct, adherence_workout_pct, energy_level, "
    "sleep_quality, stress_level, hunger_level, what_worked, "
    "what_did_not, next_week_focus, photo_url, coach_reply"
)


def _normalize_hub_checkin(row: Dict[str, Any]) -> Dict[str, Any]:
    """Map mobile hub check-ins onto the dashboard's weekly_check_ins shape."""
    from app.services import coaching_checkins

    weight = row.get("weight")
    return {
        **row,
        "week_start": row.get("week_start_date"),
        "weight_lbs": float(weight) if weight is not None else None,
        "photo_urls": coaching_checkins.normalize_photo_urls(row.get("photo_urls")),
        "source": "hub",
    }


def _weekly_check_ins_for_client(
    supa: Any,
    client_id: str,
    *,
    limit: int = 12,
    related_ids: Optional[List[str]] = None,
) -> List[Dict[str, Any]]:
    ids = list({*(related_ids or []), client_id})
    hub_rows = _safe_rows(
        lambda: supa.table("coaching_checkins")
        .select(_HUB_CHECKIN_COLS)
        .in_("client_id", ids)
        .order("week_start_date", desc=True)
        .limit(limit)
        .execute()
    )
    legacy_rows = _safe_rows(
        lambda: supa.table("coaching_weekly_check_ins")
        .select(_LEGACY_WEEKLY_COLS)
        .in_("client_id", ids)
        .order("week_start", desc=True)
        .limit(limit)
        .execute()
    )

    hub_weeks = {str(row.get("week_start_date") or "") for row in hub_rows}
    merged = [_normalize_hub_checkin(row) for row in hub_rows]
    for row in legacy_rows:
        week = str(row.get("week_start") or "")
        if week and week not in hub_weeks:
            merged.append({**row, "source": "legacy"})
    merged.sort(
        key=lambda row: str(row.get("week_start") or row.get("week_start_date") or ""),
        reverse=True,
    )
    return merged[:limit]


def _progress_photos_for_client(supa: Any, client_id: str, *, limit: int = 24) -> List[Dict[str, Any]]:
    """Signed URLs for progress photos the client uploaded (plus intake starting photos)."""
    from app.services.supabase_db import create_signed_download_url_for_path

    rows = _safe_rows(
        lambda: supa.table("coaching_progress_photos")
        .select("id, taken_at, storage_path, angle, shareable")
        .eq("client_id", client_id)
        .order("taken_at", desc=True)
        .limit(limit)
        .execute()
    )
    out: List[Dict[str, Any]] = []
    for row in rows:
        path = str(row.get("storage_path") or "").strip()
        if not path:
            continue
        url = create_signed_download_url_for_path(bucket="progress-photos", path=path)
        if not url:
            continue
        out.append(
            {
                "url": url,
                "angle": row.get("angle"),
                "taken_at": row.get("taken_at"),
                "source": "progress",
            }
        )

    intake_rows = _safe_rows(
        lambda: supa.table("coaching_intake_photos")
        .select("photo_url, angle, taken_at, created_at")
        .eq("client_id", client_id)
        .order("taken_at", desc=True)
        .limit(limit)
        .execute()
    )
    for row in intake_rows:
        url = str(row.get("photo_url") or "").strip()
        if not url:
            continue
        out.append(
            {
                "url": url,
                "angle": row.get("angle"),
                "taken_at": row.get("taken_at") or row.get("created_at"),
                "source": "intake",
            }
        )
    return out


def _weekly_check_ins_by_client(
    supa: Any,
    client_ids: List[str],
    *,
    limit_per_client: int = 12,
    canonical_by_alias: Optional[Dict[str, str]] = None,
) -> Dict[str, List[Dict[str, Any]]]:
    if not client_ids:
        return {}
    canonical_by_alias = canonical_by_alias or {}
    query_ids = list({*client_ids, *canonical_by_alias.keys()})
    hub_rows = _safe_rows(
        lambda: supa.table("coaching_checkins")
        .select(_HUB_CHECKIN_COLS)
        .in_("client_id", query_ids)
        .order("week_start_date", desc=True)
        .execute()
    )
    legacy_rows = _safe_rows(
        lambda: supa.table("coaching_weekly_check_ins")
        .select(_LEGACY_WEEKLY_COLS)
        .in_("client_id", query_ids)
        .order("week_start", desc=True)
        .execute()
    )

    by_client: Dict[str, List[Dict[str, Any]]] = {cid: [] for cid in client_ids}
    hub_weeks_by_client: Dict[str, set[str]] = {cid: set() for cid in client_ids}

    for row in hub_rows:
        raw_cid = str(row.get("client_id") or "")
        cid = canonical_by_alias.get(raw_cid, raw_cid)
        if cid not in by_client:
            continue
        week = str(row.get("week_start_date") or "")
        hub_weeks_by_client[cid].add(week)
        by_client[cid].append(_normalize_hub_checkin(row))

    for row in legacy_rows:
        raw_cid = str(row.get("client_id") or "")
        cid = canonical_by_alias.get(raw_cid, raw_cid)
        if cid not in by_client:
            continue
        week = str(row.get("week_start") or "")
        if week and week in hub_weeks_by_client.get(cid, set()):
            continue
        by_client[cid].append({**row, "source": "legacy"})

    for cid in client_ids:
        rows = by_client.get(cid) or []
        rows.sort(
            key=lambda row: str(row.get("week_start") or row.get("week_start_date") or ""),
            reverse=True,
        )
        by_client[cid] = rows[:limit_per_client]
    return by_client

ROSTER_COLS = (
    "id, name, preferred_name, email, phone, status, is_founder, source, client_type, "
    "created_at, timezone, tier, assigned_coach_id, coach_id, tier_started_at, "
    "tier_changed_at, intake_completed_at, instagram_handle, goal_statement, profile_id, "
    "coach_welcome_sent_at, check_in_interval_days"
)

# Secondary arrays the full hydrator returns — stubbed (stable shape) until ported.
_EMPTY_OVERVIEW_EXTRAS: Dict[str, Any] = {
    "archetype_router_failures": [],
    "inbound_voice_notes": [],
    "incoming_weekly_plans": [],
    "meeting_notes": [],
    "prs_this_week": [],
    "community_queue": [],
    "dm_threads": [],
    "messages": [],
    "bookings": [],
    "pending_programs": [],
    "pending_macro_adjustments": [],
    "program_change_suggestions": [],
    "pending_client_programs": [],
    "coach_templates": [],
    "notifications": [],
    "outreach_queue": {"total": 0, "items": []},
    "cancelled_recent": [],
}


def _today() -> str:
    return date.today().isoformat()


def _days_ago(n: int) -> str:
    return (date.today() - timedelta(days=n)).isoformat()


def _safe_rows(build) -> List[Dict[str, Any]]:
    try:
        res = build()
        return list(res.data or [])
    except Exception:
        return []


def _is_daily_checkin_eligible(client: Mapping[str, Any]) -> bool:
    """True when this roster row should count toward daily check-in stats.

    Requires a linked FitFo profile (can submit a log) and must be on the 1:1
    product — coaching-community members are a different surface.
    Paused clients are not expected to check in.
    """
    if not str(client.get("profile_id") or "").strip():
        return False
    status = str(client.get("status") or "").strip().lower()
    if status == "paused":
        return False
    client_type = str(client.get("client_type") or "one_on_one").strip().lower()
    if client_type == "community":
        return False
    return True


def _jacob_nuno_coach_ids() -> frozenset[str]:
    """Coach row ids for Jacob & Nuno (cached). Used when handle/email drift."""
    global _jacob_nuno_coach_ids_cache
    if _jacob_nuno_coach_ids_cache is not None:
        return _jacob_nuno_coach_ids_cache
    ids: set[str] = set()
    try:
        rows = (
            get_coaching_supabase()
            .table("coaching_coaches")
            .select("id")
            .in_("handle", sorted(_JACOB_NUNO_HANDLES))
            .execute()
            .data
            or []
        )
        ids = {str(row["id"]) for row in rows if row.get("id")}
    except Exception:
        pass
    _jacob_nuno_coach_ids_cache = frozenset(ids)
    return _jacob_nuno_coach_ids_cache


def _is_jacob_nuno_coach(coach: Dict[str, Any]) -> bool:
    """True when this coach should see the shared Jacob & Nuno 2:1 presale list."""
    handle = (coach.get("handle") or "").strip().lower()
    if handle in _JACOB_NUNO_HANDLES:
        return True
    email = (coach.get("email") or "").strip().lower()
    if email in _JACOB_NUNO_EMAILS:
        return True
    local = email.split("@", 1)[0] if "@" in email else ""
    if local in _JACOB_NUNO_HANDLES:
        return True
    coach_id = str(coach.get("id") or "")
    return bool(coach_id and coach_id in _jacob_nuno_coach_ids())


def _maybe_backfill_shared_launch_clients() -> None:
    """Run JN launch backfill at most once per process every 30 minutes.

    The backfill writes to Supabase and must not block every dashboard load.
    """
    global _backfill_last_run_at
    now = datetime.now(timezone.utc)
    if _backfill_last_run_at and now - _backfill_last_run_at < _BACKFILL_MIN_INTERVAL:
        return
    _backfill_last_run_at = now
    try:
        from app.services.coaching_2on1_launch import backfill_shared_launch_clients

        backfill_shared_launch_clients()
    except Exception:
        _LOG.warning("cohort: launch client backfill failed", exc_info=True)


def _checkin_stats_for_clients(
    supa: Any,
    client_ids: List[str],
    *,
    yesterday: str,
    today: str,
) -> tuple[Dict[str, bool], Dict[str, bool]]:
    """Lightweight hit-yesterday / checked-in-today stats (yesterday + today only)."""
    hit_yesterday_by: Dict[str, bool] = {}
    checked_in_today_by: Dict[str, bool] = {}
    if not client_ids:
        return hit_yesterday_by, checked_in_today_by
    for row in _safe_rows(
        lambda: supa.table("coaching_daily_checkins")
        .select("client_id, date")
        .in_("client_id", client_ids)
        .gte("date", yesterday)
        .execute()
    ):
        cid = row.get("client_id")
        if not cid:
            continue
        if row.get("date") == yesterday:
            hit_yesterday_by[cid] = True
        if row.get("date") == today:
            checked_in_today_by[cid] = True
    return hit_yesterday_by, checked_in_today_by


def _daily_log_today_by_client(
    supa: Any,
    client_ids: List[str],
    *,
    today: str,
    canonical_by_alias: Optional[Dict[str, str]] = None,
) -> Dict[str, Dict[str, Any]]:
    """Today's quick daily log (weight / steps / strength / cardio) per client."""
    if not client_ids:
        return {}
    alias = canonical_by_alias or {}
    by_client: Dict[str, Dict[str, Any]] = {}

    for row in _safe_rows(
        lambda: supa.table("coaching_daily_checkins")
        .select(
            "client_id, date, weight, daily_steps, workout_completed, "
            "nutrition_on_plan, submitted_at"
        )
        .in_("client_id", client_ids)
        .eq("date", today)
        .execute()
    ):
        raw_cid = row.get("client_id")
        if not raw_cid:
            continue
        cid = str(alias.get(raw_cid, raw_cid))
        prev = by_client.get(cid)
        submitted = str(row.get("submitted_at") or "")
        if prev and str(prev.get("submitted_at") or "") >= submitted:
            continue
        by_client[cid] = {
            "date": row.get("date") or today,
            "weight": row.get("weight"),
            "daily_steps": row.get("daily_steps"),
            "workout_completed": row.get("workout_completed"),
            "nutrition_on_plan": row.get("nutrition_on_plan"),
            "cardio_minutes": prev.get("cardio_minutes") if prev else None,
            "cardio_modality": prev.get("cardio_modality") if prev else None,
            "submitted_at": row.get("submitted_at"),
        }

    for row in _safe_rows(
        lambda: supa.table("coaching_cardio_logs")
        .select("client_id, date, duration_min, modality")
        .in_("client_id", client_ids)
        .eq("date", today)
        .execute()
    ):
        raw_cid = row.get("client_id")
        if not raw_cid:
            continue
        cid = str(alias.get(raw_cid, raw_cid))
        try:
            mins = int(row.get("duration_min") or 0)
        except (TypeError, ValueError):
            mins = 0
        if mins <= 0:
            continue
        entry = by_client.setdefault(
            cid,
            {
                "date": today,
                "weight": None,
                "daily_steps": None,
                "workout_completed": None,
                "nutrition_on_plan": None,
                "cardio_minutes": None,
                "cardio_modality": None,
                "submitted_at": None,
            },
        )
        prev_mins = entry.get("cardio_minutes")
        try:
            prev_mins_i = int(prev_mins) if prev_mins is not None else 0
        except (TypeError, ValueError):
            prev_mins_i = 0
        entry["cardio_minutes"] = prev_mins_i + mins
        modality = str(row.get("modality") or "").strip()
        if modality and not entry.get("cardio_modality"):
            entry["cardio_modality"] = modality

    return by_client


def _build_jacob_nuno_canonical_maps(
    supa: Any,
    all_clients: List[Dict[str, Any]],
    coach_full: Dict[str, Any],
    jn_coach_ids: frozenset,
) -> tuple[Dict[str, str], Dict[str, set[str]]]:
    """One roster query maps sibling client rows onto the visible dashboard id."""
    canonical_by_alias: Dict[str, str] = {}
    siblings_by_canonical: Dict[str, set[str]] = {}
    if not jn_coach_ids:
        return canonical_by_alias, siblings_by_canonical

    prefer_coach_id = str(coach_full.get("id") or "")
    roster_by_key: Dict[str, str] = {}
    for client in all_clients:
        key = _client_roster_dedupe_key(client)
        cid = str(client["id"])
        prev = roster_by_key.get(key)
        if prev is None or str(client.get("coach_id") or "") == prefer_coach_id:
            roster_by_key[key] = cid

    for row in _fetch_jn_sibling_rows(supa, jn_coach_ids):
        key = _client_roster_dedupe_key(row)
        canonical = roster_by_key.get(key)
        if not canonical:
            continue
        rid = str(row.get("id") or "").strip()
        if rid:
            canonical_by_alias[rid] = canonical
            siblings_by_canonical.setdefault(canonical, set()).add(rid)

    for client in all_clients:
        cid = str(client["id"])
        canonical_by_alias.setdefault(cid, cid)
        siblings_by_canonical.setdefault(cid, set()).add(cid)

    return canonical_by_alias, siblings_by_canonical


def _expanded_rollup_client_ids(
    rollup_rows: List[Dict[str, Any]],
    siblings_by_canonical: Dict[str, set[str]],
) -> List[str]:
    ids: set[str] = set()
    for client in rollup_rows:
        cid = str(client.get("id") or "").strip()
        if not cid:
            continue
        ids.update(siblings_by_canonical.get(cid, {cid}))
    return sorted(ids)


def _match_solo_presale_entitlement(
    lead: Dict[str, Any],
    *,
    by_email: Dict[str, Dict[str, Any]],
    by_customer: Dict[str, Dict[str, Any]],
    by_phone: Dict[str, Dict[str, Any]],
) -> Optional[Dict[str, Any]]:
    email = str(lead.get("email") or "").strip().lower()
    ent = by_email.get(email) if email else None
    if not ent:
        customer_id = str(lead.get("stripe_customer_id") or "").strip()
        ent = by_customer.get(customer_id) if customer_id else None
    if not ent:
        phone = str(lead.get("phone") or "").strip()
        if phone:
            ent = by_phone.get(phone)
            if not ent:
                digits = "".join(c for c in phone if c.isdigit())
                ent = by_phone.get(digits) if digits else None
                if not ent and len(digits) == 11 and digits.startswith("1"):
                    ent = by_phone.get(digits[1:])
                elif not ent and len(digits) == 10:
                    ent = by_phone.get(f"1{digits}")
    return ent


def _enrich_solo_presale_card_holds(
    coach_id: str, leads: List[Dict[str, Any]]
) -> None:
    """Stamp card/paid billing from entitlements onto solo storefront leads.

    Solo reserves create a reserved entitlement (+ optional lead stamp). Older
    rows still need the entitlement lookup so the coach roster can show Card
    down / On hold / Paid. Match by email, stripe_customer_id, then buyer_phone.

    On hold requires both a launch hold subscription and ``card_saved_at``
    (Checkout fulfillment stamp after a reusable payment_method). A
    ``stripe_customer_id`` or sub alone is not enough: deposit checkout can
    create a customer without ``setup_future_usage``.
    """
    try:
        from app.services.coaching_public import is_live_rsvp_source
    except Exception:

        def is_live_rsvp_source(_source: Any) -> bool:  # type: ignore[misc]
            return False

    # Include webinar RSVPs — buyers who RSVP'd then paid still need Paid /
    # Card-down stamps on Growth (kind stays live_rsvp until source is updated).
    solo = [
        l
        for l in leads
        if l.get("kind") in ("presale", "live_rsvp")
        or is_live_rsvp_source(l.get("source"))
    ]
    if not solo:
        return
    try:
        from app.services.coaching_public import community_member_coach_ids

        coach_ids = community_member_coach_ids(coach_id) or [coach_id]
    except Exception:
        coach_ids = [coach_id]

    def _fetch_ents(cols: str):
        return _safe_rows(
            lambda: get_coaching_supabase()
            .table("coaching_entitlements")
            .select(cols)
            .in_("coach_id", coach_ids)
            .in_("status", ["reserved", "active"])
            .execute()
        )

    ents = _fetch_ents(
        "email, status, granted_at, created_at, stripe_customer_id, "
        "stripe_subscription_id, buyer_phone"
    )
    if not ents:
        # buyer_phone column may be missing pre-migration 143.
        ents = _fetch_ents(
            "email, status, granted_at, created_at, stripe_customer_id, "
            "stripe_subscription_id"
        )

    by_email: Dict[str, Dict[str, Any]] = {}
    by_customer: Dict[str, Dict[str, Any]] = {}
    by_phone: Dict[str, Dict[str, Any]] = {}

    def _index(ent: Dict[str, Any]) -> None:
        email = str(ent.get("email") or "").strip().lower()
        if email:
            by_email[email] = ent
        customer_id = str(ent.get("stripe_customer_id") or "").strip()
        if customer_id:
            by_customer[customer_id] = ent
        phone = str(ent.get("buyer_phone") or "").strip()
        if len(phone) >= 7:
            by_phone[phone] = ent
            digits = "".join(c for c in phone if c.isdigit())
            if digits:
                by_phone[digits] = ent
                if len(digits) == 11 and digits.startswith("1"):
                    by_phone[digits[1:]] = ent

    # Prefer paid entitlements when indexing so a charged buyer wins over a stale hold.
    # Hold rows must NOT overwrite paid keys — that resurfaced "On hold" after pay
    # and coaches re-clicked Charge unpaid on people already billed.
    for ent in ents:
        if ent.get("granted_at"):
            _index(ent)

    def _index_hold_if_absent(ent: Dict[str, Any]) -> None:
        email = str(ent.get("email") or "").strip().lower()
        customer_id = str(ent.get("stripe_customer_id") or "").strip()
        phone = str(ent.get("buyer_phone") or "").strip()
        digits = "".join(c for c in phone if c.isdigit()) if phone else ""
        if email and email in by_email:
            return
        if customer_id and customer_id in by_customer:
            return
        if phone and phone in by_phone:
            return
        if digits and digits in by_phone:
            return
        if len(digits) == 11 and digits.startswith("1") and digits[1:] in by_phone:
            return
        _index(ent)

    for ent in ents:
        if ent.get("granted_at"):
            continue
        status = (ent.get("status") or "").strip()
        is_hold = status == "reserved" or (
            status == "active" and not ent.get("granted_at")
        )
        if is_hold:
            _index_hold_if_absent(ent)

    for lead in solo:
        ent = (
            _match_solo_presale_entitlement(
                lead,
                by_email=by_email,
                by_customer=by_customer,
                by_phone=by_phone,
            )
            if by_email or by_customer or by_phone
            else None
        )
        if not ent:
            # Stale Checkout stamps without a hold sub aren't chargeable.
            if not lead.get("launch_subscription_id") and not lead.get("launch_paid_at"):
                lead["card_saved_at"] = None
            continue
        if ent.get("stripe_customer_id") and not lead.get("stripe_customer_id"):
            lead["stripe_customer_id"] = ent.get("stripe_customer_id")
        if not lead.get("email") and ent.get("email"):
            lead["email"] = ent.get("email")

        sub_id = str(ent.get("stripe_subscription_id") or "").strip()
        paid_at = ent.get("granted_at")
        if paid_at and not lead.get("launch_paid_at"):
            lead["launch_paid_at"] = paid_at
        if sub_id and not lead.get("launch_subscription_id"):
            lead["launch_subscription_id"] = sub_id

        # On hold needs both a hold sub and card_saved_at. Do not invent
        # card_saved_at from the sub alone — that stamp comes from Checkout
        # fulfillment (payment_method required). Paid buyers get card from grant.
        if paid_at:
            if not lead.get("card_saved_at"):
                lead["card_saved_at"] = paid_at
        elif not sub_id:
            # Customer-only reserve (no hold sub) — not chargeable.
            lead["card_saved_at"] = None
        # else: keep existing card_saved_at; UI requires sub + card for On hold.


def _presale_leads_count(coach_id: str) -> int:
    """Every storefront signup for the coach — waitlist, card reserve, webinar RSVP."""
    try:
        from app.services.coaching_public import fetch_community_presale_leads

        return len(fetch_community_presale_leads(coach_id))
    except Exception:
        return 0


def _activity_ts_at_or_after(ts_raw: Any, cutoff: datetime) -> bool:
    ts = str(ts_raw or "").strip()
    if not ts:
        return False
    try:
        parsed = datetime.fromisoformat(ts.replace("Z", "+00:00"))
    except ValueError:
        return False
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed >= cutoff


def _merge_mobile_app_activity(
    clients: List[Dict[str, Any]],
    *,
    workouts_by: Dict[str, int],
    last_activity_by: Dict[str, str],
    week_ago: str,
) -> None:
    """Fold linked FitFo app workouts into roster last-active + weekly counts."""
    profile_to_client: Dict[str, str] = {}
    for client in clients:
        pid = str(client.get("profile_id") or "").strip()
        cid = str(client.get("id") or "").strip()
        if pid and cid:
            profile_to_client[pid] = cid
    profile_ids = sorted(profile_to_client.keys())
    if not profile_ids:
        return

    week_start = datetime.combine(
        date.fromisoformat(week_ago), datetime.min.time(), tzinfo=timezone.utc
    )

    def _touch(user_id: Any, ts_raw: Any, *, count_workout: bool) -> None:
        cid = profile_to_client.get(str(user_id or "").strip())
        if not cid:
            return
        ts = str(ts_raw or "").strip()
        if not ts:
            return
        if cid not in last_activity_by or ts > last_activity_by[cid]:
            last_activity_by[cid] = ts
        if count_workout and _activity_ts_at_or_after(ts, week_start):
            workouts_by[cid] = workouts_by.get(cid, 0) + 1

    for row in _safe_rows(
        lambda: get_coaching_supabase()
        .table("completed_workouts")
        .select("user_id, completed_at, created_at")
        .in_("user_id", profile_ids)
        .order("completed_at", desc=True)
        .limit(1000)
        .execute()
    ):
        ts = row.get("completed_at") or row.get("created_at")
        _touch(row.get("user_id"), ts, count_workout=True)

    for row in _safe_rows(
        lambda: get_coaching_supabase()
        .table("saved_workouts")
        .select("user_id, created_at")
        .in_("user_id", profile_ids)
        .order("created_at", desc=True)
        .limit(500)
        .execute()
    ):
        _touch(row.get("user_id"), row.get("created_at"), count_workout=False)


def _canonicalize_client_activity_maps(
    canonical_by_alias: Dict[str, str],
    hit_yesterday_by: Dict[str, bool],
    checked_in_today_by: Dict[str, bool],
    last_activity_by: Dict[str, str],
    workouts_by: Dict[str, int],
) -> None:
    """Merge sibling roster rows onto the canonical client shown in the dashboard."""
    if not canonical_by_alias:
        return
    for raw_id, canonical in canonical_by_alias.items():
        if raw_id == canonical:
            continue
        if hit_yesterday_by.pop(raw_id, False):
            hit_yesterday_by[canonical] = True
        if checked_in_today_by.pop(raw_id, False):
            checked_in_today_by[canonical] = True
        ts = last_activity_by.pop(raw_id, None)
        if ts and (canonical not in last_activity_by or ts > last_activity_by[canonical]):
            last_activity_by[canonical] = ts
        count = workouts_by.pop(raw_id, 0) or 0
        if count:
            workouts_by[canonical] = workouts_by.get(canonical, 0) + count


def _lead_has_card_down(lead: Mapping[str, Any]) -> bool:
    """True when the lead paid or left a card — required for JN Growth."""
    return bool(lead.get("card_saved_at") or lead.get("launch_paid_at"))


def _count_jacob_nuno_2on1_leads() -> int:
    """Card-down / paid 2:1 leads only — abandoned checkouts do not count."""
    try:
        result = (
            get_coaching_supabase()
            .table("coaching_2on1_presale_leads")
            .select("id", count="exact")
            .not_.is_("card_saved_at", "null")
            .limit(0)
            .execute()
        )
        return int(result.count or 0)
    except Exception:
        return 0


def _merge_jacob_nuno_2on1_leads(
    coach: Dict[str, Any], leads: List[Dict[str, Any]]
) -> List[Dict[str, Any]]:
    """Jacob & Nuno share one 2:1 list — Growth only shows card-down / paid."""
    if not _is_jacob_nuno_coach(coach):
        return leads

    from app.services.coaching_2on1_blast import list_leads

    try:
        presale_rows = list_leads()
    except Exception:
        _LOG.warning(
            "cohort: 2on1 presale lead fetch failed coach=%s",
            coach.get("id"),
            exc_info=True,
        )
        # Still drop waitlist/pipeline rows with no card for JN.
        return [l for l in leads if _lead_has_card_down(l)]

    existing_ids = {l.get("id") for l in leads}
    by_phone: Dict[str, Dict[str, Any]] = {}
    for lead in leads:
        phone = (lead.get("phone") or "").strip()
        if phone and phone not in by_phone:
            by_phone[phone] = lead
    _CARD_KEYS = (
        "card_saved_at",
        "launch_paid_at",
        "stripe_customer_id",
        "launch_subscription_id",
        "code_redeemed_at",
        "pipeline_status",
        "stripe_checkout_session_id",
        "audience_quiz",
        "last_inbound_text",
        "last_inbound_at",
        "texted_in_at",
    )

    for row in presale_rows:
        # Payment-gated: abandoned checkouts (no card) never surface on Growth.
        if not _lead_has_card_down(row):
            continue
        if row.get("id") in existing_ids:
            continue
        phone = (row.get("phone") or "").strip()
        if phone and phone in by_phone:
            # Same person already on the community waitlist — fold in 2:1 card /
            # paid stamps instead of dropping the richer 2:1 row.
            lead = by_phone[phone]
            for key in _CARD_KEYS:
                if row.get(key) and not lead.get(key):
                    lead[key] = row.get(key)
            lead["kind"] = "2on1_presale"
            lead["status"] = (
                "paid" if lead.get("launch_paid_at") else lead.get("status") or "presale"
            )
            continue
        leads.append(
            {
                **row,
                "kind": "2on1_presale",
                "status": "paid" if row.get("launch_paid_at") else "presale",
            }
        )

    # Hard gate: JN Growth never lists waitlist / pipeline / abandoned checkout.
    leads = [l for l in leads if _lead_has_card_down(l)]
    leads.sort(key=lambda r: r.get("created_at") or "", reverse=True)

    # Attach outbound/inbound outreach counts for launch leads.
    jn_leads = [l for l in leads if l.get("kind") == "2on1_presale" and l.get("id")]
    if jn_leads:
        try:
            from app.services.coaching_2on1_messages import outreach_counts_for_leads

            counts = outreach_counts_for_leads(jn_leads)
            for lead in leads:
                if lead.get("kind") != "2on1_presale":
                    continue
                lid = str(lead.get("id") or "")
                stats = counts.get(lid) or {"outbound": 0, "inbound": 0, "total": 0}
                # Blast / email flags count as outreach even before message log existed.
                outbound = int(stats.get("outbound") or 0)
                if outbound == 0 and (
                    lead.get("notified_at") or lead.get("email_notified_at")
                ):
                    outbound = 1
                lead["outreach_count"] = outbound
                lead["inbound_count"] = int(stats.get("inbound") or 0)
                lead["message_count"] = outbound + int(stats.get("inbound") or 0)
        except Exception:
            _LOG.warning("cohort: outreach counts failed", exc_info=True)

    return leads


def _launch_stats_for_leads(leads: List[Dict[str, Any]]) -> Dict[str, Any]:
    """Funnel counts for Jacob & Nuno 2:1 launch rows on the coach overview."""
    rows = [l for l in leads if l.get("kind") == "2on1_presale"]
    paid = sum(1 for l in rows if l.get("launch_paid_at"))
    joined = sum(1 for l in rows if l.get("code_redeemed_at"))
    needs_help = sum(1 for l in rows if l.get("pipeline_status") == "needs_help")
    need_first_text = sum(
        1 for l in rows if not l.get("texted_in_at") and not l.get("launch_paid_at")
    )
    in_conversation = sum(
        1
        for l in rows
        if l.get("texted_in_at")
        and not l.get("launch_paid_at")
        and not l.get("code_redeemed_at")
    )
    # Card on file (includes paid + unpaid holds).
    card_down = sum(
        1 for l in rows if l.get("card_saved_at") or l.get("launch_paid_at")
    )
    # Card saved, not yet charged — payment on hold until launch charge.
    on_hold = sum(
        1
        for l in rows
        if l.get("card_saved_at")
        and not l.get("launch_paid_at")
        and not l.get("code_redeemed_at")
    )
    no_card = sum(
        1
        for l in rows
        if not l.get("card_saved_at")
        and not l.get("launch_paid_at")
        and not l.get("code_redeemed_at")
    )
    never_reached = sum(
        1
        for l in rows
        if not l.get("outreach_count")
        and not l.get("notified_at")
        and not l.get("email_notified_at")
        and not l.get("texted_in_at")
        and not l.get("launch_paid_at")
    )
    return {
        "total": len(rows),
        "paid": paid,
        "joined": joined,
        "needs_help": needs_help,
        "need_first_text": need_first_text,
        "in_conversation": in_conversation,
        "card_down": card_down,
        "on_hold": on_hold,
        "no_card": no_card,
        "never_reached": never_reached,
        "collected_mrr_cents": paid * _JACOB_NUNO_LAUNCH_PRICE_CENTS,
        "projected_mrr_cents": len(rows) * _JACOB_NUNO_LAUNCH_PRICE_CENTS,
    }


def _launch_billing_by_profiles(profile_ids: List[str]) -> Dict[str, Dict[str, Any]]:
    """Batch billing snapshots for joined launch members (coach roster)."""
    ids = [str(pid).strip() for pid in profile_ids if pid]
    if not ids:
        return {}
    try:
        from app.services.coaching_2on1_launch import (
            get_lead_by_profile_id,
            launch_billing_status_for_profile,
        )
    except Exception:
        return {}

    out: Dict[str, Dict[str, Any]] = {}
    for pid in ids:
        try:
            snap = launch_billing_status_for_profile(pid)
            if snap:
                out[pid] = snap
                continue
            lead = get_lead_by_profile_id(pid)
            if lead:
                out[pid] = {
                    "status": "no_billing",
                    "launch_paid_at": lead.get("launch_paid_at"),
                    "launch_subscription_id": lead.get("launch_subscription_id"),
                    "cancel_at_period_end": False,
                    "current_period_end": None,
                }
        except Exception:
            continue
    return out


def _fetch_roster_clients(
    supa: Any,
    *,
    coach_id: str,
    jn_coach_ids: frozenset,
    q: Optional[str] = None,
    page_size: int = 500,
    max_rows: int = 5000,
) -> List[Dict[str, Any]]:
    """Load the full coach roster in pages (no silent 300-row cap)."""
    out: List[Dict[str, Any]] = []
    offset = 0
    safe_q = None
    if q:
        safe_q = q.replace("%", " ").replace("_", " ").replace(",", " ").strip()
    while offset < max_rows:
        def page_query(start: int = offset):
            query = supa.table("coaching_clients").select(ROSTER_COLS)
            if jn_coach_ids:
                query = query.in_("coach_id", list(jn_coach_ids))
            else:
                query = query.eq("coach_id", coach_id)
            if safe_q:
                query = query.or_(
                    f"name.ilike.%{safe_q}%,preferred_name.ilike.%{safe_q}%,email.ilike.%{safe_q}%"
                )
            return (
                query.order("created_at", desc=True)
                .range(start, start + page_size - 1)
                .execute()
            )

        rows = _safe_rows(page_query)
        if not rows:
            break
        out.extend(rows)
        if len(rows) < page_size:
            break
        offset += page_size
    return out


def _fetch_jn_sibling_rows(supa: Any, jn_coach_ids: frozenset) -> List[Dict[str, Any]]:
    """All JN launch client rows used for alias → canonical mapping."""
    if not jn_coach_ids:
        return []
    out: List[Dict[str, Any]] = []
    page_size = 500
    offset = 0
    while offset < 5000:
        def page_query(start: int = offset):
            return (
                supa.table("coaching_clients")
                .select("id, profile_id, email, phone, name, preferred_name, coach_id")
                .in_("coach_id", list(jn_coach_ids))
                .range(start, start + page_size - 1)
                .execute()
            )

        rows = _safe_rows(page_query)
        if not rows:
            break
        out.extend(rows)
        if len(rows) < page_size:
            break
        offset += page_size
    return out


def _dedupe_jacob_nuno_clients(
    clients: List[Dict[str, Any]], *, prefer_coach_id: str
) -> List[Dict[str, Any]]:
    """One roster row per app user when they are linked to both launch coaches."""
    by_key: Dict[str, Dict[str, Any]] = {}
    for row in clients:
        key = _client_roster_dedupe_key(row)
        prev = by_key.get(key)
        if not prev:
            by_key[key] = row
            continue
        pick = prev
        if row.get("coach_welcome_sent_at") and not prev.get("coach_welcome_sent_at"):
            pick = row
        elif str(row.get("coach_id") or "") == prefer_coach_id:
            pick = row
        merged = dict(pick)
        welcomed = prev.get("coach_welcome_sent_at") or row.get("coach_welcome_sent_at")
        if welcomed:
            merged["coach_welcome_sent_at"] = welcomed
        by_key[key] = merged
    return list(by_key.values())


def _client_roster_dedupe_key(row: Dict[str, Any]) -> str:
    profile_id = str(row.get("profile_id") or "").strip()
    if profile_id:
        return f"profile:{profile_id}"
    email = str(row.get("email") or "").strip().lower()
    if email:
        return f"email:{email}"
    phone = str(row.get("phone") or "").strip()
    if phone:
        return f"phone:{phone}"
    name = str(row.get("preferred_name") or row.get("name") or "").strip().lower()
    if name:
        return f"name:{name}"
    return f"id:{row.get('id')}"


def _related_client_ids(
    supa: Any,
    client: Dict[str, Any],
    coach: Dict[str, Any],
) -> List[str]:
    """All coaching_clients rows for the same person visible to this coach."""
    primary = str(client.get("id") or "").strip()
    ids: set[str] = {primary} if primary else set()
    if not _is_jacob_nuno_coach(coach):
        return list(ids)

    jn_ids = list(_jacob_nuno_coach_ids())
    if not jn_ids:
        return list(ids)

    dedupe_key = _client_roster_dedupe_key(client)
    if dedupe_key.startswith("id:"):
        return list(ids)

    for row in _safe_rows(
        lambda: supa.table("coaching_clients")
        .select("id, profile_id, email, phone, name, preferred_name")
        .in_("coach_id", jn_ids)
        .limit(200)
        .execute()
    ):
        if _client_roster_dedupe_key(row) != dedupe_key:
            continue
        rid = str(row.get("id") or "").strip()
        if rid:
            ids.add(rid)
    return list(ids)


def _preferred_client_id_for_coach(coach_id: str, client_id: str) -> str:
    """The roster row id a specific coach should deep-link to."""
    supa = get_coaching_supabase()
    rows = _safe_rows(
        lambda: supa.table("coaching_clients")
        .select("id, coach_id, profile_id, email, phone, name, preferred_name")
        .eq("id", client_id)
        .limit(1)
        .execute()
    )
    if not rows:
        return client_id
    client = rows[0]
    jn_ids = _jacob_nuno_coach_ids()
    if jn_ids and str(client.get("coach_id") or "") in jn_ids:
        related = _related_client_ids(supa, client, {"id": coach_id})
        for rid in related:
            sibling = _safe_rows(
                lambda rid=rid: supa.table("coaching_clients")
                .select("id, coach_id")
                .eq("id", rid)
                .limit(1)
                .execute()
            )
            if sibling and str(sibling[0].get("coach_id") or "") == coach_id:
                return str(sibling[0]["id"])
    return client_id


def _full_coach(coach_id: str, lite: Dict[str, Any]) -> Dict[str, Any]:
    rows = _safe_rows(
        lambda: get_coaching_supabase()
        .table("coaching_coaches")
        .select("*")
        .eq("id", coach_id)
        .limit(1)
        .execute()
    )
    return rows[0] if rows else lite


def _activity_sort_ts(client: Dict[str, Any], last_activity_by: Dict[str, str]) -> str:
    cid = str(client.get("id") or "")
    return last_activity_by.get(cid) or ""


def _sort_clients_by_last_activity(
    clients: List[Dict[str, Any]],
    last_activity_by: Dict[str, str],
) -> None:
    clients.sort(
        key=lambda client: _activity_sort_ts(client, last_activity_by),
        reverse=True,
    )


def _unclaimed_access_code_client_ids(client_ids: List[str]) -> set[str]:
    """Client ids that have a minted claim code waiting to be unlocked in the app."""
    ids = [str(cid).strip() for cid in client_ids if cid]
    if not ids:
        return set()
    rows = _safe_rows(
        lambda: get_coaching_supabase()
        .table("coaching_entitlements")
        .select("client_id")
        .in_("client_id", ids)
        .not_.is_("claim_code", "null")
        .is_("claimed_at", "null")
        .execute()
    )
    return {str(row["client_id"]) for row in rows if row.get("client_id")}


def _profiles_for_roster(clients: List[Dict[str, Any]]) -> Dict[str, Dict[str, Any]]:
    """Batch-load FitFo profiles so roster labels can prefer @username."""
    profile_ids = sorted(
        {
            str(client.get("profile_id") or "").strip()
            for client in clients
            if str(client.get("profile_id") or "").strip()
        }
    )
    if not profile_ids:
        return {}
    out: Dict[str, Dict[str, Any]] = {}
    chunk_size = 100
    for i in range(0, len(profile_ids), chunk_size):
        chunk = profile_ids[i : i + chunk_size]
        rows = _safe_rows(
            lambda ids=chunk: get_coaching_supabase()
            .table("profiles")
            .select("id, username, full_name, email, phone")
            .in_("id", ids)
            .execute()
        )
        for row in rows:
            pid = str(row.get("id") or "").strip()
            if pid:
                out[pid] = row
    return out


def _with_roster_display_fields(
    client: Dict[str, Any],
    profiles_by_id: Mapping[str, Dict[str, Any]],
) -> Dict[str, Any]:
    """Attach username and never surface OAuth placeholders like 'Fitfo User'."""
    pid = str(client.get("profile_id") or "").strip()
    profile = profiles_by_id.get(pid) if pid else None
    username = str((profile or {}).get("username") or "").strip().lstrip("@") or None
    display = _client_display_name(client, profile)
    # Prefer roster phone; fall back to linked FitFo profile phone (OTP signup).
    phone = _as_phone_text(client.get("phone")) or _as_phone_text(
        (profile or {}).get("phone")
    )
    return {
        **client,
        "username": username,
        "name": display,
        "phone": phone or None,
    }


def _merge_client_enrichment(
    client: Dict[str, Any],
    *,
    adherence_by: Dict[str, Any],
    weight_by: Dict[str, Any],
    workouts_by: Dict[str, int],
    last_activity_by: Dict[str, str],
    hit_yesterday_by: Dict[str, bool],
    weekly_by: Dict[str, List[Dict[str, Any]]],
    flags_by: Dict[str, List[Dict[str, Any]]],
    unread_message_by: Dict[str, Dict[str, Any]],
    awaiting_reply_by: Dict[str, Dict[str, Any]],
    private_room_by: Dict[str, str],
    last_dm_by: Dict[str, str],
    unclaimed_code_ids: Optional[set[str]] = None,
    daily_log_today_by: Optional[Dict[str, Dict[str, Any]]] = None,
) -> Dict[str, Any]:
    cid = str(client["id"])
    linked = bool(str(client.get("profile_id") or "").strip())
    daily_log = (daily_log_today_by or {}).get(cid)
    return {
        **client,
        "adherence": adherence_by.get(cid),
        "weight_today": weight_by.get(cid),
        "workouts_this_week": workouts_by.get(cid, 0),
        "last_activity_at": last_activity_by.get(cid),
        "hit_yesterday": bool(hit_yesterday_by.get(cid)),
        "daily_log_today": daily_log,
        "checked_in_today": bool(daily_log),
        "weekly_check_ins": weekly_by.get(cid, []),
        "review_flags": sorted(
            flags_by.get(cid, []),
            key=lambda x: x.get("severity") or 0,
            reverse=True,
        ),
        "unread_message_count": unread_message_by.get(cid, {}).get("count", 0),
        "pending_message_preview": unread_message_by.get(cid, {}).get("preview"),
        "pending_message_at": unread_message_by.get(cid, {}).get("created_at"),
        "awaiting_coach_reply": cid in awaiting_reply_by,
        "awaiting_coach_reply_preview": awaiting_reply_by.get(cid, {}).get("preview"),
        "awaiting_coach_reply_at": awaiting_reply_by.get(cid, {}).get("created_at"),
        "last_direct_message_at": last_dm_by.get(cid),
        "private_chat_room_id": private_room_by.get(cid),
        "has_unclaimed_access_code": (
            (not linked) and cid in (unclaimed_code_ids or set())
        ),
    }


def _inactive_preview_clients(
    all_clients: List[Dict[str, Any]],
    *,
    workouts_by: Dict[str, int],
    last_activity_by: Dict[str, str],
    unread_message_by: Dict[str, Dict[str, Any]],
    hit_yesterday_by: Dict[str, bool],
    limit: int = 8,
) -> List[Dict[str, Any]]:
    """Lightweight at-risk scan across the full roster (no weekly check-in arrays)."""
    inactive: List[tuple[int, Dict[str, Any]]] = []
    now = datetime.now(timezone.utc)
    for client in all_clients:
        status = str(client.get("status") or "active").lower()
        if status in {"paused", "cancelled", "canceled", "inactive", "archived"}:
            continue
        created_raw = client.get("created_at")
        if created_raw:
            try:
                created = datetime.fromisoformat(str(created_raw).replace("Z", "+00:00"))
                if created.tzinfo is None:
                    created = created.replace(tzinfo=timezone.utc)
                if (now - created).days < 5:
                    continue
            except ValueError:
                pass

        cid = str(client["id"])
        unread = unread_message_by.get(cid, {}).get("count", 0) or 0
        workouts = workouts_by.get(cid, 0) or 0
        last_activity = last_activity_by.get(cid)
        quiet_days = None
        if last_activity:
            try:
                last_ts = datetime.fromisoformat(str(last_activity).replace("Z", "+00:00"))
                if last_ts.tzinfo is None:
                    last_ts = last_ts.replace(tzinfo=timezone.utc)
                quiet_days = max(0, (now - last_ts).days)
            except ValueError:
                quiet_days = None

        score = 0
        if unread > 0:
            score += 30
        if workouts == 0:
            score += 15
        if not hit_yesterday_by.get(cid):
            score += 20
        if quiet_days is not None and quiet_days >= 7:
            score += 10 + min(quiet_days, 21)
        elif quiet_days is None and workouts == 0:
            score += 10

        if score >= 15:
            inactive.append((score, client))

    inactive.sort(key=lambda row: row[0], reverse=True)
    cap = len(inactive) if limit <= 0 else min(limit, len(inactive))
    preview: List[Dict[str, Any]] = []
    for _, client in inactive[:cap]:
        cid = str(client["id"])
        preview.append(
            {
                **client,
                "workouts_this_week": workouts_by.get(cid, 0),
                "last_activity_at": last_activity_by.get(cid),
                "hit_yesterday": bool(hit_yesterday_by.get(cid)),
                "unread_message_count": unread_message_by.get(cid, {}).get("count", 0),
                "pending_message_preview": unread_message_by.get(cid, {}).get("preview"),
                "pending_message_at": unread_message_by.get(cid, {}).get("created_at"),
            }
        )
    return preview


def _collect_overview_leads(
    coach_full: Dict[str, Any],
    *,
    with_leads: bool = True,
    paginated: bool = False,
) -> tuple[List[Dict[str, Any]], int]:
    """Community + pipeline + JN 2:1 leads for the coach overview.

    Returns ``(leads, presale_lead_count)``. When ``with_leads`` is false and the
    roster is paginated, only a count is needed for headline stats — skip the
    heavy JN merge / outreach hydration.
    """
    leads: List[Dict[str, Any]] = []
    presale_lead_count = 0
    jn_coach = _is_jacob_nuno_coach(coach_full)

    if with_leads or not paginated:
        try:
            presale_rows = coaching_public.fetch_community_presale_leads(coach_full["id"])
        except Exception:
            _LOG.warning(
                "fetch_community_presale_leads failed coach=%s",
                coach_full.get("id"),
                exc_info=True,
            )
            presale_rows = []
        try:
            from app.services.coaching_public import is_live_rsvp_source
        except Exception:

            def is_live_rsvp_source(_source: Any) -> bool:  # type: ignore[misc]
                return False

        # Live RSVPs stay on the roster as their own kind (webinar signup status).
        # They still count toward Total leads — everyone who signed up.
        leads = [
            {
                **row,
                "kind": (
                    "live_rsvp"
                    if is_live_rsvp_source(row.get("source"))
                    else "presale"
                ),
                "status": (
                    "live_rsvp"
                    if is_live_rsvp_source(row.get("source"))
                    else "presale"
                ),
            }
            for row in presale_rows
        ]
        presale_lead_count = len(leads)
        _enrich_solo_presale_card_holds(coach_full["id"], leads)
    else:
        presale_lead_count = _presale_leads_count(coach_full["id"])

    supa = get_coaching_supabase()
    # Legacy pipeline leads assigned to this coach (if any).
    for row in _safe_rows(
        lambda: supa.table("coaching_leads")
        .select(
            "id, name, email, phone, status, source, created_at, last_contacted_at"
        )
        .eq("assigned_coach_id", coach_full["id"])
        .order("created_at", desc=True)
        .limit(100)
        .execute()
    ):
        if row.get("id") not in {l.get("id") for l in leads}:
            leads.append(
                {
                    **row,
                    "kind": "pipeline",
                    "notified_at": row.get("last_contacted_at"),
                }
            )

    if with_leads or not paginated:
        leads = _merge_jacob_nuno_2on1_leads(coach_full, leads)
    elif jn_coach:
        presale_lead_count += _count_jacob_nuno_2on1_leads()

    return leads, presale_lead_count


def _get_leads_only_overview(coach: Dict[str, Any]) -> Dict[str, Any]:
    """Lean Growth hydrator — leads + launch stats, no roster rollups."""
    supa = get_coaching_supabase()
    coach_full = _full_coach(coach["id"], coach)
    leads, _presale_count = _collect_overview_leads(
        coach_full, with_leads=True, paginated=False
    )

    onboarding_rows = _safe_rows(
        lambda: supa.table("coaching_coach_onboarding")
        .select("offers, coach_offer")
        .eq("coach_id", coach["id"])
        .limit(1)
        .execute()
    )
    onboarding = onboarding_rows[0] if onboarding_rows else {}
    offers = coaching_public._load_offers(supa, coach["id"])
    coaching_price_cents, _ = coaching_public._resolve_coaching_price(offers, onboarding)

    launch_stats: Optional[Dict[str, Any]] = None
    if _is_jacob_nuno_coach(coach_full):
        if not coaching_price_cents:
            coaching_price_cents = _JACOB_NUNO_LAUNCH_PRICE_CENTS
        launch_stats = _launch_stats_for_leads(leads)
        try:
            from app.services import sendblue

            launch_stats["sendblue_configured"] = sendblue.configured()
            launch_stats["sendblue_number"] = sendblue.get_number() or None
        except Exception:
            launch_stats["sendblue_configured"] = False
            launch_stats["sendblue_number"] = None

    lead_total = len(leads)
    price_cents = int(coaching_price_cents or 0)

    return {
        "coach": coach_full,
        "creator": None,
        "clients": [],
        "inactive_clients": [],
        "clients_pagination": {
            "total": 0,
            "limit": 0,
            "offset": 0,
            "has_more": False,
        },
        "pending_reviews": [],
        "leads": leads,
        "upcoming_sessions": [],
        "community_channels": [],
        **_EMPTY_OVERVIEW_EXTRAS,
        "notifications": [],
        "notifications_unread": 0,
        "launch_calendar": None,
        "stats": {
            "active_clients": 0,
            "at_risk": 0,
            "hit_yesterday": 0,
            "checked_in_today": 0,
            "missing_checkins_today": 0,
            "unread_messages": 0,
            "leads": {"total": lead_total},
            "pending_programs": 0,
            "nutrition_plans_needed": 0,
            "coaching_price_cents": coaching_price_cents,
            "projected_sales_cents": price_cents * lead_total,
            "creator_brain_enabled": False,
            **({"launch": launch_stats} if launch_stats else {}),
        },
        "analytics": {"people": {"questions_needing_attention": []}},
    }


def get_cohort_overview(
    coach: Dict[str, Any],
    *,
    q: Optional[str] = None,
    limit: int = 0,
    offset: int = 0,
    with_leads: bool = True,
    leads_only: bool = False,
) -> Dict[str, Any]:
    if leads_only:
        return _get_leads_only_overview(coach)

    supa = get_coaching_supabase()
    coach_full = _full_coach(coach["id"], coach)
    today = _today()
    week_ago = _days_ago(7)
    yesterday = _days_ago(1)
    jn_coach = _is_jacob_nuno_coach(coach_full)
    jn_coach_ids = _jacob_nuno_coach_ids() if jn_coach else frozenset()

    # ── Roster ────────────────────────────────────────────────────────────
    # Jacob & Nuno share one launch community — both coaches see the same
    # redeemed members (JN- code). Everyone else only sees their own roster.
    # Paginate past Supabase's default row cap — a hard .limit(300) hid clients
    # (and their DMs) from inbox search on large launch rosters.
    all_clients = _fetch_roster_clients(
        supa,
        coach_id=str(coach["id"]),
        jn_coach_ids=jn_coach_ids if jn_coach else frozenset(),
        q=q,
    )
    all_clients = [
        c for c in all_clients if c.get("status") in ("waitlist", "active", "paused")
    ]
    if jn_coach:
        all_clients = _dedupe_jacob_nuno_clients(all_clients, prefer_coach_id=str(coach["id"]))

    total_clients = len(all_clients)
    paginated = bool(limit and limit > 0)
    if jn_coach and not paginated:
        _maybe_backfill_shared_launch_clients()
    page_offset = max(0, offset) if paginated else 0
    page_size = limit if paginated else total_clients
    all_ids = [c["id"] for c in all_clients]

    canonical_by_alias: Dict[str, str] = {}
    siblings_by_canonical: Dict[str, set[str]] = {}
    if jn_coach:
        canonical_by_alias, siblings_by_canonical = _build_jacob_nuno_canonical_maps(
            supa, all_clients, coach_full, jn_coach_ids
        )

    # ── Per-client rollups (skip when roster empty) ───────────────────────
    adherence_by: Dict[str, Any] = {}
    weight_by: Dict[str, Any] = {}
    workouts_by: Dict[str, int] = {}
    last_activity_by: Dict[str, str] = {}
    hit_yesterday_by: Dict[str, bool] = {}
    checked_in_today_by: Dict[str, bool] = {}
    daily_log_today_by: Dict[str, Dict[str, Any]] = {}
    weekly_by: Dict[str, List[Dict[str, Any]]] = {}
    flags_by: Dict[str, List[Dict[str, Any]]] = {}
    unread_message_by: Dict[str, Dict[str, Any]] = {}
    private_room_by: Dict[str, str] = {}
    private_rooms: List[Dict[str, Any]] = []

    # Activity metrics hydrate the full roster so paginated client lists can sort
    # by most-recent activity before slicing the page.
    activity_rollup_ids = all_ids

    if paginated and all_ids:
        page_hit, page_today = _checkin_stats_for_clients(
            supa, all_ids, yesterday=yesterday, today=today
        )
        hit_yesterday_by.update(page_hit)
        checked_in_today_by.update(page_today)

    if activity_rollup_ids:
        activity_rollup_id_set = {str(cid) for cid in activity_rollup_ids}
        rollup_rows = [
            c for c in all_clients if str(c.get("id") or "") in activity_rollup_id_set
        ]
        expanded_rollup_ids = _expanded_rollup_client_ids(
            rollup_rows, siblings_by_canonical
        )
        week_start = datetime.combine(
            date.fromisoformat(week_ago), datetime.min.time(), tzinfo=timezone.utc
        )

        for s in _safe_rows(
            lambda: supa.table("coaching_workout_sessions")
            .select("client_id, completed_at")
            .in_("client_id", expanded_rollup_ids)
            .not_.is_("completed_at", "null")
            .gte("completed_at", _days_ago(60))
            .execute()
        ):
            raw_cid = s.get("client_id")
            if not raw_cid:
                continue
            cid = canonical_by_alias.get(raw_cid, raw_cid)
            ts = s.get("completed_at")
            if ts and (cid not in last_activity_by or ts > last_activity_by[cid]):
                last_activity_by[cid] = ts
            if ts and _activity_ts_at_or_after(ts, week_start):
                workouts_by[cid] = workouts_by.get(cid, 0) + 1

        for c in _safe_rows(
            lambda: supa.table("coaching_daily_checkins")
            .select("client_id, date, submitted_at")
            .in_("client_id", expanded_rollup_ids)
            .gte("date", _days_ago(60))
            .order("submitted_at", desc=True)
            .execute()
        ):
            raw_cid = c.get("client_id")
            if not raw_cid:
                continue
            cid = canonical_by_alias.get(raw_cid, raw_cid)
            ts = c.get("submitted_at") or c.get("date")
            if ts and (cid not in last_activity_by or ts > last_activity_by[cid]):
                last_activity_by[cid] = ts
            if not paginated:
                if c.get("date") == yesterday:
                    hit_yesterday_by[cid] = True
                if c.get("date") == today:
                    checked_in_today_by[cid] = True

        _merge_mobile_app_activity(
            rollup_rows,
            workouts_by=workouts_by,
            last_activity_by=last_activity_by,
            week_ago=week_ago,
        )

    _canonicalize_client_activity_maps(
        canonical_by_alias,
        hit_yesterday_by,
        checked_in_today_by,
        last_activity_by,
        workouts_by,
    )

    _sort_clients_by_last_activity(all_clients, last_activity_by)

    # Compute unread across the full roster before slicing the page so:
    # 1) page-0 can pin clients with waiting DMs (parity with mobile inbox)
    # 2) unread badges aren't limited to whoever happened to land on the page
    # For Jacob/Nuno, messages may live on either coach_id / sibling client row.
    dm_coach_ids = (
        sorted(jn_coach_ids)
        if jn_coach and jn_coach_ids
        else [str(coach["id"])]
    )
    dm_client_ids: List[str] = []
    if all_ids:
        seen_dm_ids: set[str] = set()
        for cid in all_ids:
            for sibling in siblings_by_canonical.get(str(cid), {str(cid)}):
                sid = str(sibling)
                if sid and sid not in seen_dm_ids:
                    seen_dm_ids.add(sid)
                    dm_client_ids.append(sid)
            if str(cid) not in seen_dm_ids:
                seen_dm_ids.add(str(cid))
                dm_client_ids.append(str(cid))
    pending_raw = (
        _pending_direct_messages_for_coaches(dm_coach_ids, dm_client_ids)
        if dm_client_ids
        else {}
    )
    pending_all: Dict[str, Dict[str, Any]] = {}
    for raw_cid, info in pending_raw.items():
        canon = str(canonical_by_alias.get(raw_cid, raw_cid))
        prev = pending_all.get(canon)
        if not prev or str(info.get("created_at") or "") > str(prev.get("created_at") or ""):
            pending_all[canon] = info

    awaiting_raw = (
        _awaiting_coach_reply_direct_messages_for_coaches(dm_coach_ids, dm_client_ids)
        if dm_client_ids
        else {}
    )
    awaiting_all: Dict[str, Dict[str, Any]] = {}
    for raw_cid, info in awaiting_raw.items():
        canon = str(canonical_by_alias.get(raw_cid, raw_cid))
        prev = awaiting_all.get(canon)
        if not prev or str(info.get("created_at") or "") > str(prev.get("created_at") or ""):
            awaiting_all[canon] = info

    if paginated:
        # Keep one stable order for every page so inbox "load all" pagination
        # cannot skip clients (needs-reply pinned first, then activity).
        reply_ids = {str(cid) for cid in awaiting_all}
        if reply_ids:
            unread_first = [
                c for c in all_clients if str(c.get("id") or "") in reply_ids
            ]
            unread_first.sort(
                key=lambda c: str(
                    (awaiting_all.get(str(c.get("id") or "")) or {}).get("created_at")
                    or ""
                ),
                reverse=True,
            )
            rest = [
                c for c in all_clients if str(c.get("id") or "") not in reply_ids
            ]
            ordered = unread_first + rest
        else:
            ordered = all_clients
        clients = ordered[page_offset : page_offset + page_size]
    else:
        clients = all_clients

    ids = [c["id"] for c in clients]
    detail_ids = ids

    if detail_ids:
        for a in _safe_rows(
            lambda: supa.table("coaching_client_adherence")
            .select(
                "client_id, cycle_number, start_date, end_date, days_checked_in, "
                "workout_adherence_pct, review_submitted, earned_free_month"
            )
            .gte("end_date", today)
            .in_("client_id", detail_ids)
            .execute()
        ):
            adherence_by.setdefault(a["client_id"], a)

        for w in _safe_rows(
            lambda: supa.table("coaching_weight_trend")
            .select("client_id, date, weight_lbs, rolling_7day_lbs")
            .in_("client_id", detail_ids)
            .gte("date", week_ago)
            .order("date", desc=True)
            .execute()
        ):
            weight_by.setdefault(w["client_id"], w)

        if not paginated:
            for cid, rows in _weekly_check_ins_by_client(
                supa, detail_ids, canonical_by_alias=canonical_by_alias or None
            ).items():
                weekly_by[cid] = rows

            for cid, checkins in weekly_by.items():
                if cid in weight_by or not checkins:
                    continue
                latest = checkins[0]
                weight_val = latest.get("weight_lbs")
                if weight_val is None and latest.get("weight") is not None:
                    weight_val = latest.get("weight")
                if weight_val is None:
                    continue
                weight_by[cid] = {
                    "client_id": cid,
                    "weight_lbs": weight_val,
                    "date": latest.get("week_start_date") or latest.get("week_start"),
                }

        for f in _safe_rows(
            lambda: supa.table("coaching_weekly_review_flags")
            .select("client_id, flag_kind, flag_reason, severity, week_start_date")
            .in_("client_id", detail_ids)
            .execute()
        ):
            flags_by.setdefault(f["client_id"], []).append(f)

        for room in _safe_rows(
            lambda: supa.table("coaching_chat_rooms")
            .select("id, client_id, whop_channel_id")
            .eq("coach_id", coach["id"])
            .eq("room_type", "private")
            .in_("client_id", detail_ids)
            .is_("archived_at", "null")
            .execute()
        ):
            private_rooms.append(room)
            cid = room.get("client_id")
            if cid and cid not in private_room_by:
                private_room_by[cid] = room["id"]

        detail_rows = [c for c in clients if c.get("id")]
        daily_log_ids = _expanded_rollup_client_ids(
            detail_rows, siblings_by_canonical
        )
        daily_log_today_by = _daily_log_today_by_client(
            supa,
            daily_log_ids,
            today=today,
            canonical_by_alias=canonical_by_alias or None,
        )

    # Apply the full-roster unread map onto the clients we return.
    for cid in detail_ids:
        key = str(cid)
        if key in pending_all:
            unread_message_by[key] = pending_all[key]
        else:
            unread_message_by.pop(key, None)

    awaiting_reply_by: Dict[str, Dict[str, Any]] = {}
    for cid in detail_ids:
        key = str(cid)
        if key in awaiting_all:
            awaiting_reply_by[key] = awaiting_all[key]

    last_dm_by = _last_direct_message_at_by_coaches(dm_coach_ids)
    if canonical_by_alias:
        canonical_last_dm: Dict[str, str] = {}
        for raw_id, ts in last_dm_by.items():
            cid = canonical_by_alias.get(raw_id, raw_id)
            prev = canonical_last_dm.get(cid)
            if not prev or ts > prev:
                canonical_last_dm[cid] = ts
        last_dm_by = canonical_last_dm

    unlinked_ids = [
        str(c["id"])
        for c in clients
        if c.get("id") and not str(c.get("profile_id") or "").strip()
    ]
    unclaimed_code_ids = _unclaimed_access_code_client_ids(unlinked_ids)

    roster_for_labels = all_clients if not paginated else clients
    profiles_by_id = _profiles_for_roster(roster_for_labels)
    labeled_clients = [
        _with_roster_display_fields(c, profiles_by_id) for c in clients
    ]
    labeled_by_id = {str(c["id"]): c for c in labeled_clients if c.get("id")}
    # Inactive preview may scan the full roster; reuse the same label map.
    for c in roster_for_labels:
        cid = str(c.get("id") or "")
        if cid and cid not in labeled_by_id:
            labeled_by_id[cid] = _with_roster_display_fields(c, profiles_by_id)

    enriched = [
        _merge_client_enrichment(
            c,
            adherence_by=adherence_by,
            weight_by=weight_by,
            workouts_by=workouts_by,
            last_activity_by=last_activity_by,
            hit_yesterday_by=hit_yesterday_by,
            weekly_by=weekly_by,
            flags_by=flags_by,
            unread_message_by=unread_message_by,
            awaiting_reply_by=awaiting_reply_by,
            private_room_by=private_room_by,
            last_dm_by=last_dm_by,
            unclaimed_code_ids=unclaimed_code_ids,
            daily_log_today_by=daily_log_today_by,
        )
        for c in labeled_clients
    ]

    inactive_all = _inactive_preview_clients(
        list(labeled_by_id.values()) if not paginated else labeled_clients,
        workouts_by=workouts_by,
        last_activity_by=last_activity_by,
        unread_message_by=unread_message_by,
        hit_yesterday_by=hit_yesterday_by,
        limit=0,
    )
    inactive_preview = inactive_all[:8]

    if jn_coach and not paginated:
        billing_by_profile = _launch_billing_by_profiles(
            [str(c.get("profile_id") or "") for c in clients]
        )
        if billing_by_profile:
            enriched = [
                {
                    **row,
                    "launch_billing": billing_by_profile.get(str(row.get("profile_id") or "")),
                }
                for row in enriched
            ]

    # ── A few high-value secondary arrays ─────────────────────────────────
    pending_reviews = _safe_rows(
        lambda: supa.table("coaching_reviews")
        .select(
            "id, client_id, cycle_id, status, submitted_at, approved_at, "
            "published_at, consent_to_publish, video_url"
        )
        .order("submitted_at", desc=True)
        .limit(50)
        .execute()
    )
    # Presale waitlist signups (fitfo.app/<handle> phone capture) — pooled across
    # the coach's community page when applicable.
    leads, presale_lead_count = _collect_overview_leads(
        coach_full, with_leads=with_leads, paginated=paginated
    )
    now_iso = datetime.now(timezone.utc).isoformat()
    # Prefer announced community lives (coaching_live_sessions) so Today
    # "Upcoming call" matches what clients see in Coach Hub / Live sessions.
    live_upcoming = _safe_rows(
        lambda: supa.table("coaching_live_sessions")
        .select(
            "id, title, description, scheduled_start_at, scheduled_end_at, "
            "status, join_url"
        )
        .eq("coach_id", coach["id"])
        .eq("status", "scheduled")
        .gte("scheduled_start_at", now_iso)
        .order("scheduled_start_at", desc=False)
        .limit(20)
        .execute()
    )
    upcoming_sessions: List[Dict[str, Any]] = []
    for row in live_upcoming:
        start = row.get("scheduled_start_at")
        end = row.get("scheduled_end_at")
        duration_min = None
        try:
            if start and end:
                delta = datetime.fromisoformat(str(end).replace("Z", "+00:00")) - datetime.fromisoformat(
                    str(start).replace("Z", "+00:00")
                )
                mins = int(delta.total_seconds() // 60)
                if mins > 0:
                    duration_min = mins
        except Exception:
            duration_min = None
        upcoming_sessions.append(
            {
                "id": row.get("id"),
                "type": "live",
                "title": row.get("title"),
                "scheduled_for": start,
                "duration_min": duration_min,
                "join_url": row.get("join_url"),
                "recording_url": None,
                "client_id": None,
                "cancelled": False,
                "source": "live_session",
            }
        )
    if not upcoming_sessions:
        upcoming_sessions = _safe_rows(
            lambda: supa.table("coaching_sessions")
            .select(
                "id, type, title, scheduled_for, duration_min, join_url, "
                "recording_url, client_id, cancelled"
            )
            .gte("scheduled_for", now_iso)
            .order("scheduled_for", desc=False)
            .limit(50)
            .execute()
        )
    community_channels = _safe_rows(
        lambda: supa.table("coaching_community_channels")
        .select("id, slug, name, description, can_post_min_tier")
        .eq("archived", False)
        .order("sort_order", desc=False)
        .execute()
    )

    active_count = sum(1 for c in all_clients if c.get("status") == "active")
    hit_yesterday_count = sum(1 for c in all_clients if hit_yesterday_by.get(c["id"]))
    # Match Check-ins panel: linked 1:1 clients only. Community members have a
    # separate product (no private daily-log expectation) and must not inflate
    # the missing-check-in badge.
    checkin_eligible = [c for c in all_clients if _is_daily_checkin_eligible(c)]
    checked_in_today_count = sum(
        1 for c in checkin_eligible if checked_in_today_by.get(c["id"])
    )
    missing_checkins_today = len(checkin_eligible) - checked_in_today_count
    at_risk_count = len(inactive_all)

    if paginated:
        unread_messages = sum(info.get("count") or 0 for info in unread_message_by.values())
        analytics = {
            "people": {"questions_needing_attention": [{}] * unread_messages},
        }
    else:
        analytics = build_coach_analytics(coach_full, clients, enriched)
        unread_messages = len(analytics["people"]["questions_needing_attention"])

    onboarding_rows = _safe_rows(
        lambda: supa.table("coaching_coach_onboarding")
        .select("offers, coach_offer")
        .eq("coach_id", coach["id"])
        .limit(1)
        .execute()
    )
    onboarding = onboarding_rows[0] if onboarding_rows else {}
    offers = coaching_public._load_offers(supa, coach["id"])
    coaching_price_cents, _ = coaching_public._resolve_coaching_price(offers, onboarding)
    launch_stats: Optional[Dict[str, Any]] = None
    if _is_jacob_nuno_coach(coach_full):
        if not coaching_price_cents:
            coaching_price_cents = _JACOB_NUNO_LAUNCH_PRICE_CENTS
        launch_stats = _launch_stats_for_leads(leads)
        try:
            from app.services import sendblue

            launch_stats["sendblue_configured"] = sendblue.configured()
            launch_stats["sendblue_number"] = sendblue.get_number() or None
        except Exception:
            launch_stats["sendblue_configured"] = False
            launch_stats["sendblue_number"] = None
        billing_rows = [
            c.get("launch_billing")
            for c in enriched
            if isinstance(c.get("launch_billing"), dict)
        ]
        launch_stats["recurring"] = sum(
            1 for b in billing_rows if b.get("status") == "active"
        )
        launch_stats["cancel_pending"] = sum(
            1 for b in billing_rows if b.get("status") == "cancel_pending"
        )
        launch_stats["no_billing"] = sum(
            1 for b in billing_rows if b.get("status") == "no_billing"
        )
        launch_stats["lapsed"] = sum(
            1 for b in billing_rows if b.get("status") == "lapsed"
        )

    if with_leads or not paginated:
        # Everyone on the lead roster: waitlist, pipeline, webinar RSVPs, 2:1, etc.
        lead_total = len(leads)
    else:
        lead_total = presale_lead_count + len(leads)
    client_count = total_clients + lead_total
    price_cents = int(coaching_price_cents or 0)
    projected_sales_cents = price_cents * client_count

    try:
        from app.services import coaching_notifications

        notifications = coaching_notifications.list_coach_notifications(coach["id"])
    except Exception:
        notifications = {"items": [], "unread": 0}

    creator_shape = None
    try:
        from app.services import creator_library_db, creator_profile_enrich

        linked_creator = creator_library_db.resolve_creator_for_coach(coach_full)
        creator_shape = creator_profile_enrich.creator_public_shape(linked_creator)
    except Exception:
        _LOG.warning(
            "resolve_creator_for_coach failed coach=%s",
            coach.get("id"),
            exc_info=True,
        )

    try:
        from app.services import coaching_plan_delivery

        plan_review_count = len(coaching_plan_delivery.list_plan_reviews(coach["id"]))
    except Exception:
        plan_review_count = 0

    nutrition_plans_needed = 0
    try:
        from app.services import coaching_nutrition_service

        program_client_rows = _safe_rows(
            lambda: supa.table("coaching_programs")
            .select("client_id")
            .eq("coach_id", coach["id"])
            .eq("is_template", False)
            .eq("status", "active")
            .not_.is_("client_id", "null")
            .execute()
        )
        program_client_ids = sorted(
            {str(row["client_id"]) for row in program_client_rows if row.get("client_id")}
        )
        if program_client_ids:
            nutrition_by_client = coaching_nutrition_service.list_nutrition_status_for_clients(
                program_client_ids
            )
            nutrition_plans_needed = sum(
                1
                for cid in program_client_ids
                if nutrition_by_client.get(cid, {}).get("status") == "none"
            )
    except Exception:
        nutrition_plans_needed = 0

    launch_calendar = None
    try:
        from app.services import coaching_launch_calendar

        launch_calendar = coaching_launch_calendar.get_launch_calendar(coach_full)
    except Exception:
        _LOG.info(
            "launch calendar load failed coach=%s",
            coach.get("id"),
            exc_info=True,
        )

    creator_brain_enabled = False
    try:
        from app.services import coaching_creator_brain

        creator_brain_enabled = coaching_creator_brain.is_enabled_for(coach_full)
    except Exception:
        creator_brain_enabled = _is_jacob_nuno_coach(coach_full)

    return {
        "coach": coach_full,
        "creator": creator_shape,
        "clients": enriched,
        "inactive_clients": inactive_preview,
        "clients_pagination": {
            "total": total_clients,
            "limit": page_size,
            "offset": page_offset,
            "has_more": page_offset + len(enriched) < total_clients,
        },
        "pending_reviews": pending_reviews,
        "leads": leads,
        "upcoming_sessions": upcoming_sessions,
        "community_channels": community_channels,
        **_EMPTY_OVERVIEW_EXTRAS,
        "notifications": notifications["items"],
        "notifications_unread": notifications["unread"],
        "launch_calendar": launch_calendar,
        "stats": {
            "active_clients": active_count,
            "at_risk": at_risk_count,
            "hit_yesterday": hit_yesterday_count,
            "checked_in_today": checked_in_today_count,
            "missing_checkins_today": missing_checkins_today,
            "unread_messages": unread_messages,
            "leads": {"total": lead_total},
            "pending_programs": plan_review_count,
            "nutrition_plans_needed": nutrition_plans_needed,
            "coaching_price_cents": coaching_price_cents,
            "projected_sales_cents": projected_sales_cents,
            "creator_brain_enabled": creator_brain_enabled,
            **({"launch": launch_stats} if launch_stats else {}),
        },
        "analytics": analytics,
    }


def coach_can_access_client(coach: Dict[str, Any], client_id: str) -> bool:
    """True when this coach may read or edit client-scoped coaching data."""
    supa = get_coaching_supabase()
    jn_ids = _jacob_nuno_coach_ids() if _is_jacob_nuno_coach(coach) else frozenset()

    def client_query():
        query = supa.table("coaching_clients").select("id").eq("id", client_id)
        if jn_ids:
            query = query.in_("coach_id", list(jn_ids))
        else:
            query = query.eq("coach_id", coach["id"])
        return query.limit(1).execute()

    return bool(_safe_rows(client_query))


def get_client_deep_dive(coach: Dict[str, Any], client_id: str) -> Optional[Dict[str, Any]]:
    """One client's coach-scoped snapshot. Returns None if not found."""
    supa = get_coaching_supabase()

    def client_query():
        jn_ids = _jacob_nuno_coach_ids() if _is_jacob_nuno_coach(coach) else frozenset()
        query = supa.table("coaching_clients").select("*").eq("id", client_id)
        if jn_ids:
            query = query.in_("coach_id", list(jn_ids))
        else:
            query = query.eq("coach_id", coach["id"])
        return query.limit(1).execute()

    rows = _safe_rows(client_query)
    if not rows:
        return None
    client = rows[0]
    related_ids = _related_client_ids(supa, client, coach)

    def by_related(table: str, cols: str, order: str, n: int) -> List[Dict[str, Any]]:
        return _safe_rows(
            lambda: supa.table(table)
            .select(cols)
            .in_("client_id", related_ids)
            .order(order, desc=True)
            .limit(n)
            .execute()
        )

    cycles = by_related("coaching_client_cycles", "*", "cycle_number", 30)
    workouts = by_related("coaching_workout_sessions", "*", "completed_at", 90)
    # The mobile coaching brief contains the client's stated goal, training
    # availability, nutrition preferences, limitations, and free-form notes.
    # It is deliberately loaded separately from the roster snapshot so the
    # coach always sees the full submitted answer set, not just its shortcuts
    # mirrored onto coaching_clients.
    intake_rows = _safe_rows(
        lambda: supa.table("coaching_intake_responses")
        .select(
            "id, goals, primary_goal, equipment, time_per_session, "
            "sessions_per_week, experience_level, injuries, food_restrictions, "
            "motivation, sex, extra, completed_at"
        )
        .in_("client_id", related_ids)
        .order("completed_at", desc=True)
        .limit(1)
        .execute()
    )

    progress_photos: List[Dict[str, Any]] = []
    for rid in related_ids:
        progress_photos.extend(_progress_photos_for_client(supa, rid))
    progress_photos.sort(key=lambda row: str(row.get("taken_at") or ""), reverse=True)

    return {
        "client": client,
        "cycles": cycles,
        "adherence": by_related("coaching_client_adherence", "*", "start_date", 30),
        "checkins": by_related("coaching_daily_checkins", "*", "date", 60),
        "workouts": workouts,
        # Set-by-set logs across recent sessions so the coach can drill into the
        # full training history (grouped by session_id on the client).
        "workout_logs": by_related("coaching_workout_logs", "*", "created_at", 600),
        "nutrition": by_related("coaching_nutrition_daily", "*", "date", 60),
        "weight": by_related("coaching_weight_trend", "*", "date", 180),
        "measurements": by_related("coaching_body_measurements", "*", "date", 20),
        "prs": by_related("coaching_client_prs", "*", "created_at", 100),
        "cardio_logs": by_related("coaching_cardio_logs", "*", "date", 60),
        "weekly_check_ins": _weekly_check_ins_for_client(
            supa, client_id, limit=12, related_ids=related_ids
        ),
        "consents": by_related("coaching_client_consents", "*", "consented_at", 50),
        # Habit + adherence tracking: definitions, recent completions, streaks.
        "habits": _safe_rows(
            lambda: supa.table("coaching_habits")
            .select("*")
            .in_("client_id", related_ids)
            .order("is_active", desc=True)
            .order("created_at", desc=True)
            .limit(50)
            .execute()
        ),
        "habit_logs": by_related("coaching_habit_logs", "*", "date", 400),
        "habit_streaks": by_related("coaching_habit_streaks", "*", "habit_id", 50),
        # Latest submitted coaching brief. `extra` holds the form's goal
        # timeframe, training days, nutrition preference, and additional note.
        "intake": intake_rows[0] if intake_rows else None,
        "progress_photos": progress_photos[:24],
        # The current program (from the latest cycle's program_id), including its
        # full week-by-week structure so the coach sees what the client is running.
        "program": _current_program(supa, cycles, client_id),
        # The client's linked FitFo app account (goals, training history, weight,
        # lifts) so the coach hub shows one unified profile. Null if not linked.
        "mobile": _linked_mobile_profile(client.get("profile_id")),
    }


_CLIENT_STATUS_VALUES = frozenset({"waitlist", "active", "paused", "cancelled"})
_CLIENT_PATCH_SELECT = (
    "id, coach_id, name, preferred_name, email, phone, status, tier, "
    "goal_statement, instagram_handle, timezone, check_in_interval_days, profile_id"
)


def update_client_settings(
    coach: Dict[str, Any],
    client_id: str,
    *,
    name: Optional[str] = None,
    preferred_name: Optional[str] = None,
    email: Optional[str] = None,
    phone: Optional[str] = None,
    status: Optional[str] = None,
    tier: Optional[str] = None,
    goal_statement: Optional[str] = None,
    instagram_handle: Optional[str] = None,
    timezone: Optional[str] = None,
    check_in_interval_days: Optional[int] = None,
) -> Dict[str, Any]:
    """Coach-scoped client identity + settings patch. Returns the updated row."""
    supa = get_coaching_supabase()
    jn_ids = _jacob_nuno_coach_ids() if _is_jacob_nuno_coach(coach) else frozenset()

    def scoped_query():
        query = (
            supa.table("coaching_clients")
            .select(_CLIENT_PATCH_SELECT)
            .eq("id", client_id)
        )
        if jn_ids:
            query = query.in_("coach_id", list(jn_ids))
        else:
            query = query.eq("coach_id", coach["id"])
        return query.limit(1).execute()

    rows = _safe_rows(scoped_query)
    if not rows:
        raise LookupError("client_not_found")

    patch: Dict[str, Any] = {}

    if name is not None:
        cleaned = str(name).strip()
        if not cleaned:
            raise ValueError("name_required")
        patch["name"] = cleaned[:120]
    if preferred_name is not None:
        cleaned = str(preferred_name).strip()
        patch["preferred_name"] = cleaned[:80] or None
    if email is not None:
        cleaned = str(email).strip().lower()
        patch["email"] = cleaned[:254] or None
    if phone is not None:
        cleaned = str(phone).strip()
        patch["phone"] = cleaned[:40] or None
    if status is not None:
        cleaned = str(status).strip().lower()
        if cleaned == "canceled":
            cleaned = "cancelled"
        if cleaned not in _CLIENT_STATUS_VALUES:
            raise ValueError("invalid_status")
        patch["status"] = cleaned
    if tier is not None:
        cleaned = str(tier).strip().lower()
        patch["tier"] = cleaned[:64] or None
    if goal_statement is not None:
        cleaned = str(goal_statement).strip()
        patch["goal_statement"] = cleaned[:500] or None
    if instagram_handle is not None:
        cleaned = str(instagram_handle).strip().lstrip("@")
        patch["instagram_handle"] = cleaned[:80] or None
    if timezone is not None:
        cleaned = str(timezone).strip()
        patch["timezone"] = cleaned[:64] or None
    if check_in_interval_days is not None:
        patch["check_in_interval_days"] = max(1, min(30, int(check_in_interval_days)))

    if not patch:
        return rows[0]

    target_ids = _related_client_ids(supa, rows[0], coach) if jn_ids else [client_id]
    updated = (
        supa.table("coaching_clients")
        .update(patch)
        .in_("id", target_ids)
        .execute()
    )
    out_rows = updated.data or []
    for row in out_rows:
        if str(row.get("id")) == client_id:
            return row
    return out_rows[0] if out_rows else rows[0]


def _current_program(
    supa: Any, cycles: List[Dict[str, Any]], client_id: str
) -> Optional[Dict[str, Any]]:
    """The client's current assigned program (with weeks).

    Coach-assigned and automated plans live on ``coaching_programs``; legacy rows
    may only reference a program through ``coaching_client_cycles.program_id``.
    """
    from app.services import coaching_programs

    active = coaching_programs._active_program(client_id)
    if active:
        return active

    program_id = next(
        (c.get("program_id") for c in cycles if c.get("program_id")), None
    )
    if program_id:
        rows = _safe_rows(
            lambda: supa.table("coaching_programs")
            .select("*")
            .eq("id", program_id)
            .limit(1)
            .execute()
        )
        if rows:
            return rows[0]

    # In-review draft (automated intake awaiting coach approval).
    for row in coaching_programs.list_client_programs(client_id):
        if row.get("status") == "draft":
            return row
    return None


def _last_direct_message_at_by_coach(coach_id: str, *, limit: int = 500) -> Dict[str, str]:
    """Latest native DM timestamp per client (one query, ordered by recency)."""
    return _last_direct_message_at_by_coaches([coach_id], limit=limit)


def _last_direct_message_at_by_coaches(
    coach_ids: List[str], *, limit: int = 800
) -> Dict[str, str]:
    """Latest native DM timestamp per client across one or more coach ids."""
    ids = sorted({str(cid) for cid in coach_ids if cid})
    if not ids:
        return {}
    last_at: Dict[str, str] = {}
    for row in _safe_rows(
        lambda: get_coaching_supabase()
        .table("coaching_chat_messages")
        .select("client_id, created_at")
        .in_("coach_id", ids)
        .eq("chat_kind", "direct")
        .not_.is_("client_id", "null")
        .order("created_at", desc=True)
        .limit(limit)
        .execute()
    ):
        cid = str(row.get("client_id") or "")
        ts = row.get("created_at")
        if cid and ts and cid not in last_at:
            last_at[cid] = str(ts)
    return last_at


def _direct_message_is_unread(
    message_created_at: Any, read_at: Optional[str]
) -> bool:
    """True when the latest client message is newer than the coach's last view."""
    msg_at = str(message_created_at or "").strip()
    if not msg_at:
        return True
    if not read_at:
        return True
    try:
        msg_ts = datetime.fromisoformat(msg_at.replace("Z", "+00:00"))
        read_ts = datetime.fromisoformat(str(read_at).replace("Z", "+00:00"))
    except ValueError:
        return msg_at > str(read_at)
    if msg_ts.tzinfo is None:
        msg_ts = msg_ts.replace(tzinfo=timezone.utc)
    if read_ts.tzinfo is None:
        read_ts = read_ts.replace(tzinfo=timezone.utc)
    return msg_ts > read_ts


def _pending_direct_messages(
    coach_id: str, client_ids: List[str]
) -> Dict[str, Dict[str, Any]]:
    """Clients whose latest native direct message is unread by the coach."""
    return _pending_direct_messages_for_coaches([coach_id], client_ids)


def _awaiting_coach_reply_direct_messages_for_coaches(
    coach_ids: List[str], client_ids: List[str]
) -> Dict[str, Dict[str, Any]]:
    """Clients whose latest native direct message is from the client (read or not)."""
    return _latest_client_direct_messages_for_coaches(
        coach_ids, client_ids, require_unread=False
    )


def _pending_direct_messages_for_coaches(
    coach_ids: List[str], client_ids: List[str]
) -> Dict[str, Dict[str, Any]]:
    """Unread direct messages across one or more coach ids (Jacob/Nuno share)."""
    return _latest_client_direct_messages_for_coaches(
        coach_ids, client_ids, require_unread=True
    )


def _latest_client_direct_messages_for_coaches(
    coach_ids: List[str],
    client_ids: List[str],
    *,
    require_unread: bool,
) -> Dict[str, Dict[str, Any]]:
    """Per client: latest DM preview when the client sent the last message.

    When ``require_unread`` is true, skip threads the coach has already opened.
    """
    coach_ids = sorted({str(cid) for cid in coach_ids if cid})
    client_ids = sorted({str(cid) for cid in client_ids if cid})
    if not coach_ids or not client_ids:
        return {}
    read_at_by_client: Dict[str, str] = {}
    if require_unread:
        for coach_id in coach_ids:
            for cid, ts in coaching_chat_store.coach_direct_thread_read_at_map(
                coach_id, client_ids
            ).items():
                prev = read_at_by_client.get(cid)
                if not prev or str(ts) > str(prev):
                    read_at_by_client[cid] = str(ts)
    try:
        rows = (
            get_coaching_supabase()
            .table("coaching_chat_messages")
            .select(
                "id, client_id, sender_is_coach, content, media_url, created_at"
            )
            .in_("coach_id", coach_ids)
            .eq("chat_kind", "direct")
            .in_("client_id", client_ids)
            .order("created_at", desc=True)
            .limit(800)
            .execute()
            .data
            or []
        )
    except Exception:
        return {}

    pending: Dict[str, Dict[str, Any]] = {}
    seen: set = set()
    for row in rows:
        client_id = str(row.get("client_id") or "")
        if not client_id or client_id in seen:
            continue
        seen.add(client_id)
        if row.get("sender_is_coach"):
            continue
        if require_unread and not _direct_message_is_unread(
            row.get("created_at"), read_at_by_client.get(client_id)
        ):
            continue
        body = str(row.get("content") or "").strip()
        if not body and row.get("media_url"):
            body = "Sent an attachment"
        pending[client_id] = {
            "count": 1,
            "preview": (body[:140] if body else "New message"),
            "created_at": row.get("created_at"),
        }
    return pending


def _apply_native_direct_unread(
    coach_id: str,
    client_ids: List[str],
    unread_message_by: Dict[str, Dict[str, Any]],
) -> None:
    """Native direct chat is the source of truth for DM unread badges."""
    pending = _pending_direct_messages(coach_id, client_ids)
    for cid in client_ids:
        if cid in pending:
            unread_message_by[cid] = pending[cid]
        else:
            unread_message_by.pop(cid, None)


def _linked_mobile_profile(profile_id: Optional[str]) -> Optional[Dict[str, Any]]:
    """Pull the linked FitFo app account's real data — goals/intake, training
    history, body weight, and lifts — so the coach sees the client as one
    profile. Returns None when the client isn't linked to a FitFo account.

    Best-effort: a failing sub-fetch degrades to an empty value instead of
    breaking the whole deep-dive.
    """
    if not profile_id:
        return None

    def _safe(fn, default):
        try:
            return fn()
        except Exception:
            return default

    profile = _safe(lambda: supabase_db.get_profile_by_id(profile_id), None)
    if not profile:
        return None

    return {
        "profile": profile,
        "onboarding": _safe(lambda: supabase_db.get_profile_onboarding(profile_id), None),
        "body_weight": _safe(lambda: supabase_db.list_body_weight_entries(profile_id), []),
        "completed_workouts": _safe(
            lambda: supabase_db.list_completed_workouts(profile_id), []
        ),
        "lifts": _safe(
            lambda: supabase_db.fetch_lift_set_logs_latest_snapshot(profile_id), []
        ),
    }


_RELEASED_EMAIL_SUFFIX = "@released.fitfo.local"
_BAD_PHONE_LITERALS = frozenset(
    {"", "null", "none", "undefined", "[object object]", "nan"}
)


def _as_phone_text(value: Any) -> str:
    """Normalize a phone field to a plain string (never '[object Object]')."""
    if value is None or value is False:
        return ""
    if isinstance(value, str):
        s = value.strip()
        return "" if s.lower() in _BAD_PHONE_LITERALS else s
    if isinstance(value, bool):
        return ""
    if isinstance(value, (int, float)):
        try:
            # Avoid scientific notation from float phones (e.g. 4.47544E+11).
            digits = re.sub(
                r"\D",
                "",
                f"{int(value)}" if float(value).is_integer() else f"{value:.0f}",
            )
        except (TypeError, ValueError, OverflowError):
            return ""
        return digits if len(digits) >= 7 else ""
    if isinstance(value, Mapping):
        for key in ("phone", "e164", "number", "nationalNumber", "national_number", "value"):
            found = _as_phone_text(value.get(key))
            if found:
                return found
    return ""


def excel_force_text(value: str) -> str:
    """Force Excel to keep a cell as text (no scientific notation for phones).

    Writes as a formula ``="…"`` so opening the CSV in Excel displays the
    full phone string instead of ``4.47544E+11``.
    """
    s = (value or "").strip()
    if not s:
        return ""
    # Undo a previously wrapped value if we re-export.
    if s.startswith('="') and s.endswith('"') and len(s) >= 3:
        s = s[2:-1]
    s = s.replace('"', '""')
    return f'="{s}"'


def _remember_phone(store: Dict[str, str], key: Optional[str], phone: str) -> None:
    k = (key or "").strip()
    p = _as_phone_text(phone)
    if not k or not p or len(re.sub(r"\D", "", p)) < 7:
        return
    store.setdefault(k, p)


def _contact_phone_lookups(
    supa: Any, coach_ids: List[str]
) -> tuple[Dict[str, str], Dict[str, str]]:
    """Stripe / web-flow phones keyed by lower(email) and profile_id.

    Sources:
      - coaching_entitlements.buyer_phone (Checkout metadata)
      - coaching_presale_leads.phone (solo storefront)
      - coaching_2on1_presale_leads.phone (Jacob & Nuno web flow)
    """
    from app.services.coaching_db import fetch_all_rows

    by_email: Dict[str, str] = {}
    by_profile: Dict[str, str] = {}
    ids = [str(c).strip() for c in coach_ids if str(c).strip()]
    if not ids:
        return by_email, by_profile

    try:
        ents = fetch_all_rows(
            lambda: (
                get_coaching_supabase()
                .table("coaching_entitlements")
                .select("email, profile_id, buyer_phone")
                .in_("coach_id", ids)
            )
        )
    except Exception:
        ents = _safe_rows(
            lambda: (
                supa.table("coaching_entitlements")
                .select("email, profile_id, buyer_phone")
                .in_("coach_id", ids)
                .limit(1000)
                .execute()
            )
        )
    for row in ents:
        phone = _as_phone_text(row.get("buyer_phone"))
        if not phone:
            continue
        email = str(row.get("email") or "").strip().lower()
        _remember_phone(by_email, email, phone)
        _remember_phone(by_profile, str(row.get("profile_id") or ""), phone)

    for table in ("coaching_presale_leads", "coaching_2on1_presale_leads"):
        try:
            if table == "coaching_2on1_presale_leads":
                # Shared JN table — no coach_id filter (or optional).
                leads = fetch_all_rows(
                    lambda t=table: (
                        get_coaching_supabase()
                        .table(t)
                        .select("email, phone, redeemed_profile_id")
                    )
                )
            else:
                leads = fetch_all_rows(
                    lambda t=table: (
                        get_coaching_supabase()
                        .table(t)
                        .select("email, phone, redeemed_profile_id, coach_id")
                        .in_("coach_id", ids)
                    )
                )
        except Exception:
            # 2on1 table may lack redeemed_profile_id / coach filter variants.
            try:
                leads = _safe_rows(
                    lambda t=table: (
                        supa.table(t)
                        .select("email, phone")
                        .limit(2000)
                        .execute()
                    )
                )
            except Exception:
                leads = []
        for row in leads:
            phone = _as_phone_text(row.get("phone"))
            if not phone:
                continue
            # Solo leads scoped to these coaches; 2on1 is shared.
            if table == "coaching_presale_leads":
                lead_coach = str(row.get("coach_id") or "").strip()
                if lead_coach and lead_coach not in ids:
                    continue
            email = str(row.get("email") or "").strip().lower()
            _remember_phone(by_email, email, phone)
            _remember_phone(by_profile, str(row.get("redeemed_profile_id") or ""), phone)

    return by_email, by_profile


def _resolve_export_phone(
    client: Mapping[str, Any],
    profile: Mapping[str, Any],
    *,
    by_email: Mapping[str, str],
    by_profile: Mapping[str, str],
) -> str:
    """Prefer roster → profile → Stripe entitlement → web-flow lead."""
    candidates = [
        _as_phone_text(client.get("phone")),
        _as_phone_text(profile.get("phone")),
        by_profile.get(str(client.get("profile_id") or "").strip(), ""),
        by_email.get(str(client.get("email") or "").strip().lower(), ""),
        by_email.get(str(profile.get("email") or "").strip().lower(), ""),
    ]
    for phone in candidates:
        if phone and len(re.sub(r"\D", "", phone)) >= 7:
            return phone
    return ""


def export_roster_contacts_csv(coach: Dict[str, Any]) -> tuple[bytes, str]:
    """Build a CSV of the coach's visible roster: Name, Phone, Email.

    Excel-friendly (UTF-8 BOM). Uses the same roster rules as the Clients
    dashboard (active/waitlist/paused, Jacob & Nuno shared + deduped).

    Phone coalesce order:
      coaching_clients.phone → profiles.phone → entitlements.buyer_phone
      (Stripe Checkout) → presale / 2:1 lead phone (web flow).

    When a better phone is found for a blank roster row, best-effort backfill
    coaching_clients.phone so the next load keeps it.
    """
    import csv
    import io

    supa = get_coaching_supabase()
    coach_full = _full_coach(coach["id"], coach)
    jn_coach = _is_jacob_nuno_coach(coach_full)
    jn_coach_ids = _jacob_nuno_coach_ids() if jn_coach else frozenset()
    coach_ids = list(jn_coach_ids) if jn_coach_ids else [str(coach["id"])]

    clients = _fetch_roster_clients(
        supa,
        coach_id=str(coach["id"]),
        jn_coach_ids=jn_coach_ids if jn_coach else frozenset(),
        q=None,
    )
    clients = [c for c in clients if c.get("status") in ("waitlist", "active", "paused")]
    if jn_coach:
        clients = _dedupe_jacob_nuno_clients(clients, prefer_coach_id=str(coach["id"]))

    profile_ids = [str(c["profile_id"]) for c in clients if c.get("profile_id")]
    profiles: Dict[str, Dict[str, Any]] = {}
    for i in range(0, len(profile_ids), 200):
        batch = profile_ids[i : i + 200]
        prows = _safe_rows(
            lambda b=batch: (
                supa.table("profiles")
                .select("id, full_name, phone, email")
                .in_("id", b)
                .execute()
            )
        )
        for p in prows:
            pid = str(p.get("id") or "")
            if pid:
                profiles[pid] = p

    by_email, by_profile = _contact_phone_lookups(supa, coach_ids)
    backfills: List[tuple[str, str]] = []

    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(["Name", "Phone", "Email"])

    for c in clients:
        prof = profiles.get(str(c.get("profile_id") or "")) or {}
        name = _client_display_name(c, prof)
        phone = _resolve_export_phone(c, prof, by_email=by_email, by_profile=by_profile)
        email = (
            str(c.get("email") or "").strip()
            or str(prof.get("email") or "").strip()
        )
        if email.lower().endswith(_RELEASED_EMAIL_SUFFIX):
            email = str(prof.get("email") or "").strip()
        # Phone must be forced as Excel text or long numbers become 4.47E+11.
        writer.writerow([name, excel_force_text(phone), email])

        # Persist Stripe/web-flow phone onto the roster when it was blank.
        if phone and not _as_phone_text(c.get("phone")) and c.get("id"):
            backfills.append((str(c["id"]), phone))

    for client_id, phone in backfills[:500]:
        try:
            supa.table("coaching_clients").update({"phone": phone}).eq(
                "id", client_id
            ).execute()
        except Exception:
            _LOG.debug("phone backfill skipped client=%s", client_id, exc_info=True)

    handle = str(coach_full.get("handle") or "coach").strip().lower() or "coach"
    safe_handle = "".join(ch if ch.isalnum() or ch in "-_" else "-" for ch in handle)
    stamp = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    filename = f"fitfo-clients-{safe_handle}-{stamp}.csv"
    # BOM so Excel opens UTF-8 names correctly.
    return ("\ufeff" + buf.getvalue()).encode("utf-8"), filename


# Back-compat alias for older imports / tests.
export_roster_contacts_xlsx = export_roster_contacts_csv
