"""Escrow ledger + Stripe Express payouts for coaches.

Money model (separate charges & transfers — never destination charges):

  1. Buyer pays on FitFo's PLATFORM Stripe account (unchanged checkout).
  2. FitFo keeps the platform fee (platform_fee_bps, 30%) immediately.
  3. The coach pool (transaction net_cents) is HELD on the platform balance:
     one coaching_payment_allocations row per coach, split frozen at charge
     time (solo = 100%, registered duo = the partnership split, default 50/50).
     Jacob & Nuno are a seeded partnership, so anything sold under either of
     them lands in the shared pool and splits between the two.
  4. After the 8-day refund window, release_due_escrow() creates a Stripe
     Transfer per allocation to the coach's Express account.
  5. A refund inside the window cancels the held allocations — no transfer ever
     happens, so there is nothing to claw back from coach accounts.

Bank verification: the first time a coach's Express account becomes
payout-ready (and again whenever they connect a NEW bank account), we send a
one-time $0.05 test Transfer so the deposit path is proven end-to-end before
real earnings move. Tracked on coaching_coaches.bank_verification_* columns
(migration 192) and resendable from the admin payouts dashboard.

Pre-escrow ("on hold by FitFo"): money that comes due while the coach has no
active Express account — or while admin froze their payouts — parks as
escrow_status='on_hold' and only moves after admin approval. Legacy ledger rows
from before this system (coaching_transactions.escrow_status='none') live in
the same bucket and are converted to allocations when admin approves them.
Coaches can file a payout request from their dashboard, which emails
support@fitfo.app and shows up in the admin payouts dashboard.

Everything here is idempotent/best-effort so webhook retries and worker
overlaps never move money twice (Stripe idempotency key = allocation id).
"""

from __future__ import annotations

import logging
import os
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Mapping, Optional, Tuple

from app.services import stripe_billing
from app.services.coaching_db import get_coaching_supabase

_LOG = logging.getLogger(__name__)

# Held rows that keep failing Stripe transfers are retried this many times
# (worker runs hourly), then parked as 'failed' for manual review.
_MAX_TRANSFER_ATTEMPTS = 10

_SUPPORT_EMAIL = "support@fitfo.app"

_COACH_PAYOUT_COLUMNS = (
    "id, handle, name, brand_name, email, stripe_account_id, "
    "stripe_account_status, stripe_charges_enabled, stripe_payouts_enabled, "
    "payouts_frozen, platform_fee_bps"
)


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _now_iso() -> str:
    return _now().isoformat()


def escrow_days() -> int:
    """Refund window before coach money is transferable (default 8 days)."""
    raw = (os.getenv("COACHING_ESCROW_DAYS") or "").strip()
    try:
        return max(0, int(raw)) if raw else 8
    except ValueError:
        return 8


def _parse_ts(value: Any) -> Optional[datetime]:
    if not value:
        return None
    try:
        dt = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
        return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
    except ValueError:
        return None


def release_at_for(paid_at: Any) -> str:
    base = _parse_ts(paid_at) or _now()
    return (base + timedelta(days=escrow_days())).isoformat()


# ─── Partnerships (duo splits) ───────────────────────────────────────────


def active_partnership_for_coach(coach_id: str) -> Optional[Dict[str, Any]]:
    """The coach's active payout partnership (either seat), or None (solo)."""
    supa = get_coaching_supabase()
    for column in ("coach_a", "coach_b"):
        try:
            rows = (
                supa.table("coaching_partnerships")
                .select("*")
                .eq(column, coach_id)
                .eq("active", True)
                .limit(1)
                .execute()
                .data
                or []
            )
        except Exception:  # noqa: BLE001 - table may predate migration rollout
            return None
        if rows:
            return rows[0]
    return None


def split_for_coach(coach_id: str) -> List[Tuple[str, int]]:
    """[(coach_id, share_bps), ...] for a new payment sold under this coach.

    Solo coach -> [(coach, 10000)]. Registered duo -> both partners at the
    partnership's CURRENT shares (frozen into the allocation rows by the
    caller, so later split changes only affect future payments).
    """
    partnership = active_partnership_for_coach(coach_id)
    if not partnership:
        return [(coach_id, 10000)]
    return [
        (str(partnership["coach_a"]), int(partnership["coach_a_share_bps"])),
        (str(partnership["coach_b"]), int(partnership["coach_b_share_bps"])),
    ]


def _split_amounts(net_cents: int, shares: List[Tuple[str, int]]) -> List[Tuple[str, int, int]]:
    """Integer-safe split of the coach pool; remainder cents go to the first coach."""
    out: List[Tuple[str, int, int]] = []
    allocated = 0
    for coach_id, bps in shares:
        amount = net_cents * bps // 10000
        out.append((coach_id, bps, amount))
        allocated += amount
    remainder = net_cents - allocated
    if remainder and out:
        coach_id, bps, amount = out[0]
        out[0] = (coach_id, bps, amount + remainder)
    return out


# ─── Allocation creation (called from the payment webhook) ───────────────


def _initial_allocation_status(
    coach: Optional[Mapping[str, Any]],
) -> Tuple[str, Optional[str]]:
    """Escrow state a brand-new allocation starts in for this coach.

    Payout-ready coach -> 'held' (auto-transfers after the window). No bank
    connected yet, or admin-frozen -> 'on_hold' from day one: money earned
    before banking was set up only moves after admin approval (coach files a
    "Request payout" which emails support@fitfo.app). Unknown coach row ->
    'held'; the transfer worker re-checks readiness at release time anyway.
    """
    if not coach:
        return "held", None
    if coach.get("payouts_frozen"):
        return "on_hold", "payouts_frozen"
    if not _coach_payout_destination(coach):
        return "on_hold", "payout_account_not_ready"
    return "held", None


