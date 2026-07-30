"""Admin business overview — GMV, pipeline ARR, and every closable lead."""

from __future__ import annotations

from collections import defaultdict
from typing import Any, Dict, List, Mapping, Optional

from app.services.admin_app_metrics import get_app_usage_metrics
from app.services.admin_revenuecat_metrics import get_revenuecat_business_metrics
from app.services.admin_stripe_metrics import get_stripe_business_metrics
from app.services.coaching_2on1_blast import list_leads as list_2on1_leads
from app.services.coaching_db import fetch_all_rows, get_coaching_supabase
from app.services.coaching_public import is_live_rsvp_source
from app.services.community_growth_metrics import get_community_growth_metrics

LEAD_MRR_CENTS = 10_000  # $100/mo per lead (launch offer)
_JACOB_NUNO_SOURCE = "jacob-and-nuno"
_JACOB_NUNO_DUO_ID = "duo:jacob-and-nuno"

# Jacob & Nuno may exist under storefront handles (jacoboestreichercoaching) while
# the launch seed uses short handles (jacob). Resolve by email first, then aliases.
_JN_MEMBER_SPECS: tuple[tuple[str, str, tuple[str, ...]], ...] = (
    (
        "Jacob",
        "jacob@fitfo.app",
        ("jacob", "jacoboestreichercoaching", "jacoboestreichercoach"),
    ),
    ("Nuno", "nuno@fitfo.app", ("nuno", "nunoliftz")),
)
_JN_EMAILS = frozenset(email for _, email, _ in _JN_MEMBER_SPECS)
_JN_HANDLES = frozenset(
    h for _, _, handles in _JN_MEMBER_SPECS for h in handles
)


def _is_jn_coach(coach: Mapping[str, Any]) -> bool:
    email = (coach.get("email") or "").strip().lower()
    handle = (coach.get("handle") or "").strip().lower()
    return email in _JN_EMAILS or handle in _JN_HANDLES


def _member_stats(
    coach_id: str,
    *,
    active_clients_by_coach: Mapping[str, int],
    gross_by_coach: Mapping[str, int],
    presale_by_coach: Mapping[str, int],
) -> Dict[str, int]:
    return {
        "active_clients": active_clients_by_coach.get(coach_id, 0),
        "gross_cents": gross_by_coach.get(coach_id, 0),
        "presale_leads": presale_by_coach.get(coach_id, 0),
    }


def _build_jn_members(
    coaches: List[Mapping[str, Any]],
    *,
    active_clients_by_coach: Mapping[str, int],
    gross_by_coach: Mapping[str, int],
    presale_by_coach: Mapping[str, int],
) -> List[Dict[str, Any]]:
    by_email = {
        (c.get("email") or "").strip().lower(): c
        for c in coaches
        if (c.get("email") or "").strip()
    }
    by_handle = {
        (c.get("handle") or "").strip().lower(): c
        for c in coaches
        if (c.get("handle") or "").strip()
    }

    members: List[Dict[str, Any]] = []
    for display_name, email, handles in _JN_MEMBER_SPECS:
        coach = by_email.get(email)
        if not coach:
            for handle in handles:
                coach = by_handle.get(handle)
                if coach:
                    break

        if coach:
            cid = str(coach["id"])
            members.append(
                {
                    "coach_id": cid,
                    "name": coach.get("brand_name") or coach.get("name") or display_name,
                    "handle": coach.get("handle"),
                    "email": coach.get("email"),
                    "photo_url": coach.get("photo_url"),
                    **_member_stats(
                        cid,
                        active_clients_by_coach=active_clients_by_coach,
                        gross_by_coach=gross_by_coach,
                        presale_by_coach=presale_by_coach,
                    ),
                }
            )
            continue

        members.append(
            {
                "coach_id": None,
                "name": display_name,
                "handle": handles[0],
                "email": email,
                "photo_url": None,
                "active_clients": 0,
                "gross_cents": 0,
                "presale_leads": 0,
            }
        )
    return members


