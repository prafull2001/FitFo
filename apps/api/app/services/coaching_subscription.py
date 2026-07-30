"""Client-initiated coaching subscription management (cancel / reactivate / retention).

Security model: every operation resolves the target subscription strictly from
the caller's OWN ``profile_id``. A client can only ever cancel, reactivate, or
accept a retention discount on a subscription attached to their own FitFo
account — there is no path to act on another account's entitlement.

Source of truth: the Stripe webhook
(``customer.subscription.updated`` / ``.deleted``) remains authoritative for
``access_active`` / ``status`` / ``current_period_end``. Here we call Stripe,
optimistically mirror the requested state, and stamp audit columns
(``canceled_by`` / ``cancel_requested_at`` / ``cancellation_reason``) so the
flow is trackable even before the webhook lands.
"""

from __future__ import annotations

import logging
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from app.services import stripe_billing
from app.services.coaching_db import get_coaching_supabase

_LOG = logging.getLogger(__name__)

_SUB_COLS = (
    "id, coach_id, offer_id, profile_id, email, status, access_active, "
    "stripe_subscription_id, current_period_end, cancel_at_period_end, "
    "cancel_requested_at, cancellation_reason, canceled_by"
)


class AmbiguousSubscriptionError(Exception):
    """Caller has multiple subscriptions and didn't say which one."""


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _own_subscriptions(profile_id: str) -> List[Dict[str, Any]]:
    """Active entitlements for this profile that are backed by a Stripe sub."""
    rows = (
        get_coaching_supabase()
        .table("coaching_entitlements")
        .select(_SUB_COLS)
        .eq("profile_id", profile_id)
        .eq("access_active", True)
        .execute()
        .data
        or []
    )
    return [r for r in rows if r.get("stripe_subscription_id")]


def _resolve_target(
    profile_id: str,
    *,
    entitlement_id: Optional[str],
    coach_id: Optional[str],
) -> Dict[str, Any]:
    """Pick the caller's subscription to act on.

    Raises LookupError when there's no matching cancellable subscription, and
    AmbiguousSubscriptionError when the caller has several and gave no selector.
    """
    rows = _own_subscriptions(profile_id)
    if not rows:
        raise LookupError("no_subscription")
    if entitlement_id:
        for r in rows:
            if r["id"] == entitlement_id:
                return r
        raise LookupError("no_subscription")
    if coach_id:
        for r in rows:
            if r.get("coach_id") == coach_id:
                return r
        raise LookupError("no_subscription")
    if len(rows) == 1:
        return rows[0]
    raise AmbiguousSubscriptionError("multiple_subscriptions")


def _coach_label(coach_id: Optional[str]) -> Optional[str]:
    if not coach_id:
        return None
    try:
        rows = (
            get_coaching_supabase()
            .table("coaching_coaches")
            .select("name, brand_name")
            .eq("id", coach_id)
            .limit(1)
            .execute()
            .data
        )
        if rows:
            return rows[0].get("brand_name") or rows[0].get("name")
    except Exception:  # noqa: BLE001
        pass
    return None


def _offer_label(offer_id: Optional[str]) -> Optional[str]:
    if not offer_id:
        return None
    try:
        rows = (
            get_coaching_supabase()
            .table("coaching_offers")
            .select("name")
            .eq("id", offer_id)
            .limit(1)
            .execute()
            .data
        )
        if rows:
            return rows[0].get("name")
    except Exception:  # noqa: BLE001
        pass
    return None


def _public_state(ent: Dict[str, Any], *, with_labels: bool = False) -> Dict[str, Any]:
    state: Dict[str, Any] = {
        "entitlementId": ent["id"],
        "coachId": ent.get("coach_id"),
        "status": ent.get("status"),
        "accessActive": bool(ent.get("access_active")),
        "cancelAtPeriodEnd": bool(ent.get("cancel_at_period_end")),
        "currentPeriodEnd": ent.get("current_period_end"),
        "cancelRequestedAt": ent.get("cancel_requested_at"),
    }
    if with_labels:
        state["coachName"] = _coach_label(ent.get("coach_id"))
        state["offerName"] = _offer_label(ent.get("offer_id"))
    return state