def create_allocations_for_transaction(
    txn: Mapping[str, Any],
    *,
    solo_only: bool = False,
) -> int:
    """Write the frozen per-coach escrow rows for a freshly-recorded payment.

    Idempotent: the (transaction_id, coach_id) unique constraint turns webhook
    retries into swallowed no-ops. ``solo_only`` skips the partnership split
    (used when admin converts a coach's legacy per-coach rows). Returns how
    many rows were inserted.
    """
    txn_id = str(txn.get("id") or "")
    coach_id = str(txn.get("coach_id") or "")
    net_cents = int(txn.get("net_cents") or 0) - int(txn.get("refunded_cents") or 0)
    if not txn_id or not coach_id or net_cents <= 0:
        return 0

    release_at = str(txn.get("escrow_release_at") or "") or release_at_for(
        txn.get("created_at")
    )
    currency = str(txn.get("currency") or "usd").lower()
    shares = [(coach_id, 10000)] if solo_only else split_for_coach(coach_id)
    supa = get_coaching_supabase()
    split = _split_amounts(net_cents, shares)

    # Payments earned before the coach connected banking park as on_hold
    # immediately (admin approval required to release them).
    coach_rows: Dict[str, Dict[str, Any]] = {}
    try:
        coach_rows = {
            str(c["id"]): c
            for c in (
                supa.table("coaching_coaches")
                .select(_COACH_PAYOUT_COLUMNS)
                .in_("id", [cid for cid, _, _ in split])
                .execute()
                .data
                or []
            )
        }
    except Exception:  # noqa: BLE001 - migration 172 cols may be missing
        coach_rows = {}

    inserted = 0
    for alloc_coach_id, bps, amount in split:
        if amount <= 0:
            continue
        status, reason = _initial_allocation_status(coach_rows.get(alloc_coach_id))
        try:
            supa.table("coaching_payment_allocations").insert(
                {
                    "transaction_id": txn_id,
                    "coach_id": alloc_coach_id,
                    "share_bps": bps,
                    "amount_cents": amount,
                    "currency": currency,
                    "escrow_status": status,
                    "escrow_release_at": release_at,
                    "failure_reason": reason,
                }
            ).execute()
            inserted += 1
        except Exception as exc:  # noqa: BLE001 - unique violation on retry is fine
            _LOG.info(
                "allocation insert skipped txn=%s coach=%s: %s",
                txn_id,
                alloc_coach_id,
                exc,
            )
    return inserted


# ─── Refunds (cancel escrow before it releases) ──────────────────────────


def record_refund(
    *,
    payment_intent_id: Optional[str] = None,
    invoice_id: Optional[str] = None,
    charge_id: Optional[str] = None,
    amount_refunded_cents: int,
    fully_refunded: bool,
) -> bool:
    """Stamp a refund onto the matching transaction and cancel held escrow.

    Full refund -> every held/on-hold allocation is cancelled (released ones
    are left alone; that money already left the platform). Partial refund ->
    allocations stay put and the release path nets the refund out
    proportionally at transfer time.
    """
    supa = get_coaching_supabase()
    txn: Optional[Dict[str, Any]] = None
    for column, value in (
        ("stripe_payment_intent_id", payment_intent_id),
        ("stripe_invoice_id", invoice_id),
    ):
        if not value:
            continue
        rows = (
            supa.table("coaching_transactions")
            .select("id, gross_cents, refunded_cents, status, escrow_status")
            .eq(column, str(value))
            .limit(1)
            .execute()
            .data
            or []
        )
        if rows:
            txn = rows[0]
            break
    if txn is None:
        _LOG.info(
            "refund with no matching transaction pi=%s invoice=%s charge=%s",
            payment_intent_id,
            invoice_id,
            charge_id,
        )
        return False

    refunded = max(int(amount_refunded_cents or 0), int(txn.get("refunded_cents") or 0))
    is_full = fully_refunded or refunded >= int(txn.get("gross_cents") or 0) > 0
    patch: Dict[str, Any] = {
        "refunded_cents": refunded,
        "status": "refunded" if is_full else "partially_refunded",
    }
    if is_full and txn.get("escrow_status") == "held":
        patch["escrow_status"] = "cancelled"
    supa.table("coaching_transactions").update(patch).eq("id", txn["id"]).execute()

    if is_full:
        try:
            supa.table("coaching_payment_allocations").update(
                {
                    "escrow_status": "cancelled",
                    "cancelled_at": _now_iso(),
                    "failure_reason": "refunded",
                    "updated_at": _now_iso(),
                }
            ).eq("transaction_id", txn["id"]).in_(
                "escrow_status", ["held", "on_hold"]
            ).execute()
        except Exception:  # noqa: BLE001
            _LOG.warning("refund escrow cancel failed txn=%s", txn["id"], exc_info=True)
    return True


# ─── Escrow release (worker + admin single-shot) ─────────────────────────


def _coach_payout_destination(coach: Mapping[str, Any]) -> Optional[str]:
    """acct_ id when the coach's Express account can receive transfers."""
    account_id = str(coach.get("stripe_account_id") or "").strip()
    if not account_id or not coach.get("stripe_payouts_enabled"):
        return None
    return account_id


def _mark_allocation(supa: Any, alloc_id: str, patch: Dict[str, Any]) -> None:
    patch = {**patch, "updated_at": _now_iso()}
    supa.table("coaching_payment_allocations").update(patch).eq("id", alloc_id).execute()


def _finalize_transaction_escrow(supa: Any, transaction_id: str) -> None:
    """Flip the parent transaction once no allocation is still held/on_hold.

    Also stamps paid_out_at so the pre-existing admin ledger views agree with
    the automated flow (a transferred payment IS settled).
    """
    rows = (
        supa.table("coaching_payment_allocations")
        .select("escrow_status")
        .eq("transaction_id", transaction_id)
        .execute()
        .data
        or []
    )
    statuses = {r.get("escrow_status") for r in rows}
    if not statuses or statuses & {"held", "on_hold", "failed"}:
        return
    if "released" in statuses:
        supa.table("coaching_transactions").update(
            {"escrow_status": "released"}
        ).eq("id", transaction_id).in_("escrow_status", ["held", "none"]).execute()
        supa.table("coaching_transactions").update(
            {"paid_out_at": _now_iso(), "payout_reference": "stripe_transfer"}
        ).eq("id", transaction_id).is_("paid_out_at", "null").execute()


