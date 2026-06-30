"""Admin business overview — GMV, pipeline ARR, and every closable lead."""

from __future__ import annotations

from collections import defaultdict
from typing import Any, Dict, List, Mapping, Optional

from app.services.coaching_2on1_blast import list_leads as list_2on1_leads
from app.services.coaching_db import get_coaching_supabase

LEAD_MRR_CENTS = 10_000  # $100/mo per lead (launch offer)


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
    paid = bool(row.get("launch_paid_at")) if kind == "2on1" else False
    stage = _close_stage_2on1(row) if kind == "2on1" else _close_stage_presale(row)
    source = (row.get("source") or "").strip() or None
    return {
        "id": row.get("id"),
        "kind": kind,
        "coach_id": coach.get("id") if coach else None,
        "coach_name": (coach or {}).get("brand_name") or (coach or {}).get("name"),
        "coach_handle": (coach or {}).get("handle"),
        "source": source,
        "offer_label": source.replace("_", " ").replace("-", " ").title() if source else ("2:1 Launch" if kind == "2on1" else "Presale"),
        "name": row.get("name"),
        "phone": row.get("phone"),
        "email": row.get("email"),
        "created_at": row.get("created_at"),
        "notified_at": row.get("notified_at"),
        "card_saved_at": row.get("card_saved_at"),
        "pipeline_status": row.get("pipeline_status"),
        "texted_in_at": row.get("texted_in_at"),
        "last_inbound_at": row.get("last_inbound_at"),
        "last_inbound_text": row.get("last_inbound_text"),
        "last_inbound_intent": row.get("last_inbound_intent"),
        "launch_opened_at": row.get("launch_opened_at"),
        "ios_clicked_at": row.get("ios_clicked_at"),
        "android_clicked_at": row.get("android_clicked_at"),
        "launch_paid_at": row.get("launch_paid_at"),
        "community_access_code": row.get("community_access_code"),
        "code_redeemed_at": row.get("code_redeemed_at"),
        "close_stage": stage,
        "is_paid": paid,
        "pipeline_mrr_cents": 0 if paid else LEAD_MRR_CENTS,
        "collected_mrr_cents": LEAD_MRR_CENTS if paid else 0,
        "_priority": _close_priority(stage, paid=paid),
    }


def get_business_overview() -> Dict[str, Any]:
    supa = get_coaching_supabase()

    coaches = (
        supa.table("coaching_coaches")
        .select("id, name, brand_name, handle, email, active")
        .order("name")
        .execute()
        .data
        or []
    )
    coach_by_id = {c["id"]: c for c in coaches}

    presale_rows = (
        supa.table("coaching_presale_leads")
        .select(
            "id, coach_id, name, phone, email, source, notified_at, created_at"
        )
        .order("created_at", desc=True)
        .execute()
        .data
        or []
    )

    two_on_one_rows = list_2on1_leads()

    client_rows = (
        supa.table("coaching_clients")
        .select("id, coach_id, status")
        .execute()
        .data
        or []
    )
    active_clients_by_coach: Dict[str, int] = defaultdict(int)
    for c in client_rows:
        if c.get("status") == "active" and c.get("coach_id"):
            active_clients_by_coach[str(c["coach_id"])] += 1

    txns = (
        supa.table("coaching_transactions")
        .select("coach_id, gross_cents, platform_fee_cents, net_cents, status, refunded_cents")
        .execute()
        .data
        or []
    )

    leads: List[Dict[str, Any]] = []
    for row in presale_rows:
        coach = coach_by_id.get(row.get("coach_id"))
        leads.append(_lead_row(row, kind="presale", coach=coach))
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

    paid_leads = sum(1 for l in leads if l.get("is_paid"))
    open_leads = len(leads) - paid_leads
    collected_mrr = paid_leads * LEAD_MRR_CENTS
    projected_mrr = len(leads) * LEAD_MRR_CENTS
    pipeline_mrr = open_leads * LEAD_MRR_CENTS

    gmv_cents = 0
    platform_fee_cents = 0
    net_cents = 0
    txn_count = 0
    gross_by_coach: Dict[str, int] = defaultdict(int)
    for t in txns:
        status = (t.get("status") or "").lower()
        if status not in ("paid", "succeeded", "complete"):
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

    presale_by_coach: Dict[str, int] = defaultdict(int)
    for row in presale_rows:
        cid = row.get("coach_id")
        if cid:
            presale_by_coach[str(cid)] += 1

    two_on_one_by_source: Dict[str, Dict[str, int]] = defaultdict(lambda: {"total": 0, "paid": 0})
    for row in two_on_one_rows:
        src = (row.get("source") or "").strip() or "unknown"
        two_on_one_by_source[src]["total"] += 1
        if row.get("launch_paid_at"):
            two_on_one_by_source[src]["paid"] += 1

    creators: List[Dict[str, Any]] = []
    for coach in coaches:
        cid = str(coach["id"])
        pl = presale_by_coach.get(cid, 0)
        creators.append(
            {
                "coach_id": cid,
                "name": coach.get("brand_name") or coach.get("name"),
                "handle": coach.get("handle"),
                "email": coach.get("email"),
                "active": bool(coach.get("active")),
                "presale_leads": pl,
                "active_clients": active_clients_by_coach.get(cid, 0),
                "gross_cents": gross_by_coach.get(cid, 0),
                "projected_mrr_cents": pl * LEAD_MRR_CENTS,
            }
        )
    creators.sort(key=lambda c: (-c["presale_leads"], -(c["gross_cents"])))

    offers = [
        {
            "source": src,
            "label": src.replace("_", " ").replace("-", " ").title(),
            "total": counts["total"],
            "paid": counts["paid"],
            "open": counts["total"] - counts["paid"],
            "projected_mrr_cents": counts["total"] * LEAD_MRR_CENTS,
            "collected_mrr_cents": counts["paid"] * LEAD_MRR_CENTS,
        }
        for src, counts in sorted(two_on_one_by_source.items(), key=lambda x: -x[1]["total"])
    ]

    need_outreach = sum(1 for l in leads if l["close_stage"] == "new")
    needs_help = sum(1 for l in leads if l["close_stage"] == "needs_help")
    in_conversation = sum(
        1
        for l in leads
        if l["close_stage"] in ("texted_in", "sent_link", "ready", "needs_help")
        and not l.get("is_paid")
    )

    return {
        "lead_mrr_cents": LEAD_MRR_CENTS,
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
        "offers": offers,
        "leads": leads,
    }
