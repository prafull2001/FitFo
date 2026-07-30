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

from app.services import coaching_emails, stripe_billing
from app.services.coaching_db import get_coaching_supabase

_LOG = logging.getLogger(__name__)

# Unambiguous alphabet (no 0/O/1/I) for human-typed claim codes.
_CLAIM_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _entitlement_email_already_sent(supa: Any, entitlement_id: str) -> bool:
    """True when the access-code receipt was sent. False if unknown or column missing."""
    try:
        rows = (
            supa.table("coaching_entitlements")
            .select("email_confirmation_sent_at")
            .eq("id", entitlement_id)
            .limit(1)
            .execute()
            .data
        )
        return bool(rows and rows[0].get("email_confirmation_sent_at"))
    except Exception:  # noqa: BLE001 - column may not exist pre-migration
        return False


def _stamp_email_confirmation_sent(supa: Any, entitlement_id: str) -> None:
    try:
        supa.table("coaching_entitlements").update(
            {"email_confirmation_sent_at": _now_iso()}
        ).eq("id", entitlement_id).execute()
    except Exception as exc:  # noqa: BLE001 - mail already sent; stamp is best-effort
        _LOG.warning(
            "stamp email_confirmation_sent_at failed (%s): %s", entitlement_id, exc
        )


def ensure_purchase_access_email(
    session: Mapping[str, Any],
    entitlement: Optional[Mapping[str, Any]] = None,
) -> bool:
    """Send the access-code receipt when checkout is complete and not yet emailed.

    Called from the webhook grant path and from the success-page poll so buyers
    always get their code even if the first send failed or the webhook was slow.
    Returns True only when Resend accepted the message.
    """
    meta = session.get("metadata") or {}
    if str(meta.get("reserve")) == "true" or str(meta.get("2on1_presale")) == "true":
        return False

    supa = get_coaching_supabase()
    session_id = session.get("id")

    ent = entitlement
    if ent is None and session_id:
        rows = (
            supa.table("coaching_entitlements")
            .select("id, claim_code, email, coach_id, offer_id, status")
            .eq("stripe_checkout_session_id", session_id)
            .limit(1)
            .execute()
            .data
            or []
        )
        ent = rows[0] if rows else None

    if not ent or not ent.get("claim_code") or ent.get("status") == "reserved":
        return False

    entitlement_id = str(ent["id"])
    if _entitlement_email_already_sent(supa, entitlement_id):
        return False

    email = (ent.get("email") or "").strip().lower()
    if not email:
        meta = session.get("metadata") or {}
        raw = (
            (session.get("customer_details") or {}).get("email")
            or session.get("customer_email")
            or meta.get("buyer_email")
        )
        email = str(raw).strip().lower() if raw else ""
        if email:
            try:
                supa.table("coaching_entitlements").update({"email": email}).eq(
                    "id", entitlement_id
                ).execute()
            except Exception:  # noqa: BLE001
                pass

    if not email:
        return False

    coach_id = meta.get("coach_id") or ent.get("coach_id")
    offer_id = meta.get("offer_id") or ent.get("offer_id")
    if not coach_id:
        return False

    sent = coaching_emails.send_payment_confirmation(
        buyer_email=email,
        coach_id=str(coach_id),
        offer_id=str(offer_id) if offer_id else None,
        amount_cents=int(session.get("amount_total") or 0),
        currency=str(session.get("currency") or "usd"),
        claim_code=str(ent.get("claim_code") or ""),
        is_subscription=bool(session.get("subscription")),
        session_id=str(session_id) if session_id else None,
    )
    if sent:
        _stamp_email_confirmation_sent(supa, entitlement_id)
    return sent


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


def _coach_fee_bps(coach_id: str) -> int:
    """Platform fee rate (basis points) for a coach; default 30% if unset.

    The 3000 fallback matches the DB column default (sql/172) and
    coaching_payouts.py — a Supabase read failure must not silently charge a
    different rate than the rest of the money path.
    """
    try:
        row = (
            get_coaching_supabase()
            .table("coaching_coaches")
            .select("platform_fee_bps")
            .eq("id", coach_id)
            .limit(1)
            .execute()
            .data
        )
        if row and row[0].get("platform_fee_bps") is not None:
            return int(row[0]["platform_fee_bps"])
    except Exception:
        pass
    return 3000


