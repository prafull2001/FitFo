"""SMS marketing consent gates on phone signup and link-phone flows."""

from __future__ import annotations

from unittest.mock import patch

import pytest
from fastapi import HTTPException

from app.routers.auth import send_otp
from app.schemas.auth import SendOtpRequest
from app.services import sms_consent


class _FakeRequest:
    client = type("C", (), {"host": "127.0.0.1"})()
    headers = {}


def test_require_sms_marketing_consent_rejects_missing() -> None:
    with pytest.raises(HTTPException) as exc:
        sms_consent.require_sms_marketing_consent(
            consent=None,
            action="signup",
        )
    assert exc.value.status_code == 400
    assert "SMS consent is required" in str(exc.value.detail)


def test_send_otp_signup_requires_consent_before_lookup() -> None:
    body = SendOtpRequest(
        phone="+15551234567",
        intent="signup",
        full_name="Alex Rivera",
        sms_marketing_consent=False,
    )
    with pytest.raises(HTTPException) as exc:
        send_otp(body, _FakeRequest())
    assert exc.value.status_code == 400
    assert "SMS consent is required" in str(exc.value.detail)


def test_send_otp_signup_proceeds_with_consent() -> None:
    body = SendOtpRequest(
        phone="+15551234567",
        intent="signup",
        full_name="Alex Rivera",
        sms_marketing_consent=True,
    )
    with (
        patch(
            "app.routers.auth._normalize_and_lookup",
            return_value=("+15551234567", None),
        ),
        patch("app.routers.auth._is_reviewer_request", return_value=False),
        patch("app.routers.auth.otp_rate_limit.enforce_send_otp_rate_limit"),
        patch(
            "app.routers.auth._send_phone_otp",
            return_value=type(
                "R",
                (),
                {
                    "ok": True,
                    "status": "pending",
                    "normalized_phone": "+15551234567",
                    "message": "sent",
                },
            )(),
        ) as send_mock,
    ):
        resp = send_otp(body, _FakeRequest())
    assert resp.ok is True
    send_mock.assert_called_once()
