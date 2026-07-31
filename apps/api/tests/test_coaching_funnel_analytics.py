"""Idempotent coaching funnel PostHog captures use stable $insert_id keys."""

from __future__ import annotations

from unittest.mock import patch

from app.services import coaching_funnel_analytics


def test_trial_started_uses_checkout_session_insert_id() -> None:
    with patch(
        "app.services.coaching_funnel_analytics.posthog_server.capture"
    ) as capture:
        coaching_funnel_analytics.capture_trial_started(
            distinct_id="buyer@example.com",
            creator_slug="jacob-and-nuno",
            checkout_session_id="cs_test_123",
            subscription_id="sub_1",
            tier="coaching",
            email="buyer@example.com",
        )

    events = {call.args[0]: call.kwargs for call in capture.call_args_list}
    assert "trial_started" in events
    assert events["trial_started"]["insert_id"] == "trial_started:cs_test_123"
    assert events["trial_started"]["properties"]["creator_slug"] == "jacob-and-nuno"
    assert events["trial_started"]["properties"]["checkout_session_id"] == "cs_test_123"
    assert events["free_trial_started"]["insert_id"] == (
        "free_trial_started:trial_started:cs_test_123"
    )


def test_subscription_activated_keyed_by_subscription() -> None:
    with patch(
        "app.services.coaching_funnel_analytics.posthog_server.capture"
    ) as capture:
        coaching_funnel_analytics.capture_subscription_activated(
            distinct_id="buyer@example.com",
            creator_slug="jacob-and-nuno",
            subscription_id="sub_99",
            checkout_session_id="cs_test_123",
        )

    assert capture.call_count == 1
    assert capture.call_args.args[0] == "subscription_activated"
    assert capture.call_args.kwargs["insert_id"] == "subscription_activated:sub_99"
