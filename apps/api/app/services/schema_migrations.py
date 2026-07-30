"""Best-effort schema bootstrap for local/dev API startup."""

from __future__ import annotations

import logging
import os
from pathlib import Path

_LOG = logging.getLogger(__name__)

_SQL_DIR = Path(__file__).resolve().parent.parent.parent / "sql"

_PENDING_MIGRATIONS: tuple[tuple[str, str], ...] = (
    ("friend_requests", "111_friend_requests.sql"),
    ("show_on_live_leaderboard", "112_live_leaderboard_visibility.sql"),
    ("system_health_hourly", "150_system_health_metrics.sql"),
    ("community_channels", "152_free_community.sql"),
    ("community_chat_messages", "176_community_chat.sql"),
    ("community_chat_reports", "177_community_chat_moderation.sql"),
    ("coaching_daily_checkins_pulse", "186_daily_checkin_columns.sql"),
    ("developer_applications", "190_developer_applications.sql"),
    ("user_app_activity", "194_user_app_activity.sql"),
    ("coaching_offer_tier", "197_coaching_offer_tier.sql"),
    ("coaching_entitlement_tier", "199_coaching_entitlement_tier.sql"),
    ("community_programming_intakes", "204_community_programming.sql"),
    (
        "community_program_change_requests",
        "205_community_program_change_requests.sql",
    ),
    ("daily_checkins", "208_general_daily_checkins.sql"),
    ("community_post_comments", "210_viral_social_feed.sql"),
    ("profile_streak_freezes", "211_streak_freeze.sql"),
    ("user_daily_activity", "212_community_growth_metrics.sql"),
    ("discord_announcement_log", "229_discord_announcements.sql"),
    ("campaign_send_log", "231_campaigns.sql"),
)


def is_missing_table_error(exc: BaseException, table: str) -> bool:
    text = str(exc).lower()
    needle = table.lower()
    return needle in text and (
        "pgrst205" in text
        or "schema cache" in text
        or "could not find the table" in text
        or "does not exist" in text
    )


def missing_table_http_detail(table: str, migration_file: str) -> str:
    return (
        f"Database migration required. Run apps/api/sql/{migration_file} "
        f"in the Supabase SQL editor (missing table: {table})."
    )


def _resolve_db_url() -> str | None:
    for key in ("SUPABASE_DB_URL", "DATABASE_URL", "POSTGRES_URL"):
        value = (os.environ.get(key) or "").strip()
        if value:
            return value
    return None


def ensure_pending_schema() -> None:
    """Apply pending SQL files when a direct Postgres URL is configured."""
    if (os.environ.get("AUTO_APPLY_SQL_MIGRATIONS") or "").strip().lower() not in (
        "1",
        "true",
        "yes",
    ):
        return

    db_url = _resolve_db_url()
    if not db_url:
        _LOG.info(
            "AUTO_APPLY_SQL_MIGRATIONS is enabled but no SUPABASE_DB_URL is set; "
            "skipping schema bootstrap."
        )
        return

    try:
        import psycopg
    except ImportError:
        _LOG.warning(
            "AUTO_APPLY_SQL_MIGRATIONS is enabled but psycopg is not installed."
        )
        return

    for _marker, filename in _PENDING_MIGRATIONS:
        path = _SQL_DIR / filename
        if not path.is_file():
            _LOG.warning("Schema bootstrap file missing: %s", path)
            continue
        sql = path.read_text(encoding="utf-8").strip()
        if not sql:
            continue
        try:
            with psycopg.connect(db_url, autocommit=True) as conn:
                with conn.cursor() as cur:
                    cur.execute(sql)
            _LOG.info("Applied schema migration %s", filename)
        except Exception as exc:
            _LOG.warning("Failed to apply schema migration %s: %s", filename, exc)