def _record_transaction(
    *,
    coach_id: str,
    gross_cents: int,
    currency: str,
    kind: str,
    entitlement_id: Optional[str] = None,
    offer_id: Optional[str] = None,
    buyer_email: Optional[str] = None,
    stripe_event_id: Optional[str] = None,
    stripe_checkout_session_id: Optional[str] = None,
    stripe_payment_intent_id: Optional[str] = None,
    stripe_subscription_id: Optional[str] = None,
    stripe_invoice_id: Optional[str] = None,
    payment_provider: Optional[str] = None,
) -> None:
    """Append a payout-ledger row with a frozen snapshot of the fee math.

    Every new payment enters the 8-day escrow: the row is stamped
    escrow_status='held' with a release date, and per-coach allocation rows
    (solo, or the duo partnership split) are written alongside it. The
    transfer worker pays coaches out of those allocations.

    Idempotent: the unique (session_id)/(invoice_id) indexes turn a webhook
    retry into a no-op insert that we swallow.
    """
    if gross_cents <= 0:
        return
    from app.services import coaching_payouts

    fee_bps = _coach_fee_bps(coach_id)
    fee_cents = round(gross_cents * fee_bps / 10000)
    net_cents = gross_cents - fee_cents
    # Stripe's processing fee comes out of FitFo's cut (all funds land in the
    # platform balance). We snapshot it for honest platform-net reporting; a
    # None just means it couldn't be resolved yet and backfills as NULL.
    stripe_fee_cents = stripe_billing.fetch_processing_fee_cents(
        payment_intent_id=stripe_payment_intent_id,
        invoice_id=stripe_invoice_id,
    )
    now = _now_iso()
    body = {
        "coach_id": coach_id,
        "entitlement_id": entitlement_id,
        "offer_id": offer_id,
        "kind": kind,
        "gross_cents": gross_cents,
        "currency": (currency or "usd").lower(),
        "platform_fee_bps": fee_bps,
        "platform_fee_cents": fee_cents,
        "net_cents": net_cents,
        "stripe_fee_cents": stripe_fee_cents,
        "status": "paid",
        "buyer_email": buyer_email,
        "stripe_event_id": stripe_event_id,
        "stripe_checkout_session_id": stripe_checkout_session_id,
        "stripe_payment_intent_id": stripe_payment_intent_id,
        "stripe_subscription_id": stripe_subscription_id,
        "stripe_invoice_id": stripe_invoice_id,
        "created_at": now,
        "escrow_status": "held",
        "escrow_release_at": coaching_payouts.release_at_for(now),
    }
    # NULL reads as 'stripe' (migration 198), so only non-Stripe callers stamp it.
    if payment_provider:
        body["payment_provider"] = payment_provider
    inserted: Optional[Dict[str, Any]] = None
    try:
        rows = (
            get_coaching_supabase()
            .table("coaching_transactions")
            .insert(body)
            .execute()
            .data
            or []
        )
        inserted = rows[0] if rows else None
    except Exception as exc:
        # Escrow columns may not exist mid-rollout: retry the legacy shape.
        if "escrow" in str(exc):
            body.pop("escrow_status", None)
            body.pop("escrow_release_at", None)
            try:
                get_coaching_supabase().table("coaching_transactions").insert(
                    body
                ).execute()
            except Exception as retry_exc:  # noqa: BLE001
                _LOG.info("transaction insert skipped (%s): %s", coach_id, retry_exc)
            return
        # Unique-violation on retry is expected; anything else we log but never
        # let it fail the webhook (access grant already succeeded).
        _LOG.info("transaction insert skipped (%s): %s", coach_id, exc)
        return
    if inserted:
        # Commas revenue never lands in the Stripe platform balance, so it must
        # not create escrow allocations — the transfer worker would pay coaches
        # out of unrelated Stripe funds. Commas coach payouts are handled
        # manually outside the ledger for now.
        if payment_provider == "commas":
            return
        try:
            coaching_payouts.create_allocations_for_transaction(inserted)
        except Exception:  # noqa: BLE001 - money stays 'held'; admin can repair
            _LOG.warning(
                "allocation creation failed txn=%s coach=%s",
                inserted.get("id"),
                coach_id,
                exc_info=True,
            )


def _2on1_ledger_coach_id() -> Optional[str]:
    """The coach the 2:1 (Jacob & Nuno) revenue is ledgered under.

    Recording under Jacob is enough for the payout split: the seeded
    Jacob/Nuno partnership fans every payment out 50/50 at allocation time.
    """
    import os

    handle = (
        os.getenv("COACHING_2ON1_LEDGER_COACH_HANDLE") or "jacoboestreichercoaching"
    ).strip().lower()
    try:
        rows = (
            get_coaching_supabase()
            .table("coaching_coaches")
            .select("id")
            .eq("handle", handle)
            .limit(1)
            .execute()
            .data
            or []
        )
        return str(rows[0]["id"]) if rows else None
    except Exception:  # noqa: BLE001
        return None


def _record_2on1_invoice(invoice: Mapping[str, Any], *, event_id: str, kind: str) -> None:
    """Ledger a 2:1 subscription invoice so it lands in Jacob & Nuno's payouts."""
    coach_id = _2on1_ledger_coach_id()
    if not coach_id:
        _LOG.warning("2:1 invoice not ledgered — no coach for ledger handle")
        return
    _record_transaction(
        coach_id=coach_id,
        gross_cents=int(invoice.get("amount_paid") or 0),
        currency=str(invoice.get("currency") or "usd"),
        kind=kind,
        buyer_email=(invoice.get("customer_email") or None),
        stripe_event_id=event_id,
        stripe_subscription_id=invoice.get("subscription"),
        stripe_invoice_id=invoice.get("id"),
        stripe_payment_intent_id=invoice.get("payment_intent"),
    )


def _is_2on1_subscription(sub_id: str) -> bool:
    """True when this subscription belongs to a 2:1 presale/launch lead."""
    if not sub_id:
        return False
    try:
        rows = (
            get_coaching_supabase()
            .table("coaching_2on1_presale_leads")
            .select("id")
            .eq("launch_subscription_id", str(sub_id))
            .limit(1)
            .execute()
            .data
            or []
        )
        return bool(rows)
    except Exception:  # noqa: BLE001
        return False


