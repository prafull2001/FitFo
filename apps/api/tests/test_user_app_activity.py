from unittest.mock import MagicMock, patch

from app.services import user_app_activity


class _Result:
    def __init__(self, data):
        self.data = data


def test_normalize_app_version():
    assert user_app_activity.normalize_app_version("3.0.12") == "3.0.12"
    assert user_app_activity.normalize_app_version("v1.2") == "1.2"
    assert user_app_activity.normalize_app_version("not-a-version") is None
    assert user_app_activity.normalize_app_version("") is None


def test_get_app_version_adoption_computes_newest_share():
    mock_supa = MagicMock()
    mock_supa.rpc.return_value.execute.return_value = _Result(
        [
            {"app_version": "3.0.10", "platform": "ios", "users": 40},
            {"app_version": "3.0.10", "platform": "android", "users": 10},
            {"app_version": "3.0.9", "platform": "ios", "users": 50},
        ]
    )

    with patch(
        "app.services.user_app_activity.get_supabase", return_value=mock_supa
    ):
        metrics = user_app_activity.get_app_version_adoption(days=30)

    assert metrics["available"] is True
    assert metrics["newest_version"] == "3.0.10"
    assert metrics["newest_version_users"] == 50
    assert metrics["total_active_users"] == 100
    assert metrics["newest_version_adoption"] == 50.0


def test_should_touch_throttles_same_version():
    user_app_activity._last_touch.clear()
    assert user_app_activity._should_touch("u1", "3.0.1", "ios") is True
    assert user_app_activity._should_touch("u1", "3.0.1", "ios") is False
    assert user_app_activity._should_touch("u1", "3.0.2", "ios") is True
