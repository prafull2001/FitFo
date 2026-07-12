"""Outbound transactional email via Amazon SES (SESv2 over boto3).

A dependency-light sender mirroring ``email_send.py`` (the Resend sender): env
-based credential/sender resolution, an ``email_configured()`` probe, and a
``send_email`` that raises on hard failures so callers decide retry/skip. This
lets the email-OTP path stay transport-agnostic — swap ``email_send`` for
``ses_send`` (or back) behind ``email_verify`` without touching OTP logic.

Sender resolution (first match wins):
  * explicit ``from_email`` arg
  * SES_FROM env
  * a generic FitFo default

Credentials: boto3 resolves ``AWS_ACCESS_KEY_ID`` / ``AWS_SECRET_ACCESS_KEY``
(or an attached IAM role) from the standard chain. ``AWS_REGION`` selects the
SES region the domain was verified in.
https://docs.aws.amazon.com/ses/latest/APIReference-V2/API_SendEmail.html
"""

from __future__ import annotations

import logging
import os
from functools import lru_cache
from pathlib import Path
from typing import Any, Dict, List, Optional, Union

from dotenv import load_dotenv

logger = logging.getLogger(__name__)

_DEFAULT_FROM = "FitFo <noreply@fitfo.app>"
_DEFAULT_REGION = "us-east-1"


class SesNotConfiguredError(RuntimeError):
    """Raised when SES is not usable (no region / credentials)."""


class SesSendError(RuntimeError):
    """Raised when SES rejects the send (throttling, unverified sender, etc.)."""


def _load_env_if_missing() -> None:
    if (os.environ.get("AWS_REGION") or os.environ.get("SES_FROM") or "").strip():
        return
    root = Path(__file__).resolve().parents[2]
    load_dotenv(root / ".env", override=False)


def _region() -> str:
    _load_env_if_missing()
    return (
        os.environ.get("AWS_REGION")
        or os.environ.get("AWS_DEFAULT_REGION")
        or _DEFAULT_REGION
    ).strip()


def _default_sender() -> str:
    _load_env_if_missing()
    return (os.environ.get("SES_FROM") or "").strip() or _DEFAULT_FROM


def _has_credentials() -> bool:
    """True when boto3 can plausibly authenticate (explicit keys or a role)."""
    _load_env_if_missing()
    if (os.environ.get("AWS_ACCESS_KEY_ID") or "").strip() and (
        os.environ.get("AWS_SECRET_ACCESS_KEY") or ""
    ).strip():
        return True
    # An attached instance/role profile also works; treat its presence markers
    # as configured so we don't force explicit keys when running on IAM roles.
    return bool(
        (os.environ.get("AWS_PROFILE") or "").strip()
        or (os.environ.get("AWS_CONTAINER_CREDENTIALS_RELATIVE_URI") or "").strip()
        or (os.environ.get("AWS_WEB_IDENTITY_TOKEN_FILE") or "").strip()
    )


@lru_cache(maxsize=2)
def _ses_client(region: str) -> Any:
    import boto3
    from botocore.config import Config

    # Tight bounds so a hung SES can't stall the request path: the OTP sender
    # falls back to Resend on failure, so worst case is ~seconds, not boto3's
    # 60s defaults.
    config = Config(
        connect_timeout=3,
        read_timeout=5,
        retries={"max_attempts": 2, "mode": "standard"},
    )
    return boto3.client("sesv2", region_name=region, config=config)


def email_configured() -> bool:
    """True when a region and credentials are available to send via SES."""
    try:
        _region()
        return _has_credentials()
    except Exception:  # noqa: BLE001 - configuration probe never raises
        return False


def send_email(
    *,
    to: str,
    subject: str,
    html: str,
    from_email: Optional[str] = None,
    reply_to: Optional[str] = None,
    cc: Optional[Union[str, List[str]]] = None,
    bcc: Optional[Union[str, List[str]]] = None,
    headers: Optional[Dict[str, str]] = None,
    text: Optional[str] = None,
) -> Dict[str, Any]:
    """Send one transactional email via SES. Raises on config/API errors.

    Signature matches ``email_send.send_email`` so callers are interchangeable.
    Returns ``{"id": <SES MessageId>}``.
    """
    if not _has_credentials():
        raise SesNotConfiguredError(
            "Set AWS credentials (AWS_ACCESS_KEY_ID/AWS_SECRET_ACCESS_KEY or a role)."
        )

    from botocore.exceptions import BotoCoreError, ClientError

    sender = (from_email or "").strip() or _default_sender()

    destination: Dict[str, Any] = {"ToAddresses": [to]}
    if cc:
        cc_list = [cc.strip()] if isinstance(cc, str) else [c.strip() for c in cc if c.strip()]
        if cc_list:
            destination["CcAddresses"] = cc_list
    if bcc:
        bcc_list = [bcc.strip()] if isinstance(bcc, str) else [c.strip() for c in bcc if c.strip()]
        if bcc_list:
            destination["BccAddresses"] = bcc_list

    body: Dict[str, Any] = {"Html": {"Data": html, "Charset": "UTF-8"}}
    if text:
        body["Text"] = {"Data": text, "Charset": "UTF-8"}

    request: Dict[str, Any] = {
        "FromEmailAddress": sender,
        "Destination": destination,
        "Content": {
            "Simple": {
                "Subject": {"Data": subject, "Charset": "UTF-8"},
                "Body": body,
            }
        },
    }
    if reply_to:
        request["ReplyToAddresses"] = [reply_to]
    if headers:
        clean_headers = [
            {"Name": k, "Value": v}
            for k, v in headers.items()
            if k.strip() and v.strip()
        ]
        if clean_headers:
            request["Headers"] = clean_headers

    try:
        resp = _ses_client(_region()).send_email(**request)
    except ClientError as exc:
        code = exc.response.get("Error", {}).get("Code", "")
        raise SesSendError(f"SES send failed ({code}): {exc}") from exc
    except BotoCoreError as exc:
        raise SesSendError(f"SES send failed: {exc}") from exc

    return {"id": resp.get("MessageId")}
