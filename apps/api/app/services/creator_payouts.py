"""Manual creator payouts — arbitrary amounts with three-stage authorization.

Separate from ``coaching_payouts``, which releases *earned* escrow on a
schedule. This is for money an admin decides to send: a bonus, an advance, a
negotiated deal, a correction ("wire Jesse $3,500").

Because a mistake here moves real money to a real person and cannot be
clawed back, the flow is deliberately slow:

  1. ``create_draft``  — records intent, runs preflight. Nothing moves.
  2. ``verify``        — admin re-types the exact amount and recipient name;
                         mismatches are rejected. Mints a one-time token.
  3. ``authorize``     — admin types that token back. Only now does Stripe
                         see a Transfer.

Each stage re-runs preflight, because Connect state (account disabled, payouts
frozen, balance drained) can change between stages. The row id is the Stripe
idempotency key, so retries and double-clicks can never pay twice.
"""

from __future__ import annotations

import logging
import secrets
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Mapping, Optional

from app.services import stripe_billing
from app.services.supabase_db import get_supabase

_LOG = logging.getLogger(__name__)

STATUSES = ("draft", "verified", "paid", "failed", "cancelled")

# A verification goes stale so an approved-but-forgotten payout can't be fired
# days later by someone who has lost the context that justified it.
VERIFY_TTL_MINUTES = 30

# Anything at or above this prompts an extra warning in the dashboard. Not a
# hard block — big legitimate payments exist — just a speed bump.
LARGE_PAYOUT_CENTS = 100_000  # $1,000

# Hard ceiling. Above this the API refuses outright; raise it deliberately.
MAX_PAYOUT_CENTS = 2_000_000  # $20,000

_COACH_COLS = (
    "id, name, brand_name, handle, email, stripe_account_id, "
    "stripe_account_status, stripe_charges_enabled, stripe_payouts_enabled, "
    "payouts_frozen, active"
)


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _now_iso() -> str:
    return _now().isoformat()


def _parse_ts(value: Any) -> Optional[datetime]:
    raw = str(value or "").strip()
    if not raw:
        return None
    if raw.endswith("Z"):
        raw = f"{raw[:-1]}+00:00"
    try:
        parsed = datetime.fromisoformat(raw)
    except ValueError:
        return None
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)


def display_name(coach: Mapping[str, Any]) -> str:
    return str(coach.get("brand_name") or coach.get("name") or "Unknown").strip()


# ---------------------------------------------------------------------------
# Recipients
# ---------------------------------------------------------------------------

def _coach_row(coach_id: str) -> Dict[str, Any]:
    rows = (
        get_supabase()
        .table("coaching_coaches")
        .select(_COACH_COLS)
        .eq("id", coach_id)
        .limit(1)
        .execute()
        .data
        or []
    )
    if not rows:
        raise ValueError("That recipient does not exist.")
    return rows[0]


def list_recipients() -> List[Dict[str, Any]]:
    """Everyone who could be paid, with their Connect readiness."""
    rows = (
        get_supabase()
        .table("coaching_coaches")
        .select(_COACH_COLS)
        .eq("active", True)
        .execute()
        .data
        or []
    )
    out = []
    for row in rows:
        account_id = str(row.get("stripe_account_id") or "").strip()
        out.append(
            {
                "coach_id": row["id"],
                "name": display_name(row),
                "handle": row.get("handle"),
                "email": row.get("email"),
                "stripe_account_id": account_id or None,
                "connected": bool(account_id),
                "payouts_enabled": bool(row.get("stripe_payouts_enabled")),
                "payouts_frozen": bool(row.get("payouts_frozen")),
                "payable": bool(
                    account_id
                    and row.get("stripe_payouts_enabled")
                    and not row.get("payouts_frozen")
                ),
                "status": row.get("stripe_account_status") or "none",
            }
        )
    return sorted(out, key=lambda r: str(r["name"]).lower())


# ---------------------------------------------------------------------------
# Preflight
# ---------------------------------------------------------------------------