def _release_one_allocation(
    supa: Any,
    alloc: Mapping[str, Any],
    txn: Mapping[str, Any],
    coach: Mapping[str, Any],
    stats: Dict[str, int],
) -> None:
    """Transfer (or cancel/park) one due allocation. Mutates ``stats``."""
    alloc_id = str(alloc["id"])

    # Refunded after the ledger row was written but before release.
    if txn.get("status") == "refunded":
        _mark_allocation(
            supa,
            alloc_id,
            {
                "escrow_status": "cancelled",
                "cancelled_at": _now_iso(),
                "failure_reason": "refunded",
            },
        )
        stats["cancelled"] += 1
        return

    # Partial refund: net the coach's proportional share out of the payout.
    amount = int(alloc.get("amount_cents") or 0)
    refunded = int(txn.get("refunded_cents") or 0)
    if refunded > 0:
        amount -= refunded * int(alloc.get("share_bps") or 10000) // 10000
    if amount <= 0:
        _mark_allocation(
            supa,
            alloc_id,
            {
                "escrow_status": "cancelled",
                "cancelled_at": _now_iso(),
                "failure_reason": "refund_consumed_allocation",
            },
        )
        stats["cancelled"] += 1
        return

    # Admin kill-switch or missing/incomplete Express account: park the money
    # as pre-escrow. It only moves again after admin approval.
    if coach.get("payouts_frozen"):
        _mark_allocation(
            supa,
            alloc_id,
            {"escrow_status": "on_hold", "failure_reason": "payouts_frozen"},
        )
        stats["parked"] += 1
        return
    destination = _coach_payout_destination(coach)
    if not destination:
        _mark_allocation(
            supa,
            alloc_id,
            {"escrow_status": "on_hold", "failure_reason": "payout_account_not_ready"},
        )
        stats["parked"] += 1
        return

    try:
        transfer_id = stripe_billing.create_coach_transfer(
            amount_cents=amount,
            currency=str(alloc.get("currency") or "usd"),
            destination_account_id=destination,
            idempotency_key=f"fitfo_coach_alloc_{alloc_id}",
            transfer_group=f"coaching_txn_{alloc['transaction_id']}",
            metadata={
                "allocation_id": alloc_id,
                "transaction_id": str(alloc["transaction_id"]),
                "coach_id": str(alloc["coach_id"]),
                "share_bps": str(alloc.get("share_bps") or ""),
            },
        )
    except Exception as exc:  # noqa: BLE001 - keep the batch going
        attempts = int(alloc.get("attempt_count") or 0) + 1
        patch: Dict[str, Any] = {
            "attempt_count": attempts,
            "failure_reason": str(exc)[:300],
        }
        if attempts >= _MAX_TRANSFER_ATTEMPTS:
            patch["escrow_status"] = "failed"
            stats["failed"] += 1
            _LOG.error(
                "escrow transfer permanently failed alloc=%s coach=%s: %s",
                alloc_id,
                alloc.get("coach_id"),
                exc,
            )
        else:
            stats["errored"] += 1
            _LOG.warning(
                "escrow transfer failed (attempt %s) alloc=%s: %s",
                attempts,
                alloc_id,
                exc,
            )
        _mark_allocation(supa, alloc_id, patch)
        return

    _mark_allocation(
        supa,
        alloc_id,
        {
            "escrow_status": "released",
            "released_at": _now_iso(),
            "stripe_transfer_id": transfer_id,
            "failure_reason": None,
            "amount_cents": amount,
        },
    )
    stats["released"] += 1


def _empty_stats() -> Dict[str, int]:
    return {"released": 0, "parked": 0, "cancelled": 0, "failed": 0, "errored": 0}


def release_due_escrow(limit: int = 100) -> Dict[str, int]:
    """Transfer every allocation whose escrow window (default 8 days) has passed.

    Runs from the scheduler (single replica). Safe to run concurrently and to
    retry: each transfer uses the allocation id as its Stripe idempotency key.
    """
    stats = _empty_stats()
    if not stripe_billing.is_configured():
        return stats
    supa = get_coaching_supabase()
    try:
        due = (
            supa.table("coaching_payment_allocations")
            .select("*")
            .eq("escrow_status", "held")
            .lte("escrow_release_at", _now_iso())
            .order("escrow_release_at", desc=False)
            .limit(limit)
            .execute()
            .data
            or []
        )
    except Exception:  # noqa: BLE001 - table may predate migration rollout
        _LOG.warning("escrow release: allocations table unavailable", exc_info=True)
        return stats
    if not due:
        return stats

    txn_ids = list({str(a["transaction_id"]) for a in due})
    coach_ids = list({str(a["coach_id"]) for a in due})
    txns = {
        str(t["id"]): t
        for t in (
            supa.table("coaching_transactions")
            .select("id, coach_id, status, refunded_cents, gross_cents, net_cents, currency")
            .in_("id", txn_ids)
            .execute()
            .data
            or []
        )
    }
    coaches = {
        str(c["id"]): c
        for c in (
            supa.table("coaching_coaches")
            .select(_COACH_PAYOUT_COLUMNS)
            .in_("id", coach_ids)
            .execute()
            .data
            or []
        )
    }

    touched_txns = set()
    for alloc in due:
        _release_one_allocation(
            supa,
            alloc,
            txns.get(str(alloc["transaction_id"])) or {},
            coaches.get(str(alloc["coach_id"])) or {},
            stats,
        )
        touched_txns.add(str(alloc["transaction_id"]))

    for txn_id in touched_txns:
        try:
            _finalize_transaction_escrow(supa, txn_id)
        except Exception:  # noqa: BLE001
            _LOG.warning("escrow finalize failed txn=%s", txn_id, exc_info=True)

    if any(stats.values()):
        _LOG.info("escrow release tick: %s", stats)
    return stats


# ─── Bank verification ($0.05 test deposit) ──────────────────────────────

# Sent once per (Express account, external bank account) the moment payouts
# become enabled — proves the deposit path works before real earnings move.
_BANK_VERIFICATION_CENTS = 5


