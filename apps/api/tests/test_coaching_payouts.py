"""Unit tests for the escrow payout engine (splits, release windows, transfers)."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from unittest.mock import patch

from app.services import coaching_payouts


def test_split_amounts_solo_gets_everything() -> None:
    out = coaching_payouts._split_amounts(7000, [("coach-1", 10000)])
    assert out == [("coach-1", 10000, 7000)]


def test_split_amounts_duo_50_50() -> None:
    # $100 sale at 30% fee -> $70 pool -> $35 / $35 (Jacob & Nuno default).
    out = coaching_payouts._split_amounts(7000, [("jacob", 5000), ("nuno", 5000)])
    assert out == [("jacob", 5000, 3500), ("nuno", 5000, 3500)]


def test_split_amounts_odd_cents_remainder_to_first_coach() -> None:
    out = coaching_payouts._split_amounts(7001, [("a", 5000), ("b", 5000)])
    assert sum(amount for _, _, amount in out) == 7001
    assert out[0][2] == 3501  # remainder cent lands on the first coach
    assert out[1][2] == 3500


def test_split_amounts_60_40() -> None:
    out = coaching_payouts._split_amounts(7000, [("a", 6000), ("b", 4000)])
    assert out == [("a", 6000, 4200), ("b", 4000, 2800)]


def test_release_at_is_paid_at_plus_escrow_days(monkeypatch) -> None:
    monkeypatch.delenv("COACHING_ESCROW_DAYS", raising=False)
    paid_at = "2026-07-18T12:00:00+00:00"
    release = datetime.fromisoformat(coaching_payouts.release_at_for(paid_at))
    assert release == datetime(2026, 7, 26, 12, 0, tzinfo=timezone.utc)


def test_escrow_days_default_and_override(monkeypatch) -> None:
    monkeypatch.delenv("COACHING_ESCROW_DAYS", raising=False)
    assert coaching_payouts.escrow_days() == 8
    monkeypatch.setenv("COACHING_ESCROW_DAYS", "5")
    assert coaching_payouts.escrow_days() == 5
    monkeypatch.setenv("COACHING_ESCROW_DAYS", "junk")
    assert coaching_payouts.escrow_days() == 8


def test_initial_allocation_status_ready_coach_is_held() -> None:
    coach = {
        "stripe_account_id": "acct_1",
        "stripe_payouts_enabled": True,
        "payouts_frozen": False,
    }
    assert coaching_payouts._initial_allocation_status(coach) == ("held", None)


def test_initial_allocation_status_no_bank_is_on_hold() -> None:
    """Payments earned before banking is connected need admin approval."""
    assert coaching_payouts._initial_allocation_status(
        {"stripe_account_id": "", "stripe_payouts_enabled": False}
    ) == ("on_hold", "payout_account_not_ready")
    # Account created but payouts not yet enabled -> still pre-escrow.
    assert coaching_payouts._initial_allocation_status(
        {"stripe_account_id": "acct_1", "stripe_payouts_enabled": False}
    ) == ("on_hold", "payout_account_not_ready")


def test_initial_allocation_status_frozen_is_on_hold() -> None:
    assert coaching_payouts._initial_allocation_status(
        {
            "stripe_account_id": "acct_1",
            "stripe_payouts_enabled": True,
            "payouts_frozen": True,
        }
    ) == ("on_hold", "payouts_frozen")


def test_initial_allocation_status_unknown_coach_defaults_to_held() -> None:
    # Missing row (e.g. coach select failed) -> normal escrow; the transfer
    # worker re-checks payout readiness at release time anyway.
    assert coaching_payouts._initial_allocation_status(None) == ("held", None)


def test_split_for_coach_solo_when_no_partnership() -> None:
    with patch.object(
        coaching_payouts, "active_partnership_for_coach", return_value=None
    ):
        assert coaching_payouts.split_for_coach("c1") == [("c1", 10000)]


def test_split_for_coach_uses_partnership_shares() -> None:
    partnership = {
        "coach_a": "jacob",
        "coach_b": "nuno",
        "coach_a_share_bps": 5000,
        "coach_b_share_bps": 5000,
    }
    with patch.object(
        coaching_payouts, "active_partnership_for_coach", return_value=partnership
    ):
        # A sale under EITHER coach fans out to the shared pool.
        assert coaching_payouts.split_for_coach("nuno") == [
            ("jacob", 5000),
            ("nuno", 5000),
        ]


class _FakeQuery:
    """Minimal supabase table stub recording updates."""

    def __init__(self, store):
        self.store = store

    def update(self, patch):
        self.store.append(patch)
        return self

    def eq(self, *_a, **_k):
        return self

    def in_(self, *_a, **_k):
        return self

    def execute(self):
        class R:
            data = []

        return R()


class _FakeSupa:
    def __init__(self):
        self.updates = []

    def table(self, _name):
        return _FakeQuery(self.updates)


def test_release_parks_on_hold_without_connect_account() -> None:
    """Due escrow for a coach with no Express account moves to pre-escrow."""
    supa = _FakeSupa()
    stats = coaching_payouts._empty_stats()
    alloc = {
        "id": "alloc-1",
        "transaction_id": "txn-1",
        "coach_id": "c1",
        "amount_cents": 3500,
        "share_bps": 5000,
        "currency": "usd",
        "attempt_count": 0,
    }
    coaching_payouts._release_one_allocation(supa, alloc, {"status": "paid"}, {}, stats)
    assert stats["parked"] == 1
    assert supa.updates[-1]["escrow_status"] == "on_hold"
    assert supa.updates[-1]["failure_reason"] == "payout_account_not_ready"


def test_release_parks_on_hold_when_frozen() -> None:
    supa = _FakeSupa()
    stats = coaching_payouts._empty_stats()
    alloc = {
        "id": "alloc-1",
        "transaction_id": "txn-1",
        "coach_id": "c1",
        "amount_cents": 3500,
        "share_bps": 10000,
        "currency": "usd",
    }
    coach = {
        "stripe_account_id": "acct_1",
        "stripe_payouts_enabled": True,
        "payouts_frozen": True,
    }
    coaching_payouts._release_one_allocation(
        supa, alloc, {"status": "paid"}, coach, stats
    )
    assert stats["parked"] == 1
    assert supa.updates[-1]["failure_reason"] == "payouts_frozen"


def test_release_cancels_refunded_transaction() -> None:
    supa = _FakeSupa()
    stats = coaching_payouts._empty_stats()
    alloc = {
        "id": "alloc-1",
        "transaction_id": "txn-1",
        "coach_id": "c1",
        "amount_cents": 3500,
        "share_bps": 10000,
        "currency": "usd",
    }
    coaching_payouts._release_one_allocation(
        supa, alloc, {"status": "refunded"}, {}, stats
    )
    assert stats["cancelled"] == 1
    assert supa.updates[-1]["escrow_status"] == "cancelled"


def test_release_transfers_and_nets_partial_refund() -> None:
    """$70 pool, 50% share, $20 partial refund -> transfer 3500 - 1000 = 2500."""
    supa = _FakeSupa()
    stats = coaching_payouts._empty_stats()
    alloc = {
        "id": "alloc-1",
        "transaction_id": "txn-1",
        "coach_id": "c1",
        "amount_cents": 3500,
        "share_bps": 5000,
        "currency": "usd",
    }
    coach = {
        "stripe_account_id": "acct_1",
        "stripe_payouts_enabled": True,
        "payouts_frozen": False,
    }
    with patch.object(
        coaching_payouts.stripe_billing, "create_coach_transfer", return_value="tr_1"
    ) as transfer:
        coaching_payouts._release_one_allocation(
            supa,
            alloc,
            {"status": "partially_refunded", "refunded_cents": 2000},
            coach,
            stats,
        )
    assert stats["released"] == 1
    assert transfer.call_args.kwargs["amount_cents"] == 2500
    assert transfer.call_args.kwargs["destination_account_id"] == "acct_1"
    assert transfer.call_args.kwargs["idempotency_key"] == "fitfo_coach_alloc_alloc-1"
    assert supa.updates[-1]["escrow_status"] == "released"
    assert supa.updates[-1]["stripe_transfer_id"] == "tr_1"


def test_release_failure_retries_then_parks_as_failed() -> None:
    supa = _FakeSupa()
    stats = coaching_payouts._empty_stats()
    coach = {
        "stripe_account_id": "acct_1",
        "stripe_payouts_enabled": True,
    }
    alloc = {
        "id": "alloc-1",
        "transaction_id": "txn-1",
        "coach_id": "c1",
        "amount_cents": 3500,
        "share_bps": 10000,
        "currency": "usd",
        "attempt_count": 0,
    }
    with patch.object(
        coaching_payouts.stripe_billing,
        "create_coach_transfer",
        side_effect=RuntimeError("insufficient funds"),
    ):
        coaching_payouts._release_one_allocation(
            supa, alloc, {"status": "paid"}, coach, stats
        )
        assert stats["errored"] == 1
        assert supa.updates[-1]["attempt_count"] == 1
        assert "escrow_status" not in supa.updates[-1]  # still held -> retried

        alloc["attempt_count"] = coaching_payouts._MAX_TRANSFER_ATTEMPTS - 1
        coaching_payouts._release_one_allocation(
            supa, alloc, {"status": "paid"}, coach, stats
        )
        assert stats["failed"] == 1
        assert supa.updates[-1]["escrow_status"] == "failed"


def test_admin_set_platform_fee_bps_updates_coach() -> None:
    class _Result:
        data = [{"id": "c1", "platform_fee_bps": 800}]

    class _Query:
        def update(self, patch):
            assert patch == {"platform_fee_bps": 800}
            return self

        def eq(self, *_a, **_k):
            return self

        def execute(self):
            return _Result()

    class _Supa:
        def table(self, name):
            assert name == "coaching_coaches"
            return _Query()

    with patch.object(coaching_payouts, "get_coaching_supabase", return_value=_Supa()):
        out = coaching_payouts.admin_set_platform_fee_bps("c1", 800)
    assert out == {
        "coach_id": "c1",
        "platform_fee_bps": 800,
        "coach_share_bps": 9200,
    }


def test_admin_set_platform_fee_bps_rejects_out_of_range() -> None:
    try:
        coaching_payouts.admin_set_platform_fee_bps("c1", 6000)
    except ValueError as exc:
        assert str(exc) == "invalid_platform_fee_bps"
    else:
        raise AssertionError("expected ValueError")
