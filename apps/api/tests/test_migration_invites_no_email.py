"""Imported clients without email still get mintable claim codes."""

from __future__ import annotations

import unittest
from unittest.mock import MagicMock, patch

from app.services import coaching_client_migration as mig


class _Result:
    def __init__(self, data=None):
        self.data = data or []


class _Table:
    def __init__(self, store):
        self.store = store
        self._op = None
        self._payload = None

    def select(self, *_a, **_k):
        return self

    def eq(self, *_a, **_k):
        return self

    @property
    def not_(self):
        return self

    def is_(self, *_a, **_k):
        return self

    def limit(self, *_a, **_k):
        return self

    def insert(self, payload):
        self._op = "insert"
        self._payload = payload
        self.store["inserts"].append(payload)
        return self

    def update(self, payload):
        self._op = "update"
        self._payload = payload
        self.store["updates"].append(payload)
        return self

    def execute(self):
        if self._op == "insert":
            return _Result([{**self._payload, "id": "ent-1"}])
        if self._op == "update":
            return _Result([self._payload or {}])
        # existing entitlement lookup — none
        return _Result([])


class _Supa:
    def __init__(self, store):
        self.store = store

    def table(self, name):
        self.store["last_table"] = name
        return _Table(self.store)


class MigrationInviteNoEmailTests(unittest.TestCase):
    def test_mints_code_without_email(self):
        store = {"inserts": [], "updates": []}
        job = {
            "id": "job-1",
            "rows": [
                {
                    "id": "row-1",
                    "validation_status": "imported",
                    "client_id": "client-1",
                    "invite_code": None,
                    "normalized": {"name": "Ethan Tester"},
                }
            ],
        }

        with (
            patch.object(mig, "get_migration_job", return_value=job),
            patch.object(mig, "get_coaching_supabase", return_value=_Supa(store)),
            patch.object(mig, "_coach_display", return_value="FitFo Test"),
            patch.object(mig, "_unique_claim_code", return_value="ABCD1234"),
            patch(
                "app.services.coaching_emails.send_migration_invite_email",
                return_value=False,
            ) as email_mock,
        ):
            result = mig.send_invitations("coach-1", "job-1")

        self.assertEqual(result["sent"], 0)
        self.assertEqual(result["minted"], 1)
        self.assertEqual(len(result["codes"]), 1)
        self.assertEqual(result["codes"][0]["claim_code"], "ABCD1234")
        self.assertEqual(result["codes"][0]["claim_code_display"], "ABCD-1234")
        self.assertEqual(result["codes"][0]["name"], "Ethan Tester")
        self.assertIsNone(result["codes"][0]["email"])
        email_mock.assert_not_called()
        self.assertTrue(
            any(i.get("claim_code") == "ABCD1234" for i in store["inserts"])
        )


if __name__ == "__main__":
    unittest.main()