def ensure_bank_verification_deposit(
    account: Mapping[str, Any], *, force: bool = False
) -> Optional[str]:
    """Send the $0.05 test Transfer when a coach's bank account goes live.

    Called from the account.updated webhook and the dashboard live-sync with
    the full Stripe Account payload. Keyed by the external bank account id, so
    connecting a NEW bank later triggers a fresh test deposit. Idempotency
    keys make duplicate calls safe. Best-effort: never raises; returns the
    tr_ id when a transfer was sent.
    """
    try:
        account_id = str(account.get("id") or "")
        if not account_id.startswith("acct_") or not account.get("payouts_enabled"):
            return None
        external_id = (
            stripe_billing.primary_external_account_id(account) or "primary"
        )
        supa = get_coaching_supabase()
        try:
            rows = (
                supa.table("coaching_coaches")
                .select(
                    "id, bank_verification_status, "
                    "bank_verification_external_account_id"
                )
                .eq("stripe_account_id", account_id)
                .limit(1)
                .execute()
                .data
                or []
            )
        except Exception:  # noqa: BLE001 - migration 192 not applied yet
            _LOG.info("bank verification columns unavailable acct=%s", account_id)
            return None
        if not rows:
            return None
        coach = rows[0]
        already_sent = (
            coach.get("bank_verification_status") == "sent"
            and str(coach.get("bank_verification_external_account_id") or "")
            == external_id
        )
        if already_sent and not force:
            return None

        # force (admin resend) needs a fresh idempotency key or Stripe would
        # just return the original transfer.
        suffix = f"_{int(_now().timestamp())}" if force else ""
        try:
            transfer_id = stripe_billing.create_coach_transfer(
                amount_cents=_BANK_VERIFICATION_CENTS,
                currency="usd",
                destination_account_id=account_id,
                idempotency_key=f"fitfo_bankverify_{account_id}_{external_id}{suffix}",
                metadata={
                    "kind": "bank_verification",
                    "coach_id": str(coach["id"]),
                    "external_account_id": external_id,
                },
            )
        except Exception as exc:  # noqa: BLE001
            _LOG.warning(
                "bank verification transfer failed acct=%s: %s", account_id, exc
            )
            try:
                supa.table("coaching_coaches").update(
                    {
                        "bank_verification_status": "failed",
                        "bank_verification_external_account_id": external_id,
                    }
                ).eq("id", coach["id"]).execute()
            except Exception:  # noqa: BLE001
                pass
            return None

        supa.table("coaching_coaches").update(
            {
                "bank_verification_status": "sent",
                "bank_verification_transfer_id": transfer_id,
                "bank_verification_external_account_id": external_id,
                "bank_verification_at": _now_iso(),
            }
        ).eq("id", coach["id"]).execute()
        _LOG.info(
            "bank verification deposit sent acct=%s transfer=%s",
            account_id,
            transfer_id,
        )
        return transfer_id
    except Exception:  # noqa: BLE001 - never break the caller (webhook/sync)
        _LOG.warning("bank verification check failed", exc_info=True)
        return None


def admin_send_bank_verification(coach_id: str) -> Dict[str, Any]:
    """Admin: (re)send the $0.05 test deposit to a coach's connected bank."""
    supa = get_coaching_supabase()
    coach = _coach_row(supa, coach_id)
    account_id = str(coach.get("stripe_account_id") or "").strip()
    if not account_id:
        raise ValueError("coach_not_connected")
    account = stripe_billing.retrieve_account(account_id)
    if not account.get("payouts_enabled"):
        raise ValueError("payouts_not_enabled")
    transfer_id = ensure_bank_verification_deposit(account, force=True)
    if not transfer_id:
        raise ValueError("verification_transfer_failed")
    return {"coach_id": coach_id, "transfer_id": transfer_id}


def _bank_verification_map(supa: Any) -> Dict[str, Dict[str, Any]]:
    """coach_id -> bank verification columns; {} until migration 192 lands."""
    try:
        rows = (
            supa.table("coaching_coaches")
            .select("id, bank_verification_status, bank_verification_at")
            .execute()
            .data
            or []
        )
    except Exception:  # noqa: BLE001
        return {}
    return {str(r["id"]): r for r in rows}


# ─── Coach earnings dashboard ────────────────────────────────────────────


def _coach_row(supa: Any, coach_id: str) -> Dict[str, Any]:
    """Load coach payout columns; fall back if migration 172 cols are missing."""
    try:
        rows = (
            supa.table("coaching_coaches")
            .select(_COACH_PAYOUT_COLUMNS)
            .eq("id", coach_id)
            .limit(1)
            .execute()
            .data
            or []
        )
        return rows[0] if rows else {}
    except Exception:  # noqa: BLE001 - payouts_frozen etc. may not exist yet
        try:
            rows = (
                supa.table("coaching_coaches")
                .select(
                    "id, handle, name, brand_name, email, stripe_account_id, "
                    "stripe_account_status, stripe_charges_enabled, "
                    "stripe_payouts_enabled, platform_fee_bps"
                )
                .eq("id", coach_id)
                .limit(1)
                .execute()
                .data
                or []
            )
            row = rows[0] if rows else {}
            row.setdefault("payouts_frozen", False)
            return row
        except Exception:  # noqa: BLE001
            return {"id": coach_id, "payouts_frozen": False, "platform_fee_bps": 3000}


def _legacy_unpaid_cents(supa: Any, coach_id: str) -> int:
    """Pre-escrow ledger rows (before this system) still owed to the coach."""
    try:
        legacy = (
            supa.table("coaching_transactions")
            .select("net_cents, refunded_cents")
            .eq("coach_id", coach_id)
            .eq("escrow_status", "none")
            .is_("paid_out_at", "null")
            .neq("status", "refunded")
            .execute()
            .data
            or []
        )
    except Exception:  # noqa: BLE001
        return 0
    return sum(
        max(0, int(t.get("net_cents") or 0) - int(t.get("refunded_cents") or 0))
        for t in legacy
    )


