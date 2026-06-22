"""Stripe webhook handlers for coaching billing.

Charges run on FitFo's platform account, so these events arrive on the platform
webhook endpoint. We grant/revoke coaching_entitlements (the app's source of
truth for access) and dedupe by event id via coaching_stripe_events.
"""

from __future__ import annotations

import logging
import secrets
from datetime import datetime, timezone
from typing import Any, Dict, Mapping, Optional

from app.services.coaching_db import get_coaching_supabase

_LOG = logging.getLogger(__name__)

# Unambiguous alphabet (no 0/O/1/I) for human-typed claim codes.
_CLAIM_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _generate_claim_code(length: int = 8) -> str:
    return "".join(secrets.choice(_CLAIM_ALPHABET) for _ in range(length))


def _unique_claim_code() -> str:
    supa = get_coaching_supabase()
    for _ in range(6):
        code = _generate_claim_code()
        hit = (
            supa.table("coaching_entitlements")
            .select("id")
            .eq("claim_code", code)
            .limit(1)
            .execute()
            .data
        )
        if not hit:
            return code
    # Extremely unlikely; widen the space rather than fail the webhook.
    return _generate_claim_code(10)


def _event_seen(event_id: str) -> bool:
    existing = (
        get_coaching_supabase()
        .table("coaching_stripe_events")
        .select("id")
        .eq("id", event_id)
        .limit(1)
        .execute()
        .data
    )
    return bool(existing)


def _mark_event(event_id: str, event_type: str) -> None:
    get_coaching_supabase().table("coaching_stripe_events").insert(
        {"id": event_id, "type": event_type, "received_at": _now_iso()}
    ).execute()


def _grant_from_session(session: Mapping[str, Any]) -> None:
    metadata = session.get("metadata") or {}
    coach_id = metadata.get("coach_id")
    offer_id = metadata.get("offer_id")
    if not coach_id:
        _LOG.warning("checkout.session.completed missing coach_id: %s", session.get("id"))
        return

    # Email is captured for receipts/support only — it is NOT the link key.
    # The buyer attaches their FitFo profile later via the claim code.
    email = (session.get("customer_details") or {}).get("email") or session.get(
        "customer_email"
    )

    supa = get_coaching_supabase()
    now = _now_iso()
    session_id = session.get("id")

    existing = (
        supa.table("coaching_entitlements")
        .select("id, claim_code")
        .eq("stripe_checkout_session_id", session_id)
        .limit(1)
        .execute()
        .data
    )

    payload: Dict[str, Any] = {
        "coach_id": coach_id,
        "offer_id": offer_id,
        "email": str(email).strip().lower() if email else "",
        # Purchase is paid/active; app access turns on once the buyer redeems
        # the claim code (which sets profile_id and creates the roster row).
        "access_active": True,
        "status": "active",
        "stripe_customer_id": session.get("customer"),
        "stripe_subscription_id": session.get("subscription"),
        "stripe_checkout_session_id": session_id,
        "granted_at": now,
        "revoked_at": None,
        "updated_at": now,
    }

    if existing:
        # Preserve an already-minted code so a webhook retry keeps the same code.
        if not existing[0].get("claim_code"):
            payload["claim_code"] = _unique_claim_code()
        supa.table("coaching_entitlements").update(payload).eq("id", existing[0]["id"]).execute()
    else:
        payload["claim_code"] = _unique_claim_code()
        payload["created_at"] = now
        supa.table("coaching_entitlements").insert(payload).execute()


def _update_by_subscription(
    subscription: Mapping[str, Any], *, status: str, access_active: bool
) -> None:
    sub_id = subscription.get("id")
    if not sub_id:
        return
    now = _now_iso()
    patch: Dict[str, Any] = {
        "status": status,
        "access_active": access_active,
        "cancel_at_period_end": bool(subscription.get("cancel_at_period_end")),
        "updated_at": now,
    }
    period_end = subscription.get("current_period_end")
    if period_end:
        patch["current_period_end"] = datetime.fromtimestamp(
            int(period_end), tz=timezone.utc
        ).isoformat()
    if not access_active:
        patch["revoked_at"] = now
    get_coaching_supabase().table("coaching_entitlements").update(patch).eq(
        "stripe_subscription_id", sub_id
    ).execute()


def handle_stripe_event(event: Mapping[str, Any]) -> None:
    event_id = str(event.get("id") or "")
    event_type = str(event.get("type") or "")
    if not event_id or not event_type:
        return
    if _event_seen(event_id):
        return

    obj = (event.get("data") or {}).get("object") or {}

    if event_type == "checkout.session.completed":
        if obj.get("payment_status") in ("paid", "no_payment_required"):
            _grant_from_session(obj)
    elif event_type in ("customer.subscription.updated", "customer.subscription.deleted"):
        stripe_status = str(obj.get("status") or "")
        active = stripe_status in ("active", "trialing")
        mapped = (
            "active" if active else "cancelled" if stripe_status == "canceled" else stripe_status
        )
        _update_by_subscription(obj, status=mapped, access_active=active)
    elif event_type == "invoice.payment_failed":
        sub_id = obj.get("subscription")
        if sub_id:
            get_coaching_supabase().table("coaching_entitlements").update(
                {"status": "past_due", "access_active": False, "updated_at": _now_iso()}
            ).eq("stripe_subscription_id", sub_id).execute()

    _mark_event(event_id, event_type)
