"""Fail-fast board RPC helper: timeouts open a circuit."""

from __future__ import annotations

import unittest
from unittest.mock import MagicMock, patch

import httpx

from app.services import board_rpc


class BoardRpcTests(unittest.TestCase):
    def setUp(self) -> None:
        board_rpc.clear_circuits()

    def tearDown(self) -> None:
        board_rpc.clear_circuits()

    def test_timeout_opens_circuit(self) -> None:
        with patch.object(
            board_rpc,
            "_credentials",
            return_value=("https://example.supabase.co", "service-key"),
        ), patch("app.services.board_rpc.httpx.Client") as client_cls:
            client = MagicMock()
            client.__enter__.return_value = client
            client.__exit__.return_value = False
            client.post.side_effect = httpx.ReadTimeout("read timed out")
            client_cls.return_value = client

            with self.assertRaises(board_rpc.BoardRpcTimeout):
                board_rpc.call("board_retention_metrics", {"p_days": 30})

        self.assertIsNotNone(board_rpc.circuit_open_until("board_retention_metrics"))

        with self.assertRaises(board_rpc.BoardRpcCircuitOpen):
            board_rpc.call("board_retention_metrics", {"p_days": 30})

    def test_http_57014_opens_circuit(self) -> None:
        resp = MagicMock()
        resp.status_code = 500
        resp.text = 'canceling statement due to statement timeout (57014)'
        resp.content = b"{}"

        with patch.object(
            board_rpc,
            "_credentials",
            return_value=("https://example.supabase.co", "service-key"),
        ), patch("app.services.board_rpc.httpx.Client") as client_cls:
            client = MagicMock()
            client.__enter__.return_value = client
            client.__exit__.return_value = False
            client.post.return_value = resp
            client_cls.return_value = client

            with self.assertRaises(board_rpc.BoardRpcTimeout):
                board_rpc.call("board_engagement_metrics", {"p_days": 9999})

        with self.assertRaises(board_rpc.BoardRpcCircuitOpen):
            board_rpc.call("board_engagement_metrics", {"p_days": 30})

    def test_success_returns_json(self) -> None:
        resp = MagicMock()
        resp.status_code = 200
        resp.content = b'[{"ok": true}]'
        resp.json.return_value = [{"ok": True}]

        with patch.object(
            board_rpc,
            "_credentials",
            return_value=("https://example.supabase.co", "service-key"),
        ), patch("app.services.board_rpc.httpx.Client") as client_cls:
            client = MagicMock()
            client.__enter__.return_value = client
            client.__exit__.return_value = False
            client.post.return_value = resp
            client_cls.return_value = client

            result = board_rpc.call("board_growth_metrics", {"p_days": 30})

        self.assertEqual(result.data, [{"ok": True}])
        self.assertIsNone(board_rpc.circuit_open_until("board_growth_metrics"))


if __name__ == "__main__":
    unittest.main()