def _close_stage_2on1(row: Mapping[str, Any]) -> str:
    if row.get("launch_paid_at"):
        return "paid"
    if row.get("pipeline_status") == "needs_help":
        return "needs_help"
    if row.get("code_redeemed_at"):
        return "redeemed"
    if row.get("launch_opened_at"):
        return "opened_launch"
    if row.get("ios_clicked_at") or row.get("android_clicked_at"):
        return "clicked_app"
    status = (row.get("pipeline_status") or "").strip()
    if status in ("ready", "sent_link", "texted_in"):
        return status
    if row.get("texted_in_at"):
        return "texted_in"
    if row.get("card_saved_at"):
        return "card_saved"
    if row.get("notified_at"):
        return "notified"
    return "new"


def _close_stage_presale(row: Mapping[str, Any]) -> str:
    if is_live_rsvp_source(row.get("source")):
        return "live_rsvp"
    if row.get("_is_paid") or row.get("launch_paid_at"):
        return "paid"
    if row.get("card_saved_at"):
        return "card_saved"
    if row.get("notified_at"):
        return "notified"
    return "new"


def _close_priority(stage: str, *, paid: bool) -> int:
    if paid:
        return 100
    order = {
        "needs_help": 0,
        "new": 1,
        "notified": 2,
        "card_saved": 3,
        "texted_in": 4,
        "sent_link": 5,
        "ready": 6,
        "clicked_app": 7,
        "opened_launch": 8,
        "redeemed": 9,
        "paid": 100,
    }
    return order.get(stage, 50)


def _lead_row(
    row: Mapping[str, Any],
    *,
    kind: str,
    coach: Optional[Mapping[str, Any]] = None,
) -> Dict[str, Any]:
    is_live = kind == "live_rsvp" or is_live_rsvp_source(row.get("source"))
    paid = (
        False
        if is_live
        else (
            bool(row.get("launch_paid_at"))
            if kind == "2on1"
            else bool(row.get("_is_paid"))
        )
    )
    stage = (
        "live_rsvp"
        if is_live
        else (_close_stage_2on1(row) if kind == "2on1" else _close_stage_presale(row))
    )
    source = (row.get("source") or "").strip() or None
    if is_live:
        offer_label = "Live RSVP"
    elif source:
        offer_label = source.replace("_", " ").replace("-", " ").title()
    elif kind == "2on1":
        offer_label = "2:1 Launch"
    else:
        offer_label = "Presale"
    return {
        "id": row.get("id"),
        "kind": "live_rsvp" if is_live else kind,
        "coach_id": coach.get("id") if coach else None,
        "coach_name": (coach or {}).get("brand_name") or (coach or {}).get("name"),
        "coach_handle": (coach or {}).get("handle"),
        "source": source,
        "offer_label": offer_label,
        "name": row.get("name"),
        "phone": row.get("phone"),
        "email": row.get("email"),
        "created_at": row.get("created_at"),
        "notified_at": row.get("notified_at"),
        # Never surface card-down on live-stream RSVPs.
        "card_saved_at": None if is_live else row.get("card_saved_at"),
        "pipeline_status": row.get("pipeline_status"),
        "texted_in_at": row.get("texted_in_at"),
        "last_inbound_at": row.get("last_inbound_at"),
        "last_inbound_text": row.get("last_inbound_text"),
        "last_inbound_intent": row.get("last_inbound_intent"),
        "launch_opened_at": row.get("launch_opened_at"),
        "ios_clicked_at": row.get("ios_clicked_at"),
        "android_clicked_at": row.get("android_clicked_at"),
        "launch_paid_at": None if is_live else row.get("launch_paid_at"),
        "community_access_code": row.get("community_access_code"),
        "code_redeemed_at": row.get("code_redeemed_at"),
        "close_stage": stage,
        "is_paid": paid,
        "pipeline_mrr_cents": 0 if (paid or is_live) else LEAD_MRR_CENTS,
        "collected_mrr_cents": LEAD_MRR_CENTS if paid else 0,
        "_priority": _close_priority(stage, paid=paid),
    }


