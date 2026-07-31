"""Authoritative PostHog captures for the coaching / 2:1 checkout funnel.

Client events are best-effort and can undercount (closed tab) or inflate
(retries). Terminal steps are also emitted here with stable ``$insert_id`` keys
so PostHog dedupes against the matching client events.
"""

from __future__ import annotations

import logging
from datetime import datetime, timezone
from typing import Any, Mapping, Optional

from app.services import posthog_server

_LOG = logging.getLogger(__name__)


def _iso_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _props(
    *,
    creator_slug: str,
    checkout_session_id: Optional[str] = None,
    subscription_id: Optional[str] = None,
    application_id: Optional[str] = None,
    user_id: Optional[str] = None,
    tier: Optional[str] = None,
    email: Optional[str] = None,
    offer: str = "2on1",
    page: str = "2on1_presale",
    flow: str = "paid",
    extra: Optional[Mapping[str, Any]] = None,
) -> dict[str, Any]:
    payload: dict[str, Any] = {
        "creator_slug": creator_slug,
        "source": creator_slug,
        "handle": creator_slug,
        "offer": offer,
        "page": page,
        "flow": flow,
        "timestamp": _iso_now(),
    }
    if checkout_session_id:
        payload["checkout_session_id"] = checkout_session_id
        payload["session_id"] = checkout_session_id
    if subscription_id:
        payload["subscription_id"] = subscription_id
    if application_id:
        payload["application_id"] = application_id
    if user_id:
        payload["user_id"] = user_id
    if tier:
        payload["tier"] = tier
    if email:
        payload["email"] = email
    if extra:
        payload.update(dict(extra))
    return payload


def capture_checkout_completed(
    *,
    distinct_id: str,
    creator_slug: str,
    checkout_session_id: str,
    subscription_id: Optional[str] = None,
    application_id: Optional[str] = None,
    tier: Optional[str] = None,
    email: Optional[str] = None,
) -> None:
    """Idempotent ``checkout_completed`` (+ legacy aliases) for a Stripe session."""
    if not distinct_id or not checkout_session_id:
        return
    props = _props(
        creator_slug=creator_slug or "jacob-and-nuno",
        checkout_session_id=checkout_session_id,
        subscription_id=subscription_id,
        application_id=application_id,
        tier=tier,
        email=email,
    )
    insert = f"checkout_completed:{checkout_session_id}"
    try:
        posthog_server.capture(
            "checkout_completed",
            distinct_id=distinct_id,
            properties=props,
            insert_id=insert,
        )
        posthog_server.capture(
            "card_hold_payment_completed",
            distinct_id=distinct_id,
            properties=props,
            insert_id=f"card_hold_payment_completed:{insert}",
        )
    except Exception:  # noqa: BLE001 — analytics must never break fulfillment
        _LOG.warning(
            "funnel checkout_completed capture failed session=%s",
            checkout_session_id,
            exc_info=True,
        )


def capture_trial_started(
    *,
    distinct_id: str,
    creator_slug: str,
    checkout_session_id: str,
    subscription_id: Optional[str] = None,
    application_id: Optional[str] = None,
    tier: Optional[str] = None,
    email: Optional[str] = None,
) -> None:
    """Idempotent ``trial_started`` (+ legacy aliases) for a Stripe session."""
    if not distinct_id or not checkout_session_id:
        return
    props = _props(
        creator_slug=creator_slug or "jacob-and-nuno",
        checkout_session_id=checkout_session_id,
        subscription_id=subscription_id,
        application_id=application_id,
        tier=tier,
        email=email,
    )
    insert = f"trial_started:{checkout_session_id}"
    try:
        posthog_server.capture(
            "trial_started",
            distinct_id=distinct_id,
            properties=props,
            insert_id=insert,
        )
        posthog_server.capture(
            "free_trial_started",
            distinct_id=distinct_id,
            properties=props,
            insert_id=f"free_trial_started:{insert}",
        )
        posthog_server.capture(
            "purchase_completed",
            distinct_id=distinct_id,
            properties=props,
            insert_id=f"purchase_completed:{insert}",
        )
    except Exception:  # noqa: BLE001
        _LOG.warning(
            "funnel trial_started capture failed session=%s",
            checkout_session_id,
            exc_info=True,
        )


def capture_subscription_activated(
    *,
    distinct_id: str,
    creator_slug: str,
    subscription_id: str,
    checkout_session_id: Optional[str] = None,
    application_id: Optional[str] = None,
    tier: Optional[str] = None,
    email: Optional[str] = None,
) -> None:
    """Idempotent ``subscription_activated`` when the first real invoice clears."""
    if not distinct_id or not subscription_id:
        return
    props = _props(
        creator_slug=creator_slug or "jacob-and-nuno",
        checkout_session_id=checkout_session_id,
        subscription_id=subscription_id,
        application_id=application_id,
        tier=tier,
        email=email,
    )
    insert = f"subscription_activated:{subscription_id}"
    try:
        posthog_server.capture(
            "subscription_activated",
            distinct_id=distinct_id,
            properties=props,
            insert_id=insert,
        )
    except Exception:  # noqa: BLE001
        _LOG.warning(
            "funnel subscription_activated capture failed sub=%s",
            subscription_id,
            exc_info=True,
        )
