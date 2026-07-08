"""FitFo-owned Postgres: connection pool + idempotent schema migration.

Hard requirements from the plan:
  - Tables are created once, at process startup, never on the request path.
  - Schema is namespaced (`fitfo_planner_*`) so it can live safely alongside
    FitFo's own application tables in the same database.
  - Migration is safe to run on every deploy/restart (CREATE TABLE IF NOT
    EXISTS / CREATE INDEX IF NOT EXISTS only — no destructive statements).
"""

import logging
from contextlib import contextmanager
from typing import Generator

logger = logging.getLogger(__name__)

_engine = None


def get_engine():
    global _engine
    if _engine is not None:
        return _engine

    from app.config import DATABASE_URL

    if not DATABASE_URL:
        raise RuntimeError("DATABASE_URL is not configured.")

    from sqlalchemy import create_engine

    connect_args: dict = {}
    if "sslmode" not in DATABASE_URL and DATABASE_URL.startswith("postgres"):
        connect_args["sslmode"] = "require"

    _engine = create_engine(
        DATABASE_URL,
        pool_pre_ping=True,
        pool_size=10,
        max_overflow=20,
        connect_args=connect_args,
    )
    logger.info("fitfo-planner DB engine initialised.")
    return _engine


@contextmanager
def get_cursor() -> Generator:
    """Yield a psycopg2 cursor via the SQLAlchemy pool. Commits/rolls back automatically."""
    engine = get_engine()
    conn = engine.raw_connection()
    try:
        cur = conn.cursor()
        yield cur
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


# ---------------------------------------------------------------------------
# Schema (idempotent)
# ---------------------------------------------------------------------------

_SCHEMA_STATEMENTS = [
    """
    CREATE TABLE IF NOT EXISTS fitfo_planner_jobs (
        id                  TEXT PRIMARY KEY,
        status              TEXT NOT NULL DEFAULT 'queued',
        request             JSONB NOT NULL,
        progress            JSONB NOT NULL DEFAULT '{}'::jsonb,
        result              JSONB,
        errors              JSONB NOT NULL DEFAULT '[]'::jsonb,
        llm_calls_used      INTEGER NOT NULL DEFAULT 0,
        llm_calls_budget    INTEGER NOT NULL DEFAULT 0,
        idempotency_key     TEXT,
        created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        claimed_at          TIMESTAMPTZ,
        completed_at        TIMESTAMPTZ
    );
    """,
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_fitfo_planner_jobs_idempotency ON fitfo_planner_jobs (idempotency_key) WHERE idempotency_key IS NOT NULL;",
    "CREATE INDEX IF NOT EXISTS idx_fitfo_planner_jobs_status_created ON fitfo_planner_jobs (status, created_at);",
    """
    CREATE TABLE IF NOT EXISTS fitfo_planner_bucket_memo (
        fingerprint         TEXT PRIMARY KEY,
        recipes             JSONB NOT NULL,
        prompt_version      TEXT NOT NULL,
        allowlist_version   TEXT NOT NULL,
        created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        expires_at          TIMESTAMPTZ NOT NULL
    );
    """,
    "CREATE INDEX IF NOT EXISTS idx_fitfo_planner_bucket_memo_expires ON fitfo_planner_bucket_memo (expires_at);",
]


def migrate() -> None:
    """Create/upgrade the fitfo_planner_* schema. Safe to call on every startup."""
    with get_cursor() as cur:
        for stmt in _SCHEMA_STATEMENTS:
            cur.execute(stmt)
    logger.info("fitfo_planner_* schema migrated (idempotent).")


def purge_expired() -> int:
    """Delete expired bucket memo rows and old completed jobs. Call from the worker loop, not per-request."""
    from app.config import JOB_RESULT_TTL_DAYS

    deleted = 0
    with get_cursor() as cur:
        cur.execute("DELETE FROM fitfo_planner_bucket_memo WHERE expires_at < NOW()")
        deleted += cur.rowcount or 0
        cur.execute(
            """
            DELETE FROM fitfo_planner_jobs
            WHERE status IN ('completed', 'partial', 'failed')
              AND completed_at IS NOT NULL
              AND completed_at < NOW() - (%s || ' days')::interval
            """,
            (JOB_RESULT_TTL_DAYS,),
        )
        deleted += cur.rowcount or 0
    return deleted
