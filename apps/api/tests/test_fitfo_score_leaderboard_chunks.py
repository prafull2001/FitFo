"""Score leaderboard helpers must chunk PostgREST .in_() / RPC payloads."""

from __future__ import annotations

import unittest
from unittest.mock import MagicMock, patch

from app.services import supabase_db


class FitfoScoreLeaderboardChunkTests(unittest.TestCase):
    def test_days_per_week_map_chunks_in_filter(self) -> None:
        ids = [f"00000000-0000-4000-8000-{i:012d}" for i in range(250)]
        calls: list[list[str]] = []

        class _Query:
            def select(self, *_a, **_k):
                return self

            def in_(self, _col, chunk):
                calls.append(list(chunk))
                return self

            def execute(self):
                return MagicMock(data=[])

        with patch.object(supabase_db, "get_supabase") as get_supa:
            get_supa.return_value.table.return_value = _Query()
            supabase_db.fetch_days_per_week_map(ids)

        self.assertEqual(len(calls), 3)
        self.assertEqual(len(calls[0]), 100)
        self.assertEqual(len(calls[1]), 100)
        self.assertEqual(len(calls[2]), 50)

    def test_score_weeks_rpc_chunks_user_ids(self) -> None:
        ids = [f"00000000-0000-4000-8000-{i:012d}" for i in range(301)]
        rpc_payloads: list[list[str]] = []

        class _Rpc:
            def __init__(self, payload):
                rpc_payloads.append(list(payload["p_user_ids"]))

            def execute(self):
                return MagicMock(data=[])

        with patch.object(supabase_db, "get_supabase") as get_supa:
            get_supa.return_value.rpc.side_effect = (
                lambda _name, payload: _Rpc(payload)
            )
            supabase_db.fetch_fitfo_score_weeks_for_users(ids)

        self.assertEqual(len(rpc_payloads), 3)
        self.assertEqual(len(rpc_payloads[0]), 150)
        self.assertEqual(len(rpc_payloads[1]), 150)
        self.assertEqual(len(rpc_payloads[2]), 1)


if __name__ == "__main__":
    unittest.main()
