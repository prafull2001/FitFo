from unittest.mock import MagicMock, patch

from app.services.admin_app_metrics import get_app_usage_metrics


class _Result:
    def __init__(self, data):
        self.data = data


def test_get_app_usage_metrics_returns_counts():
    mock_supa = MagicMock()
    mock_supa.rpc.return_value.execute.return_value = _Result(
        [
            {
                "weekly_active_users": 42,
                "prior_weekly_active_users": 35,
                "total_users": 1500,
            }
        ]
    )

    with patch("app.services.admin_app_metrics.get_supabase", return_value=mock_supa):
        with patch(
            "app.services.admin_app_metrics.user_app_activity.get_app_version_adoption",
            return_value={"available": False, "days": 30},
        ):
            metrics = get_app_usage_metrics()

    assert metrics == {
        "weekly_active_users": 42,
        "prior_weekly_active_users": 35,
        "total_users": 1500,
        "available": True,
        "source": "supabase",
        "version_adoption": {"available": False, "days": 30},
    }
    mock_supa.rpc.assert_called_once_with("admin_app_usage_metrics", {})


def test_get_app_usage_metrics_graceful_when_rpc_missing():
    mock_supa = MagicMock()
    mock_supa.rpc.return_value.execute.side_effect = Exception("function does not exist")

    with patch("app.services.admin_app_metrics.get_supabase", return_value=mock_supa):
        with patch(
            "app.services.admin_app_metrics.fetch_total_user_count",
            return_value=20_431,
        ):
            with patch(
                "app.services.admin_app_metrics.user_app_activity.get_app_version_adoption",
                return_value={"available": False, "days": 30},
            ):
                metrics = get_app_usage_metrics()

    assert metrics["available"] is False
    assert metrics["weekly_active_users"] is None
    assert metrics["total_users"] == 20_431
    assert metrics["version_adoption"]["available"] is False