def _enrich_transactions(
    txn_rows: List[Mapping[str, Any]],
    coach_by_id: Mapping[str, Mapping[str, Any]],
) -> List[Dict[str, Any]]:
    out: List[Dict[str, Any]] = []
    for row in txn_rows:
        coach = coach_by_id.get(str(row.get("coach_id") or ""), {})
        gross = int(row.get("gross_cents") or 0)
        refunded = int(row.get("refunded_cents") or 0)
        out.append(
            {
                "id": row.get("id"),
                "coach_id": row.get("coach_id"),
                "coach_name": coach.get("brand_name") or coach.get("name") or "Unknown",
                "coach_handle": coach.get("handle"),
                "kind": row.get("kind") or "one_time",
                "gross_cents": gross,
                "platform_fee_cents": int(row.get("platform_fee_cents") or 0),
                "stripe_fee_cents": row.get("stripe_fee_cents"),
                "net_cents": int(row.get("net_cents") or 0),
                "refunded_cents": refunded,
                "currency": (row.get("currency") or "usd").lower(),
                "status": row.get("status") or "paid",
                "buyer_email": row.get("buyer_email"),
                "stripe_checkout_session_id": row.get("stripe_checkout_session_id"),
                "stripe_payment_intent_id": row.get("stripe_payment_intent_id"),
                "stripe_subscription_id": row.get("stripe_subscription_id"),
                "stripe_invoice_id": row.get("stripe_invoice_id"),
                "paid_out_at": row.get("paid_out_at"),
                "payout_reference": row.get("payout_reference"),
                "created_at": row.get("created_at"),
            }
        )
    return out


def _counts_paid_gross(txn_rows: List[Mapping[str, Any]]) -> tuple[int, int, int, int, Dict[str, int]]:
    gmv_cents = 0
    platform_fee_cents = 0
    net_cents = 0
    txn_count = 0
    gross_by_coach: Dict[str, int] = defaultdict(int)
    for t in txn_rows:
        status = (t.get("status") or "").lower()
        if status not in ("paid", "succeeded", "complete", "partially_refunded"):
            continue
        gross = int(t.get("gross_cents") or 0)
        refunded = int(t.get("refunded_cents") or 0)
        net_gross = max(0, gross - refunded)
        if net_gross <= 0:
            continue
        gmv_cents += net_gross
        platform_fee_cents += int(t.get("platform_fee_cents") or 0)
        net_cents += int(t.get("net_cents") or 0)
        txn_count += 1
        cid = t.get("coach_id")
        if cid:
            gross_by_coach[str(cid)] += net_gross
    return gmv_cents, platform_fee_cents, net_cents, txn_count, gross_by_coach


def _fetch_presale_lead_rows(supa) -> List[Mapping[str, Any]]:
    """Load presale leads; tolerate DBs that have not run sql/142 yet."""
    for cols in (
        "id, coach_id, name, phone, email, source, notified_at, created_at, "
        "community_access_code, code_redeemed_at, redeemed_profile_id, "
        "card_saved_at, stripe_customer_id",
        "id, coach_id, name, phone, email, source, notified_at, created_at, "
        "community_access_code, code_redeemed_at, redeemed_profile_id",
        "id, coach_id, name, phone, email, source, notified_at, created_at",
    ):
        try:
            return fetch_all_rows(
                lambda c=cols: supa.table("coaching_presale_leads")
                .select(c)
                .order("created_at", desc=True)
            )
        except Exception:
            continue
    return []


def _entitlement_is_card_hold(ent: Mapping[str, Any]) -> bool:
    """Card on file, not yet launch-charged (counts as Card down).

    Requires a launch hold subscription — that create path only succeeds when
    Stripe has a reusable payment_method. Customer-only reserved rows (deposit
    without setup_future_usage) are not Card down.
    """
    if not str(ent.get("stripe_subscription_id") or "").strip():
        return False
    status = (ent.get("status") or "").strip()
    if status == "reserved":
        return True
    # Stripe may flip the sub to active before granted_at is stamped.
    if status == "active" and not ent.get("granted_at"):
        return True
    return False


def _entitlement_is_paid(ent: Mapping[str, Any]) -> bool:
    status = (ent.get("status") or "").strip()
    return status == "active" and bool(ent.get("granted_at"))


