from app.services import system_health_metrics


def test_login_classifier_only_counts_successful_auth_posts() -> None:
    assert system_health_metrics.classify_successful_login(
        "/auth/apple", "POST", 200
    )
    assert not system_health_metrics.classify_successful_login(
        "/auth/apple", "POST", 401
    )
    assert not system_health_metrics.classify_successful_login(
        "/auth/apple", "GET", 200
    )
