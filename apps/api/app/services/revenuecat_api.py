"""Read-only RevenueCat REST API helpers for server-side subscription lookups.

Used by the admin users dashboard to backfill subscription details when the
local webhook mirror is missing or still at the default ``unknown`` status.
"""

from __future__ import annotations

import logging
import os
from datetime import datetime, timezone
from typing import Any, Mapping, Optional
from urllib.parse import quote

import httpx

from app.services import revenuecat_users, subscription_state

_LOG = logging.getLogger(__name__)

FITFO_PRO_ENTITLEMENT = "pro"
RC_API_BASE = "https://api.revenuecat.com/v1"


def _secret_api_key() -> str:
    for name in (
        "REVENUECAT_SECRET_API_KEY",
        "REVENUE_CAT_API_KEY",
        "REVENUECAT_API_KEY",
    ):
        value = (os.environ.get(name) or "").strip()
        if value:
            return value
    return ""


def is_configured() -> bool:
    return bool(_secret_api_key())


def _parse_dt(value: Any) -> Optional[datetime]:
    if not isinstance(value, str) or not value.strip():
        return None
    text = value.strip()
    if text.endswith("Z"):
        text = f"{text[:-1]}+00:00"
    try:
        parsed = datetime.fromisoformat(text)
    except ValueError:
        return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc)


def _status_from_subscription(
    *,
    expires_at: Optional[datetime],
    now: datetime,
    period_type: Optional[str],
    unsubscribe_detected_at: Optional[datetime],
    billing_issues_detected_at: Optional[datetime],
) -> str:
    if billing_issues_detected_at and (
        expires_at is None or expires_at > now
    ):
        return subscription_state.STATUS_GRACE
    if expires_at is not None and expires_at <= now:
        return subscription_state.STATUS_EXPIRED
    if unsubscribe_detected_at is not None and (
        expires_at is None or expires_at > now
    ):
        return subscription_state.STATUS_CANCELLED
    if period_type == "trial":
        return subscription_state.STATUS_TRIALING
    if expires_at is not None and expires_at > now:
        return subscription_state.STATUS_ACTIVE
    return revenuecat_users.STATUS_UNKNOWN


def _pick_subscription(
    subscriber: Mapping[str, Any],
    *,
    product_id: Optional[str],
) -> tuple[Optional[str], Mapping[str, Any]]:
    subscriptions = subscriber.get("subscriptions")
    if not isinstance(subscriptions, Mapping):
        return product_id, {}

    if product_id and product_id in subscriptions:
        sub = subscriptions.get(product_id)
        return product_id, sub if isinstance(sub, Mapping) else {}

    best_product: Optional[str] = None
    best_expires: Optional[datetime] = None
    best_sub: Mapping[str, Any] = {}
    for candidate_id, candidate in subscriptions.items():
        if not isinstance(candidate, Mapping):
            continue
        expires = _parse_dt(candidate.get("expires_date"))
        if expires is None:
            continue
        if best_expires is None or expires > best_expires:
            best_expires = expires
            best_product = str(candidate_id)
            best_sub = candidate
    return best_product, best_sub