def list_subscriptions(profile_id: str) -> Dict[str, Any]:
    """All of the caller's cancellable coaching subscriptions, enriched."""
    rows = _own_subscriptions(profile_id)
    return {"subscriptions": [_public_state(r, with_labels=True) for r in rows]}


def _persist_cancel_survey(
    profile_id: str,
    *,
    email: Optional[str],
    reason: Optional[str],
    survey: Optional[Dict[str, Any]],
) -> None:
    """Best-effort write of the required exit survey into cancellation_feedback."""
    if not survey:
        return
    try:
        from app.services import coaching_cancel_survey
        from app.services.cancellation_feedback import normalize_reason_code
        from app.services.supabase_db import get_supabase

        answers = coaching_cancel_survey.feedback_answers_payload(survey)
        primary = (survey.get("primary_reasons") or [None])[0]
        cancel_reason = reason or coaching_cancel_survey.compose_cancellation_reason(survey)
        reason_code = coaching_cancel_survey.reason_code_from_survey(survey)
        if reason_code == "not_given":
            reason_code = normalize_reason_code(primary or cancel_reason)
        email_norm = (email or "").strip().lower() or None
        payload = {
            "name": email_norm or "FitFo coaching client",
            "email": email_norm,
            "wants_cancellation": True,
            "cancel_reason": (cancel_reason or "")[:200] or None,
            "reason_code": reason_code,
            "answers": answers,
            "user_id": profile_id,
            "product": "coaching",
            "source": "mobile_coaching_cancel_survey",
            "platform": "mobile",
        }
        get_supabase().table("cancellation_feedback").insert(payload).execute()
    except Exception:  # noqa: BLE001 - cancel already succeeded in Stripe
        _LOG.warning(
            "coaching cancel survey persist failed profile=%s",
            profile_id,
            exc_info=True,
        )


def cancel_subscription(
    profile_id: str,
    *,
    entitlement_id: Optional[str] = None,
    coach_id: Optional[str] = None,
    reason: Optional[str] = None,
    survey: Optional[Dict[str, Any]] = None,
    immediate: bool = False,
) -> Dict[str, Any]:
    """Cancel the caller's coaching subscription.

    Defaults to cancel-at-period-end (keeps access until the paid period ends).
    Raises LookupError / AmbiguousSubscriptionError for resolution problems and
    propagates Stripe errors to the router.

    Callers must pass a validated exit ``survey`` (see coaching_cancel_survey).
    """
    ent = _resolve_target(profile_id, entitlement_id=entitlement_id, coach_id=coach_id)
    sub_id = ent["stripe_subscription_id"]

    # Stripe first — if this fails we must NOT mark the row cancelled.
    stripe_billing.cancel_subscription(sub_id, at_period_end=not immediate)

    now = _now_iso()
    patch: Dict[str, Any] = {
        "cancel_at_period_end": True,
        "cancel_requested_at": now,
        "cancellation_reason": (reason or None),
        "canceled_by": "client",
        "updated_at": now,
    }
    if immediate:
        # Webhook will confirm, but reflect the revoke right away.
        patch["access_active"] = False
        patch["status"] = "cancelled"

    get_coaching_supabase().table("coaching_entitlements").update(patch).eq(
        "id", ent["id"]
    ).execute()
    if immediate:
        try:
            from app.services import coaching_client

            client_id = ent.get("client_id")
            if client_id:
                coaching_client.release_client_roster_slot(str(client_id))
        except Exception:
            _LOG.warning(
                "failed to release roster slot after immediate cancel (entitlement=%s)",
                ent["id"],
                exc_info=True,
            )
    _LOG.info(
        "coaching subscription cancel requested (entitlement=%s, sub=%s, immediate=%s)",
        ent["id"],
        sub_id,
        immediate,
    )

    # Notify support so the team sees the reason without manual Stripe work.
    try:
        from app.services.email_send import send_email

        coach_name = _coach_label(ent.get("coach_id")) or "Unknown coach"
        offer_name = _offer_label(ent.get("offer_id")) or "Unknown plan"
        profile_email = (ent.get("email") or "").strip() or "unknown"
        reason_text = (reason or "").strip() or "(no reason given)"
        retention = ""
        differently = ""
        if survey:
            retention = (survey.get("retention_needs") or "").strip()
            differently = (survey.get("what_we_could_do_differently") or "").strip()
        send_email(
            to="support@fitfo.app",
            subject=f"Coaching cancel: {coach_name} - {profile_email}",
            html=(
                f"<p>A client cancelled their coaching subscription "
                f"(cancel at period end).</p>"
                f"<ul>"
                f"<li><strong>Client email:</strong> {profile_email}</li>"
                f"<li><strong>Profile id:</strong> {profile_id}</li>"
                f"<li><strong>Coach:</strong> {coach_name}</li>"
                f"<li><strong>Plan:</strong> {offer_name}</li>"
                f"<li><strong>Entitlement:</strong> {ent['id']}</li>"
                f"<li><strong>Stripe sub:</strong> {sub_id}</li>"
                f"<li><strong>Period end:</strong> "
                f"{ent.get('current_period_end') or 'n/a'}</li>"
                f"<li><strong>Reason:</strong> {reason_text}</li>"
                f"<li><strong>What would retain them:</strong> "
                f"{retention or '(n/a)'}</li>"
                f"<li><strong>What we could do differently:</strong> "
                f"{differently or '(n/a)'}</li>"
                f"</ul>"
                f"<p>Stripe already has cancel_at_period_end set - no manual "
                f"action required unless you want to follow up. Full survey is "
                f"in cancellation_feedback.</p>"
            ),
            reply_to=profile_email if profile_email != "unknown" else None,
        )
    except Exception:  # noqa: BLE001 - cancel already succeeded in Stripe
        _LOG.warning(
            "coaching cancel support email failed entitlement=%s",
            ent["id"],
            exc_info=True,
        )

    _persist_cancel_survey(
        profile_id,
        email=ent.get("email"),
        reason=reason,
        survey=survey,
    )

    merged = {**ent, **patch}
    return _public_state(merged, with_labels=True)