def get_business_overview() -> Dict[str, Any]:
    supa = get_coaching_supabase()

    coaches = (
        supa.table("coaching_coaches")
        .select("id, name, brand_name, handle, email, active, photo_url")
        .order("name")
        .execute()
        .data
        or []
    )
    coach_by_id = {c["id"]: c for c in coaches}

    presale_rows = _fetch_presale_lead_rows(supa)

    entitlement_rows = fetch_all_rows(
        lambda: supa.table("coaching_entitlements").select(
            "id, coach_id, email, status, granted_at, created_at, stripe_subscription_id"
        ).in_("status", ["reserved", "active"])
    )

    reserved_by_coach_email: Dict[tuple[str, str], Mapping[str, Any]] = {}
    active_by_coach_email: Dict[tuple[str, str], Mapping[str, Any]] = {}
    card_down_by_coach: Dict[str, int] = defaultdict(int)
    paid_by_coach: Dict[str, int] = defaultdict(int)
    for ent in entitlement_rows:
        cid = ent.get("coach_id")
        if not cid:
            continue
        cid_str = str(cid)
        email = str(ent.get("email") or "").strip().lower()
        if _entitlement_is_card_hold(ent):
            card_down_by_coach[cid_str] += 1
            if email:
                reserved_by_coach_email[(cid_str, email)] = ent
        elif _entitlement_is_paid(ent):
            paid_by_coach[cid_str] += 1
            if email:
                active_by_coach_email[(cid_str, email)] = ent

    two_on_one_rows = list_2on1_leads()

    client_rows = fetch_all_rows(
        lambda: supa.table("coaching_clients").select("id, coach_id, status")
    )
    active_clients_by_coach: Dict[str, int] = defaultdict(int)
    for c in client_rows:
        if c.get("status") == "active" and c.get("coach_id"):
            active_clients_by_coach[str(c["coach_id"])] += 1

    txn_rows = fetch_all_rows(
        lambda: supa.table("coaching_transactions").select(
            "id, coach_id, entitlement_id, offer_id, kind, gross_cents, platform_fee_cents, "
            "net_cents, stripe_fee_cents, currency, status, refunded_cents, buyer_email, "
            "stripe_checkout_session_id, stripe_payment_intent_id, stripe_subscription_id, "
            "stripe_invoice_id, paid_out_at, payout_reference, created_at"
        ).order("created_at", desc=True)
    )
    transactions = _enrich_transactions(txn_rows, coach_by_id)
    txn_count_by_coach: Dict[str, int] = defaultdict(int)
    for t in txn_rows:
        cid = t.get("coach_id")
        if cid:
            txn_count_by_coach[str(cid)] += 1

    leads: List[Dict[str, Any]] = []
    matched_reserved_ent_ids: set[str] = set()
    matched_active_ent_ids: set[str] = set()
    for row in presale_rows:
        coach = coach_by_id.get(row.get("coach_id"))
        if is_live_rsvp_source(row.get("source")):
            leads.append(_lead_row(row, kind="live_rsvp", coach=coach))
            continue
        enriched = dict(row)
        email = str(row.get("email") or "").strip().lower()
        coach_id = str(row.get("coach_id") or "")
        if email and coach_id:
            ent = reserved_by_coach_email.get((coach_id, email))
            if ent:
                if not enriched.get("card_saved_at"):
                    enriched["card_saved_at"] = ent.get("created_at")
                enriched["_entitlement_id"] = ent.get("id")
                matched_reserved_ent_ids.add(str(ent["id"]))
            active_ent = active_by_coach_email.get((coach_id, email))
            if active_ent:
                enriched["_is_paid"] = True
                enriched["launch_paid_at"] = active_ent.get("granted_at")
                matched_active_ent_ids.add(str(active_ent["id"]))
        # Do not invent card_saved_at from stripe_customer_id alone — deposits can
        # create a customer without a reusable payment_method.
        leads.append(_lead_row(enriched, kind="presale", coach=coach))
    for ent in entitlement_rows:
        ent_id = str(ent["id"])
        if _entitlement_is_card_hold(ent):
            if ent_id in matched_reserved_ent_ids:
                continue
            coach = coach_by_id.get(ent.get("coach_id"))
            leads.append(
                _lead_row(
                    {
                        "id": ent_id,
                        "email": ent.get("email"),
                        "created_at": ent.get("created_at"),
                        "card_saved_at": ent.get("created_at"),
                        "source": "presale_checkout",
                    },
                    kind="presale",
                    coach=coach,
                )
            )
        elif _entitlement_is_paid(ent):
            if ent_id in matched_active_ent_ids:
                continue
            coach = coach_by_id.get(ent.get("coach_id"))
            leads.append(
                _lead_row(
                    {
                        "id": ent_id,
                        "email": ent.get("email"),
                        "created_at": ent.get("created_at"),
                        "launch_paid_at": ent.get("granted_at"),
                        "_is_paid": True,
                        "source": "presale_checkout",
                    },
                    kind="presale",
                    coach=coach,
                )
            )
    for row in two_on_one_rows:
        leads.append(_lead_row(row, kind="2on1"))

    leads.sort(
        key=lambda l: (
            l["_priority"],
            l.get("created_at") or "",
        ),
    )
    for lead in leads:
        lead.pop("_priority", None)
        lead.pop("_entitlement_id", None)

    closable_leads = [l for l in leads if l.get("kind") != "live_rsvp"]
    paid_leads = sum(1 for l in closable_leads if l.get("is_paid"))
    open_leads = len(closable_leads) - paid_leads
    collected_mrr = paid_leads * LEAD_MRR_CENTS
    projected_mrr = len(closable_leads) * LEAD_MRR_CENTS
    pipeline_mrr = open_leads * LEAD_MRR_CENTS

    gmv_cents, platform_fee_cents, net_cents, txn_count, gross_by_coach = _counts_paid_gross(
        txn_rows
    )

    # Waitlist rows stamped at Checkout without a matching entitlement email.
    # card_saved_at only — stripe_customer_id alone is not a reusable payment_method.
    for row in presale_rows:
        if is_live_rsvp_source(row.get("source")):
            continue
        cid = row.get("coach_id")
        if not cid:
            continue
        if not row.get("card_saved_at"):
            continue
        email = str(row.get("email") or "").strip().lower()
        cid_str = str(cid)
        if email and (cid_str, email) in reserved_by_coach_email:
            continue
        if email and (cid_str, email) in active_by_coach_email:
            continue
        card_down_by_coach[cid_str] += 1

    presale_by_coach: Dict[str, int] = defaultdict(int)
    for row in presale_rows:
        if is_live_rsvp_source(row.get("source")):
            continue
        cid = row.get("coach_id")
        if cid:
            presale_by_coach[str(cid)] += 1

    two_on_one_by_source: Dict[str, Dict[str, int]] = defaultdict(
        lambda: {"total": 0, "paid": 0, "card_down": 0}
    )
    for row in two_on_one_rows:
        src = (row.get("source") or "").strip() or "unknown"
        two_on_one_by_source[src]["total"] += 1
        if row.get("launch_paid_at"):
            two_on_one_by_source[src]["paid"] += 1
        elif row.get("card_saved_at"):
            two_on_one_by_source[src]["card_down"] += 1

    jn_stats = two_on_one_by_source.get(_JACOB_NUNO_SOURCE) or {
        "total": len(two_on_one_rows),
        "paid": sum(1 for r in two_on_one_rows if r.get("launch_paid_at")),
        "card_down": sum(
            1
            for r in two_on_one_rows
            if r.get("card_saved_at") and not r.get("launch_paid_at")
        ),
    }
    jn_open = max(0, jn_stats["total"] - jn_stats["paid"] - jn_stats["card_down"])

    jn_members = _build_jn_members(
        coaches,
        active_clients_by_coach=active_clients_by_coach,
        gross_by_coach=gross_by_coach,
        presale_by_coach=presale_by_coach,
    )
    jn_coach_ids = {m["coach_id"] for m in jn_members if m.get("coach_id")}

    creators: List[Dict[str, Any]] = []
    for coach in coaches:
        cid = str(coach["id"])
        if cid in jn_coach_ids or _is_jn_coach(coach):
            continue

        pl = presale_by_coach.get(cid, 0)
        active_clients = active_clients_by_coach.get(cid, 0)
        gross = gross_by_coach.get(cid, 0)
        coach_paid = paid_by_coach.get(cid, 0)
        coach_card_down = card_down_by_coach.get(cid, 0)

        creators.append(
            {
                "id": cid,
                "kind": "solo",
                "name": coach.get("brand_name") or coach.get("name"),
                "handle": coach.get("handle"),
                "email": coach.get("email"),
                "active": bool(coach.get("active")),
                "signups": pl,
                "paid": coach_paid,
                "card_down": coach_card_down,
                # Open = still need a card. Reserved ($1 / card down) are not open.
                "open": max(0, pl - coach_paid - coach_card_down),
                "active_clients": active_clients,
                "gross_cents": gross,
                "transaction_count": txn_count_by_coach.get(cid, 0),
                "collected_mrr_cents": coach_paid * LEAD_MRR_CENTS,
                "pipeline_mrr_cents": max(0, pl - coach_paid) * LEAD_MRR_CENTS,
            }
        )

    if jn_stats["total"] > 0 or jn_members:
        creators.insert(
            0,
            {
                "id": _JACOB_NUNO_DUO_ID,
                "kind": "duo",
                "name": "Jacob & Nuno",
                "handle": _JACOB_NUNO_SOURCE,
                "email": None,
                "active": True,
                "signups": jn_stats["total"],
                "paid": jn_stats["paid"],
                "card_down": jn_stats["card_down"],
                "open": jn_open,
                "active_clients": sum(m["active_clients"] for m in jn_members),
                "gross_cents": sum(m["gross_cents"] for m in jn_members),
                "transaction_count": sum(
                    txn_count_by_coach.get(str(m["coach_id"]), 0)
                    for m in jn_members
                    if m.get("coach_id")
                ),
                "collected_mrr_cents": jn_stats["paid"] * LEAD_MRR_CENTS,
                "pipeline_mrr_cents": jn_open * LEAD_MRR_CENTS,
                "members": jn_members,
            },
        )

    creators.sort(
        key=lambda c: (
            0 if c.get("kind") == "duo" else 1,
            -int(c.get("signups") or 0),
            -int(c.get("gross_cents") or 0),
        )
    )

    need_outreach = sum(1 for l in leads if l["close_stage"] == "new")
    needs_help = sum(1 for l in leads if l["close_stage"] == "needs_help")
    card_down = sum(
        1 for l in leads if l.get("card_saved_at") and not l.get("is_paid")
    )
    in_conversation = sum(
        1
        for l in leads
        if l["close_stage"] in ("texted_in", "sent_link", "ready", "needs_help")
        and not l.get("is_paid")
    )

    return {
        "lead_mrr_cents": LEAD_MRR_CENTS,
        "app_metrics": get_app_usage_metrics(),
        "community_growth": get_community_growth_metrics(),
        "stripe_metrics": get_stripe_business_metrics(),
        "revenuecat_metrics": get_revenuecat_business_metrics(),
        "totals": {
            "gmv_cents": gmv_cents,
            "platform_fee_cents": platform_fee_cents,
            "net_cents": net_cents,
            "transactions": txn_count,
            "total_leads": len(leads),
            "open_leads": open_leads,
            "paid_leads": paid_leads,
            "need_outreach": need_outreach,
            "needs_help": needs_help,
            "card_down": card_down,
            "in_conversation": in_conversation,
            "collected_mrr_cents": collected_mrr,
            "pipeline_mrr_cents": pipeline_mrr,
            "projected_mrr_cents": projected_mrr,
            "collected_arr_cents": collected_mrr * 12,
            "pipeline_arr_cents": pipeline_mrr * 12,
            "projected_arr_cents": projected_mrr * 12,
            "active_clients": sum(active_clients_by_coach.values()),
            "creators": len(coaches),
        },
        "creators": creators,
        "transactions": transactions,
        "leads": leads,
    }


