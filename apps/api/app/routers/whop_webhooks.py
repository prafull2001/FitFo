"""Whop webhook receiver.

First-pass, intentionally dumb: read the raw body, parse JSON safely, log the
headers + full payload, surface the event type/id, and return 200. No business
logic, no auth gate — Whop posts server-to-server, so this endpoint must stay
public. The goal of v1 is purely to confirm Whop can reach our backend before
we wire the dashboard.

Mounted at BOTH paths (see app/main.py):
  - POST /webhooks/whop          (matches the existing /webhooks/* convention)
  - POST /api/v1/webhooks/whop   (the path requested for the Whop dashboard)

Local/prod smoke test (replace the host with the deployed domain):

    curl -X POST https://api.fitfo.app/api/v1/webhooks/whop \
      -H "Content-Type: application/json" \
      -d '{"type":"membership_activated","id":"test_evt_123"}'

Expected response: HTTP 200  {"ok": true}

──────────────────────────────────────────────────────────────────────────────
TODO (event handling — implement once Whop delivery is confirmed):
  - membership_activated              → unlock coaching access
  - membership_deactivated            → pause / remove coaching access
  - invoice_paid                      → mark payment as paid
  - invoice_past_due                  → mark payment as past_due
  - invoice_voided                    → disable access if needed
  - invoice_marked_uncollectible      → disable access if needed
  - entry_created                     → log access / event data

TODO (security): verify Whop webhook signatures using WHOP_WEBHOOK_SECRET once
the signing scheme + header name are confirmed (likely an HMAC-SHA256 of the
raw body in a header such as `X-Whop-Signature`). Until then we accept all
requests so dashboard setup isn't blocked; do NOT ship real access changes
before signature verification is in place.
──────────────────────────────────────────────────────────────────────────────
"""

from __future__ import annotations

import json
import logging
import os
from typing import Any

from fastapi import APIRouter, Request

_LOG = logging.getLogger(__name__)

# Placeholder for later signature verification. Intentionally unused for now —
# requests are NOT rejected when this is missing (see module docstring TODO).
WHOP_WEBHOOK_SECRET = (os.environ.get("WHOP_WEBHOOK_SECRET") or "").strip()

# Path is fully-qualified here; app/main.py also mounts this router under the
# /api/v1 prefix, yielding /api/v1/webhooks/whop in addition to /webhooks/whop.
router = APIRouter(tags=["webhooks"])


def _extract_event_type(payload: Any) -> Any:
    """Whop's field name has shifted across versions; check the common ones."""
    if not isinstance(payload, dict):
        return None
    return payload.get("type") or payload.get("event") or payload.get("event_type")


def _extract_event_id(payload: Any) -> Any:
    if not isinstance(payload, dict):
        return None
    data = payload.get("data")
    data_id = data.get("id") if isinstance(data, dict) else None
    return payload.get("id") or payload.get("event_id") or data_id


@router.post("/webhooks/whop")
async def whop_webhook(request: Request) -> dict[str, bool]:
    """Receive a Whop webhook event.

    v1 only observes: it logs everything and acknowledges with 200 so Whop
    marks delivery successful. We always return 200 (even on malformed JSON) to
    avoid Whop's retry storms while we're still validating connectivity.
    """
    raw_body = await request.body()

    # Headers first — useful for discovering Whop's signature header name.
    _LOG.info("whop_webhook headers=%s", dict(request.headers))

    payload: Any = None
    if raw_body:
        try:
            payload = json.loads(raw_body)
        except (json.JSONDecodeError, UnicodeDecodeError) as exc:
            _LOG.warning(
                "whop_webhook could not parse JSON body err=%s raw=%r",
                exc,
                raw_body[:2000],
            )

    _LOG.info("whop_webhook payload=%s", payload)

    event_type = _extract_event_type(payload)
    event_id = _extract_event_id(payload)
    _LOG.info("whop_webhook event_type=%s event_id=%s", event_type, event_id)

    # TODO: once signatures are verified, dispatch on event_type here. See the
    # module docstring for the full event → action mapping.

    return {"ok": True}