def _auto_link_purchase(
    *,
    entitlement_id: str,
    coach_id: Optional[str],
    email: str,
    profile_id: Optional[str],
    username: Optional[str],
) -> None:
    """Attach a freshly-paid entitlement to an existing FitFo account.

    Best-effort: a bad/missing username must never fail the webhook (the buyer
    still has their claim code as a fallback), so all errors are swallowed.
    """
    if not profile_id and not username:
        return
    try:
        from app.services import coaching_client

        resolved_id = (profile_id or "").strip() or None
        if not resolved_id and username:
            from app.services.supabase_db import get_profile_by_username

            prof = get_profile_by_username(username)
            resolved_id = (prof or {}).get("id")
        if not resolved_id:
            _LOG.info("auto-link: no FitFo account for username=%s", username)
            return
        ent_row = (
            get_coaching_supabase()
            .table("coaching_entitlements")
            .select("id, coach_id, offer_id, profile_id, client_id, access_active, email, community_id, status")
            .eq("id", entitlement_id)
            .limit(1)
            .execute()
            .data
            or []
        )
        coaching_client.attach_entitlement_to_profile(
            ent_row[0] if ent_row else {"id": entitlement_id, "coach_id": coach_id, "email": email},
            resolved_id,
        )
        # Webinar follow-up conversion attribution: if this buyer clicked a
        # follow-up "View coaching" CTA for this coach/offer, mark them
        # converted. Derived server-side, so it can't be forged. Best-effort.
        try:
            from app.services import webinar_followup

            ent = ent_row[0] if ent_row else {}
            webinar_followup.attribute_conversion_for_purchase(
                coach_id=coach_id or ent.get("coach_id"),
                offer_id=ent.get("offer_id"),
                profile_id=resolved_id,
                membership_id=entitlement_id,
            )
        except Exception:  # noqa: BLE001 - attribution never fails the webhook
            _LOG.debug("webinar followup attribution skipped", exc_info=True)
    except Exception as exc:  # noqa: BLE001 - never fail the webhook on link errors
        _LOG.warning("auto-link after checkout failed (%s): %s", entitlement_id, exc)


def ensure_presale_reserve_subscription(session: Mapping[str, Any]) -> Optional[str]:
    """Create the launch-day trialing subscription if Checkout did not.

    Setup/payment Checkout saves the card but does not create the subscription.
    Without this row Stripe will never charge on launch — every completed signup
    must end with a ``stripe_subscription_id`` on the entitlement.
    """
    metadata = session.get("metadata") or {}
    if str(metadata.get("reserve")) != "true":
        return stripe_billing.normalize_stripe_subscription_id(session.get("subscription"))

    existing = stripe_billing.normalize_stripe_subscription_id(session.get("subscription"))
    if existing:
        return existing

    session_id = str(session.get("id") or "")
    if session_id:
        rows = (
            get_coaching_supabase()
            .table("coaching_entitlements")
            .select("stripe_subscription_id")
            .eq("stripe_checkout_session_id", session_id)
            .limit(1)
            .execute()
            .data
            or []
        )
        if rows:
            found = stripe_billing.normalize_stripe_subscription_id(
                rows[0].get("stripe_subscription_id")
            )
            if found:
                return found

    customer_id = stripe_billing.normalize_stripe_customer_id(session.get("customer"))
    trial_end_raw = metadata.get("trial_end")
    amount_raw = metadata.get("reserve_amount_cents")
    if not (customer_id and amount_raw):
        _LOG.warning(
            "presale reserve missing billing fields session=%s customer=%s",
            session.get("id"),
            customer_id,
        )
        return None

    # Stripe rejects trial_end in the past (and under ~48h). If launch already
    # passed — or metadata is stale on a webhook retry — charge immediately so
    # the buyer is not left with a card on file and no subscription.
    trial_end: Optional[int] = None
    if trial_end_raw not in (None, ""):
        try:
            trial_end = int(trial_end_raw)
        except (TypeError, ValueError):
            trial_end = None
    if trial_end is not None:
        now_ts = int(datetime.now(timezone.utc).timestamp())
        if trial_end <= now_ts:
            trial_end = None
        else:
            floor_ts = now_ts + 50 * 3600
            trial_end = max(trial_end, floor_ts)

    session_id = str(session.get("id") or "")
    pm_id = stripe_billing.ensure_customer_default_payment_method(
        customer_id,
        checkout_session_id=session_id,
    )
    if not pm_id:
        _LOG.error(
            "presale reserve has customer but no reusable card session=%s "
            "customer=%s deposit=%s — buyer must re-save card before launch charge",
            session_id,
            customer_id,
            metadata.get("deposit_cents"),
        )
        return None

    try:
        return stripe_billing.create_presale_reserve_subscription(
            customer_id=customer_id,
            checkout_session_id=session_id,
            trial_end=trial_end,
            amount_cents=int(amount_raw),
            currency=str(metadata.get("reserve_currency") or "usd"),
            billing_interval=str(metadata.get("reserve_interval") or "month"),
            product_name=str(metadata.get("reserve_product_name") or "Coaching"),
            metadata=metadata,
        )
    except Exception as exc:  # noqa: BLE001
        _LOG.exception(
            "presale reserve subscription create failed session=%s: %s",
            session.get("id"),
            exc,
        )
        return None


