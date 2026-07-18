"""capture_presale_lead is idempotent on coach + phone."""

from __future__ import annotations

from typing import Any, Dict, List, Optional
from unittest.mock import MagicMock, patch

from app.services.coaching_public import capture_presale_lead


class _FakeQuery:
    def __init__(self, rows: Optional[List[Dict[str, Any]]] = None):
        self._rows = rows or []

    def select(self, *_a, **_k):
        return self

    def eq(self, *_a, **_k):
        return self

    def limit(self, *_a, **_k):
        return self

    def upsert(self, *_a, **_k):
        return self

    def update(self, *_a, **_k):
        return self

    def execute(self):
        return MagicMock(data=self._rows)


def test_capture_presale_lead_updates_existing_same_phone():
    existing = {
        "id": "lead-1",
        "phone": "+15551234567",
        "name": "Old",
        "email": None,
        "source": "webinar",
    }
    coach_table = _FakeQuery([{"id": "coach-1"}])
    leads_table = MagicMock()
    leads_table.select.return_value = _FakeQuery([])
    leads_table.update.return_value = _FakeQuery([])

    supa = MagicMock()
    supa.table.side_effect = lambda name: (
        coach_table if name == "coaching_coaches" else leads_table
    )

    with (
        patch("app.services.coaching_public.get_coaching_supabase", return_value=supa),
        patch(
            "app.services.coaching_public._normalize_presale_phone",
            return_value="+15551234567",
        ),
        patch(
            "app.services.coaching_presale_access.query_presale_leads_by_phone",
            return_value=[existing],
        ),
    ):
        result = capture_presale_lead(
            handle="jesse",
            name="Jesse Fan",
            phone="5551234567",
            source="webinar",
        )

    assert result["ok"] is True
    assert result["is_new"] is False
    assert result["lead_id"] == "lead-1"
    leads_table.update.assert_called()
    # Must not insert a second row for the same phone.
    assert not leads_table.upsert.called


def test_capture_presale_lead_inserts_when_new():
    coach_table = _FakeQuery([{"id": "coach-1"}])
    leads_table = MagicMock()
    leads_table.select.return_value = _FakeQuery([])
    leads_table.upsert.return_value = _FakeQuery([{"id": "lead-new"}])

    supa = MagicMock()
    supa.table.side_effect = lambda name: (
        coach_table if name == "coaching_coaches" else leads_table
    )

    with (
        patch("app.services.coaching_public.get_coaching_supabase", return_value=supa),
        patch(
            "app.services.coaching_public._normalize_presale_phone",
            return_value="+15559876543",
        ),
        patch(
            "app.services.coaching_presale_access.query_presale_leads_by_phone",
            return_value=[],
        ),
    ):
        result = capture_presale_lead(
            coach_id="coach-1",
            name="New Fan",
            phone="+15559876543",
            source="webinar",
        )

    assert result["ok"] is True
    assert result["is_new"] is True
    assert result["lead_id"] == "lead-new"
    leads_table.upsert.assert_called()