def preflight(coach_id: str, amount_cents: int, *, currency: str = "usd") -> Dict[str, Any]:
    """Everything that must be true before money can move.

    Returns blocking ``errors`` and non-blocking ``warnings``; never sends.
    """
    errors: List[str] = []
    warnings: List[str] = []

    coach = _coach_row(coach_id)
    name = display_name(coach)
    account_id = str(coach.get("stripe_account_id") or "").strip()

    if amount_cents <= 0:
        errors.append("Amount must be greater than zero.")
    if amount_cents > MAX_PAYOUT_CENTS:
        errors.append(
            f"Amount exceeds the ${MAX_PAYOUT_CENTS / 100:,.0f} per-payout ceiling."
        )
    if amount_cents >= LARGE_PAYOUT_CENTS:
        warnings.append(
            f"Large payment (${amount_cents / 100:,.2f}) — double-check the amount."
        )

    if not account_id:
        errors.append(
            f"{name} has not connected a Stripe account yet. They must finish "
            "Express onboarding from their coach dashboard before they can be paid."
        )
    elif not account_id.startswith("acct_"):
        errors.append(f"{name}'s stored Stripe account id looks invalid.")
    if account_id and not coach.get("stripe_payouts_enabled"):
        errors.append(
            f"{name}'s Stripe account exists but payouts are not enabled yet "
            "(identity or bank details still outstanding)."
        )
    if coach.get("payouts_frozen"):
        errors.append(f"Payouts are frozen for {name}. Unfreeze before paying.")

    if not stripe_billing.is_configured():
        errors.append("Stripe is not configured on this server.")

    balance = stripe_billing.available_balance_cents(currency)
    if balance is None:
        warnings.append(
            "Could not read the Stripe balance — the transfer will fail if funds "
            "are short."
        )
    elif balance < amount_cents:
        errors.append(
            f"Platform available balance is ${balance / 100:,.2f}, short of "
            f"${amount_cents / 100:,.2f}. Top up Stripe first (bank top-ups take "
            "a few business days to settle)."
        )

    recent = _recent_similar_payouts(coach_id, amount_cents)
    if recent:
        warnings.append(
            f"A payout of this exact amount to {name} was already created "
            f"{recent} — make sure this isn't a duplicate."
        )

    return {
        "ok": not errors,
        "errors": errors,
        "warnings": warnings,
        "recipient": {
            "coach_id": coach["id"],
            "name": name,
            "stripe_account_id": account_id or None,
            "payouts_enabled": bool(coach.get("stripe_payouts_enabled")),
        },
        "amount_cents": amount_cents,
        "available_balance_cents": balance,
    }


def _recent_similar_payouts(coach_id: str, amount_cents: int) -> Optional[str]:
    """Human description of a same-amount payout in the last 24h, if any."""
    since = (_now() - timedelta(hours=24)).isoformat()
    try:
        rows = (
            get_supabase()
            .table("creator_payouts")
            .select("created_at, status")
            .eq("recipient_coach_id", coach_id)
            .eq("amount_cents", amount_cents)
            .gte("created_at", since)
            .neq("status", "cancelled")
            .limit(1)
            .execute()
            .data
            or []
        )
    except Exception:
        return None
    if not rows:
        return None
    created = _parse_ts(rows[0].get("created_at"))
    when = created.strftime("%b %d at %H:%M UTC") if created else "in the last day"
    return f"{when} (status: {rows[0].get('status')})"


# ---------------------------------------------------------------------------
# Stage 1 — draft
# ---------------------------------------------------------------------------