def _grant_from_session(session: Mapping[str, Any]) -> None:
    metadata = session.get("metadata") or {}
    coach_id = metadata.get("coach_id")
    offer_id = metadata.get("offer_id")
    if not coach_id:
        _LOG.warning("checkout.session.completed missing coach_id: %s", session.get("id"))
        return

    # Presale reservation: card saved now (optional small deposit), full charge
    # auto-runs on the coach's launch date. The buyer gets NO coaching access yet —
    # the entitlement stays 'reserved' until the launch-day invoice clears (handled
    # in _fulfill_subscription_payment). granted_at is left null as the "not yet
    # charged for access" marker so activation happens exactly once, race-free.
    is_reserve = str(metadata.get("reserve")) == "true"
    try:
        deposit_cents = int(metadata.get("deposit_cents") or 0)
    except (TypeError, ValueError):
        deposit_cents = 0

    subscription_id = None
    if is_reserve:
        subscription_id = ensure_presale_reserve_subscription(session)
        if not subscription_id:
            # One immediate retry — PM attach can race right after Checkout.
            subscription_id = ensure_presale_reserve_subscription(session)
        if not subscription_id:
            _LOG.error(
                "presale reserve has card but no launch subscription session=%s — "
                "buyer will not be charged on launch until this is repaired",
                session.get("id"),
            )
    else:
        subscription_id = stripe_billing.normalize_stripe_subscription_id(
            session.get("subscription")
        )

    # Email is captured for receipts/support only — it is NOT the link key.
    # The buyer attaches their FitFo profile later via the claim code.
    email = (
        (session.get("customer_details") or {}).get("email")
        or session.get("customer_email")
        or metadata.get("buyer_email")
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
        # A reservation is the exception: no access and granted_at stays null
        # until the launch-day charge clears.
        "access_active": not is_reserve,
        "status": "reserved" if is_reserve else "active",
        "stripe_customer_id": stripe_billing.normalize_stripe_customer_id(
            session.get("customer")
        ),
        "stripe_subscription_id": subscription_id,
        "stripe_checkout_session_id": session_id,
        "granted_at": None if is_reserve else now,
        "revoked_at": None,
        "updated_at": now,
    }
    buyer_phone = (metadata.get("phone") or "").strip()
    if len(buyer_phone) >= 7:
        payload["buyer_phone"] = buyer_phone

    # First fulfillment = brand-new row, or an existing one that hadn't minted a
    # code yet. Used to dedupe the confirmation email so the webhook AND the
    # success-page fallback (whichever runs second) don't both email the buyer.
    first_fulfillment = not existing or not existing[0].get("claim_code")

    def _write_entitlement(body: Dict[str, Any]) -> Optional[str]:
        if existing:
            patch = dict(body)
            if not existing[0].get("claim_code"):
                patch["claim_code"] = _unique_claim_code()
            supa.table("coaching_entitlements").update(patch).eq(
                "id", existing[0]["id"]
            ).execute()
            return existing[0]["id"]
        insert_body = dict(body)
        insert_body["claim_code"] = _unique_claim_code()
        insert_body["created_at"] = now
        inserted = supa.table("coaching_entitlements").insert(insert_body).execute().data
        return inserted[0]["id"] if inserted else None

    try:
        entitlement_id = _write_entitlement(payload)
    except Exception as exc:
        if "buyer_phone" not in payload:
            raise
        _LOG.warning(
            "entitlement write with buyer_phone failed session=%s: %s — retrying without",
            session_id,
            exc,
        )
        payload.pop("buyer_phone", None)
        entitlement_id = _write_entitlement(payload)

    # Two-path web checkout: when the buyer told us they already have a FitFo
    # account (entered their @username), link the purchase to their profile
    # right now so coaching appears in their app with no claim code needed. New
    # buyers (no username) fall through to the claim-code path untouched.
    if entitlement_id:
        _auto_link_purchase(
            entitlement_id=entitlement_id,
            coach_id=coach_id,
            email=payload["email"],
            profile_id=metadata.get("fitfo_profile_id"),
            username=metadata.get("fitfo_username"),
        )
        from app.services.coaching_referral import stamp_entitlement_referral
        from app.services import coaching_community_invites

        stamp_entitlement_referral(
            entitlement_id=str(entitlement_id),
            referral_code=metadata.get("referral_code"),
        )
        coaching_community_invites.stamp_entitlement_invite(
            entitlement_id=str(entitlement_id),
            invite_code=metadata.get("community_invite_code")
            or metadata.get("invite_code"),
        )
        promo_id = (metadata.get("promo_code_id") or "").strip()
        if promo_id and first_fulfillment:
            try:
                from app.services import coaching_promo

                coaching_promo.record_promo_redemption(
                    promo_code_id=promo_id,
                    client_email=payload.get("email"),
                    tier_at_redemption=str(metadata.get("offer_type") or "coaching"),
                    metadata={
                        "discount_code": metadata.get("discount_code"),
                        "discount_pct": metadata.get("discount_pct"),
                        "stripe_checkout_session_id": session_id,
                    },
                )
            except Exception as exc:  # noqa: BLE001
                _LOG.warning(
                    "promo redemption failed session=%s promo=%s: %s",
                    session_id,
                    promo_id,
                    exc,
                )

    # A reservation has not unlocked coaching yet — skip the launch receipt.
    # Optional deposit is ledgered below; monthly coaching money lands on launch.
    if is_reserve:
        # Only stamp card_saved_at when we secured a hold sub (requires a
        # reusable payment_method). Deposit-only customers without a PM must
        # not show as On hold on the Growth roster.
        if first_fulfillment and subscription_id:
            try:
                from app.services import coaching_public

                coaching_public.fulfill_solo_presale_card_saved(session)
            except Exception as exc:  # noqa: BLE001
                _LOG.warning(
                    "solo presale card stamp failed session=%s: %s",
                    session_id,
                    exc,
                )
        if deposit_cents > 0 and first_fulfillment:
            _record_transaction(
                coach_id=coach_id,
                gross_cents=int(session.get("amount_total") or deposit_cents),
                currency=str(
                    metadata.get("reserve_currency")
                    or session.get("currency")
                    or "usd"
                ),
                kind="one_time",
                entitlement_id=entitlement_id,
                offer_id=offer_id,
                buyer_email=payload["email"] or None,
                stripe_checkout_session_id=session_id,
                stripe_payment_intent_id=session.get("payment_intent"),
                stripe_subscription_id=subscription_id,
            )
        if payload["email"] and first_fulfillment:
            access_code = None
            if len(buyer_phone) >= 7:
                try:
                    from app.services.coaching_presale_access import (
                        issue_access_code_for_phone,
                    )

                    issued = issue_access_code_for_phone(
                        buyer_phone,
                        coach_id=coach_id,
                    )
                    access_code = (issued or {}).get("access_code") or None
                except Exception:
                    _LOG.warning(
                        "presale reserve: access code lookup failed session=%s",
                        session_id,
                        exc_info=True,
                    )
            coaching_emails.send_reservation_confirmation(
                buyer_email=payload["email"],
                coach_id=coach_id,
                amount_cents=int(
                    metadata.get("reserve_amount_cents")
                    or session.get("amount_total")
                    or 0
                ),
                currency=str(metadata.get("reserve_currency") or session.get("currency") or "usd"),
                launch_at=str(metadata.get("launch_at") or "") or None,
                deposit_cents=deposit_cents if deposit_cents > 0 else None,
                access_code=access_code,
            )
        return

    # Record the payout-ledger transaction. A subscription's first payment also
    # arrives here (the initial invoice fires separately but is skipped below to
    # avoid double counting).
    _record_transaction(
        coach_id=coach_id,
        gross_cents=int(session.get("amount_total") or 0),
        currency=str(session.get("currency") or "usd"),
        kind="subscription_initial" if session.get("subscription") else "one_time",
        entitlement_id=entitlement_id,
        offer_id=offer_id,
        buyer_email=payload["email"] or None,
        stripe_checkout_session_id=session_id,
        stripe_payment_intent_id=session.get("payment_intent"),
        stripe_subscription_id=session.get("subscription"),
    )

    # Charge-now storefront: stamp Growth lead (card + identity) so the buyer
    # shows on the coach roster — reserve path already stamps above.
    if first_fulfillment and len(buyer_phone) >= 7:
        try:
            from app.services import coaching_public

            coaching_public.fulfill_solo_presale_card_saved(session, paid=True)
        except Exception as exc:  # noqa: BLE001
            _LOG.warning(
                "solo charge-now Growth lead stamp failed session=%s: %s",
                session_id,
                exc,
            )

    # Cancel leftover reserve holds for this buyer so Charge unpaid never
    # rebill old launch cards (same phone/email/customer, prior entitlements).
    if first_fulfillment:
        try:
            from app.services import coaching_public

            coaching_public.supersede_solo_presale_holds_for_buyer(
                coach_id,
                email=payload.get("email") or None,
                customer_id=stripe_billing.normalize_stripe_customer_id(
                    session.get("customer")
                ),
                phone=buyer_phone if len(buyer_phone) >= 7 else None,
                keep_entitlement_id=entitlement_id,
            )
        except Exception as exc:  # noqa: BLE001
            _LOG.warning(
                "solo supersede holds failed session=%s: %s",
                session_id,
                exc,
            )

    if entitlement_id:
        ent_row = (
            supa.table("coaching_entitlements")
            .select("id, claim_code, email, coach_id, offer_id, status")
            .eq("id", entitlement_id)
            .limit(1)
            .execute()
            .data
        )
        if ent_row:
            ensure_purchase_access_email(session, ent_row[0])


