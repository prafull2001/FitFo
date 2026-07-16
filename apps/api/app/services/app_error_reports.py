"""Client error reports — store, email support, power the public status page."""

from __future__ import annotations

import logging
import os
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Mapping, Optional
from urllib.parse import quote

from app.services.email_send import EmailNotConfiguredError, email_configured, send_email
from app.services.supabase_db import get_supabase

_LOG = logging.getLogger(__name__)

SUPPORT_EMAIL = "support@fitfo.app"
_STATUS_URL = "https://fitfo.app/status"

# Thresholds for auto-degrading mobile-app status on the status page.
_DEGRADED_ERRORS_PER_HOUR = 5
_OUTAGE_ERRORS_PER_HOUR = 25


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


def _truncate(value: Optional[str], limit: int) -> Optional[str]:
    if not value:
        return None
    text = str(value).strip()
    if not text:
        return None
    return text[:limit]


def _check_supabase_ready() -> bool:
    url = (os.environ.get("SUPABASE_URL") or "").strip()
    key = (os.environ.get("SUPABASE_SERVICE_ROLE_KEY") or "").strip()
    return bool(url and key)


def _check_redis_ready() -> bool:
    broker = (os.environ.get("CELERY_BROKER_URL") or "").strip()
    if not broker:
        return True
    try:
        from redis import Redis
        from urllib.parse import urlparse

        parsed = urlparse(broker)
        db = int(parsed.path.lstrip("/") or 0) if parsed.path and parsed.path != "/" else 0
        kwargs: dict = {
            "host": parsed.hostname or "localhost",
            "port": parsed.port or 6379,
            "db": db,
            "socket_connect_timeout": 2,
            "socket_timeout": 2,
        }
        if parsed.password:
            kwargs["password"] = parsed.password
        if parsed.scheme == "rediss":
            kwargs["ssl"] = True
            kwargs["ssl_cert_reqs"] = None
        return bool(Redis(**kwargs).ping())
    except Exception:
        return False


def _count_errors_since(since: datetime) -> int:
    supa = get_supabase()
    rows = (
        supa.table("app_error_reports")
        .select("id")
        .gte("created_at", since.isoformat())
        .limit(5000)
        .execute()
        .data
        or []
    )
    return len(rows)


def _count_rows_since(table: str, timestamp_column: str, since: datetime) -> int:
    rows = (
        get_supabase()
        .table(table)
        .select("id")
        .gte(timestamp_column, since.isoformat())
        .limit(10000)
        .execute()
        .data
        or []
    )
    return len(rows)


def _get_health_activity(*, hours: int = 24) -> Dict[str, Any]:
    """Best-effort activity signals; old deployments remain safely optimistic."""
    since = _utc_now() - timedelta(hours=hours)
    metrics: Dict[str, Any] = {
        "api_requests": None,
        "api_server_errors": None,
        "successful_logins": None,
        "workouts_logged": None,
        "nutrition_logged": None,
    }
    try:
        rows = (
            get_supabase()
            .table("system_health_hourly")
            .select("api_requests,api_server_errors,successful_logins")
            .gte("hour_start", since.isoformat())
            .limit(1000)
            .execute()
            .data
            or []
        )
        for key in ("api_requests", "api_server_errors", "successful_logins"):
            metrics[key] = sum(int(row.get(key) or 0) for row in rows)
    except Exception:
        _LOG.info("System health request metrics are not available yet", exc_info=True)

    try:
        metrics["workouts_logged"] = _count_rows_since(
            "completed_workouts", "completed_at", since
        )
    except Exception:
        _LOG.info("Workout health metric unavailable", exc_info=True)

    try:
        metrics["nutrition_logged"] = _count_rows_since(
            "coaching_nutrition_logs", "logged_at", since
        )
    except Exception:
        _LOG.info("Nutrition health metric unavailable", exc_info=True)
    return metrics


