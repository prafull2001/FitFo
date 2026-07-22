"""Backfill the coach payout ledger from Stripe (source of truth).

Why this exists: until 2026-07-22 the 2:1 (Jacob & Nuno) ledger handle was
wrong ('jacob' — no such coach), so ~100 launch subscriptions were silently
dropped from coaching_transactions, and subscriptions that started before the
escrow ledger went live were never recorded either. This script walks every
subscription we know about (coaching_entitlements + coaching_2on1_presale_leads
launch subs) plus one-time checkout sessions, pulls the PAID invoices from
Stripe, and inserts the missing ledger rows with their real historical dates.

Money safety:
  - DRY RUN by default — prints what it would insert. Pass --apply to write.
  - Idempotent: rows are skipped when the invoice/session is already ledgered,
    and the unique DB indexes are a second line of defense.
  - Nothing auto-pays: allocations are written through
    create_allocations_for_transaction, which parks money for coaches without
    a payout-ready Express account as on_hold (admin approval required).
  - Fully-refunded invoices are recorded as refunded with escrow cancelled.

Usage (needs the LIVE key to see real revenue — run on the droplet, or
temporarily uncomment COACHING_STRIPE_SECRET_KEY in apps/api/.env):

    cd apps/api
    .venv/bin/python scripts/backfill_coaching_ledger.py           # dry run
    .venv/bin/python scripts/backfill_coaching_ledger.py --apply   # write
"""

from __future__ import annotations

import argparse
import os
import sys
from collections import defaultdict
from datetime import datetime, timezone
from typing import Any, Dict, List, Mapping, Optional

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))


def _load_env() -> None:
    env_path = os.path.join(
        os.path.dirname(os.path.dirname(os.path.abspath(__file__))), ".env"
    )
    if not os.path.exists(env_path):
        return
    with open(env_path) as f:
        for line in f:
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, _, v = line.partition("=")
            os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


_load_env()

from app.services import coaching_payouts, stripe_billing  # noqa: E402
from app.services.supabase_db import get_supabase  # noqa: E402

# The coach the 2:1 program revenue ledgers under (then split 50/50 with Nuno
# by the seeded partnership at allocation time).
LEDGER_HANDLE_2ON1 = (
    os.environ.get("COACHING_2ON1_LEDGER_COACH_HANDLE") or "jacoboestreichercoaching"
).strip().lower()


def _iso(ts: Optional[int]) -> str:
    if not ts:
        return datetime.now(timezone.utc).isoformat()
    return datetime.fromtimestamp(int(ts), tz=timezone.utc).isoformat()


def _stripe():
    if not stripe_billing.is_configured():
        raise SystemExit(
            "COACHING_STRIPE_SECRET_KEY is not set — run on the droplet or "
            "uncomment it in apps/api/.env first."
        )
    return stripe_billing._stripe()  # noqa: SLF001 - script shares the service client


def _paid_invoices(stripe, sub_id: str) -> List[Mapping[str, Any]]:
    """Every paid, non-zero invoice of a subscription (oldest first)."""
    out: List[Mapping[str, Any]] = []
    try:
        invoices = stripe.Invoice.list(subscription=sub_id, limit=100)
        for inv in invoices.auto_paging_iter():
            if inv.get("status") == "paid" and int(inv.get("amount_paid") or 0) > 0:
                out.append(inv)
    except Exception as exc:  # noqa: BLE001 - deleted sub/customer etc.
        print(f"    ! could not list invoices for {sub_id}: {exc}")
    out.sort(key=lambda i: int(i.get("created") or 0))
    return out


def _refund_state(stripe, invoice: Mapping[str, Any]) -> Dict[str, Any]:
    """refunded_cents / fully_refunded for an invoice's charge (best-effort)."""
    charge_id = invoice.get("charge")
    if not charge_id:
        return {"refunded_cents": 0, "fully_refunded": False}
    try:
        charge = stripe.Charge.retrieve(str(charge_id))
        return {
            "refunded_cents": int(charge.get("amount_refunded") or 0),
            "fully_refunded": bool(charge.get("refunded")),
        }
    except Exception:  # noqa: BLE001
        return {"refunded_cents": 0, "fully_refunded": False}