def fulfill_checkout_session(session: Mapping[str, Any]) -> None:
    """Grant access from a paid Checkout Session, outside the webhook.

    The success page calls this (via the status poll) so a buyer is linked and
    unlocked even if Stripe's webhook is delayed or undelivered. Idempotent and
    safe alongside the webhook: the grant upserts by session id, the transaction
    insert is deduped by a unique index, and the receipt email only sends on the
    first fulfillment.
    """
    status = session.get("status")
    payment_status = session.get("payment_status")
    if status == "complete" or payment_status in ("paid", "no_payment_required"):
        _grant_from_session(session)


def _release_roster_for_lapsed_subscription(subscription_id: str) -> None:
    """Remove the client from the coach roster once subscription access ends."""
    rows = (
        get_coaching_supabase()
        .table("coaching_entitlements")
        .select("client_id, profile_id, coach_id")
        .eq("stripe_subscription_id", subscription_id)
        .limit(1)
        .execute()
        .data
        or []
    )
    if not rows:
        return
    row = rows[0]
    client_id = row.get("client_id")
    profile_id = str(row.get("profile_id") or "").strip()
    coach_id = str(row.get("coach_id") or "").strip()
    try:
        from app.services import coaching_client, coaching_community

        if client_id:
            coaching_client.release_client_roster_slot(str(client_id))
        elif profile_id and coach_id:
            # Roster row already gone — still drop leftover community access.
            coaching_community.release_community_membership_for_client(
                profile_id,
                coach_id=coach_id,
            )
    except Exception:
        _LOG.warning(
            "failed to release roster slot for subscription %s",
            subscription_id,
            exc_info=True,
        )