def calculate_health_score(
    *, overall_status: str, activity: Mapping[str, Any], app_errors: int
) -> float:
    """Return an optimistic but evidence-based 0–10 platform health score."""
    api_requests = int(activity.get("api_requests") or 0)
    api_server_errors = int(activity.get("api_server_errors") or 0)
    if api_requests > 0:
        api_health = max(0.0, 1.0 - (api_server_errors / api_requests))
    else:
        api_health = 0.995

    successful_actions = sum(
        int(activity.get(key) or 0)
        for key in ("successful_logins", "workouts_logged", "nutrition_logged")
    )
    if app_errors <= 0:
        experience_health = 0.98
    else:
        error_share = app_errors / max(25, successful_actions + app_errors)
        experience_health = max(0.1, 1.0 - (error_share * 3.0))

    score = 10.0 * ((api_health * 0.72) + (experience_health * 0.28))
    if overall_status == "maintenance":
        score = min(score, 8.8)
    elif overall_status == "degraded":
        score = min(score, 7.9)
    elif overall_status == "outage":
        score = min(score, 3.0)
    return round(max(0.0, min(10.0, score)), 1)


def _mobile_app_live_status() -> str:
    last_hour = _count_errors_since(_utc_now() - timedelta(hours=1))
    if last_hour >= _OUTAGE_ERRORS_PER_HOUR:
        return "outage"
    if last_hour >= _DEGRADED_ERRORS_PER_HOUR:
        return "degraded"
    return "operational"


def _api_live_status() -> str:
    db_ok = _check_supabase_ready()
    if not db_ok:
        return "outage"
    redis_ok = _check_redis_ready()
    if not redis_ok:
        return "degraded"
    return "operational"


def _worst_status(statuses: List[str]) -> str:
    rank = {"operational": 0, "maintenance": 1, "degraded": 2, "outage": 3}
    return max(statuses, key=lambda s: rank.get(s, 0))


def get_hourly_error_buckets(*, hours: int = 168) -> List[Dict[str, Any]]:
    """Return one bucket per hour (UTC), oldest first."""
    hours = max(1, min(hours, 24 * 14))
    since = _utc_now() - timedelta(hours=hours - 1)
    since = since.replace(minute=0, second=0, microsecond=0)

    supa = get_supabase()
    rows = (
        supa.table("app_error_reports")
        .select("created_at")
        .gte("created_at", since.isoformat())
        .order("created_at", desc=False)
        .limit(10000)
        .execute()
        .data
        or []
    )

    counts: Dict[str, int] = defaultdict(int)
    for row in rows:
        created = row.get("created_at")
        if not created:
            continue
        try:
            dt = datetime.fromisoformat(str(created).replace("Z", "+00:00"))
        except ValueError:
            continue
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        hour_key = dt.astimezone(timezone.utc).replace(minute=0, second=0, microsecond=0).isoformat()
        counts[hour_key] += 1

    buckets: List[Dict[str, Any]] = []
    cursor = since
    end = _utc_now().replace(minute=0, second=0, microsecond=0)
    while cursor <= end:
        key = cursor.isoformat()
        buckets.append({"hour_start": key, "count": counts.get(key, 0)})
        cursor += timedelta(hours=1)
    return buckets


def get_public_status(*, bucket_hours: int = 168) -> Dict[str, Any]:
    api_status = _api_live_status()
    mobile_status = _mobile_app_live_status()
    overall = _worst_status([api_status, mobile_status])
    buckets = get_hourly_error_buckets(hours=bucket_hours)
    now = _utc_now()
    last_hour = _count_errors_since(now - timedelta(hours=1))
    last_24h = _count_errors_since(now - timedelta(hours=24))
    last_7d = _count_errors_since(now - timedelta(days=7))
    activity = _get_health_activity(hours=24)
    health_score = calculate_health_score(
        overall_status=overall,
        activity=activity,
        app_errors=last_24h,
    )

    return {
        "overall_status": overall,
        "status_url": _STATUS_URL,
        "live_checks": {
            "api": api_status,
            "mobile-app": mobile_status,
        },
        "error_buckets": buckets,
        "error_totals": {
            "last_hour": last_hour,
            "last_24h": last_24h,
            "last_7d": last_7d,
        },
        "health_score": {
            "score": health_score,
            "window_hours": 24,
            "signals": {**activity, "app_errors": last_24h},
        },
        "checked_at": now.isoformat(),
    }