# ---------------------------------------------------------------------------
# Failed payments (past-due subscriptions) — list + dunning email blast
# ---------------------------------------------------------------------------


def _iso_from_epoch(ts: Any) -> Optional[str]:
    if not ts:
        return None
    from datetime import datetime, timezone

    try:
        return datetime.fromtimestamp(int(ts), tz=timezone.utc).isoformat()
    except Exception:  # noqa: BLE001
        return None


def _money_label(amount_cents: int, currency: str) -> Optional[str]:
    if amount_cents <= 0:
        return None
    amount = amount_cents / 100
    cur = (currency or "usd").lower()
    return f"${amount:,.2f}" if cur == "usd" else f"{amount:,.2f} {cur.upper()}"


def _stripe_field(obj: Any, key: str, default: Any = None) -> Any:
    """Read a field from a Stripe object or plain dict."""
    if obj is None:
        return default
    if isinstance(obj, dict):
        return obj.get(key, default)
    getter = getattr(obj, "get", None)
    if callable(getter):
        return getter(key, default)
    return getattr(obj, key, default)


def _stripe_past_due_rows() -> tuple[Optional[List[Dict[str, Any]]], Optional[str]]:
    """Delinquent subscriptions straight from Stripe — the source of truth.

    The DB mirror only knows about failures the webhook matched to an
    entitlement, so the admin list pulls live from Stripe. Returns
    ``(None, reason)`` when Stripe is unavailable so the caller can fall back
    to the DB mirror.
    """
    try:
        from app.services import stripe_billing

        stripe = stripe_billing.stripe_client()
    except Exception as exc:  # noqa: BLE001 — not configured
        return None, str(exc)[:160]

    rows: List[Dict[str, Any]] = []
    try:
        for status in ("past_due", "unpaid"):
            for sub in stripe.Subscription.list(
                status=status,
                limit=100,
                expand=["data.customer", "data.latest_invoice"],
            ).auto_paging_iter():
                customer = _stripe_field(sub, "customer")
                invoice = _stripe_field(sub, "latest_invoice")

                email = ""
                customer_id: Optional[str] = None
                if customer and not isinstance(customer, str):
                    email = str(_stripe_field(customer, "email") or "")
                    customer_id = _stripe_field(customer, "id")
                elif customer:
                    customer_id = str(customer)
                email = (
                    email or str(_stripe_field(invoice, "customer_email") or "")
                ).strip().lower()
                if "@" not in email:
                    continue

                # API version 2025-03-31.basil moved current_period_end onto
                # the subscription items.
                items_obj = _stripe_field(sub, "items") or {}
                items = _stripe_field(items_obj, "data") or []
                period_end = _stripe_field(sub, "current_period_end") or (
                    _stripe_field(items[0], "current_period_end") if items else None
                )
                invoice_status = _stripe_field(invoice, "status")

                rows.append(
                    {
                        "id": str(_stripe_field(sub, "id")),
                        "email": email,
                        "coach_id": None,
                        "coach_name": None,
                        "coach_handle": None,
                        "stripe_subscription_id": _stripe_field(sub, "id"),
                        "stripe_customer_id": customer_id,
                        "current_period_end": _iso_from_epoch(period_end),
                        "failed_since": _iso_from_epoch(_stripe_field(invoice, "created")),
                        "amount_label": _money_label(
                            int(_stripe_field(invoice, "amount_due") or 0),
                            str(_stripe_field(invoice, "currency") or "usd"),
                        ),
                        "invoice_url": (
                            _stripe_field(invoice, "hosted_invoice_url")
                            if invoice_status == "open"
                            else None
                        ),
                        "source": "stripe",
                    }
                )
    except Exception as exc:  # noqa: BLE001 — Stripe hiccup mid-listing
        err = str(exc)[:160]
        if not rows:
            return None, err
        return rows, err
    return rows, None


