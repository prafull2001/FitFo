"""Commas (Fanbasis) billing client.

The mirror of ``stripe_billing`` for the Commas payment provider. Commas hosts
the checkout page itself: we create a checkout session, hand the buyer the
returned ``payment_link``, and fulfill asynchronously from a ``payment.succeeded``
webhook. There is no embedded card element (unlike Stripe Embedded Checkout),
so the web app redirects to the hosted link instead of mounting a form.

API docs: https://apidocs.fan
  POST /public-api/checkout-sessions  -> { data: { id, checkout_session_id, payment_link } }
  Webhooks are signed HMAC-SHA256 (hex) over the raw body in `x-webhook-signature`.

Environment:
  COMMAS_API_KEY               (required) sent as `x-api-key`
  COMMAS_API_BASE              default https://www.fanbasis.com/public-api
                               (sandbox: https://qa.dev-fan-basis.com/public-api)
  COMMAS_WEBHOOK_SECRET        whsk_... secret returned ONCE when the webhook
                               subscription is created (scripts/setup_commas_webhook.py)
  COMMAS_WEBHOOK_ALLOW_UNSIGNED=1  accept unsigned webhooks (dev only)
"""

from __future__ import annotations

import hashlib
import hmac
import json
import logging
import os
from typing import Any, Dict, Mapping, Optional

import httpx

_LOG = logging.getLogger(__name__)

_DEFAULT_API_BASE = "https://www.fanbasis.com/public-api"

# Billing cadence -> days. Commas subscriptions bill every `frequency_days`,
# so we map our Stripe-style interval + count onto a day count.
_INTERVAL_DAYS = {"day": 1, "week": 7, "month": 30, "year": 365}


class CommasNotConfiguredError(RuntimeError):
    """Raised when a Commas API key is required but not set."""


class CommasError(RuntimeError):
    """Raised when the Commas API returns a non-success response."""


def _env(*names: str) -> Optional[str]:
    for name in names:
        val = os.getenv(name)
        if val:
            return val.strip()
    return None


def api_base() -> str:
    return (_env("COMMAS_API_BASE") or _DEFAULT_API_BASE).rstrip("/")


def api_key() -> Optional[str]:
    return _env("COMMAS_API_KEY")


def is_configured() -> bool:
    return bool(api_key())


def webhook_secret() -> Optional[str]:
    return _env("COMMAS_WEBHOOK_SECRET")


def _allow_unsigned() -> bool:
    raw = (_env("COMMAS_WEBHOOK_ALLOW_UNSIGNED") or "").lower()
    return raw in {"1", "true", "yes", "on"}


# Fanbasis' edge/WAF rejects requests carrying a known automation-library
# User-Agent (e.g. the default ``python-httpx/x.y``) from datacenter IPs with a
# bare nginx ``403 Forbidden`` — before the request ever reaches API auth. Send
# an explicit, non-library UA so the call is treated as a first-party client.
# Override with COMMAS_USER_AGENT if Commas ever asks for a specific value.
_DEFAULT_USER_AGENT = "FitFo-Billing/1.0 (+https://fitfo.app)"


def _user_agent() -> str:
    return _env("COMMAS_USER_AGENT") or _DEFAULT_USER_AGENT


def _headers() -> Dict[str, str]:
    key = api_key()
    if not key:
        raise CommasNotConfiguredError(
            "COMMAS_API_KEY is not set; Commas billing is unavailable."
        )
    return {
        "x-api-key": key,
        "Content-Type": "application/json",
        "Accept": "application/json",
        "User-Agent": _user_agent(),
    }


def _frequency_days(offer: Mapping[str, Any]) -> int:
    interval = str(offer.get("billing_interval") or "month").lower()
    base = _INTERVAL_DAYS.get(interval, 30)
    try:
        count = max(1, int(offer.get("billing_interval_count") or 1))
    except (TypeError, ValueError):
        count = 1
    return base * count


def _offer_body(offer: Mapping[str, Any], metadata: Mapping[str, str]) -> Dict[str, Any]:
    """Translate a FitFo offer dict into a Commas checkout-session body."""
    from app.services.coaching_publish import sanitize_offer_display_name

    amount = int(offer.get("amount_cents") or 0)
    if amount <= 0:
        raise ValueError("Offer has no price to charge.")

    offer_type = str(offer.get("offer_type") or "").lower()
    name = sanitize_offer_display_name(str(offer.get("name") or "")) or "Coaching"

    body: Dict[str, Any] = {
        "product": {"title": name[:255]},
        "amount_cents": amount,
        "metadata": dict(metadata),
    }

    if offer_type in ("subscription", "payment_plan"):
        body["type"] = "subscription"
        body["subscription"] = {"frequency_days": _frequency_days(offer)}
    else:
        # Single, shareable link (matches Stripe one-time charge behavior).
        body["type"] = "onetime_reusable"

    return body