def _insert_row(
    supa: Any,
    *,
    apply: bool,
    coach: Mapping[str, Any],
    gross_cents: int,
    currency: str,
    kind: str,
    created_at_iso: str,
    refunded_cents: int,
    fully_refunded: bool,
    entitlement_id: Optional[str] = None,
    buyer_email: Optional[str] = None,
    stripe_subscription_id: Optional[str] = None,
    stripe_invoice_id: Optional[str] = None,
    stripe_checkout_session_id: Optional[str] = None,
    stripe_payment_intent_id: Optional[str] = None,
) -> bool:
    fee_bps = int(coach.get("platform_fee_bps") or 3000)
    fee_cents = round(gross_cents * fee_bps / 10000)
    net_cents = gross_cents - fee_cents
    status = "paid"
    if fully_refunded or (refunded_cents >= gross_cents > 0):
        status = "refunded"
    elif refunded_cents > 0:
        status = "partially_refunded"
    body = {
        "coach_id": str(coach["id"]),
        "entitlement_id": entitlement_id,
        "kind": kind,
        "gross_cents": gross_cents,
        "currency": (currency or "usd").lower(),
        "platform_fee_bps": fee_bps,
        "platform_fee_cents": fee_cents,
        "net_cents": net_cents,
        "refunded_cents": refunded_cents,
        "status": status,
        "buyer_email": buyer_email,
        "stripe_subscription_id": stripe_subscription_id,
        "stripe_invoice_id": stripe_invoice_id,
        "stripe_checkout_session_id": stripe_checkout_session_id,
        "stripe_payment_intent_id": stripe_payment_intent_id,
        "created_at": created_at_iso,
        "escrow_status": "cancelled" if status == "refunded" else "held",
        "escrow_release_at": coaching_payouts.release_at_for(created_at_iso),
    }
    print(
        f"  {'INSERT' if apply else 'would insert'} {kind} "
        f"${gross_cents / 100:,.2f} ({status}) coach={coach.get('handle')} "
        f"paid={created_at_iso[:10]} inv={stripe_invoice_id or '-'} "
        f"email={buyer_email or '-'}"
    )
    if not apply:
        return True
    try:
        rows = (
            supa.table("coaching_transactions").insert(body).execute().data or []
        )
    except Exception as exc:  # noqa: BLE001 - unique violation = already there
        print(f"    ! insert skipped: {str(exc)[:140]}")
        return False
    if rows and status != "refunded":
        try:
            coaching_payouts.create_allocations_for_transaction(rows[0])
        except Exception as exc:  # noqa: BLE001
            print(f"    ! allocation failed (admin can repair): {exc}")
    return True


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--apply", action="store_true", help="Write rows (default: dry run)"
    )
    args = parser.parse_args()

    stripe = _stripe()
    supa = get_supabase()

    coaches = {
        str(c["id"]): c
        for c in (
            supa.table("coaching_coaches")
            .select("id, handle, platform_fee_bps")
            .execute()
            .data
            or []
        )
    }
    coach_by_handle = {c["handle"]: c for c in coaches.values()}
    ledger_coach_2on1 = coach_by_handle.get(LEDGER_HANDLE_2ON1)
    if ledger_coach_2on1 is None:
        raise SystemExit(f"No coach with handle {LEDGER_HANDLE_2ON1!r} — aborting.")

    txns = (
        supa.table("coaching_transactions")
        .select("stripe_invoice_id, stripe_checkout_session_id, stripe_subscription_id")
        .limit(5000)
        .execute()
        .data
        or []
    )
    seen_invoices = {t["stripe_invoice_id"] for t in txns if t.get("stripe_invoice_id")}
    seen_sessions = {
        t["stripe_checkout_session_id"]
        for t in txns
        if t.get("stripe_checkout_session_id")
    }

    # (sub_id -> owning coach + entitlement/email) from BOTH sources. The 2:1
    # launch subs ledger under the 2:1 handle; entitlement subs under their own
    # coach. Entitlement wins when both mention the same sub (same coach anyway).
    subs: Dict[str, Dict[str, Any]] = {}
    leads = (
        supa.table("coaching_2on1_presale_leads")
        .select("email, launch_subscription_id")
        .limit(5000)
        .execute()
        .data
        or []
    )
    for lead in leads:
        sub_id = (lead.get("launch_subscription_id") or "").strip()
        if sub_id:
            subs[sub_id] = {
                "coach": ledger_coach_2on1,
                "email": lead.get("email"),
                "entitlement_id": None,
            }
    ents = (
        supa.table("coaching_entitlements")
        .select("id, coach_id, email, stripe_subscription_id, stripe_checkout_session_id")
        .limit(5000)
        .execute()
        .data
        or []
    )
    sessions_to_check: List[Dict[str, Any]] = []
    for e in ents:
        sub_id = (e.get("stripe_subscription_id") or "").strip()
        if sub_id:
            coach = coaches.get(str(e.get("coach_id")))
            if coach:
                subs[sub_id] = {
                    "coach": coach,
                    "email": e.get("email"),
                    "entitlement_id": str(e["id"]),
                }
        session_id = (e.get("stripe_checkout_session_id") or "").strip()
        if session_id and session_id not in seen_sessions:
            sessions_to_check.append(e)

    print(
        f"{len(subs)} subscriptions to reconcile "
        f"({len(seen_invoices)} invoices already ledgered); "
        f"{len(sessions_to_check)} unledgered checkout sessions"
        f"{' — DRY RUN (pass --apply to write)' if not args.apply else ''}\n"
    )

    inserted = 0
    totals: Dict[str, int] = defaultdict(int)
    for sub_id, info in sorted(subs.items()):
        invoices = _paid_invoices(stripe, sub_id)
        fresh = [i for i in invoices if str(i.get("id")) not in seen_invoices]
        if not fresh:
            continue
        print(f"sub {sub_id} ({info['email'] or '?'}): {len(fresh)} missing invoice(s)")
        for idx, inv in enumerate(fresh):
            is_first = inv is invoices[0]
            refund = _refund_state(stripe, inv)
            ok = _insert_row(
                supa,
                apply=args.apply,
                coach=info["coach"],
                gross_cents=int(inv.get("amount_paid") or 0),
                currency=str(inv.get("currency") or "usd"),
                kind="subscription_initial" if is_first else "subscription_renewal",
                created_at_iso=_iso(inv.get("created")),
                refunded_cents=refund["refunded_cents"],
                fully_refunded=refund["fully_refunded"],
                entitlement_id=info["entitlement_id"],
                buyer_email=info["email"],
                stripe_subscription_id=sub_id,
                stripe_invoice_id=str(inv.get("id")),
                stripe_payment_intent_id=str(inv.get("payment_intent") or "") or None,
            )
            if ok:
                inserted += 1
                if not refund["fully_refunded"]:
                    totals[str(info["coach"].get("handle"))] += int(
                        inv.get("amount_paid") or 0
                    ) - refund["refunded_cents"]

    for e in sessions_to_check:
        session_id = str(e["stripe_checkout_session_id"])
        try:
            session = stripe.checkout.Session.retrieve(session_id)
        except Exception as exc:  # noqa: BLE001
            print(f"  ! could not retrieve session {session_id}: {exc}")
            continue
        if session.get("payment_status") != "paid":
            continue
        if session.get("subscription"):
            continue  # handled through its invoices above
        amount = int(session.get("amount_total") or 0)
        if amount <= 0:
            continue
        coach = coaches.get(str(e.get("coach_id")))
        if not coach:
            continue
        ok = _insert_row(
            supa,
            apply=args.apply,
            coach=coach,
            gross_cents=amount,
            currency=str(session.get("currency") or "usd"),
            kind="one_time",
            created_at_iso=_iso(session.get("created")),
            refunded_cents=0,
            fully_refunded=False,
            entitlement_id=str(e["id"]),
            buyer_email=e.get("email"),
            stripe_checkout_session_id=session_id,
            stripe_payment_intent_id=str(session.get("payment_intent") or "") or None,
        )
        if ok:
            inserted += 1
            totals[str(coach.get("handle"))] += amount

    print(f"\n{'inserted' if args.apply else 'would insert'}: {inserted} ledger rows")
    print("gross recovered per ledger coach (before FitFo fee, net of refunds):")
    for handle, cents in sorted(totals.items(), key=lambda kv: -kv[1]):
        print(f"  {handle}: ${cents / 100:,.2f}")
    print(
        "\nAll backfilled coach money lands as pre-escrow (on hold) until the "
        "coach connects Stripe and admin releases it from the payouts dashboard."
    )


if __name__ == "__main__":
    main()
