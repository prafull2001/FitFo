"""Tests for app_error_reports helpers."""

from datetime import datetime, timezone

from app.services import app_error_reports


def test_worst_status_picks_outage() -> None:
    assert app_error_reports._worst_status(["operational", "degraded", "outage"]) == "outage"


def test_hourly_buckets_include_zero_hours() -> None:
    buckets = app_error_reports.get_hourly_error_buckets(hours=3)
    assert len(buckets) >= 3
    assert all("hour_start" in bucket and "count" in bucket for bucket in buckets)


def test_public_status_shape(monkeypatch) -> None:
    monkeypatch.setattr(app_error_reports, "_check_supabase_ready", lambda: True)
    monkeypatch.setattr(app_error_reports, "_check_redis_ready", lambda: True)
    monkeypatch.setattr(app_error_reports, "_count_errors_since", lambda _since: 0)
    monkeypatch.setattr(app_error_reports, "get_hourly_error_buckets", lambda **_: [])

    payload = app_error_reports.get_public_status(bucket_hours=24)
    assert payload["overall_status"] == "operational"
    assert payload["status_url"] == "https://fitfo.app/status"
    assert "checked_at" in payload