def _db_past_due_rows() -> List[Dict[str, Any]]:
    """Past-due entitlements per the webhook mirror (invoice.payment_failed)."""
    supa = get_coaching_supabase()
    rows = fetch_all_rows(
        lambda: supa.table("coaching_entitlements")
        .select(
            "id, coach_id, email, status, stripe_customer_id, "
            "stripe_subscription_id, current_period_end, created_at, updated_at"
        )
        .eq("status", "past_due")
        .order("updated_at", desc=True)
    )
    out: List[Dict[str, Any]] = []
    for row in rows:
        email = str(row.get("email") or "").strip().lower()
        if "@" not in email:
            continue
        out.append(
            {
                "id": str(row.get("id")),
                "email": email,
                "coach_id": row.get("coach_id"),
                "coach_name": None,
                "coach_handle": None,
                "stripe_subscription_id": row.get("stripe_subscription_id"),
                "stripe_customer_id": row.get("stripe_customer_id"),
                "current_period_end": row.get("current_period_end"),
                "failed_since": row.get("updated_at") or row.get("created_at"),
                "amount_label": None,
                "invoice_url": None,
                "source": "db",
            }
        )
    return out


def _attach_coach_info(rows: List[Dict[str, Any]]) -> None:
    """Fill coach name/handle, matching Stripe rows to entitlements by sub id."""
    if not rows:
        return
    try:
        supa = get_coaching_supabase()

        pending = [
            r for r in rows if not r.get("coach_id") and r.get("stripe_subscription_id")
        ]
        sub_ids = sorted({str(r["stripe_subscription_id"]) for r in pending})
        coach_by_sub: Dict[str, str] = {}
        for i in range(0, len(sub_ids), 100):
            batch = (
                supa.table("coaching_entitlements")
                .select("coach_id, stripe_subscription_id")
                .in_("stripe_subscription_id", sub_ids[i : i + 100])
                .execute()
                .data
                or []
            )
            for ent in batch:
                if ent.get("coach_id") and ent.get("stripe_subscription_id"):
                    coach_by_sub[str(ent["stripe_subscription_id"])] = str(ent["coach_id"])
        for row in pending:
            cid = coach_by_sub.get(str(row["stripe_subscription_id"]))
            if cid:
                row["coach_id"] = cid

        coach_ids = sorted({str(r["coach_id"]) for r in rows if r.get("coach_id")})
        if not coach_ids:
            return
        coaches = (
            supa.table("coaching_coaches")
            .select("id, name, brand_name, handle")
            .in_("id", coach_ids)
            .execute()
            .data
            or []
        )
        coach_by_id = {str(c["id"]): c for c in coaches}
        for row in rows:
            coach = coach_by_id.get(str(row.get("coach_id") or ""))
            if coach:
                row["coach_name"] = coach.get("brand_name") or coach.get("name")
                row["coach_handle"] = coach.get("handle")
    except Exception:  # noqa: BLE001 — coach names are decoration
        return