def reactivate_subscription(
    profile_id: str,
    *,
    entitlement_id: Optional[str] = None,
    coach_id: Optional[str] = None,
) -> Dict[str, Any]:
    """Undo a pending cancel-at-period-end so the subscription keeps renewing."""
    ent = _resolve_target(profile_id, entitlement_id=entitlement_id, coach_id=coach_id)
    sub_id = ent["stripe_subscription_id"]

    stripe_billing.reactivate_subscription(sub_id)

    now = _now_iso()
    patch: Dict[str, Any] = {
        "cancel_at_period_end": False,
        "cancel_requested_at": None,
        "cancellation_reason": None,
        "canceled_by": None,
        "updated_at": now,
    }
    get_coaching_supabase().table("coaching_entitlements").update(patch).eq(
        "id", ent["id"]
    ).execute()
    _LOG.info("coaching subscription reactivated (entitlement=%s, sub=%s)", ent["id"], sub_id)

    merged = {**ent, **patch}
    return _public_state(merged, with_labels=True)


def apply_retention_discount(
    profile_id: str,
    *,
    entitlement_id: Optional[str] = None,
    coach_id: Optional[str] = None,
) -> Dict[str, Any]:
    """Accept cancel-retention: 50% off the next month, stay subscribed.

    Applies a one-invoice Stripe coupon and clears any pending cancel-at-period-end.
    """
    ent = _resolve_target(profile_id, entitlement_id=entitlement_id, coach_id=coach_id)
    sub_id = ent["stripe_subscription_id"]

    stripe_billing.apply_subscription_retention_discount(sub_id)

    now = _now_iso()
    patch: Dict[str, Any] = {
        "cancel_at_period_end": False,
        "cancel_requested_at": None,
        "cancellation_reason": None,
        "canceled_by": None,
        "updated_at": now,
    }
    get_coaching_supabase().table("coaching_entitlements").update(patch).eq(
        "id", ent["id"]
    ).execute()
    _LOG.info(
        "coaching retention discount applied (entitlement=%s, sub=%s)",
        ent["id"],
        sub_id,
    )

    merged = {**ent, **patch}
    state = _public_state(merged, with_labels=True)
    state["retention_discount_percent"] = 50
    state["retention_discount_duration"] = "once"
    return state