def create_checkout_session(
    *,
    offer: Mapping[str, Any],
    metadata: Mapping[str, str],
    success_url: str,
    webhook_url: Optional[str] = None,
    timeout: float = 20.0,
) -> Dict[str, str]:
    """Create a hosted Commas checkout session.

    Returns ``{"id", "checkout_session_id", "payment_link"}``. ``id`` is the
    short alphanumeric hashid; ``checkout_session_id`` is the numeric id. The
    web app sends the buyer to ``payment_link``; fulfillment happens from the
    ``payment.succeeded`` webhook (metadata is echoed back on the event).
    """
    body = _offer_body(offer, metadata)
    if success_url:
        body["success_url"] = success_url
    if webhook_url:
        body["webhook_url"] = webhook_url

    url = f"{api_base()}/checkout-sessions"
    try:
        resp = httpx.post(url, headers=_headers(), json=body, timeout=timeout)
    except httpx.HTTPError as exc:
        raise CommasError(f"commas request failed: {exc}") from exc

    if resp.status_code >= 400:
        _LOG.warning("commas checkout create failed %s: %s", resp.status_code, resp.text[:500])
        raise CommasError(f"commas checkout create failed ({resp.status_code})")

    payload = resp.json()
    data = payload.get("data") or {}
    payment_link = str(data.get("payment_link") or "").strip()
    if not payment_link:
        raise CommasError("commas response missing payment_link")

    return {
        "id": str(data.get("id") or ""),
        "checkout_session_id": str(data.get("checkout_session_id") or ""),
        "payment_link": payment_link,
    }


def _request(
    method: str,
    path: str,
    *,
    json_body: Optional[Dict[str, Any]] = None,
    timeout: float = 20.0,
) -> Dict[str, Any]:
    """Small authed wrapper for non-checkout endpoints (webhook subscriptions)."""
    url = f"{api_base()}{path}"
    try:
        resp = httpx.request(method, url, headers=_headers(), json=json_body, timeout=timeout)
    except httpx.HTTPError as exc:
        raise CommasError(f"commas request failed: {exc}") from exc
    if resp.status_code >= 400:
        _LOG.warning("commas %s %s failed %s: %s", method, path, resp.status_code, resp.text[:500])
        raise CommasError(f"commas {method} {path} failed ({resp.status_code}): {resp.text[:300]}")
    try:
        return resp.json()
    except ValueError as exc:
        raise CommasError("commas response was not JSON") from exc


def list_webhook_subscriptions() -> list:
    """All registered webhook endpoints for this account."""
    payload = _request("GET", "/webhook-subscriptions")
    data = payload.get("data")
    return data if isinstance(data, list) else []


def create_webhook_subscription(webhook_url: str, event_types: list) -> Dict[str, Any]:
    """Register a webhook endpoint. The response's ``secret_key`` (whsk_...) is
    returned ONLY here — store it as COMMAS_WEBHOOK_SECRET immediately."""
    payload = _request(
        "POST",
        "/webhook-subscriptions",
        json_body={"webhook_url": webhook_url, "event_types": list(event_types)},
    )
    return payload.get("data") or {}


def delete_webhook_subscription(subscription_id: str) -> None:
    _request("DELETE", f"/webhook-subscriptions/{subscription_id}")


def test_webhook_subscription(subscription_id: str, event_type: str = "payment.succeeded") -> Dict[str, Any]:
    """Ask Commas to deliver a simulated event to the registered URL."""
    payload = _request(
        "POST",
        f"/webhook-subscriptions/{subscription_id}/test",
        json_body={"event_type": event_type},
    )
    return payload.get("data") or {}


def verify_signature(payload: bytes, signature: Optional[str]) -> bool:
    """Constant-time HMAC-SHA256 check of a webhook body against its signature."""
    secret = webhook_secret()
    if not secret:
        # No secret configured: only accept when explicitly allowed (dev/local).
        if _allow_unsigned():
            _LOG.warning("commas webhook accepted UNSIGNED (COMMAS_WEBHOOK_SECRET unset)")
            return True
        return False
    if not signature:
        return False
    provided = signature.strip()
    # Signatures may arrive as "sha256=<hex>" or a bare hex digest.
    if "=" in provided:
        provided = provided.split("=", 1)[1].strip()
    expected = hmac.new(secret.encode("utf-8"), payload, hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, provided)


def construct_event(payload: bytes, signature: Optional[str]) -> Dict[str, Any]:
    """Verify + parse a Commas webhook body, or raise on failure."""
    if not verify_signature(payload, signature):
        raise CommasError("invalid_signature")
    try:
        return json.loads(payload.decode("utf-8"))
    except (ValueError, UnicodeDecodeError) as exc:
        raise CommasError("invalid_payload") from exc
