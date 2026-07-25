"""Commas (Fanbasis) provider: flag defaults, offer mapping, webhook verify."""

from __future__ import annotations

import hashlib
import hmac
import json
from unittest.mock import MagicMock, patch

import pytest

from app.services import commas_billing, payment_provider


# ── Provider flag ──────────────────────────────────────────────────────────
def test_provider_defaults_to_stripe(monkeypatch):
    monkeypatch.delenv("PAYMENT_PROVIDER", raising=False)
    monkeypatch.delenv("COACHING_PAYMENT_PROVIDER", raising=False)
    assert payment_provider.active_provider() == "stripe"
    assert payment_provider.is_stripe() is True
    assert payment_provider.is_commas() is False


def test_provider_unknown_value_falls_back_to_stripe(monkeypatch):
    monkeypatch.setenv("PAYMENT_PROVIDER", "paypal")
    assert payment_provider.active_provider() == "stripe"


def test_provider_switches_to_commas(monkeypatch):
    monkeypatch.setenv("PAYMENT_PROVIDER", "commas")
    assert payment_provider.is_commas() is True


# ── Offer -> Commas body mapping ─────────────────────────────────────────────
def test_subscription_offer_maps_frequency_days():
    body = commas_billing._offer_body(
        {
            "offer_type": "subscription",
            "amount_cents": 10000,
            "billing_interval": "month",
            "billing_interval_count": 3,
            "name": "2:1 Bundle",
        },
        {"phone": "+15551234567"},
    )
    assert body["type"] == "subscription"
    assert body["amount_cents"] == 10000
    assert body["subscription"]["frequency_days"] == 90
    assert body["product"]["title"]
    assert body["metadata"]["phone"] == "+15551234567"


def test_one_time_offer_maps_reusable():
    body = commas_billing._offer_body(
        {"offer_type": "one_time", "amount_cents": 19900, "name": "Session"},
        {},
    )
    assert body["type"] == "onetime_reusable"
    assert "subscription" not in body


def test_offer_rejects_zero_amount():
    with pytest.raises(ValueError):
        commas_billing._offer_body({"offer_type": "subscription", "amount_cents": 0}, {})


def test_create_checkout_session_returns_payment_link(monkeypatch):
    monkeypatch.setenv("COMMAS_API_KEY", "test_key")
    fake_resp = MagicMock()
    fake_resp.status_code = 200
    fake_resp.json.return_value = {
        "data": {
            "id": "NLxj6",
            "checkout_session_id": 345424,
            "payment_link": "https://www.fanbasis.com/agency-checkout/fitfo/NLxj6",
        }
    }
    with patch.object(commas_billing.httpx, "post", return_value=fake_resp) as post:
        out = commas_billing.create_checkout_session(
            offer={
                "offer_type": "subscription",
                "amount_cents": 3000,
                "billing_interval": "month",
                "name": "Community",
            },
            metadata={"2on1_launch": "true", "checkout_ref": "cmref_abc"},
            success_url="https://fitfo.app/coaching/jacob-and-nuno?paid=1",
        )
    assert out["payment_link"].endswith("/NLxj6")
    assert out["checkout_session_id"] == "345424"
    sent = post.call_args.kwargs["json"]
    assert sent["success_url"].startswith("https://fitfo.app")
    assert sent["metadata"]["checkout_ref"] == "cmref_abc"


# ── Webhook signature verification ───────────────────────────────────────────
def test_verify_signature_valid(monkeypatch):
    monkeypatch.setenv("COMMAS_WEBHOOK_SECRET", "whsec")
    body = json.dumps({"event": "payment.succeeded"}).encode()
    sig = hmac.new(b"whsec", body, hashlib.sha256).hexdigest()
    assert commas_billing.verify_signature(body, sig) is True
    assert commas_billing.verify_signature(body, f"sha256={sig}") is True


def test_verify_signature_rejects_bad(monkeypatch):
    monkeypatch.setenv("COMMAS_WEBHOOK_SECRET", "whsec")
    body = b"{}"
    assert commas_billing.verify_signature(body, "deadbeef") is False


def test_verify_signature_rejects_when_secret_missing(monkeypatch):
    monkeypatch.delenv("COMMAS_WEBHOOK_SECRET", raising=False)
    monkeypatch.delenv("COMMAS_WEBHOOK_ALLOW_UNSIGNED", raising=False)
    assert commas_billing.verify_signature(b"{}", "x") is False


def test_construct_event_parses_when_valid(monkeypatch):
    monkeypatch.setenv("COMMAS_WEBHOOK_SECRET", "whsec")
    body = json.dumps({"event": "payment.succeeded", "data": {}}).encode()
    sig = hmac.new(b"whsec", body, hashlib.sha256).hexdigest()
    event = commas_billing.construct_event(body, sig)
    assert event["event"] == "payment.succeeded"


