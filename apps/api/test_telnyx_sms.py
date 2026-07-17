"""Unit tests for the Telnyx SMS channel: keyword classify, segment math,
webhook signature verification."""

from __future__ import annotations

import base64
import time

import pytest

from app.services import telnyx_sms
from app.services.sms_marketing import classify_inbound_keyword, estimate_segments


class TestClassifyInboundKeyword:
    @pytest.mark.parametrize(
        "body,expected",
        [
            ("STOP", "stop"),
            ("stop", "stop"),
            (" Stop. ", "stop"),
            ("UNSUBSCRIBE", "stop"),
            ("quit", "stop"),
            ("START", "start"),
            ("unstop", "start"),
            ("HELP", "help"),
            ("info", "help"),
            ("please don't stop texting me", None),
            ("what time is the workout", None),
            ("", None),
            (None, None),
        ],
    )
    def test_keywords(self, body, expected):
        assert classify_inbound_keyword(body) == expected


class TestEstimateSegments:
    def test_short_gsm(self):
        assert estimate_segments("Hey, FitFo launch is live!") == 1

    def test_160_boundary(self):
        assert estimate_segments("a" * 160) == 1
        assert estimate_segments("a" * 161) == 2

    def test_multipart_gsm(self):
        assert estimate_segments("a" * 306) == 2
        assert estimate_segments("a" * 307) == 3

    def test_unicode_drops_to_70(self):
        assert estimate_segments("💪" + "a" * 69) == 1
        assert estimate_segments("💪" + "a" * 70) == 2

    def test_empty(self):
        assert estimate_segments("") == 0


class TestWebhookSignature:
    def _keypair(self):
        nacl_signing = pytest.importorskip("nacl.signing")
        signing_key = nacl_signing.SigningKey.generate()
        public_b64 = base64.b64encode(bytes(signing_key.verify_key)).decode()
        return signing_key, public_b64

    def test_valid_signature_accepted(self, monkeypatch):
        signing_key, public_b64 = self._keypair()
        monkeypatch.setenv("TELNYX_PUBLIC_KEY", public_b64)

        raw_body = b'{"data": {"event_type": "message.received"}}'
        timestamp = str(int(time.time()))
        signed = signing_key.sign(timestamp.encode() + b"|" + raw_body)
        signature_b64 = base64.b64encode(signed.signature).decode()

        assert telnyx_sms.verify_webhook_signature(
            raw_body=raw_body, signature_b64=signature_b64, timestamp=timestamp
        )

    def test_tampered_body_rejected(self, monkeypatch):
        signing_key, public_b64 = self._keypair()
        monkeypatch.setenv("TELNYX_PUBLIC_KEY", public_b64)

        timestamp = str(int(time.time()))
        signed = signing_key.sign(timestamp.encode() + b"|" + b"original")
        signature_b64 = base64.b64encode(signed.signature).decode()

        assert not telnyx_sms.verify_webhook_signature(
            raw_body=b"tampered", signature_b64=signature_b64, timestamp=timestamp
        )

    def test_stale_timestamp_rejected(self, monkeypatch):
        signing_key, public_b64 = self._keypair()
        monkeypatch.setenv("TELNYX_PUBLIC_KEY", public_b64)

        raw_body = b"{}"
        timestamp = str(int(time.time()) - 3600)
        signed = signing_key.sign(timestamp.encode() + b"|" + raw_body)
        signature_b64 = base64.b64encode(signed.signature).decode()

        assert not telnyx_sms.verify_webhook_signature(
            raw_body=raw_body, signature_b64=signature_b64, timestamp=timestamp
        )

    def test_missing_signature_rejected(self, monkeypatch):
        _, public_b64 = self._keypair()
        monkeypatch.setenv("TELNYX_PUBLIC_KEY", public_b64)
        assert not telnyx_sms.verify_webhook_signature(
            raw_body=b"{}", signature_b64=None, timestamp=None
        )

    def test_no_public_key_accepts_with_warning(self, monkeypatch):
        monkeypatch.delenv("TELNYX_PUBLIC_KEY", raising=False)
        # Force the lazy .env loader to be a no-op for this test.
        monkeypatch.setenv("TELNYX_API_KEY", "test")
        monkeypatch.setenv("TELNYX_FROM_NUMBER", "+10000000000")
        assert telnyx_sms.verify_webhook_signature(
            raw_body=b"{}", signature_b64=None, timestamp=None
        )
