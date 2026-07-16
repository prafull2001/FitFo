"""Tests for app_error_reports helpers."""

from datetime import datetime, timezone

from app.services import app_error_reports


def test_worst_status_picks_outage() -> None:
    assert app_error_reports._worst_status(["operational", "degraded", "outage"]) == "outage"


def test_hourly_buckets_include_zero_hours() -> None:
    buckets = app_error_reports.get_hourly_error_buckets(hours=3)
    assert len(buckets) >= 3
    assert all("hour_start" in bucket and "count" in bucket for bucket in buckets)


def test_notify_email_includes_user_contact_and_mailto(monkeypatch) -> None:
    captured: dict = {}

    monkeypatch.setattr(app_error_reports, "email_configured", lambda: True)
    monkeypatch.setattr(
        app_error_reports,
        "send_email",
        lambda **kwargs: captured.update(kwargs) or {"id": "test"},
    )

    row = {
        "created_at": "2026-07-16T00:03:12+00:00",
        "error_type": "root_render_error",
        "app_version": "3.0.5",
        "platform": "ios",
        "device_model": "iPhone 16 Plus",
        "device_os_version": "26.5.2",
        "approximate_area": "US · America/New_York · en",
        "user_id": "abc-123",
        "user_email": "climber@example.com",
        "user_name": "Alex Climber",
        "error_message": "Property 'accent' doesn't exist",
    }

    assert app_error_reports._notify_support_email(row) is True

    # Support inbox still receives it, but Reply goes straight to the user.
    assert captured["to"] == app_error_reports.SUPPORT_EMAIL
    assert captured["reply_to"] == "climber@example.com"
    # Contact details are surfaced in both text and HTML bodies.
    assert "Alex Climber" in captured["text"]
    assert "climber@example.com" in captured["text"]
    assert "mailto:climber@example.com" in captured["html"]
    assert "Email climber@example.com" in captured["html"]


def test_notify_email_marks_anonymous_reports(monkeypatch) -> None:
    captured: dict = {}
    monkeypatch.setattr(app_error_reports, "email_configured", lambda: True)
    monkeypatch.setattr(
        app_error_reports,
        "send_email",
        lambda **kwargs: captured.update(kwargs) or {"id": "test"},
    )

    row = {
        "created_at": "2026-07-16T00:03:12+00:00",
        "error_type": "root_render_error",
        "error_message": "boom",
    }

    assert app_error_reports._notify_support_email(row) is True
    assert "anonymous" in captured["text"]
    # No user email -> Reply-To falls back to the support inbox.
    assert captured["reply_to"] == app_error_reports.SUPPORT_EMAIL


def test_public_status_shape(monkeypatch) -> None:
    monkeypatch.setattr(app_error_reports, "_check_supabase_ready", lambda: True)
    monkeypatch.setattr(app_error_reports, "_check_redis_ready", lambda: True)
    monkeypatch.setattr(app_error_reports, "_count_errors_since", lambda _since: 0)
    monkeypatch.setattr(app_error_reports, "get_hourly_error_buckets", lambda **_: [])
    monkeypatch.setattr(app_error_reports, "_get_health_activity", lambda **_: {})

    payload = app_error_reports.get_public_status(bucket_hours=24)
    assert payload["overall_status"] == "operational"
    assert payload["status_url"] == "https://fitfo.app/status"
    assert payload["health_score"]["score"] == 9.9
    assert "checked_at" in payload


def test_health_score_penalizes_errors_but_stays_optimistic_with_successes() -> None:
    score = app_error_reports.calculate_health_score(
        overall_status="operational",
        activity={
            "api_requests": 1000,
            "api_server_errors": 2,
            "successful_logins": 80,
            "workouts_logged": 50,
            "nutrition_logged": 120,
        },
        app_errors=12,
    )
    assert 9.4 <= score <= 10.0


def test_health_score_caps_confirmed_outage() -> None:
    score = app_error_reports.calculate_health_score(
        overall_status="outage",
        activity={"api_requests": 100, "api_server_errors": 100},
        app_errors=100,
    )
    assert score <= 3.0