# ── Webhook fulfillment reshaping ────────────────────────────────────────────
def test_handle_commas_event_fulfills_docs_shaped_payload():
    """The documented payment.succeeded shape (apidocs.fan): metadata nested at
    data.api_metadata.data, buyer at data.buyer, subscription at
    data.subscription.id, amount in dollars."""
    from app.services import commas_webhook_handlers as h

    event = {
        "id": "9b2f5c1e-4a7d-4c9e-b1f3-2d8e6a1c0f45",
        "type": "payment.succeeded",
        "created_at": "2026-07-13T21:42:47+00:00",
        "data": {
            "payment_id": "ORD-8F3K-2MQ9-X7LP",
            "amount": 100.0,
            "currency": "USD",
            "status": "succeeded",
            "payment_type": "subscription",
            "buyer": {"id": "user_4Kd9mQ2xZ7Lp", "name": "Alex", "email": "buyer@example.com"},
            "item": {"id": "NLxj6", "title": "2:1 Coaching", "type": "subscription"},
            "subscription": {"id": "qYyEp", "status": "active", "auto_renew_count": 0},
            "api_metadata": {
                "data": {
                    "2on1_launch": "true",
                    "phone": "+15551234567",
                    "tier": "coaching",
                    "checkout_ref": "cmref_docs1",
                }
            },
            "event_type": "payment.succeeded",
        },
    }

    fake_supa = MagicMock()
    with (
        patch.object(h, "_event_seen", return_value=False),
        patch.object(h, "_mark_event") as mark,
        patch.object(h, "_record_transaction") as record_tx,
        patch.object(h, "_2on1_ledger_coach_id", return_value="coach_jacob"),
        patch.object(h, "get_coaching_supabase", return_value=fake_supa),
        patch("app.services.coaching_public.fulfill_2on1_launch_paid") as fulfill,
    ):
        h.handle_commas_event(event)

    assert fulfill.called
    session = fulfill.call_args.args[0]
    assert session["id"] == "cmref_docs1"
    assert session["metadata"]["2on1_launch"] == "true"
    assert session["customer_details"]["email"] == "buyer@example.com"
    assert session["amount_total"] == 10000  # dollars -> cents
    kwargs = record_tx.call_args.kwargs
    assert kwargs["payment_provider"] == "commas"
    assert kwargs["kind"] == "subscription_initial"
    assert kwargs["stripe_subscription_id"] is None
    # Lead is tagged with the real Commas subscription hashid.
    patch_body = fake_supa.table.return_value.update.call_args.args[0]
    assert patch_body["commas_subscription_id"] == "qYyEp"
    assert mark.called


def test_handle_commas_event_renewal_kind():
    from app.services import commas_webhook_handlers as h

    event = {
        "id": "evt_renewal_1",
        "type": "payment.succeeded",
        "data": {
            "payment_id": "ORD-RNW1-0000-0001",
            "amount": 100.0,
            "buyer": {"id": "user_x", "name": "Alex", "email": "buyer@example.com"},
            "subscription": {"id": "qYyEp", "status": "active", "auto_renew_count": 2},
            "api_metadata": {"data": {"2on1_launch": "true", "checkout_ref": "cmref_docs1"}},
        },
    }
    with (
        patch.object(h, "_event_seen", return_value=False),
        patch.object(h, "_mark_event"),
        patch.object(h, "_record_transaction") as record_tx,
        patch.object(h, "_2on1_ledger_coach_id", return_value="coach_jacob"),
        patch.object(h, "get_coaching_supabase", return_value=MagicMock()),
        patch("app.services.coaching_public.fulfill_2on1_launch_paid"),
    ):
        h.handle_commas_event(event)
    assert record_tx.call_args.kwargs["kind"] == "subscription_renewal"
    # Renewals share the initial payment's cmref, and the ledger has a unique
    # index on session id — renewals must not carry it or the insert vanishes.
    assert record_tx.call_args.kwargs["stripe_checkout_session_id"] is None


def test_handle_commas_event_rejects_non_cmref_refs():
    """Commas' numeric session ids must never be used as the correlation ref —
    they'd break the success-page poll and could clobber a stored ref."""
    from app.services import commas_webhook_handlers as h

    event = {
        "id": "evt_bad_ref",
        "type": "payment.succeeded",
        "data": {
            "payment_id": "ORD-XREF-0000-0001",
            "amount": 100.0,
            "checkout_session_id": 345424,
            "buyer": {"id": "user_x", "name": "Alex", "email": "buyer@example.com"},
            "api_metadata": {"data": {"2on1_launch": "true", "phone": "+15551234567"}},
        },
    }
    with (
        patch.object(h, "_event_seen", return_value=False),
        patch.object(h, "_mark_event"),
        patch.object(h, "_record_transaction") as record_tx,
        patch.object(h, "_2on1_ledger_coach_id", return_value="coach_jacob"),
        patch.object(h, "get_coaching_supabase", return_value=MagicMock()),
        patch("app.services.coaching_public.fulfill_2on1_launch_paid") as fulfill,
    ):
        h.handle_commas_event(event)
    assert fulfill.call_args.args[0]["id"] is None  # numeric id not used as ref
    assert record_tx.call_args.kwargs["stripe_checkout_session_id"] is None


