from __future__ import annotations

import os
from unittest.mock import patch

from fastapi.testclient import TestClient

from app.main import app

_ADMIN_HEADERS = {"X-Admin-Token": "test-admin-token"}


class _FakeResult:
    def __init__(self, data):
        self.data = data


class _FakeQuery:
    def __init__(self, rows):
        self._rows = rows

    def select(self, *_a, **_k):
        return self

    def not_(self):
        return self

    def is_(self, *_a, **_k):
        return self

    def limit(self, *_a, **_k):
        return self

    def order(self, *_a, **_k):
        return self

    def execute(self):
        return _FakeResult(self._rows)


class _FakeSupabase:
    def __init__(self, rows):
        self._rows = rows

    def table(self, _name: str):
        return _FakeQuery(self._rows)


def test_backfill_billing_dry_run_preview():
    rows = [
        {
            "id": "lead-1",
            "phone": "+15551234567",
            "email": "a@test.com",
            "name": "Alex",
            "source": "jacob-and-nuno",
            "stripe_customer_id": "cus_1",
            "launch_subscription_id": None,
            "launch_paid_at": None,
            "card_saved_at": "2026-06-01T00:00:00+00:00",
        },
        {
            "id": "lead-2",
            "phone": "+15559876543",
            "email": "b@test.com",
            "name": "Blake",
            "source": "jacob-and-nuno",
            "stripe_customer_id": "cus_2",
            "launch_subscription_id": "sub_old",
            "launch_paid_at": None,
            "card_saved_at": "2026-06-01T00:00:00+00:00",
        },
    ]

    with patch.dict(
        os.environ,
        {
            "ADMIN_USERS_ENABLED": "1",
            "ADMIN_API_TOKEN": "test-admin-token",
            "COACHING_STRIPE_SECRET_KEY": "sk_test_x",
        },
        clear=False,
    ), patch(
        "app.services.coaching_public.get_coaching_supabase",
        return_value=_FakeSupabase(rows),
    ):
        client = TestClient(app)
        res = client.post(
            "/admin/notifications/2on1-presale/backfill-billing?dry_run=true&limit=500",
            headers=_ADMIN_HEADERS,
        )

    assert res.status_code == 200, res.text
    body = res.json()
    assert body["dry_run"] is True
    assert body["scanned"] == 2
    assert body["created"] == 1
    assert body["reactivated"] == 1