def coach_earnings_summary(coach_id: str) -> Dict[str, Any]:
    """Available / Pending / On-hold buckets for the coach dashboard."""
    supa = get_coaching_supabase()
    try:
        allocations = (
            supa.table("coaching_payment_allocations")
            .select(
                "id, amount_cents, currency, escrow_status, escrow_release_at, "
                "released_at, failure_reason, created_at"
            )
            .eq("coach_id", coach_id)
            .order("created_at", desc=True)
            .limit(1000)
            .execute()
            .data
            or []
        )
    except Exception:  # noqa: BLE001 - table may predate migration rollout
        allocations = []

    available_cents = 0
    pending_cents = 0
    on_hold_cents = 0
    pending: List[Dict[str, Any]] = []
    next_release: Optional[str] = None
    for a in allocations:
        amount = int(a.get("amount_cents") or 0)
        status = a.get("escrow_status")
        if status == "released":
            available_cents += amount
        elif status == "held":
            pending_cents += amount
            release_at = a.get("escrow_release_at")
            if release_at and (next_release is None or str(release_at) < str(next_release)):
                next_release = str(release_at)
            if len(pending) < 25:
                pending.append(
                    {
                        "amount_cents": amount,
                        "currency": a.get("currency") or "usd",
                        "release_at": release_at,
                    }
                )
        elif status == "on_hold":
            on_hold_cents += amount

    coach = _coach_row(supa, coach_id)
    legacy_cents = _legacy_unpaid_cents(supa, coach_id)
    on_hold_cents += legacy_cents

    try:
        verify_rows = (
            supa.table("coaching_coaches")
            .select("bank_verification_status, bank_verification_at")
            .eq("id", coach_id)
            .limit(1)
            .execute()
            .data
            or []
        )
        verify = verify_rows[0] if verify_rows else {}
    except Exception:  # noqa: BLE001 - migration 192 not applied yet
        verify = {}

    pending_request = None
    try:
        req_rows = (
            supa.table("coaching_payout_requests")
            .select("id, amount_cents, status, created_at")
            .eq("coach_id", coach_id)
            .eq("status", "pending")
            .order("created_at", desc=True)
            .limit(1)
            .execute()
            .data
            or []
        )
        pending_request = req_rows[0] if req_rows else None
    except Exception:  # noqa: BLE001
        pass

    return {
        "available_cents": available_cents,
        "pending_cents": pending_cents,
        "on_hold_cents": on_hold_cents,
        "legacy_unpaid_cents": legacy_cents,
        "next_release_at": next_release,
        "pending": pending,
        "platform_fee_bps": int(coach.get("platform_fee_bps") or 3000),
        "escrow_days": escrow_days(),
        "payouts_frozen": bool(coach.get("payouts_frozen")),
        "connect": {
            "connected": bool(coach.get("stripe_account_id")),
            "status": coach.get("stripe_account_status") or "none",
            "payouts_enabled": bool(coach.get("stripe_payouts_enabled")),
            "bank_verification": {
                "status": verify.get("bank_verification_status") or "none",
                "at": verify.get("bank_verification_at"),
            },
        },
        "payout_request": pending_request,
    }


def request_payout(coach_id: str, note: Optional[str] = None) -> Dict[str, Any]:
    """Coach asks FitFo to release their on-hold (pre-escrow) money.

    Records a coaching_payout_requests row (surfaced in the admin dashboard)
    and emails support@fitfo.app. Admin approval actually moves the money.
    """
    supa = get_coaching_supabase()
    summary = coach_earnings_summary(coach_id)
    amount = int(summary.get("on_hold_cents") or 0)
    if amount <= 0:
        raise ValueError("nothing_on_hold")
    if summary.get("payout_request"):
        raise ValueError("request_already_pending")

    inserted = (
        supa.table("coaching_payout_requests")
        .insert(
            {
                "coach_id": coach_id,
                "amount_cents": amount,
                "currency": "usd",
                "note": (note or "").strip()[:500] or None,
            }
        )
        .execute()
        .data
        or []
    )

    coach = _coach_row(supa, coach_id)
    coach_name = coach.get("brand_name") or coach.get("name") or coach.get("handle") or coach_id
    try:
        from app.services.email_send import send_email

        send_email(
            to=_SUPPORT_EMAIL,
            subject=f"Coach payout request: {coach_name} — ${amount / 100:,.2f}",
            html=(
                f"<p><strong>{coach_name}</strong> (@{coach.get('handle') or '?'}, "
                f"{coach.get('email') or 'no email'}) requested release of their "
                f"on-hold coaching earnings.</p>"
                f"<p>Amount on hold: <strong>${amount / 100:,.2f}</strong></p>"
                f"<p>Note: {(note or '').strip() or '—'}</p>"
                f"<p>Approve or deny it from the admin payouts dashboard "
                f"(fitfo.app/admin/coaching/payouts).</p>"
            ),
            reply_to=coach.get("email") or None,
        )
    except Exception:  # noqa: BLE001 - the DB row is the durable signal
        _LOG.warning("payout request email failed coach=%s", coach_id, exc_info=True)

    return {
        "request": inserted[0] if inserted else None,
        "amount_cents": amount,
    }


# ─── Admin controls ──────────────────────────────────────────────────────


def admin_escrow_overview() -> Dict[str, Any]:
    """Per-coach payout control panel: connect state, buckets, open requests."""
    supa = get_coaching_supabase()
    try:
        allocations = (
            supa.table("coaching_payment_allocations")
            .select("coach_id, amount_cents, escrow_status")
            .execute()
            .data
            or []
        )
    except Exception:  # noqa: BLE001
        allocations = []
    try:
        requests = (
            supa.table("coaching_payout_requests")
            .select("id, coach_id, amount_cents, note, status, created_at")
            .eq("status", "pending")
            .order("created_at", desc=True)
            .execute()
            .data
            or []
        )
    except Exception:  # noqa: BLE001
        requests = []

    buckets: Dict[str, Dict[str, int]] = {}
    for a in allocations:
        b = buckets.setdefault(
            str(a["coach_id"]),
            {"held_cents": 0, "on_hold_cents": 0, "released_cents": 0, "failed_cents": 0},
        )
        amount = int(a.get("amount_cents") or 0)
        status = a.get("escrow_status")
        if status == "held":
            b["held_cents"] += amount
        elif status == "on_hold":
            b["on_hold_cents"] += amount
        elif status == "released":
            b["released_cents"] += amount
        elif status == "failed":
            b["failed_cents"] += amount

    coaches = (
        supa.table("coaching_coaches")
        .select(_COACH_PAYOUT_COLUMNS)
        .eq("active", True)
        .execute()
        .data
        or []
    )
    requests_by_coach: Dict[str, List[Dict[str, Any]]] = {}
    for r in requests:
        requests_by_coach.setdefault(str(r["coach_id"]), []).append(r)
    verification = _bank_verification_map(supa)

    rows = []
    for c in coaches:
        cid = str(c["id"])
        b = buckets.get(
            cid,
            {"held_cents": 0, "on_hold_cents": 0, "released_cents": 0, "failed_cents": 0},
        )
        legacy = _legacy_unpaid_cents(supa, cid)
        rows.append(
            {
                "coach_id": cid,
                "name": c.get("brand_name") or c.get("name") or "Unknown",
                "handle": c.get("handle"),
                "email": c.get("email"),
                "platform_fee_bps": int(c.get("platform_fee_bps") or 3000),
                "stripe_account_id": c.get("stripe_account_id"),
                "stripe_account_status": c.get("stripe_account_status") or "none",
                "stripe_payouts_enabled": bool(c.get("stripe_payouts_enabled")),
                "payouts_frozen": bool(c.get("payouts_frozen")),
                "bank_verification_status": (verification.get(cid) or {}).get(
                    "bank_verification_status"
                )
                or "none",
                "bank_verification_at": (verification.get(cid) or {}).get(
                    "bank_verification_at"
                ),
                **b,
                "legacy_unpaid_cents": legacy,
                "pre_escrow_cents": b["on_hold_cents"] + legacy,
                "payout_requests": requests_by_coach.get(cid, []),
            }
        )
    rows.sort(
        key=lambda r: r["held_cents"] + r["pre_escrow_cents"], reverse=True
    )
    return {"coaches": rows, "pending_requests": requests}