def test_manual_ops_events_are_marked_but_not_fulfilled():
    from app.services import commas_webhook_handlers as h

    event = {
        "id": "evt_refund_1",
        "type": "refund.created",
        "data": {"payment_id": "ORD-1", "amount": 100.0},
    }
    with (
        patch.object(h, "_event_seen", return_value=False),
        patch.object(h, "_mark_event") as mark,
        patch("app.services.coaching_public.fulfill_2on1_launch_paid") as fulfill,
    ):
        h.handle_commas_event(event)
    assert not fulfill.called
    assert mark.called


def test_record_transaction_skips_allocations_for_commas():
    """Commas money never lands in Stripe — no escrow allocations, no transfers."""
    from app.services import coaching_webhook_handlers as ch

    fake_supa = MagicMock()
    fake_supa.table.return_value.insert.return_value.execute.return_value.data = [
        {"id": "txn_row_1", "coach_id": "coach_jacob"}
    ]
    with (
        patch.object(ch, "get_coaching_supabase", return_value=fake_supa),
        patch.object(ch, "_coach_fee_bps", return_value=2000),
        patch("app.services.coaching_payouts.create_allocations_for_transaction") as alloc,
    ):
        ch._record_transaction(
            coach_id="coach_jacob",
            gross_cents=10000,
            currency="usd",
            kind="subscription_initial",
            stripe_event_id="commas_evt_1",
            payment_provider="commas",
        )
    assert not alloc.called
    inserted = fake_supa.table.return_value.insert.call_args.args[0]
    assert inserted["payment_provider"] == "commas"


def test_extract_metadata_prefers_api_metadata_data():
    from app.services.commas_webhook_handlers import _extract_metadata

    assert _extract_metadata(
        {"api_metadata": {"data": {"a": "1"}}, "metadata": {"b": "2"}}
    ) == {"a": "1"}
    # Falls back to flat metadata when api_metadata is absent/empty.
    assert _extract_metadata({"api_metadata": {"data": {}}, "metadata": {"b": "2"}}) == {"b": "2"}
    assert _extract_metadata({"metadata": {"b": "2"}}) == {"b": "2"}


def test_handle_commas_event_fulfills_2on1_launch():
    from app.services import commas_webhook_handlers as h

    event = {
        "id": "evt_1",
        "event": "payment.succeeded",
        "data": {
            "checkout_session_id": 345424,
            "amount": 100.0,
            "fan": {"email": "buyer@example.com"},
            "subscriber_id": "sub_commas_9",
            "metadata": {
                "2on1_launch": "true",
                "phone": "+15551234567",
                "tier": "coaching",
                "checkout_ref": "cmref_abc",
                "buyer_email": "buyer@example.com",
            },
        },
    }

    fake_supa = MagicMock()
    with (
        patch.object(h, "_event_seen", return_value=False),
        patch.object(h, "_mark_event") as mark,
        patch.object(h, "_record_transaction") as record_tx,
        patch.object(h, "_2on1_ledger_coach_id", return_value="coach_jacob"),
        patch.object(h, "get_coaching_supabase", return_value=fake_supa),
        patch("app.services.coaching_public.fulfill_2on1_launch_paid") as fulfill,
    ):
        h.handle_commas_event(event)

    assert fulfill.called
    session = fulfill.call_args.args[0]
    assert session["id"] == "cmref_abc"
    assert session["metadata"]["2on1_launch"] == "true"
    assert session["customer_details"]["email"] == "buyer@example.com"
    assert session["amount_total"] == 10000  # dollars -> cents
    assert record_tx.called
    assert record_tx.call_args.kwargs["gross_cents"] == 10000
    assert mark.called


def test_handle_commas_event_ignores_non_2on1():
    from app.services import commas_webhook_handlers as h

    event = {"id": "evt_2", "event": "payment.succeeded", "data": {"metadata": {}}}
    with (
        patch.object(h, "_event_seen", return_value=False),
        patch.object(h, "_mark_event") as mark,
        patch("app.services.coaching_public.fulfill_2on1_launch_paid") as fulfill,
    ):
        h.handle_commas_event(event)
    assert not fulfill.called
    assert mark.called  # still marked seen so it isn't reprocessed