def subscriber_to_admin_snapshot(
    payload: Mapping[str, Any],
) -> Optional[dict[str, Any]]:
    """Translate a GET /subscribers response into admin dashboard shapes."""
    subscriber = payload.get("subscriber")
    if not isinstance(subscriber, Mapping):
        return None

    entitlements = subscriber.get("entitlements")
    entitlement: Mapping[str, Any] = {}
    if isinstance(entitlements, Mapping):
        pro = entitlements.get(FITFO_PRO_ENTITLEMENT)
        if isinstance(pro, Mapping):
            entitlement = pro
        elif entitlements:
            first = next(iter(entitlements.values()))
            entitlement = first if isinstance(first, Mapping) else {}

    product_id = (
        entitlement.get("product_identifier")
        if isinstance(entitlement.get("product_identifier"), str)
        else None
    )
    product_id, subscription = _pick_subscription(subscriber, product_id=product_id)

    now = datetime.now(tz=timezone.utc)
    expires_at = _parse_dt(
        entitlement.get("expires_date") or subscription.get("expires_date")
    )
    purchase_date = _parse_dt(
        entitlement.get("purchase_date") or subscription.get("purchase_date")
    )
    period_type = (
        str(subscription.get("period_type")).strip().lower()
        if isinstance(subscription.get("period_type"), str)
        else None
    )
    unsubscribe_detected_at = _parse_dt(subscription.get("unsubscribe_detected_at"))
    billing_issues_detected_at = _parse_dt(
        subscription.get("billing_issues_detected_at")
    )

    status = _status_from_subscription(
        expires_at=expires_at,
        now=now,
        period_type=period_type,
        unsubscribe_detected_at=unsubscribe_detected_at,
        billing_issues_detected_at=billing_issues_detected_at,
    )
    if status == revenuecat_users.STATUS_UNKNOWN and not product_id and not expires_at:
        return None

    expires_iso = expires_at.isoformat() if expires_at else None
    purchase_iso = purchase_date.isoformat() if purchase_date else None

    revenuecat = {
        "subscription_status": status,
        "product_id": product_id,
        "trial_started_at": purchase_iso if period_type == "trial" else None,
        "expires_at": expires_iso,
        "last_event_type": "REST_API",
        "last_event_at": datetime.now(tz=timezone.utc).isoformat(),
    }

    subscription_row = {
        "status": status,
        "period_type": (
            subscription_state.PERIOD_TRIAL
            if period_type == "trial"
            else subscription_state.PERIOD_NORMAL
            if period_type in ("normal", "intro")
            else period_type
        ),
        "product_id": product_id,
        "trial_start_at": purchase_iso if period_type == "trial" else None,
        "trial_end_at": expires_iso if period_type == "trial" else None,
        "current_period_start_at": purchase_iso if period_type != "trial" else None,
        "current_period_end_at": expires_iso if period_type != "trial" else None,
        "next_charge_amount_micros": None,
        "next_charge_currency": None,
        "cancel_reason": None,
        "cancelled_at": (
            unsubscribe_detected_at.isoformat()
            if unsubscribe_detected_at is not None
            else None
        ),
        "last_event_type": "REST_API",
        "last_event_at": datetime.now(tz=timezone.utc).isoformat(),
    }

    return {
        "revenuecat": revenuecat,
        "subscription": subscription_row,
    }


def fetch_subscriber(
    app_user_id: str,
) -> tuple[Optional[dict[str, Any]], Optional[str]]:
    """Fetch the current subscriber record from RevenueCat."""
    secret = _secret_api_key()
    if not secret:
        return None, "RevenueCat secret API key not configured"
    if not app_user_id.strip():
        return None, "app_user_id is required"

    url = f"{RC_API_BASE}/subscribers/{quote(app_user_id.strip(), safe='')}"
    try:
        with httpx.Client(timeout=httpx.Timeout(10.0, connect=5.0)) as client:
            response = client.get(
                url,
                headers={
                    "Authorization": f"Bearer {secret}",
                    "Accept": "application/json",
                },
            )
            response.raise_for_status()
            body = response.json()
    except httpx.HTTPStatusError as exc:
        detail = exc.response.text.strip()[:300] if exc.response is not None else ""
        message = f"RevenueCat API HTTP {exc.response.status_code}"
        if detail:
            message = f"{message}: {detail}"
        _LOG.warning(
            "RevenueCat subscriber fetch failed for app_user_id=%s: %s",
            app_user_id,
            message,
        )
        return None, message
    except Exception as exc:
        message = str(exc) or exc.__class__.__name__
        _LOG.warning(
            "RevenueCat subscriber fetch failed for app_user_id=%s: %s",
            app_user_id,
            message,
        )
        return None, message

    if not isinstance(body, dict):
        return None, "RevenueCat response was not an object"
    return body, None


def fetch_admin_subscription_snapshot(app_user_id: str) -> Optional[dict[str, Any]]:
    snapshot, _error = fetch_admin_subscription_snapshot_result(app_user_id)
    return snapshot