def admin_list_allocations(
    coach_id: Optional[str] = None,
    status: Optional[str] = None,
    limit: int = 200,
) -> List[Dict[str, Any]]:
    supa = get_coaching_supabase()
    q = supa.table("coaching_payment_allocations").select("*")
    if coach_id:
        q = q.eq("coach_id", coach_id)
    if status:
        q = q.eq("escrow_status", status)
    try:
        rows = (
            q.order("created_at", desc=True).limit(max(1, min(limit, 500))).execute().data
            or []
        )
    except Exception:  # noqa: BLE001
        return []
    return rows


def _fetch_allocation(supa: Any, allocation_id: str) -> Dict[str, Any]:
    rows = (
        supa.table("coaching_payment_allocations")
        .select("*")
        .eq("id", allocation_id)
        .limit(1)
        .execute()
        .data
        or []
    )
    if not rows:
        raise ValueError("allocation_not_found")
    return rows[0]


def admin_release_allocation_now(allocation_id: str) -> Dict[str, Any]:
    """Force-transfer one allocation immediately (skips the remaining window).

    Works on held/on_hold/failed rows. Requires the coach's Express account to
    be payout-ready and not frozen — otherwise the row parks as on_hold.
    """
    supa = get_coaching_supabase()
    alloc = _fetch_allocation(supa, allocation_id)
    if alloc.get("escrow_status") not in ("held", "on_hold", "failed"):
        raise ValueError("allocation_not_releasable")

    # Reset to a due, retryable state before attempting the transfer.
    _mark_allocation(
        supa,
        allocation_id,
        {
            "escrow_status": "held",
            "escrow_release_at": _now_iso(),
            "attempt_count": 0,
            "failure_reason": None,
        },
    )
    alloc = _fetch_allocation(supa, allocation_id)
    txn_rows = (
        supa.table("coaching_transactions")
        .select("id, coach_id, status, refunded_cents, gross_cents, net_cents, currency")
        .eq("id", alloc["transaction_id"])
        .limit(1)
        .execute()
        .data
        or []
    )
    stats = _empty_stats()
    _release_one_allocation(
        supa,
        alloc,
        txn_rows[0] if txn_rows else {},
        _coach_row(supa, str(alloc["coach_id"])),
        stats,
    )
    _finalize_transaction_escrow(supa, str(alloc["transaction_id"]))
    return {"stats": stats, "allocation": _fetch_allocation(supa, allocation_id)}


def admin_hold_allocation(allocation_id: str) -> Dict[str, Any]:
    """Pull a pending allocation back into pre-escrow (admin discretion)."""
    supa = get_coaching_supabase()
    alloc = _fetch_allocation(supa, allocation_id)
    if alloc.get("escrow_status") != "held":
        raise ValueError("allocation_not_held")
    _mark_allocation(
        supa,
        allocation_id,
        {"escrow_status": "on_hold", "failure_reason": "admin_hold"},
    )
    return {"allocation": _fetch_allocation(supa, allocation_id)}


def admin_cancel_allocation(allocation_id: str) -> Dict[str, Any]:
    """Void a not-yet-transferred allocation (the coach never receives it)."""
    supa = get_coaching_supabase()
    alloc = _fetch_allocation(supa, allocation_id)
    if alloc.get("escrow_status") not in ("held", "on_hold", "failed"):
        raise ValueError("allocation_not_cancellable")
    _mark_allocation(
        supa,
        allocation_id,
        {
            "escrow_status": "cancelled",
            "cancelled_at": _now_iso(),
            "failure_reason": "admin_cancelled",
        },
    )
    return {"allocation": _fetch_allocation(supa, allocation_id)}


def admin_set_platform_fee_bps(
    coach_id: str, platform_fee_bps: int
) -> Dict[str, Any]:
    """Set the FitFo platform fee for a coach (basis points of gross).

    Applies to future payments only — existing transactions keep their frozen
    platform_fee_bps snapshot.
    """
    bps = int(platform_fee_bps)
    if bps < 0 or bps > 5000:
        raise ValueError("invalid_platform_fee_bps")
    supa = get_coaching_supabase()
    result = (
        supa.table("coaching_coaches")
        .update({"platform_fee_bps": bps})
        .eq("id", coach_id)
        .execute()
    )
    if not result.data:
        raise ValueError("coach_not_found")
    stored = int(result.data[0].get("platform_fee_bps") or bps)
    return {
        "coach_id": coach_id,
        "platform_fee_bps": stored,
        "coach_share_bps": 10000 - stored,
    }


