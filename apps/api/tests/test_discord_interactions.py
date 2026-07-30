"""Tests for the inbound /stats slash command (FITFO-679).

The security-relevant assertion here is that signature verification fails
CLOSED: this endpoint is unauthenticated apart from the Ed25519 signature, so
anything that lets an unsigned request through lets a stranger make the bot
post into the team channel.
"""

from __future__ import annotations

import json
import unittest
from unittest.mock import patch

from nacl.signing import SigningKey

from app.services import discord_interactions as di


def _signed(body: dict, key: SigningKey, timestamp: str = "1700000000"):
    raw = json.dumps(body).encode()
    sig = key.sign(timestamp.encode() + raw).signature.hex()
    return raw, sig, timestamp


class SignatureTests(unittest.TestCase):
    def setUp(self):
        self.key = SigningKey.generate()
        self.pub = self.key.verify_key.encode().hex()

    def test_valid_signature_passes(self):
        raw, sig, ts = _signed({"type": 1}, self.key)
        with patch.dict("os.environ", {"DISCORD_PUBLIC_KEY": self.pub}):
            self.assertTrue(di.verify_signature(raw, sig, ts))

    def test_wrong_key_rejected(self):
        raw, sig, ts = _signed({"type": 1}, SigningKey.generate())
        with patch.dict("os.environ", {"DISCORD_PUBLIC_KEY": self.pub}):
            self.assertFalse(di.verify_signature(raw, sig, ts))

    def test_tampered_body_rejected(self):
        raw, sig, ts = _signed({"type": 1}, self.key)
        with patch.dict("os.environ", {"DISCORD_PUBLIC_KEY": self.pub}):
            self.assertFalse(di.verify_signature(raw + b" ", sig, ts))

    def test_replayed_timestamp_rejected(self):
        raw, sig, _ = _signed({"type": 1}, self.key)
        with patch.dict("os.environ", {"DISCORD_PUBLIC_KEY": self.pub}):
            self.assertFalse(di.verify_signature(raw, sig, "1700000001"))

    def test_fails_closed_on_missing_or_malformed_input(self):
        raw, sig, ts = _signed({"type": 1}, self.key)
        with patch.dict("os.environ", {"DISCORD_PUBLIC_KEY": self.pub}):
            self.assertFalse(di.verify_signature(raw, None, ts))
            self.assertFalse(di.verify_signature(raw, sig, None))
            self.assertFalse(di.verify_signature(raw, "not-hex", ts))
        # No key configured at all must not accidentally allow anything.
        with patch.dict("os.environ", {"DISCORD_PUBLIC_KEY": ""}):
            self.assertFalse(di.verify_signature(raw, sig, ts))


class MissingDependencyTests(unittest.TestCase):
    """A broken install must fail CLOSED (401), never crash (500).

    Regression: the nacl import used to live inside verify_signature's try
    block while `BadSignatureError` was named in an except clause. On a venv
    without pynacl the import failed, the name stayed unbound, and matching
    the handler raised UnboundLocalError — which escaped the handler and
    became a 500. Discord reads a 500 as "endpoint broken" and refuses to
    verify the interactions URL at all.
    """

    def test_verification_returns_false_instead_of_raising(self):
        with patch.dict("os.environ", {"DISCORD_PUBLIC_KEY": "aa" * 32}), \
             patch.object(di, "_VerifyKey", None), \
             patch.object(di, "_BadSignatureError", None):
            self.assertFalse(di.verify_signature(b'{"type":1}', "aa", "1"))

    def test_endpoint_401s_rather_than_500s_without_pynacl(self):
        from fastapi.testclient import TestClient
        from app.main import app

        with patch.dict("os.environ", {"DISCORD_PUBLIC_KEY": "aa" * 32}), \
             patch.object(di, "_VerifyKey", None), \
             patch.object(di, "_BadSignatureError", None):
            client = TestClient(app, raise_server_exceptions=False)
            resp = client.post(
                "/discord/interactions",
                json={"type": 1},
                headers={"X-Signature-Ed25519": "aa", "X-Signature-Timestamp": "1"},
            )
        self.assertEqual(resp.status_code, 401)

    def test_malformed_signature_headers_do_not_crash(self):
        # Real pynacl present, but junk in the headers: still a clean 401.
        key = SigningKey.generate().verify_key.encode().hex()
        with patch.dict("os.environ", {"DISCORD_PUBLIC_KEY": key}):
            for sig, ts in [("aa", "1"), ("zz" * 64, "1"), ("00" * 64, "x")]:
                self.assertFalse(di.verify_signature(b'{"type":1}', sig, ts))


class RoutingTests(unittest.TestCase):
    def test_ping_is_ponged_without_building_stats(self):
        response, kind = di.route_interaction({"type": 1})
        self.assertEqual(response, {"type": 1})
        self.assertIsNone(kind)

    def test_stats_command_defers_and_requests_a_build(self):
        response, kind = di.route_interaction(
            {"type": 2, "data": {"name": "stats"}, "token": "tok"}
        )
        self.assertEqual(response["type"], 5)  # DEFERRED
        self.assertEqual(kind, "morning")

    def test_kind_option_is_honoured(self):
        _, kind = di.route_interaction({
            "type": 2,
            "data": {"name": "stats", "options": [{"name": "kind", "value": "evening"}]},
        })
        self.assertEqual(kind, "evening")

    def test_unknown_kind_falls_back_instead_of_reaching_the_builder(self):
        # The option value is user-supplied; it must never reach
        # build_announcement (which raises ValueError on an unknown kind).
        _, kind = di.route_interaction({
            "type": 2,
            "data": {"name": "stats",
                     "options": [{"name": "kind", "value": "'; drop table"}]},
        })
        self.assertEqual(kind, "morning")

    def test_unknown_command_is_ignored(self):
        _, kind = di.route_interaction({"type": 2, "data": {"name": "somethingelse"}})
        self.assertIsNone(kind)


class FollowupTests(unittest.TestCase):
    def test_followup_never_pings_the_channel(self):
        captured = {}

        class _Resp:
            status_code = 200

        def _patch(url, json=None, timeout=None):
            captured.update(json)
            return _Resp()

        with patch.dict("os.environ", {"DISCORD_APPLICATION_ID": "123"}), \
             patch.object(di.httpx, "patch", _patch), \
             patch("app.services.discord_announcements.build_announcement",
                   return_value={"embeds": [{"title": "x"}]}):
            self.assertTrue(di.complete_deferred("tok", "morning"))
        self.assertEqual(captured["allowed_mentions"], {"parse": []})

    def test_build_failure_still_edits_the_message(self):
        captured = {}

        class _Resp:
            status_code = 200

        def _patch(url, json=None, timeout=None):
            captured.update(json)
            return _Resp()

        with patch.dict("os.environ", {"DISCORD_APPLICATION_ID": "123"}), \
             patch.object(di.httpx, "patch", _patch), \
             patch("app.services.discord_announcements.build_announcement",
                   side_effect=RuntimeError("board down")):
            di.complete_deferred("tok", "morning")
        # The user gets told, rather than being left on "thinking…" forever.
        self.assertIn("Could not build", captured["content"])


class RouteTests(unittest.TestCase):
    def test_endpoint_401s_an_unsigned_request(self):
        from fastapi.testclient import TestClient
        from app.main import app

        with patch.dict("os.environ", {"DISCORD_PUBLIC_KEY": SigningKey.generate()
                                       .verify_key.encode().hex()}):
            client = TestClient(app)
            resp = client.post("/discord/interactions", json={"type": 1})
        self.assertEqual(resp.status_code, 401)


if __name__ == "__main__":
    unittest.main()