def _notify_support_email(row: Mapping[str, Any]) -> bool:
    if not email_configured():
        _LOG.warning("app error report stored but email not configured")
        return False

    reported_at = row.get("created_at") or _utc_now().isoformat()
    error_type = row.get("error_type") or "unknown"
    subject = f"[FitFo App Error] {error_type}"

    lines = [
        "A user hit the app error screen and chose to notify support automatically.",
        "",
        f"Error type: {error_type}",
        f"Reported at: {reported_at}",
        f"App version: {row.get('app_version') or 'unknown'}",
        f"Platform: {row.get('platform') or 'unknown'}",
        f"Device: {row.get('device_model') or 'unknown'} ({row.get('device_os_version') or 'unknown OS'})",
        f"Approximate area: {row.get('approximate_area') or 'unknown'}",
    ]
    if row.get("user_id"):
        lines.append(f"User ID: {row.get('user_id')}")
    if row.get("user_name"):
        lines.append(f"User name: {row.get('user_name')}")
    if row.get("user_email"):
        lines.append(f"User email: {row.get('user_email')}")
    if not row.get("user_id") and not row.get("user_email"):
        lines.append("User: anonymous (crashed before sign-in loaded)")
    if row.get("error_message"):
        lines.append("")
        lines.append(f"Message: {row.get('error_message')}")
    if row.get("error_stack"):
        lines.append("")
        lines.append("Stack trace:")
        lines.append(str(row.get("error_stack")))

    body = "\n".join(lines)
    html = "<br>".join(lines)

    contact_email = str(row.get("user_email") or "").strip()
    if contact_email:
        mail_subject = quote(f"FitFo — about the error you ran into ({error_type})")
        mailto = f"mailto:{contact_email}?subject={mail_subject}"
        body += f"\n\nEmail this user: {mailto}"
        html += (
            '<br><br>'
            f'<a href="{mailto}" '
            'style="display:inline-block;padding:10px 16px;background:#FF6F22;'
            'color:#151515;font-weight:bold;text-decoration:none;border-radius:8px">'
            f'Email {contact_email}</a>'
        )

    reply_to = contact_email or SUPPORT_EMAIL
    try:
        send_email(
            to=SUPPORT_EMAIL,
            subject=subject,
            html=html,
            text=body,
            reply_to=reply_to,
        )
        return True
    except Exception:
        _LOG.exception("failed to email support for app error report")
        return False


def submit_app_error_report(
    *,
    error_type: str,
    error_message: Optional[str] = None,
    error_stack: Optional[str] = None,
    app_version: Optional[str] = None,
    platform: Optional[str] = None,
    device_model: Optional[str] = None,
    device_os_version: Optional[str] = None,
    approximate_area: Optional[str] = None,
    user_id: Optional[str] = None,
    user_email: Optional[str] = None,
    user_name: Optional[str] = None,
    user_agent: Optional[str] = None,
    notify_support: bool = False,
) -> Dict[str, Any]:
    payload = {
        "error_type": _truncate(error_type, 120) or "unknown",
        "error_message": _truncate(error_message, 2000),
        "error_stack": _truncate(error_stack, 8000),
        "app_version": _truncate(app_version, 40),
        "platform": _truncate(platform, 20),
        "device_model": _truncate(device_model, 120),
        "device_os_version": _truncate(device_os_version, 80),
        "approximate_area": _truncate(approximate_area, 160),
        "user_id": user_id or None,
        "user_email": _truncate(user_email, 254),
        "user_name": _truncate(user_name, 160),
        "user_agent": _truncate(user_agent, 500),
        "support_notified": False,
    }

    supa = get_supabase()
    result = supa.table("app_error_reports").insert(payload).execute()
    row = (result.data or [{}])[0]

    emailed = False
    if notify_support:
        emailed = _notify_support_email(row)
        if emailed and row.get("id"):
            supa.table("app_error_reports").update({"support_notified": True}).eq(
                "id", row["id"]
            ).execute()

    return {
        "ok": True,
        "id": row.get("id"),
        "support_notified": emailed,
        "status_url": _STATUS_URL,
    }
