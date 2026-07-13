"""Tests for coaching referral link service."""

from __future__ import annotations

from unittest.mock import MagicMock, patch

import pytest

from app.services import coaching_referral


def _mock_supa(*, links=None, coaches=None, entitlements=None, offers=None, txns=None, clicks=None):
    supa = MagicMock()

    def table(name):
        t = MagicMock()
        if name == "coaching_referral_links":
            t.select.return_value = t
            t.eq.return_value = t
            t.limit.return_value = t
            t.order.return_value = t
            t.in_.return_value = t
            t.gte.return_value = t
            t.insert.return_value = t
            t.insert.return_value.execute.return_value.data = [{"id": "link-1"}]
            t.execute.return_value.data = links or []
        elif name == "coaching_referral_clicks":
            t.select.return_value = t
            t.in_.return_value = t
            t.gte.return_value = t
            t.insert.return_value = t
            t.execute.return_value.data = clicks or []
        elif name == "coaching_coaches":
            t.select.return_value = t
            t.eq.return_value = t
            t.limit.return_value = t
            t.execute.return_value.data = coaches or []
        elif name == "coaching_entitlements":
            t.select.return_value = t
            t.in_.return_value = t
            t.eq.return_value = t
            t.update.return_value = t
            t.execute.return_value.data = entitlements or []
        elif name == "coaching_offers":
            t.select.return_value = t
            t.in_.return_value = t
            t.eq.return_value = t
            t.gt.return_value = t
            t.order.return_value = t
            t.execute.return_value.data = offers or []
        elif name == "coaching_transactions":
            t.select.return_value = t
            t.in_.return_value = t
            t.gte.return_value = t
            t.order.return_value = t
            t.execute.return_value.data = txns or []
        return t

    supa.table.side_effect = table
    return supa


def test_create_referral_link_requires_label() -> None:
    with pytest.raises(coaching_referral.ReferralLinkError) as exc:
        coaching_referral.create_referral_link(
            label="",
            creator_name="Jacob",
            coach_handle="jacob",
        )
    assert exc.value.code == "label_required"


@patch("app.services.stripe_billing.public_web_url", return_value="https://fitfo.app")
@patch("app.services.coaching_referral.get_coaching_supabase")
def test_create_referral_link_returns_trackable_url(mock_supa, _web) -> None:
    mock_supa.return_value = _mock_supa(
        coaches=[{"id": "coach-1", "handle": "jacob", "active": True}],
        links=[
            {
                "id": "link-1",
                "code": "ABCD2345",
                "label": "IG Reel",
                "creator_name": "Jacob",
                "creator_email": "jacob@fitfo.app",
                "coach_id": "coach-1",
                "coach_handle": "jacob",
                "created_at": "2026-01-01T00:00:00Z",
            }
        ],
    )

    with patch.object(coaching_referral, "_unique_code", return_value="ABCD2345"):
        result = coaching_referral.create_referral_link(
            label="IG Reel",
            creator_name="Jacob",
            coach_handle="jacob",
            creator_email="jacob@fitfo.app",
        )

    assert result["code"] == "ABCD2345"
    assert result["url"] == "https://fitfo.app/jacob?ref=ABCD2345"


@patch("app.services.coaching_referral.default_coaching_price_cents", return_value=10_000)
@patch("app.services.coaching_referral.get_coaching_supabase")
def test_stats_compute_seventy_percent_arr_cut(mock_supa, _price) -> None:
    mock_supa.return_value = _mock_supa(
        links=[
            {
                "id": "link-1",
                "code": "VID12345",
                "label": "Reel",
                "creator_name": "Nuno",
                "creator_email": "nuno@fitfo.app",
                "coach_id": "coach-1",
                "coach_handle": "nuno",
                "created_at": "2026-01-01T00:00:00Z",
            }
        ],
        entitlements=[
            {
                "id": "ent-1",
                "referral_link_id": "link-1",
                "status": "active",
                "offer_id": None,
                "coach_id": "coach-1",
            },
            {
                "id": "ent-2",
                "referral_link_id": "link-1",
                "status": "active",
                "offer_id": None,
                "coach_id": "coach-1",
            },
        ],
        txns=[
            {
                "entitlement_id": "ent-1",
                "gross_cents": 10_000,
                "kind": "subscription_initial",
                "status": "paid",
            },
            {
                "entitlement_id": "ent-2",
                "gross_cents": 10_000,
                "kind": "subscription_initial",
                "status": "paid",
            },
        ],
    )

    dashboard = coaching_referral.get_referral_dashboard(creator_email="nuno@fitfo.app")

    # 2 subs × $100/mo × 12 = $2,400 ARR; 70% = $1,680
    assert dashboard["totals"]["active_subscribers"] == 2
    assert dashboard["totals"]["arr_cents"] == 240_000
    assert dashboard["totals"]["your_cut_cents"] == 168_000
    assert dashboard["totals"]["payments"] == 2
    assert dashboard["share_percent"] == 70.0
    assert "funnel" in dashboard
    assert "timeseries" in dashboard


@patch("app.services.coaching_referral.get_coaching_supabase")
def test_record_referral_click_stores_event(mock_supa) -> None:
    mock_supa.return_value = _mock_supa(
        links=[
            {
                "id": "link-1",
                "code": "VID12345",
                "label": "Reel",
                "creator_name": "Nuno",
                "creator_email": "nuno@fitfo.app",
                "coach_id": "coach-1",
                "coach_handle": "nuno",
                "created_at": "2026-01-01T00:00:00Z",
            }
        ]
    )

    assert coaching_referral.record_referral_click(code="VID12345", coach_handle="nuno") is True


@patch("app.services.coaching_referral.default_coaching_price_cents", return_value=10_000)
@patch("app.services.coaching_referral.get_coaching_supabase")
def test_stats_include_clicks_and_payments(mock_supa, _price) -> None:
    mock_supa.return_value = _mock_supa(
        links=[
            {
                "id": "link-1",
                "code": "VID12345",
                "label": "Reel",
                "creator_name": "Nuno",
                "creator_email": "nuno@fitfo.app",
                "coach_id": "coach-1",
                "coach_handle": "nuno",
                "created_at": "2026-01-01T00:00:00Z",
            }
        ],
        clicks=[{"referral_link_id": "link-1"}, {"referral_link_id": "link-1"}],
        entitlements=[
            {
                "id": "ent-1",
                "referral_link_id": "link-1",
                "status": "active",
                "offer_id": None,
                "coach_id": "coach-1",
            }
        ],
        txns=[
            {
                "entitlement_id": "ent-1",
                "gross_cents": 12_000,
                "kind": "subscription_initial",
                "status": "paid",
                "created_at": "2026-07-01T00:00:00Z",
            }
        ],
    )

    dashboard = coaching_referral.get_referral_dashboard(creator_email="nuno@fitfo.app")
    stats = dashboard["links"][0]["stats"]
    assert stats["clicks"] == 2
    assert stats["payments"] == 1
    assert stats["payment_volume_cents"] == 12_000
