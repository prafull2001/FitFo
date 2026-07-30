"""Unit tests for the community feed growth metrics (no DB).

Covers app.services.community_growth_metrics (the RPC read service) and the
new user_daily_activity write path in app.services.user_app_activity, added
to make the free community feed's growth metrics (reaction latency,
reactions/active user, feed opens, DAU/MAU) queryable per
sql/212_community_growth_metrics.sql.
"""

from __future__ import annotations

from unittest.mock import MagicMock, patch

from app.services import community_growth_metrics, user_app_activity


class _Result:
    def __init__(self, data):
        self.data = data


def _row(**overrides):
    row = {
        "posts_total": 120,
        "posts_with_reaction_1h": 90,
        "pct_posts_reacted_1h": 75.0,
        "median_first_reaction_seconds": 340.0,
        "p90_first_reaction_seconds": 3600.0,
        "reactions_total": 500,
        "reacting_users": 60,
        "reactions_per_active_user_week": 1.9,
        "dau": 40,
        "mau": 300,
        "dau_mau_ratio": 0.133,
    }
    row.update(overrides)
    return row


# ---------------------------------------------------------------------------
# get_community_growth_metrics
# ---------------------------------------------------------------------------


def test_get_community_growth_metrics_returns_rpc_payload_on_success():
    mock_supa = MagicMock()
    mock_supa.rpc.return_value.execute.return_value = _Result([_row()])

    with patch.object(
        community_growth_metrics.supabase_db, "get_supabase", return_value=mock_supa
    ):
        metrics = community_growth_metrics.get_community_growth_metrics(days=14)

    mock_supa.rpc.assert_called_once_with("community_growth_metrics", {"p_days": 14})
    assert metrics["available"] is True
    assert metrics["posts_total"] == 120
    assert metrics["posts_with_reaction_1h"] == 90
    assert metrics["pct_posts_reacted_1h"] == 75.0
    assert metrics["median_first_reaction_seconds"] == 340.0
    assert metrics["p90_first_reaction_seconds"] == 3600.0
    assert metrics["reactions_total"] == 500
    assert metrics["reacting_users"] == 60
    assert metrics["reactions_per_active_user_week"] == 1.9
    assert metrics["dau"] == 40
    assert metrics["mau"] == 300
    assert metrics["dau_mau_ratio"] == 0.133
    assert metrics["days"] == 14


def test_get_community_growth_metrics_handles_dict_result_shape():
    # Some supabase-py versions return a bare dict for a single-row RPC
    # instead of a one-item list; the service should handle both.
    mock_supa = MagicMock()
    mock_supa.rpc.return_value.execute.return_value = _Result(_row(dau=5, mau=50))

    with patch.object(
        community_growth_metrics.supabase_db, "get_supabase", return_value=mock_supa
    ):
        metrics = community_growth_metrics.get_community_growth_metrics()

    assert metrics["available"] is True
    assert metrics["dau"] == 5
    assert metrics["mau"] == 50


def test_get_community_growth_metrics_rpc_raising_returns_degraded_dict():
    mock_supa = MagicMock()
    mock_supa.rpc.return_value.execute.side_effect = Exception("boom")

    with patch.object(
        community_growth_metrics.supabase_db, "get_supabase", return_value=mock_supa
    ):
        metrics = community_growth_metrics.get_community_growth_metrics()

    assert metrics["available"] is False
    assert metrics["posts_total"] == 0
    assert metrics["posts_with_reaction_1h"] == 0
    assert metrics["pct_posts_reacted_1h"] is None
    assert metrics["median_first_reaction_seconds"] is None
    assert metrics["p90_first_reaction_seconds"] is None
    assert metrics["reactions_total"] == 0
    assert metrics["reacting_users"] == 0
    assert metrics["reactions_per_active_user_week"] is None
    assert metrics["dau"] == 0
    assert metrics["mau"] == 0
    assert metrics["dau_mau_ratio"] is None
    assert metrics["days"] == 30


def test_get_community_growth_metrics_missing_function_degrades_gracefully():
    # Migration 212 not applied yet -> PostgREST "missing function" style error.
    mock_supa = MagicMock()
    mock_supa.rpc.return_value.execute.side_effect = Exception(
        "Could not find the function public.community_growth_metrics in the "
        "schema cache (PGRST202)"
    )

    with patch.object(
        community_growth_metrics.supabase_db, "get_supabase", return_value=mock_supa
    ):
        metrics = community_growth_metrics.get_community_growth_metrics(days=400)

    assert metrics["available"] is False
    # days is clamped even on the degraded path.
    assert metrics["days"] == 365


def test_get_community_growth_metrics_malformed_response_degrades_gracefully():
    mock_supa = MagicMock()
    mock_supa.rpc.return_value.execute.return_value = _Result(None)

    with patch.object(
        community_growth_metrics.supabase_db, "get_supabase", return_value=mock_supa
    ):
        metrics = community_growth_metrics.get_community_growth_metrics()

    assert metrics["available"] is False
    assert metrics["dau"] == 0


# ---------------------------------------------------------------------------
# user_app_activity's new user_daily_activity write
# ---------------------------------------------------------------------------


def test_daily_activity_write_happens_when_throttle_allows():
    user_app_activity._last_touch.clear()
    mock_supa = MagicMock()

    with patch.object(user_app_activity, "get_supabase", return_value=mock_supa):
        user_app_activity.upsert_user_app_activity(
            user_id="daily-u1", app_version="3.0.1", platform="ios"
        )

    tables_written = [call.args[0] for call in mock_supa.table.call_args_list]
    assert "user_app_activity" in tables_written
    assert "user_daily_activity" in tables_written

    daily_call = next(
        call
        for call in mock_supa.table.return_value.upsert.call_args_list
        if call.args[0].get("activity_date") is not None
    )
    payload, kwargs = daily_call.args[0], daily_call.kwargs
    assert payload["user_id"] == "daily-u1"
    assert kwargs["on_conflict"] == "user_id,activity_date"


def test_daily_activity_write_not_called_when_throttled():
    user_app_activity._last_touch.clear()
    mock_supa = MagicMock()

    with patch.object(user_app_activity, "get_supabase", return_value=mock_supa):
        user_app_activity.upsert_user_app_activity(
            user_id="daily-u2", app_version="3.0.1", platform="ios"
        )
        mock_supa.reset_mock()
        # Same version/platform, well within the 15-minute throttle window.
        user_app_activity.upsert_user_app_activity(
            user_id="daily-u2", app_version="3.0.1", platform="ios"
        )

    mock_supa.table.assert_not_called()


def test_daily_activity_upsert_failure_does_not_propagate():
    user_app_activity._last_touch.clear()
    mock_supa = MagicMock()

    def _table(name):
        tbl = MagicMock()
        if name == "user_daily_activity":
            tbl.upsert.return_value.execute.side_effect = Exception(
                'relation "user_daily_activity" does not exist'
            )
        return tbl

    mock_supa.table.side_effect = _table

    with patch.object(user_app_activity, "get_supabase", return_value=mock_supa):
        # Must not raise even though the daily-activity table is missing.
        user_app_activity.upsert_user_app_activity(
            user_id="daily-u3", app_version="3.0.1", platform="ios"
        )
