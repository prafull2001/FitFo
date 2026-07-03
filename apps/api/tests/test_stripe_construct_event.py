from __future__ import annotations

from unittest.mock import patch

from app.services import stripe_billing


class _FakeStripeEvent:
    """Mimics Stripe Event: attribute/bracket access works, but no .get()."""

    def __init__(self, data: dict) -> None:
        self._data = data

    def __getitem__(self, key: str):
        return self._data[key]

    def to_dict(self) -> dict:
        return dict(self._data)


def test_construct_event_returns_plain_dict() -> None:
    payload = b'{"id": "evt_test"}'
    fake_event = _FakeStripeEvent(
        {
            "id": "evt_test",
            "type": "checkout.session.completed",
            "data": {"object": {"id": "cs_test"}},
        }
    )
    with patch.object(stripe_billing, "_stripe") as mock_stripe:
        mock_stripe.return_value.Webhook.construct_event.return_value = fake_event
        with patch.object(
            stripe_billing, "_env", return_value="whsec_test"
        ):
            event = stripe_billing.construct_event(payload, "sig")

    assert isinstance(event, dict)
    assert event.get("id") == "evt_test"
    assert event.get("data", {}).get("object", {}).get("id") == "cs_test"