def _reactivate_subscription_after_payment(invoice: Mapping[str, Any]) -> None:
    """Mark entitlements paid once Stripe collects on a past-due subscription.

    Failed-payments recovery may comp access ahead of the charge; when the client
    pays via the hosted invoice link, flip DB rows back to active so they leave
    the admin failed-payments list on the next refresh (Stripe drops past-due
    subs as soon as the invoice clears).
    """
    sub_id = invoice.get("subscription")
    amount_paid = int(invoice.get("amount_paid") or 0)
    if not sub_id or amount_paid <= 0:
        return

    supa = get_coaching_supabase()
    now = _now_iso()
    try:
        supa.table("coaching_entitlements").update(
            {
                "status": "active",
                "access_active": True,
                "revoked_at": None,
                "updated_at": now,
            }
        ).eq("stripe_subscription_id", sub_id).in_("status", ["past_due", "unpaid"]).execute()
    except Exception:
        _LOG.warning(
            "reactivate after payment failed sub=%s",
            sub_id,
            exc_info=True,
        )

    # Confirm the 2:1 lead row is paid (idempotent with recovery comp).
    try:
        rows = (
            supa.table("coaching_2on1_presale_leads")
            .select("phone, email")
            .eq("launch_subscription_id", sub_id)
            .limit(1)
            .execute()
            .data
            or []
        )
        if not rows:
            return
        from app.services import coaching_2on1_launch as launch

        raw_email = (
            invoice.get("customer_email")
            or rows[0].get("email")
            or ""
        )
        email = str(raw_email).strip().lower() or None
        phone = str(rows[0].get("phone") or "").strip()
        if len(phone) >= 7:
            launch.record_launch_paid(
                phone=phone,
                subscription_id=str(sub_id),
                email=email,
            )
    except Exception:
        _LOG.warning(
            "launch paid stamp after payment failed sub=%s",
            sub_id,
            exc_info=True,
        )


def _update_by_subscription(
    subscription: Mapping[str, Any], *, status: str, access_active: bool
) -> None:
    sub_id = subscription.get("id")
    if not sub_id:
        return
    now = _now_iso()
    # Presale holds stay 'reserved' until the launch invoice sets granted_at.
    # Stripe may report the sub as 'active' early (trial edge cases); never
    # promote those rows here or they disappear from Card down and look Paid.
    effective_status = status
    effective_access = access_active
    if status == "active":
        existing = (
            get_coaching_supabase()
            .table("coaching_entitlements")
            .select("id, granted_at, status")
            .eq("stripe_subscription_id", sub_id)
            .limit(1)
            .execute()
            .data
            or []
        )
        if existing and not existing[0].get("granted_at"):
            effective_status = "reserved"
            effective_access = False

    patch: Dict[str, Any] = {
        "status": effective_status,
        "access_active": effective_access,
        "cancel_at_period_end": bool(subscription.get("cancel_at_period_end")),
        "updated_at": now,
    }
    period_end = subscription.get("current_period_end")
    if period_end:
        patch["current_period_end"] = datetime.fromtimestamp(
            int(period_end), tz=timezone.utc
        ).isoformat()
    # Reserved holds are not revocations — only cancelled / lapsed clear access.
    if effective_access:
        patch["revoked_at"] = None
    elif effective_status == "reserved":
        patch["revoked_at"] = None
    else:
        patch["revoked_at"] = now
    get_coaching_supabase().table("coaching_entitlements").update(patch).eq(
        "stripe_subscription_id", sub_id
    ).execute()
    if not effective_access and effective_status == "cancelled":
        _release_roster_for_lapsed_subscription(str(sub_id))


def _record_renewal(invoice: Mapping[str, Any], *, event_id: str) -> None:
    """Append a transaction for a subscription renewal payment."""
    sub_id = invoice.get("subscription")
    if not sub_id:
        return
    ent = (
        get_coaching_supabase()
        .table("coaching_entitlements")
        .select("id, coach_id, offer_id, email")
        .eq("stripe_subscription_id", sub_id)
        .limit(1)
        .execute()
        .data
    )
    if not ent:
        _LOG.warning("renewal for unknown subscription %s", sub_id)
        return
    row = ent[0]
    _record_transaction(
        coach_id=row["coach_id"],
        gross_cents=int(invoice.get("amount_paid") or 0),
        currency=str(invoice.get("currency") or "usd"),
        kind="subscription_renewal",
        entitlement_id=row["id"],
        offer_id=row.get("offer_id"),
        buyer_email=row.get("email"),
        stripe_event_id=event_id,
        stripe_subscription_id=sub_id,
        stripe_invoice_id=invoice.get("id"),
        stripe_payment_intent_id=invoice.get("payment_intent"),
    )


