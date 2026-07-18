"""Unit tests for Connect destination routing (platform vs coach acct)."""

from app.services.stripe_billing import connect_destination_account_id


def test_connect_destination_none_without_account():
    assert connect_destination_account_id({}) is None
    assert connect_destination_account_id({"stripe_account_id": ""}) is None
    assert (
        connect_destination_account_id(
            {"stripe_account_id": "cus_xxx", "stripe_charges_enabled": True}
        )
        is None
    )


def test_connect_destination_none_until_charges_enabled():
    assert (
        connect_destination_account_id(
            {
                "stripe_account_id": "acct_123",
                "stripe_charges_enabled": False,
            }
        )
        is None
    )


def test_connect_destination_ready():
    assert (
        connect_destination_account_id(
            {
                "stripe_account_id": "acct_123",
                "stripe_charges_enabled": True,
            }
        )
        == "acct_123"
    )
