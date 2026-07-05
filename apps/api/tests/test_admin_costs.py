from unittest.mock import MagicMock, patch

from fastapi.testclient import TestClient

from app.main import app


class _Result:
    def __init__(self, data):
        self.data = data


def test_costs_overview_aggregates_totals():
    rows = [
        {
            "id": "1",
            "category": "infrastructure",
            "vendor": "Supabase",
            "description": "Pro plan",
            "amount_cents": 2500,
            "currency": "usd",
            "cost_date": "2026-07-01",
            "recurrence": "monthly",
            "source": "manual",
            "external_ref": None,
            "notes": None,
            "created_at": "2026-07-01T00:00:00Z",
            "updated_at": "2026-07-01T00:00:00Z",
        },
        {
            "id": "2",
            "category": "tooling",
            "vendor": "OpenAI",
            "description": "API usage",
            "amount_cents": 12000,
            "currency": "usd",
            "cost_date": "2026-06-15",
            "recurrence": "one_time",
            "source": "manual",
            "external_ref": None,
            "notes": None,
            "created_at": "2026-06-15T00:00:00Z",
            "updated_at": "2026-06-15T00:00:00Z",
        },
    ]
    mock_supa = MagicMock()
    mock_supa.table.return_value.select.return_value.order.return_value.order.return_value.execute.return_value = _Result(
        rows
    )

    with patch("app.services.admin_costs.get_supabase", return_value=mock_supa):
        from app.services.admin_costs import get_costs_overview

        overview = get_costs_overview()

    assert overview["totals"]["estimated_monthly_burn_cents"] == 2500
    assert overview["totals"]["all_time_cents"] == 14500
    assert len(overview["items"]) == 2


def test_create_cost_requires_admin_token():
    client = TestClient(app)
    res = client.post(
        "/admin/costs",
        json={
            "category": "infrastructure",
            "description": "Test bill",
            "amount_cents": 1000,
            "cost_date": "2026-07-01",
        },
    )
    assert res.status_code in {401, 403, 503}