def create_draft(
    *,
    coach_id: str,
    amount_cents: int,
    memo: str,
    currency: str = "usd",
    created_by: Optional[str] = None,
) -> Dict[str, Any]:
    """Record the intent to pay. Nothing moves; blocking errors still raise."""
    if not (memo or "").strip():
        raise ValueError("A memo is required — say why this payment is being made.")

    check = preflight(coach_id, amount_cents, currency=currency)
    if not check["ok"]:
        raise ValueError("; ".join(check["errors"]))

    coach = _coach_row(coach_id)
    row = (
        get_supabase()
        .table("creator_payouts")
        .insert(
            {
                "recipient_coach_id": coach_id,
                "recipient_name": display_name(coach),
                "recipient_account_id": str(coach.get("stripe_account_id") or "") or None,
                "amount_cents": amount_cents,
                "currency": (currency or "usd").lower(),
                "memo": memo.strip()[:1000],
                "status": "draft",
                "created_by": (created_by or "admin")[:120],
            }
        )
        .execute()
        .data
    )
    payout = (row or [{}])[0]
    _LOG.info(
        "creator payout drafted id=%s coach=%s amount=%s",
        payout.get("id"),
        coach_id,
        amount_cents,
    )
    return {"payout": _public(payout), "preflight": check}


# ---------------------------------------------------------------------------
# Stage 2 — verify
# ---------------------------------------------------------------------------

def verify(
    *, payout_id: str, confirm_amount_cents: int, confirm_name: str
) -> Dict[str, Any]:
    """Second pair of eyes: re-type the amount and the recipient's name."""
    payout = get_payout(payout_id, include_token=True)
    if payout["status"] != "draft":
        raise ValueError(f"Only a draft can be verified (this one is {payout['status']}).")

    if int(confirm_amount_cents) != int(payout["amount_cents"]):
        raise ValueError(
            "The amount you re-typed does not match the draft. Nothing was changed."
        )
    if (confirm_name or "").strip().lower() != str(payout["recipient_name"]).strip().lower():
        raise ValueError(
            "The recipient name you typed does not match the draft. Nothing was changed."
        )

    check = preflight(payout["recipient_coach_id"], int(payout["amount_cents"]))
    if not check["ok"]:
        raise ValueError("; ".join(check["errors"]))

    # Short, unambiguous, and read aloud easily — it gets typed back at stage 3.
    token = f"{secrets.randbelow(900000) + 100000}"
    updated = (
        get_supabase()
        .table("creator_payouts")
        .update(
            {
                "status": "verified",
                "confirm_token": token,
                "verified_at": _now_iso(),
                "updated_at": _now_iso(),
            }
        )
        .eq("id", payout_id)
        .eq("status", "draft")  # lost-update guard
        .execute()
        .data
    )
    if not updated:
        raise ValueError("This payout changed while you were verifying it. Reload.")
    _LOG.info("creator payout verified id=%s", payout_id)
    return {
        "payout": _public(updated[0]),
        "confirm_token": token,
        "expires_in_minutes": VERIFY_TTL_MINUTES,
        "preflight": check,
    }


# ---------------------------------------------------------------------------
# Stage 3 — authorize and send
# ---------------------------------------------------------------------------