def _handle_charge_refunded(charge: Mapping[str, Any]) -> None:
    """Cancel pending escrow when a coaching charge is refunded.

    Inside the 8-day window this is the whole refund story: the held
    allocations flip to cancelled and no Transfer ever runs — nothing to claw
    back from coach accounts.
    """
    from app.services import coaching_payouts

    amount_refunded = int(charge.get("amount_refunded") or 0)
    if amount_refunded <= 0:
        return
    invoice = charge.get("invoice")
    invoice_id = invoice.get("id") if isinstance(invoice, Mapping) else invoice
    try:
        coaching_payouts.record_refund(
            payment_intent_id=stripe_billing.normalize_stripe_id(
                charge.get("payment_intent"), prefix="pi"
            ),
            invoice_id=str(invoice_id) if invoice_id else None,
            charge_id=str(charge.get("id") or "") or None,
            amount_refunded_cents=amount_refunded,
            fully_refunded=bool(charge.get("refunded")),
        )
    except Exception:  # noqa: BLE001 - never fail the webhook on ledger sync
        _LOG.warning(
            "refund ledger sync failed charge=%s", charge.get("id"), exc_info=True
        )


def _handle_account_updated(account: Mapping[str, Any]) -> None:
    """Sync a coach's Express onboarding state from Stripe (Connect webhook)."""
    account_id = str(account.get("id") or "")
    if not account_id.startswith("acct_"):
        return
    status = stripe_billing.normalize_account_status(account)
    supa = get_coaching_supabase()
    updated = (
        supa.table("coaching_coaches")
        .update({**status, "stripe_account_id": account_id})
        .eq("stripe_account_id", account_id)
        .execute()
        .data
        or []
    )
    if not updated:
        # First webhook can beat our own column write — fall back to the
        # coach_id we stamped into the account metadata at creation.
        coach_id = str((account.get("metadata") or {}).get("coach_id") or "")
        if coach_id:
            supa.table("coaching_coaches").update(
                {**status, "stripe_account_id": account_id}
            ).eq("id", coach_id).execute()

    # Bank just went live (or a new bank was connected): send the $0.05
    # verification deposit so the payout path is proven before real money.
    if status.get("stripe_payouts_enabled"):
        try:
            from app.services import coaching_payouts

            coaching_payouts.ensure_bank_verification_deposit(account)
        except Exception:  # noqa: BLE001 - never fail the webhook on this
            _LOG.warning(
                "bank verification hook failed acct=%s", account_id, exc_info=True
            )


# Deposits (e.g. Jesse $1) are ledgered on checkout.session.completed. Never treat
# a small invoice as the launch-day coaching charge that unlocks access.
_MIN_LAUNCH_ACTIVATION_CENTS = 500


def _fulfill_subscription_payment(invoice: Mapping[str, Any]) -> bool:
    """Activate a presale reservation on its first real charge.

    Returns True when this invoice was the launch-day charge that flipped a
    'reserved' entitlement to 'active' (access on, receipt sent, money recorded).
    Returns False for everything else — normal-flow invoices and the $0 invoice
    Stripe creates when a trialing subscription starts.

    The ``granted_at is null`` check is the single, race-proof fulfillment guard:
    a reservation has granted_at null until exactly one paid invoice clears it, so
    this runs once regardless of how subscription.updated / invoice events
    interleave.
    """
    sub_id = invoice.get("subscription")
    amount_paid = int(invoice.get("amount_paid") or 0)
    if not sub_id or amount_paid <= 0:
        return False
    if amount_paid < _MIN_LAUNCH_ACTIVATION_CENTS:
        _LOG.info(
            "skipping launch activation for small invoice sub=%s amount=%s",
            sub_id,
            amount_paid,
        )
        return False

    supa = get_coaching_supabase()
    rows = (
        supa.table("coaching_entitlements")
        .select("id, coach_id, offer_id, email, granted_at, claim_code")
        .eq("stripe_subscription_id", sub_id)
        .limit(1)
        .execute()
        .data
    )
    if not rows:
        return False
    ent = rows[0]
    if ent.get("granted_at"):
        return False  # already fulfilled — this is a renewal, not activation.

    now = _now_iso()
    supa.table("coaching_entitlements").update(
        {
            "access_active": True,
            "status": "active",
            "granted_at": now,
            "revoked_at": None,
            "updated_at": now,
        }
    ).eq("id", ent["id"]).execute()

    _record_transaction(
        coach_id=ent["coach_id"],
        gross_cents=amount_paid,
        currency=str(invoice.get("currency") or "usd"),
        kind="subscription_initial",
        entitlement_id=ent["id"],
        offer_id=ent.get("offer_id"),
        buyer_email=ent.get("email") or None,
        stripe_subscription_id=sub_id,
        stripe_invoice_id=invoice.get("id"),
        stripe_payment_intent_id=invoice.get("payment_intent"),
    )

    if ent.get("email") and not _entitlement_email_already_sent(supa, ent["id"]):
        sent = coaching_emails.send_payment_confirmation(
            buyer_email=ent["email"],
            coach_id=ent["coach_id"],
            offer_id=ent.get("offer_id"),
            amount_cents=amount_paid,
            currency=str(invoice.get("currency") or "usd"),
            claim_code=ent.get("claim_code"),
            is_subscription=True,
        )
        if sent:
            _stamp_email_confirmation_sent(supa, ent["id"])
    return True