def list_failed_payments() -> Dict[str, Any]:
    """Everyone whose subscription payment is currently failing, with email.

    Live Stripe past-due/unpaid subscriptions merged with the webhook's DB
    mirror (covers anything Stripe can't list), deduped by email.
    """
    stripe_rows, stripe_error = _stripe_past_due_rows()
    db_rows = _db_past_due_rows()

    merged: List[Dict[str, Any]] = []
    seen_emails: set[str] = set()
    for row in (stripe_rows or []) + db_rows:
        if row["email"] in seen_emails:
            continue
        seen_emails.add(row["email"])
        merged.append(row)
    merged.sort(key=lambda r: r.get("failed_since") or "", reverse=True)

    _attach_coach_info(merged)
    return {
        "failed_payments": merged,
        "count": len(merged),
        "source": "stripe" if stripe_rows is not None else "db",
        "stripe_error": stripe_error,
    }


def _open_invoice_details(subscription_id: Optional[str]) -> Dict[str, Any]:
    """Best-effort hosted-invoice link + amount for a past-due subscription.

    The hosted invoice page lets the client update their card and pay the open
    invoice in one step, so it's the ideal dunning CTA. Anything that goes
    wrong (Stripe not configured, invoice already paid/voided) just means the
    email goes out without a link.
    """
    if not subscription_id:
        return {}
    try:
        from app.services import stripe_billing

        stripe = stripe_billing.stripe_client()
        sub = stripe.Subscription.retrieve(subscription_id, expand=["latest_invoice"])
        invoice = getattr(sub, "latest_invoice", None)
        if invoice is None or getattr(invoice, "status", None) != "open":
            return {}
        details: Dict[str, Any] = {}
        url = getattr(invoice, "hosted_invoice_url", None)
        if url:
            details["invoice_url"] = str(url)
        amount_due = int(getattr(invoice, "amount_due", 0) or 0)
        currency = str(getattr(invoice, "currency", "") or "usd")
        if amount_due > 0:
            amount = amount_due / 100
            details["amount_label"] = (
                f"${amount:,.2f}" if currency.lower() == "usd" else f"{amount:,.2f} {currency.upper()}"
            )
        return details
    except Exception:  # noqa: BLE001 — the link/amount are nice-to-haves
        return {}


def run_failed_payment_email_blast(*, limit: Optional[int] = None) -> Dict[str, Any]:
    """Send the payment-failed email to every past-due subscriber. Returns counts."""
    from app.services import coaching_emails

    rows = list_failed_payments()["failed_payments"]
    if limit is not None:
        rows = rows[: max(0, limit)]

    sent = 0
    failed_sends = 0
    for row in rows:
        invoice_url = row.get("invoice_url")
        amount_label = row.get("amount_label")
        if not invoice_url:
            details = _open_invoice_details(row.get("stripe_subscription_id"))
            invoice_url = details.get("invoice_url")
            amount_label = amount_label or details.get("amount_label")
        ok = coaching_emails.send_payment_failed_email(
            buyer_email=row["email"],
            coach_label=row.get("coach_name"),
            amount_label=amount_label,
            invoice_url=invoice_url,
        )
        if ok:
            sent += 1
        else:
            failed_sends += 1
    return {"candidates": len(rows), "sent": sent, "failed": failed_sends}