def admin_set_payouts_frozen(coach_id: str, frozen: bool) -> Dict[str, Any]:
    """Admin kill-switch. Freezing also parks any currently-held escrow."""
    supa = get_coaching_supabase()
    supa.table("coaching_coaches").update({"payouts_frozen": bool(frozen)}).eq(
        "id", coach_id
    ).execute()
    if frozen:
        try:
            supa.table("coaching_payment_allocations").update(
                {
                    "escrow_status": "on_hold",
                    "failure_reason": "payouts_frozen",
                    "updated_at": _now_iso(),
                }
            ).eq("coach_id", coach_id).eq("escrow_status", "held").execute()
        except Exception:  # noqa: BLE001
            _LOG.warning("freeze park failed coach=%s", coach_id, exc_info=True)
    return {"coach_id": coach_id, "payouts_frozen": bool(frozen)}


def admin_convert_legacy_transactions(coach_id: str) -> int:
    """Turn pre-escrow ledger rows into due allocations (solo, no duo split).

    Legacy coaching_transactions rows were written one-per-coach under the old
    manual model, so each converts 1:1 to a single allocation for its own
    coach. Rows become due immediately; the transfer path then pays them (or
    parks them on_hold if the coach still has no Express account).
    """
    supa = get_coaching_supabase()
    try:
        legacy = (
            supa.table("coaching_transactions")
            .select("id, coach_id, net_cents, refunded_cents, currency, created_at")
            .eq("coach_id", coach_id)
            .eq("escrow_status", "none")
            .is_("paid_out_at", "null")
            .neq("status", "refunded")
            .execute()
            .data
            or []
        )
    except Exception:  # noqa: BLE001
        return 0
    converted = 0
    now = _now_iso()
    for txn in legacy:
        txn = dict(txn)
        txn["escrow_release_at"] = now
        if create_allocations_for_transaction(txn, solo_only=True):
            converted += 1
        supa.table("coaching_transactions").update(
            {"escrow_status": "held", "escrow_release_at": now}
        ).eq("id", txn["id"]).eq("escrow_status", "none").execute()
    return converted


def admin_release_coach_now(coach_id: str) -> Dict[str, Any]:
    """Release EVERYTHING FitFo is holding for a coach right now.

    Converts legacy rows, re-queues on_hold/failed allocations as due, then
    runs the transfer path. Money still only moves if the coach's Express
    account is payout-ready and not frozen.
    """
    supa = get_coaching_supabase()
    converted = admin_convert_legacy_transactions(coach_id)
    now = _now_iso()
    try:
        supa.table("coaching_payment_allocations").update(
            {
                "escrow_status": "held",
                "escrow_release_at": now,
                "attempt_count": 0,
                "failure_reason": None,
                "updated_at": now,
            }
        ).eq("coach_id", coach_id).in_("escrow_status", ["on_hold", "failed"]).execute()
        supa.table("coaching_payment_allocations").update(
            {"escrow_release_at": now, "updated_at": now}
        ).eq("coach_id", coach_id).eq("escrow_status", "held").execute()
    except Exception:  # noqa: BLE001
        _LOG.warning("release-now requeue failed coach=%s", coach_id, exc_info=True)

    stats = release_due_escrow(limit=500)
    return {"legacy_converted": converted, "stats": stats}


def admin_decide_payout_request(request_id: str, *, approve: bool) -> Dict[str, Any]:
    """Approve (release everything on hold) or deny a coach payout request."""
    supa = get_coaching_supabase()
    rows = (
        supa.table("coaching_payout_requests")
        .select("*")
        .eq("id", request_id)
        .limit(1)
        .execute()
        .data
        or []
    )
    if not rows:
        raise ValueError("request_not_found")
    req = rows[0]
    if req.get("status") != "pending":
        raise ValueError("request_not_pending")

    supa.table("coaching_payout_requests").update(
        {"status": "approved" if approve else "denied", "decided_at": _now_iso()}
    ).eq("id", request_id).execute()

    result: Dict[str, Any] = {"request_id": request_id, "approved": approve}
    if approve:
        result.update(admin_release_coach_now(str(req["coach_id"])))
    return result


# ─── Split change workflow (mutual approval) ─────────────────────────────


def _coach_brief(supa: Any, coach_id: str) -> Dict[str, Any]:
    rows = (
        supa.table("coaching_coaches")
        .select("id, name, brand_name, handle")
        .eq("id", coach_id)
        .limit(1)
        .execute()
        .data
        or []
    )
    row = rows[0] if rows else {}
    return {
        "id": coach_id,
        "name": row.get("brand_name") or row.get("name") or row.get("handle") or "Coach",
        "handle": row.get("handle"),
    }


def _pending_proposal(supa: Any, partnership_id: str) -> Optional[Dict[str, Any]]:
    rows = (
        supa.table("coaching_split_proposals")
        .select("*")
        .eq("partnership_id", partnership_id)
        .eq("status", "pending")
        .order("created_at", desc=True)
        .limit(1)
        .execute()
        .data
        or []
    )
    if not rows:
        return None
    proposal = rows[0]
    expires = _parse_ts(proposal.get("expires_at"))
    if expires and expires < _now():
        supa.table("coaching_split_proposals").update(
            {"status": "expired", "decided_at": _now_iso()}
        ).eq("id", proposal["id"]).execute()
        return None
    return proposal


def partnership_view(coach_id: str) -> Dict[str, Any]:
    """Partnership + pending proposal, shaped for the coach dashboard."""
    partnership = active_partnership_for_coach(coach_id)
    if not partnership:
        return {"partnership": None, "proposal": None}
    supa = get_coaching_supabase()
    is_a = str(partnership["coach_a"]) == str(coach_id)
    partner_id = str(partnership["coach_b"] if is_a else partnership["coach_a"])
    my_share = int(
        partnership["coach_a_share_bps"] if is_a else partnership["coach_b_share_bps"]
    )
    proposal = _pending_proposal(supa, str(partnership["id"]))
    proposal_out = None
    if proposal:
        proposed_my_share = int(
            proposal["coach_a_share_bps"] if is_a else proposal["coach_b_share_bps"]
        )
        proposal_out = {
            "id": str(proposal["id"]),
            "my_share_bps": proposed_my_share,
            "partner_share_bps": 10000 - proposed_my_share,
            "proposed_by_me": str(proposal["proposed_by"]) == str(coach_id),
            "expires_at": proposal.get("expires_at"),
        }
    return {
        "partnership": {
            "id": str(partnership["id"]),
            "partner": _coach_brief(supa, partner_id),
            "my_share_bps": my_share,
            "partner_share_bps": 10000 - my_share,
        },
        "proposal": proposal_out,
    }