def handle_stripe_event(event: Mapping[str, Any]) -> None:
    event_id = str(event.get("id") or "")
    event_type = str(event.get("type") or "")
    if not event_id or not event_type:
        return
    if _event_seen(event_id):
        return

    obj = (event.get("data") or {}).get("object") or {}

    if event_type == "checkout.session.completed":
        metadata = obj.get("metadata") or {}
        if str(metadata.get("2on1_launch")) == "true":
            from app.services import coaching_public

            coaching_public.fulfill_2on1_launch_paid(obj)
            # Ledger the 2:1 sale under Jacob — the seeded Jacob/Nuno
            # partnership splits the coach pool 50/50 at allocation time.
            ledger_coach = _2on1_ledger_coach_id()
            if ledger_coach:
                _record_transaction(
                    coach_id=ledger_coach,
                    gross_cents=int(obj.get("amount_total") or 0),
                    currency=str(obj.get("currency") or "usd"),
                    kind="subscription_initial"
                    if obj.get("subscription")
                    else "one_time",
                    buyer_email=(
                        (obj.get("customer_details") or {}).get("email")
                        or obj.get("customer_email")
                        or metadata.get("buyer_email")
                    ),
                    stripe_event_id=event_id,
                    stripe_checkout_session_id=obj.get("id"),
                    stripe_payment_intent_id=obj.get("payment_intent"),
                    stripe_subscription_id=stripe_billing.normalize_stripe_subscription_id(
                        obj.get("subscription")
                    ),
                )
        elif (
            str(metadata.get("repair_card")) == "true"
            and str(metadata.get("2on1_presale")) == "true"
        ):
            from app.services import coaching_public

            # Re-collect card for 2:1 leads whose launch charge declined, then charge.
            coaching_public.fulfill_2on1_presale_card_repair(obj)
        elif str(metadata.get("2on1_presale")) == "true":
            from app.services import coaching_public

            coaching_public.fulfill_2on1_presale_card_saved(obj)
        elif str(metadata.get("repair_card")) == "true":
            from app.services import coaching_public

            # Re-collect card for deposit buyers missing a reusable PM, then charge.
            coaching_public.fulfill_solo_presale_card_repair(obj)
        elif obj.get("payment_status") in ("paid", "no_payment_required"):
            _grant_from_session(obj)
    elif event_type in ("customer.subscription.updated", "customer.subscription.deleted"):
        stripe_status = str(obj.get("status") or "")
        # 'trialing' is a presale reservation: card on file, no money taken, no
        # access. Activation is driven solely by the first paid invoice, so a
        # trialing subscription never grants access here.
        active = stripe_status == "active"
        if stripe_status == "trialing":
            mapped = "reserved"
        elif active:
            mapped = "active"
        elif stripe_status == "canceled":
            mapped = "cancelled"
        else:
            mapped = stripe_status
        _update_by_subscription(obj, status=mapped, access_active=active)
    elif event_type == "invoice.payment_succeeded":
        _reactivate_subscription_after_payment(obj)
        # The launch-day charge activates a reservation (and records its money).
        activated = _fulfill_subscription_payment(obj)
        from app.services import coaching_public

        presale_charged = coaching_public.fulfill_2on1_presale_launch_charge(obj)
        if presale_charged:
            # 2:1 launch-day charge: ledger it under Jacob (duo split fans it
            # out to Jacob & Nuno at allocation time).
            _record_2on1_invoice(obj, event_id=event_id, kind="subscription_initial")
        # Otherwise record recurring renewals only. The first normal invoice
        # ('subscription_create') is already counted via checkout.session.completed.
        if (
            not activated
            and not presale_charged
            and obj.get("billing_reason")
            in (
                "subscription_cycle",
                "subscription_update",
            )
        ):
            sub_id = str(obj.get("subscription") or "")
            has_entitlement = bool(
                sub_id
                and (
                    get_coaching_supabase()
                    .table("coaching_entitlements")
                    .select("id")
                    .eq("stripe_subscription_id", sub_id)
                    .limit(1)
                    .execute()
                    .data
                )
            )
            if has_entitlement:
                _record_renewal(obj, event_id=event_id)
            elif _is_2on1_subscription(sub_id):
                # 2:1 subs have a lead row, not an entitlement — ledger their
                # monthly renewals under the duo too.
                _record_2on1_invoice(
                    obj, event_id=event_id, kind="subscription_renewal"
                )
            else:
                _record_renewal(obj, event_id=event_id)
    elif event_type == "invoice.payment_failed":
        sub_id = obj.get("subscription")
        if sub_id:
            get_coaching_supabase().table("coaching_entitlements").update(
                {"status": "past_due", "access_active": False, "updated_at": _now_iso()}
            ).eq("stripe_subscription_id", sub_id).execute()
    elif event_type == "charge.refunded":
        _handle_charge_refunded(obj)
    elif event_type == "account.updated":
        _handle_account_updated(obj)

    _mark_event(event_id, event_type)