def fetch_admin_subscription_snapshot_result(
    app_user_id: str,
) -> tuple[Optional[dict[str, Any]], Optional[str]]:
    payload, error = fetch_subscriber(app_user_id)
    if error:
        return None, error
    if payload is None:
        return None, "Empty RevenueCat response"
    snapshot = subscriber_to_admin_snapshot(payload)
    if snapshot is None:
        return None, "No subscription entitlements found in RevenueCat"
    return snapshot, None


def _backfill_subscription_state(
    user_id: str,
    *,
    pro: Mapping[str, Any],
    subscriber: Mapping[str, Any],
    expires_at: Optional[datetime],
) -> None:
    """Mirror an authoritative active-Pro RC entitlement into subscription_state.

    Best-effort: any failure is logged and swallowed. Writing the row here means
    the slow REST lookup only happens once — subsequent local Pro checks (and the
    trial/conversion scheduler) see the entitlement without hitting RevenueCat.
    """
    try:
        product_id = (
            pro.get("product_identifier")
            if isinstance(pro.get("product_identifier"), str)
            else None
        )
        _, subscription = _pick_subscription(subscriber, product_id=product_id)
        period_type = (
            str(subscription.get("period_type")).strip().lower()
            if isinstance(subscription.get("period_type"), str)
            else None
        )
        is_trial = period_type == "trial"
        expires_iso = expires_at.isoformat() if expires_at else None
        fields: dict[str, Any] = {
            "revenuecat_app_user_id": user_id,
            "entitlement_id": FITFO_PRO_ENTITLEMENT,
            "product_id": product_id,
            "status": (
                subscription_state.STATUS_TRIALING
                if is_trial
                else subscription_state.STATUS_ACTIVE
            ),
            "period_type": (
                subscription_state.PERIOD_TRIAL
                if is_trial
                else subscription_state.PERIOD_NORMAL
            ),
            "is_family_share": False,
            "last_event_type": "REST_API_BACKFILL",
            "last_event_at": datetime.now(tz=timezone.utc).isoformat(),
        }
        if is_trial:
            fields["trial_end_at"] = expires_iso
        else:
            fields["current_period_end_at"] = expires_iso
        subscription_state.upsert_subscription_state(
            user_id,
            original_app_user_id=user_id,
            fields=fields,
        )
    except Exception:
        _LOG.warning(
            "Failed to backfill subscription_state from RC REST for user=%s",
            user_id,
            exc_info=True,
        )


def sync_pro_from_rest(user_id: str) -> bool:
    """Authoritatively check RevenueCat for an active Fitfo Pro entitlement.

    Fallback for when the local ``subscription_state`` mirror lags behind a real
    purchase (e.g. the RC webhook hasn't been delivered/processed yet), which
    otherwise wrongly blocks a paying user from Pro-gated features. When RC
    reports the user currently holds the ``pro`` entitlement, the local mirror is
    backfilled so later checks are fast. Returns ``True`` only when RevenueCat —
    the source of truth — confirms active Pro; the client cannot spoof this.
    """
    if not user_id or not is_configured():
        return False
    payload, error = fetch_subscriber(user_id)
    if error or not isinstance(payload, dict):
        return False
    subscriber = payload.get("subscriber")
    if not isinstance(subscriber, Mapping):
        return False
    entitlements = subscriber.get("entitlements")
    pro = (
        entitlements.get(FITFO_PRO_ENTITLEMENT)
        if isinstance(entitlements, Mapping)
        else None
    )
    if not isinstance(pro, Mapping):
        return False
    now = datetime.now(tz=timezone.utc)
    expires_at = _parse_dt(pro.get("expires_date"))
    # RC keeps a granted entitlement in the map with a null (lifetime) or future
    # expiry; a past expiry means it has lapsed.
    is_active = expires_at is None or expires_at > now
    if not is_active:
        return False
    _backfill_subscription_state(
        user_id, pro=pro, subscriber=subscriber, expires_at=expires_at
    )
    return True