def propose_split(coach_id: str, my_share_bps: int) -> Dict[str, Any]:
    """Open a split change: the partner must accept before it takes effect."""
    my_share_bps = int(my_share_bps)
    if my_share_bps <= 0 or my_share_bps >= 10000:
        raise ValueError("invalid_split")
    partnership = active_partnership_for_coach(coach_id)
    if not partnership:
        raise ValueError("no_partnership")
    is_a = str(partnership["coach_a"]) == str(coach_id)
    coach_a_share = my_share_bps if is_a else 10000 - my_share_bps
    current_my_share = int(
        partnership["coach_a_share_bps"] if is_a else partnership["coach_b_share_bps"]
    )
    if my_share_bps == current_my_share:
        raise ValueError("split_unchanged")

    supa = get_coaching_supabase()
    # One live proposal per partnership: replace any earlier pending one.
    supa.table("coaching_split_proposals").update(
        {"status": "cancelled", "decided_at": _now_iso()}
    ).eq("partnership_id", partnership["id"]).eq("status", "pending").execute()
    inserted = (
        supa.table("coaching_split_proposals")
        .insert(
            {
                "partnership_id": str(partnership["id"]),
                "proposed_by": str(coach_id),
                "coach_a_share_bps": coach_a_share,
                "coach_b_share_bps": 10000 - coach_a_share,
            }
        )
        .execute()
        .data
        or []
    )
    if not inserted:
        raise ValueError("proposal_insert_failed")
    return partnership_view(coach_id)


def respond_to_split_proposal(
    coach_id: str, proposal_id: str, *, accept: bool
) -> Dict[str, Any]:
    """Partner decision. Accept updates the partnership for FUTURE payments only
    (allocations already written keep their frozen split)."""
    supa = get_coaching_supabase()
    rows = (
        supa.table("coaching_split_proposals")
        .select("*")
        .eq("id", proposal_id)
        .limit(1)
        .execute()
        .data
        or []
    )
    if not rows:
        raise ValueError("proposal_not_found")
    proposal = rows[0]
    if proposal.get("status") != "pending":
        raise ValueError("proposal_not_pending")
    if str(proposal.get("proposed_by")) == str(coach_id):
        raise ValueError("cannot_decide_own_proposal")

    partnership_rows = (
        supa.table("coaching_partnerships")
        .select("*")
        .eq("id", proposal["partnership_id"])
        .limit(1)
        .execute()
        .data
        or []
    )
    partnership = partnership_rows[0] if partnership_rows else None
    if not partnership or str(coach_id) not in (
        str(partnership["coach_a"]),
        str(partnership["coach_b"]),
    ):
        raise ValueError("not_your_partnership")

    expires = _parse_ts(proposal.get("expires_at"))
    if expires and expires < _now():
        supa.table("coaching_split_proposals").update(
            {"status": "expired", "decided_at": _now_iso()}
        ).eq("id", proposal_id).execute()
        raise ValueError("proposal_expired")

    supa.table("coaching_split_proposals").update(
        {
            "status": "accepted" if accept else "rejected",
            "decided_by": str(coach_id),
            "decided_at": _now_iso(),
        }
    ).eq("id", proposal_id).execute()
    if accept:
        supa.table("coaching_partnerships").update(
            {
                "coach_a_share_bps": int(proposal["coach_a_share_bps"]),
                "coach_b_share_bps": int(proposal["coach_b_share_bps"]),
                "updated_at": _now_iso(),
            }
        ).eq("id", partnership["id"]).execute()
    return partnership_view(coach_id)


# ─── Admin partnership management ────────────────────────────────────────


def admin_list_partnerships() -> List[Dict[str, Any]]:
    supa = get_coaching_supabase()
    try:
        rows = (
            supa.table("coaching_partnerships")
            .select("*")
            .order("created_at", desc=True)
            .execute()
            .data
            or []
        )
    except Exception:  # noqa: BLE001
        return []
    for r in rows:
        r["coach_a_info"] = _coach_brief(supa, str(r["coach_a"]))
        r["coach_b_info"] = _coach_brief(supa, str(r["coach_b"]))
    return rows


def admin_upsert_partnership(
    coach_a: str,
    coach_b: str,
    *,
    coach_a_share_bps: int = 5000,
    active: bool = True,
) -> Dict[str, Any]:
    """Admin override: create or update a duo (no mutual approval needed)."""
    coach_a_share_bps = int(coach_a_share_bps)
    if coach_a_share_bps <= 0 or coach_a_share_bps >= 10000:
        raise ValueError("invalid_split")
    if str(coach_a) == str(coach_b):
        raise ValueError("same_coach")
    supa = get_coaching_supabase()
    existing = (
        supa.table("coaching_partnerships")
        .select("id, coach_a, coach_b")
        .or_(
            f"and(coach_a.eq.{coach_a},coach_b.eq.{coach_b}),"
            f"and(coach_a.eq.{coach_b},coach_b.eq.{coach_a})"
        )
        .limit(1)
        .execute()
        .data
        or []
    )
    if existing:
        row = existing[0]
        flipped = str(row["coach_a"]) == str(coach_b)
        share_a = 10000 - coach_a_share_bps if flipped else coach_a_share_bps
        supa.table("coaching_partnerships").update(
            {
                "coach_a_share_bps": share_a,
                "coach_b_share_bps": 10000 - share_a,
                "active": bool(active),
                "updated_at": _now_iso(),
            }
        ).eq("id", row["id"]).execute()
        return {"id": str(row["id"]), "updated": True}
    inserted = (
        supa.table("coaching_partnerships")
        .insert(
            {
                "coach_a": str(coach_a),
                "coach_b": str(coach_b),
                "coach_a_share_bps": coach_a_share_bps,
                "coach_b_share_bps": 10000 - coach_a_share_bps,
                "active": bool(active),
            }
        )
        .execute()
        .data
        or []
    )
    return {"id": str(inserted[0]["id"]) if inserted else None, "updated": False}