def authorize(*, payout_id: str, confirm_token: str) -> Dict[str, Any]:
    """Final stage. This is the only function that moves money."""
    payout = get_payout(payout_id, include_token=True)

    if payout["status"] == "paid":
        # Idempotent from the caller's view: report the existing transfer.
        return {"payout": _public(payout), "already_paid": True}
    if payout["status"] != "verified":
        raise ValueError(
            f"This payout must be verified first (it is {payout['status']})."
        )

    expected = str(payout.get("confirm_token") or "")
    if not expected or (confirm_token or "").strip() != expected:
        raise ValueError("Confirmation code does not match. Nothing was sent.")

    verified_at = _parse_ts(payout.get("verified_at"))
    if not verified_at or _now() - verified_at > timedelta(minutes=VERIFY_TTL_MINUTES):
        raise ValueError(
            f"This verification expired after {VERIFY_TTL_MINUTES} minutes. "
            "Verify again before sending."
        )

    check = preflight(payout["recipient_coach_id"], int(payout["amount_cents"]))
    if not check["ok"]:
        raise ValueError("; ".join(check["errors"]))

    destination = str(payout.get("recipient_account_id") or "").strip()
    # Re-read the account rather than trusting the draft-time snapshot: if the
    # coach reconnected a different account since, we want to know, not to
    # silently pay somewhere else.
    live_account = str(
        _coach_row(payout["recipient_coach_id"]).get("stripe_account_id") or ""
    ).strip()
    if live_account != destination:
        raise ValueError(
            "The recipient's Stripe account changed since this payout was drafted. "
            "Cancel it and start a new one."
        )

    supa = get_supabase()
    try:
        transfer_id = stripe_billing.create_coach_transfer(
            amount_cents=int(payout["amount_cents"]),
            currency=str(payout.get("currency") or "usd"),
            destination_account_id=destination,
            idempotency_key=f"fitfo_manual_payout_{payout_id}",
            transfer_group=f"manual_payout_{payout_id}",
            metadata={
                "payout_id": str(payout_id),
                "coach_id": str(payout["recipient_coach_id"]),
                "memo": str(payout.get("memo") or "")[:400],
                "kind": "manual_creator_payout",
            },
        )
    except Exception as exc:
        supa.table("creator_payouts").update(
            {
                "status": "failed",
                "failure_reason": str(exc)[:500],
                "updated_at": _now_iso(),
            }
        ).eq("id", payout_id).execute()
        _LOG.exception("creator payout failed id=%s", payout_id)
        raise

    updated = (
        supa.table("creator_payouts")
        .update(
            {
                "status": "paid",
                "stripe_transfer_id": transfer_id,
                "authorized_at": _now_iso(),
                "updated_at": _now_iso(),
                "confirm_token": None,  # single use
            }
        )
        .eq("id", payout_id)
        .execute()
        .data
    )
    _LOG.info(
        "creator payout SENT id=%s transfer=%s amount=%s",
        payout_id,
        transfer_id,
        payout["amount_cents"],
    )
    return {"payout": _public((updated or [{}])[0]), "already_paid": False}


def cancel(payout_id: str) -> Dict[str, Any]:
    payout = get_payout(payout_id)
    if payout["status"] == "paid":
        raise ValueError("This payout already went out — it cannot be cancelled.")
    updated = (
        get_supabase()
        .table("creator_payouts")
        .update(
            {"status": "cancelled", "confirm_token": None, "updated_at": _now_iso()}
        )
        .eq("id", payout_id)
        .neq("status", "paid")
        .execute()
        .data
    )
    return {"payout": _public((updated or [{}])[0])}


# ---------------------------------------------------------------------------
# Reads
# ---------------------------------------------------------------------------

def _public(row: Mapping[str, Any]) -> Dict[str, Any]:
    """Row minus the confirm token, which must never reach a list view."""
    out = {k: v for k, v in dict(row).items() if k != "confirm_token"}
    return out


def get_payout(payout_id: str, *, include_token: bool = False) -> Dict[str, Any]:
    rows = (
        get_supabase()
        .table("creator_payouts")
        .select("*")
        .eq("id", payout_id)
        .limit(1)
        .execute()
        .data
        or []
    )
    if not rows:
        raise ValueError("That payout does not exist.")
    return dict(rows[0]) if include_token else _public(rows[0])


def list_payouts(*, limit: int = 50, offset: int = 0) -> Dict[str, Any]:
    """History, newest first. Empty (not an error) before migration 233 runs."""
    try:
        result = (
            get_supabase()
            .table("creator_payouts")
            .select("*", count="exact")
            .order("created_at", desc=True)
            .range(offset, offset + limit - 1)
            .execute()
        )
    except Exception:
        _LOG.info("creator_payouts table unavailable — run sql/233_creator_payouts.sql")
        return {"total": 0, "payouts": [], "tables_ready": False}
    return {
        "total": result.count or 0,
        "payouts": [_public(r) for r in (result.data or [])],
        "tables_ready": True,
    }


def tables_ready() -> bool:
    try:
        get_supabase().table("creator_payouts").select("id").limit(1).execute()
        return True
    except Exception:
        return False
