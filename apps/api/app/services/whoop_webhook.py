"""Verify WHOOP webhook signatures.

WHOOP signs each webhook with HMAC-SHA256 over ``timestamp + raw_body`` using the
app's client secret, base64-encoded, and sends:

  * ``X-WHOOP-Signature``            — base64 HMAC-SHA256
  * ``X-WHOOP-Signature-Timestamp``  — milliseconds since epoch

Mirrors ``telnyx_sms.verify_webhook_signature``: when the secret is unset we
accept with a warning (so the endpoint works before the droplet .env is
updated); once set, bad/missing signatures and stale timestamps are rejected.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import logging
import os
import time
from pathlib import Path
from typing import Optional

from dotenv import load_dotenv

logger = logging.getLogger(__name__)

# WHOOP timestamps are in ms; reject webhooks outside this window (replay guard).
_WEBHOOK_TOLERANCE_SECONDS = 300


def _load_env_if_missing() -> None:
    if (os.environ.get("WHOOP_CLIENT_SECRET") or "").strip():
        return
    root = Path(__file__).resolve().parents[2]
    load_dotenv(root / ".env", override=False)


def _signing_secret() -> str:
    _load_env_if_missing()
    return (os.environ.get("WHOOP_CLIENT_SECRET") or "").strip()


def verify_signature(
    *,
    raw_body: bytes,
    signature_b64: Optional[str],
    timestamp: Optional[str],
) -> bool:
    secret = _signing_secret()
    if not secret:
        logger.warning(
            "whoop webhook accepted WITHOUT signature check — set WHOOP_CLIENT_SECRET"
        )
        return True

    if not signature_b64 or not timestamp:
        return False

    # timestamp is milliseconds since epoch.
    try:
        ts_seconds = float(timestamp) / 1000.0
    except ValueError:
        return False
    if abs(time.time() - ts_seconds) > _WEBHOOK_TOLERANCE_SECONDS:
        return False

    signed_message = timestamp.encode("utf-8") + raw_body
    digest = hmac.new(
        secret.encode("utf-8"), signed_message, hashlib.sha256
    ).digest()
    expected = base64.b64encode(digest).decode("ascii")
    return hmac.compare_digest(expected, signature_b64)
