"""Reliability & developer punchlist for the admin data board.

This is the section an on-call/on-duty developer opens when something is
broken, so it degrades more aggressively — and more explicitly — than any
other board section:

  * All of the number-crunching (client errors, API health, push funnel, job
    health, webhook health) lives in the `board_reliability_metrics` SQL
    function (sql/222_board_reliability.sql) and goes dark as one unit if
    that migration hasn't been applied yet.
  * Two blocks are deliberately NOT dependent on that RPC, because they are
    the two things a developer needs most when the board itself is broken:
      - `version_adoption` calls the already-shipped
        `user_app_activity.get_app_version_adoption()` (which itself calls
        the pre-existing `admin_app_version_breakdown` RPC), independent of
        migration 222.
      - `migration_drift` never touches `board_reliability_metrics` at all.
        It reads `apps/api/sql/*.sql` off disk for migrations >= 210, infers
        each file's "marker" table or function, and probes for that marker
        directly against Supabase — the same missing-table detection idiom
        `schema_migrations.is_missing_table_error` uses for tables, extended
        with an equivalent missing-function check for RPCs. This is exactly
        the fallback the spec calls for ("probe for each board RPC's
        existence instead") and it is what lets this function correctly
        report migration 222 itself as unapplied — a check that depends on
        222's own RPC could never do that.

Every public entry point in this module is wrapped so it cannot raise; the
worst case is a block reporting `available: False` with a human-readable
reason, never a 500.
"""

from __future__ import annotations

import logging
import re
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from app.services import board_rpc, user_app_activity
from app.services.schema_migrations import is_missing_table_error
from app.services.supabase_db import get_supabase
from app.services.board_window import normalize_board_days

logger = logging.getLogger(__name__)

_SQL_DIR = Path(__file__).resolve().parent.parent.parent / "sql"

# Only recent migrations are worth drift-checking. Older ones are safely
# assumed applied (this app has been live for a while); scanning everything
# back to migration 001 risks false positives from tables that were later
# renamed or dropped by a subsequent migration. 210 is where the brief's known
# drift set (210, 211, 212, the ten 213-222 board migrations) starts.
_MIGRATION_DRIFT_FLOOR = 210

_MIGRATION_FILE_RE = re.compile(r"^(\d+)_([A-Za-z0-9_]+)\.sql$")
_TABLE_MARKER_RE = re.compile(r"create table if not exists public\.(\w+)", re.IGNORECASE)
_FUNCTION_MARKER_RE = re.compile(r"create or replace function public\.(\w+)", re.IGNORECASE)

_SEVERITY_WEIGHT = {"critical": 4, "high": 3, "medium": 2, "low": 1}
_SEVERITY_RANK = {"critical": 0, "high": 1, "medium": 2, "low": 3}

RANKING_FORMULA = (
    "users affected x severity weight (critical=4, high=3, medium=2, low=1); "
    "unapplied migrations are pinned above everything else because a missing "
    "migration blacks out whole cards downstream, which outranks any single "
    "finding those cards would otherwise surface."
)

DATA_QUALITY_GAPS: List[Dict[str, str]] = [
    {
        "area": "API health",
        "gap": "No request latency of any kind is recorded.",
        "why": "system_health_hourly (150_system_health_metrics.sql) has exactly "
        "four columns: hour_start, api_requests, api_server_errors, "
        "successful_logins. There is no latency column anywhere in the schema, "
        "so p95/p50 latency cannot be computed, not even approximately.",
        "fix": "Have app/services/system_health_metrics.py track a duration "
        "histogram (or at minimum a running sum + count for a mean, plus a few "
        "fixed latency buckets) alongside the existing request/error counters.",
    },
    {
        "area": "API health",
        "gap": "No per-endpoint/path breakdown — only global request/error totals.",
        "why": "observe_api_response() in system_health_metrics.py aggregates "
        "into one bucket per hour with no path dimension, so \"worst endpoints\" "
        "cannot be produced from this table.",
        "fix": "Add a normalized route-template dimension (e.g. "
        "'/coaching/clients/{id}', not the raw path, to keep cardinality "
        "bounded) to the hourly aggregate, or a separate per-route counters "
        "table.",
    },
    {
        "area": "API health",
        "gap": "\"Uptime\" is an error-rate proxy, not a real availability check.",
        "why": "There is no synthetic heartbeat/ping monitor anywhere in this "
        "codebase. `api_healthy_hours_pct` on this board is the share of hours "
        "with a server-error rate under 1% (hours with zero traffic count as "
        "healthy) — a reasonable proxy, but it cannot see an outage that "
        "produces no traffic at all (e.g. the process is down and nothing "
        "reaches it).",
        "fix": "Add an external or internal synthetic uptime check (a cron "
        "hitting /health from outside the API process) and persist its result.",
    },
    {
        "area": "Push delivery",
        "gap": "\"Delivered\" means Expo accepted the push, not that a device "
        "received it.",
        "why": "expo_push.send_push() stores Expo's ticket response "
        "(status: 'ok'/'error' per token) in notification_log.expo_response. "
        "Expo's separate push-receipts API (which confirms actual delivery a "
        "few minutes later) is never called anywhere in this codebase.",
        "fix": "Poll Expo's receipts endpoint a few minutes after each send and "
        "record the result against the notification_log row.",
    },
    {
        "area": "Push delivery",
        "gap": "No history of invalid/expired push tokens.",
        "why": "delete_expo_push_token() and prune_expo_push_tokens_for_user() "
        "in supabase_db.py delete dead tokens immediately with no audit trail, "
        "so \"how many tokens went bad this window\" cannot be reconstructed "
        "after the fact. This board can only report the current share of users "
        "with zero valid tokens, not the churn rate of tokens over time.",
        "fix": "Log deletions to an append-only table (or soft-delete with a "
        "reason + deleted_at column) before removing the row.",
    },
    {
        "area": "Webhooks",
        "gap": "No received/failed ledger for any inbound webhook.",
        "why": "coaching_stripe_events is the only inbound-webhook table in the "
        "codebase that persists anything, and it only inserts a row AFTER "
        "coaching_webhook_handlers.handle_stripe_event finishes without "
        "raising — a processing failure leaves zero trace (Stripe will retry "
        "and may still succeed later, silently). Resend, Sendblue, Telnyx, "
        "Whop, and RevenueCat webhook routers do not write to any table at "
        "all; they only log.",
        "fix": "Insert a row at receipt time (before processing) with a status "
        "column flipped to 'processed'/'failed' at the end, for every webhook "
        "router, so failures and backlog become visible.",
    },
    {
        "area": "Background jobs",
        "gap": "\"Ran in this window\" is anchored on job creation, not "
        "execution.",
        "why": "coaching_migration_jobs has no started_at column at all, and "
        "several other queues only have created_at/updated_at rather than a "
        "true started_at/finished_at pair, so a job created weeks ago that "
        "finally fails today does not count against today's failure rate.",
        "fix": "Add started_at/finished_at to every job table that is missing "
        "one so job health can be windowed by actual execution time.",
    },
    {
        "area": "Client errors",
        "gap": "Crash-free-user-rate is approximated against total registered "
        "users, not active users.",
        "why": "The natural denominator (distinct active users) lives in "
        "user_daily_activity, added by migration 212 — which is itself one of "
        "the migrations this board commonly finds unapplied. Depending on it "
        "directly would make board_reliability_metrics fail to even install "
        "until 212 is applied, taking every other block on this card down "
        "with it, so this function uses `profiles` (always present) instead.",
        "fix": "Once migration 212 is applied and user_daily_activity has "
        "accumulated a full window of history, switch the denominator to "
        "distinct active users for a true crash-free rate.",
    },
    {
        "area": "Migrations",
        "gap": "There is no persisted \"migrations applied\" ledger.",
        "why": "schema_migrations.py's _PENDING_MIGRATIONS is a hardcoded "
        "dev-bootstrap list, not a record of what actually ran against this "
        "database. This board infers drift by guessing one representative "
        "table/function per SQL file and probing for it — a heuristic that "
        "misses pure alter/drop/index-only migrations with no new table or "
        "function to check for.",
        "fix": "Adopt a real migration-tracking table (one row per applied "
        "filename + timestamp), written by whatever applies migrations, so "
        "drift detection becomes a simple set difference instead of a "
        "heuristic.",
    },
]


def _num(value: Any) -> Optional[float]:
    if value is None:
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def _int(value: Any) -> Optional[int]:
    if value is None:
        return None
    try:
        return int(value)
    except (TypeError, ValueError):
        return None


def _series(value: Any) -> List[Dict[str, Any]]:
    """Normalize a {label, value} jsonb series into a list, dropping bad rows."""
    if not isinstance(value, list):
        return []
    out: List[Dict[str, Any]] = []
    for row in value:
        if not isinstance(row, dict):
            continue
        label = row.get("label")
        val = _num(row.get("value"))
        if label is None or val is None:
            continue
        out.append({"label": str(label), "value": val})
    return out


def _api_series(value: Any) -> List[Dict[str, Any]]:
    """Normalize the richer {label, requests, errors, error_rate} series."""
    if not isinstance(value, list):
        return []
    out: List[Dict[str, Any]] = []
    for row in value:
        if not isinstance(row, dict):
            continue
        label = row.get("label")
        if label is None:
            continue
        out.append(
            {
                "label": str(label),
                "requests": _int(row.get("requests")) or 0,
                "errors": _int(row.get("errors")) or 0,
                "error_rate": _num(row.get("error_rate")),
            }
        )
    return out


def _dict_list(value: Any) -> List[Dict[str, Any]]:
    if not isinstance(value, list):
        return []
    return [row for row in value if isinstance(row, dict)]


def _call_metrics_rpc(window: int) -> Tuple[Optional[Dict[str, Any]], Optional[str]]:
    """Call board_reliability_metrics. Never raises; returns (row, error)."""
    try:
        result = board_rpc.call("board_reliability_metrics", {"p_days": window})
    except Exception as exc:
        logger.warning("board_reliability_metrics RPC failed: %s", exc)
        return None, str(exc)

    row: Any = result.data
    if isinstance(row, list):
        row = row[0] if row else None
    if not isinstance(row, dict):
        return None, "board_reliability_metrics RPC returned no usable row"
    return row, None


# ---------------------------------------------------------------------------
# Blocks derived from the single RPC row.
# ---------------------------------------------------------------------------


def _build_client_errors(row: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    if row is None:
        return {"available": False, "error_series": [], "top_errors": [], "errors_by_version": []}
    return {
        "available": True,
        "errors_total": _int(row.get("errors_total")) or 0,
        "prior_errors_total": _int(row.get("prior_errors_total")) or 0,
        "errors_users_affected": _int(row.get("errors_users_affected")) or 0,
        "prior_errors_users_affected": _int(row.get("prior_errors_users_affected")) or 0,
        "active_users_window": _int(row.get("active_users_window")) or 0,
        "prior_active_users_window": _int(row.get("prior_active_users_window")) or 0,
        "crash_free_user_rate": _num(row.get("crash_free_user_rate")),
        "prior_crash_free_user_rate": _num(row.get("prior_crash_free_user_rate")),
        "error_series": _series(row.get("error_series")),
        "top_errors": _dict_list(row.get("top_errors")),
        "errors_by_version": _dict_list(row.get("errors_by_version")),
    }


def _build_api_health(row: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    if row is None:
        return {"available": False, "api_health_series": []}
    return {
        "available": True,
        "api_requests_total": _int(row.get("api_requests_total")) or 0,
        "prior_api_requests_total": _int(row.get("prior_api_requests_total")) or 0,
        "api_server_errors_total": _int(row.get("api_server_errors_total")) or 0,
        "prior_api_server_errors_total": _int(row.get("prior_api_server_errors_total")) or 0,
        "api_error_rate_pct": _num(row.get("api_error_rate_pct")),
        "prior_api_error_rate_pct": _num(row.get("prior_api_error_rate_pct")),
        "api_health_series": _api_series(row.get("api_health_series")),
        "api_hours_with_data": _int(row.get("api_hours_with_data")) or 0,
        "api_healthy_hours_pct": _num(row.get("api_healthy_hours_pct")),
        "prior_api_healthy_hours_pct": _num(row.get("prior_api_healthy_hours_pct")),
    }


def _build_push_funnel(row: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    if row is None:
        return {"available": False}
    return {
        "available": True,
        "push_scheduled": _int(row.get("push_scheduled")) or 0,
        "push_sent": _int(row.get("push_sent")) or 0,
        "push_delivered": _int(row.get("push_delivered")) or 0,
        "push_opened": _int(row.get("push_opened")) or 0,
        "prior_push_scheduled": _int(row.get("prior_push_scheduled")) or 0,
        "prior_push_sent": _int(row.get("prior_push_sent")) or 0,
        "prior_push_delivered": _int(row.get("prior_push_delivered")) or 0,
        "prior_push_opened": _int(row.get("prior_push_opened")) or 0,
        "push_users_total": _int(row.get("push_users_total")) or 0,
        "push_users_with_token": _int(row.get("push_users_with_token")) or 0,
        "push_users_without_token_pct": _num(row.get("push_users_without_token_pct")),
    }


def _build_job_health(row: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    if row is None:
        return {"available": False, "job_health": []}
    return {
        "available": True,
        "jobs_runs_total": _int(row.get("jobs_runs_total")) or 0,
        "jobs_failed_total": _int(row.get("jobs_failed_total")) or 0,
        "jobs_failure_rate_pct": _num(row.get("jobs_failure_rate_pct")),
        "prior_jobs_runs_total": _int(row.get("prior_jobs_runs_total")) or 0,
        "prior_jobs_failed_total": _int(row.get("prior_jobs_failed_total")) or 0,
        "prior_jobs_failure_rate_pct": _num(row.get("prior_jobs_failure_rate_pct")),
        "job_health": _dict_list(row.get("job_health")),
    }


def _build_webhook_health(row: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    if row is None:
        return {"available": False, "webhook_health": []}
    return {
        "available": True,
        "webhook_processed_total": _int(row.get("webhook_processed_total")) or 0,
        "prior_webhook_processed_total": _int(row.get("prior_webhook_processed_total")) or 0,
        "webhook_health": _dict_list(row.get("webhook_health")),
    }


# ---------------------------------------------------------------------------
# Version adoption — independent of the RPC above by design (see module
# docstring). Joins against errors_by_version when available.
# ---------------------------------------------------------------------------

_FLAG_MIN_COHORT = 20
_FLAG_MIN_AFFECTED_SHARE = 0.05
_FLAG_MIN_AFFECTED_ABS = 3


def _build_version_adoption(
    window: int, errors_by_version: List[Dict[str, Any]]
) -> Dict[str, Any]:
    try:
        adoption = user_app_activity.get_app_version_adoption(window)
    except Exception as exc:
        logger.warning("board_reliability: get_app_version_adoption failed: %s", exc)
        return {"available": False, "versions": [], "flagged_versions": []}

    if not isinstance(adoption, dict) or not adoption.get("available"):
        return {**(adoption or {}), "available": False, "versions": [], "flagged_versions": []}

    error_map: Dict[str, Dict[str, Any]] = {}
    for entry in errors_by_version or []:
        if not isinstance(entry, dict):
            continue
        ver = str(entry.get("app_version") or "")
        if ver:
            error_map[ver] = entry

    versions: List[Dict[str, Any]] = []
    flagged: List[Dict[str, Any]] = []
    for v in adoption.get("versions") or []:
        if not isinstance(v, dict):
            continue
        ver = str(v.get("app_version") or "")
        users = int(v.get("users") or 0)
        err = error_map.get(ver)
        occurrences = int(err.get("occurrences") or 0) if err else 0
        users_affected = int(err.get("users_affected") or 0) if err else 0
        enriched = {
            **v,
            "error_occurrences": occurrences,
            "error_users_affected": users_affected,
        }
        versions.append(enriched)
        if (
            users >= _FLAG_MIN_COHORT
            and users_affected >= max(_FLAG_MIN_AFFECTED_ABS, round(users * _FLAG_MIN_AFFECTED_SHARE))
        ):
            flagged.append(enriched)

    flagged.sort(key=lambda item: item.get("error_users_affected", 0), reverse=True)
    return {**adoption, "versions": versions, "flagged_versions": flagged}


# ---------------------------------------------------------------------------
# Migration drift — entirely independent of board_reliability_metrics.
# ---------------------------------------------------------------------------


def _discover_recent_migrations() -> List[Dict[str, Any]]:
    """Read apps/api/sql/*.sql off disk and pick one checkable marker per file.

    Fully dynamic: any future NNN_board_whatever.sql lands in this list
    automatically the moment it exists on disk, without needing this module
    updated. A file with no `create table if not exists public.X` or
    `create or replace function public.Y` (e.g. a pure alter-table migration)
    has no marker to probe and is skipped — that limitation is itself listed
    in DATA_QUALITY_GAPS.
    """
    out: List[Dict[str, Any]] = []
    try:
        paths = sorted(_SQL_DIR.glob("*.sql"))
    except Exception:
        logger.warning("board_reliability: could not list sql directory", exc_info=True)
        return out

    for path in paths:
        match = _MIGRATION_FILE_RE.match(path.name)
        if not match:
            continue
        number = int(match.group(1))
        if number < _MIGRATION_DRIFT_FLOOR:
            continue
        try:
            text = path.read_text(encoding="utf-8", errors="ignore")
        except Exception:
            continue

        table_match = _TABLE_MARKER_RE.search(text)
        if table_match:
            marker_kind, marker_name = "table", table_match.group(1)
        else:
            func_match = _FUNCTION_MARKER_RE.search(text)
            if not func_match:
                continue
            marker_kind, marker_name = "function", func_match.group(1)

        out.append(
            {
                "number": number,
                "filename": path.name,
                "marker_kind": marker_kind,
                "marker_name": marker_name,
            }
        )
    return sorted(out, key=lambda item: item["number"])


def _is_missing_function_error(exc: BaseException) -> bool:
    text = str(exc).lower()
    return (
        "pgrst202" in text
        or "could not find the function" in text
        or ("schema cache" in text and "function" in text)
    )


def _probe_table(supa: Any, table: str) -> Optional[bool]:
    try:
        supa.table(table).select("id").limit(1).execute()
        return True
    except Exception as exc:
        if is_missing_table_error(exc, table):
            return False
        logger.debug("board_reliability: inconclusive table probe for %s: %s", table, exc)
        return None


def _probe_function(supa: Any, name: str) -> Optional[bool]:
    # Never execute board_* aggregations just to check migration drift — those
    # are the RPCs that have timed out and starved the PostgREST pool.
    if (name or "").startswith("board_"):
        return None
    try:
        supa.rpc(name, {"p_days": 1}).execute()
        return True
    except Exception as exc:
        if _is_missing_function_error(exc):
            return False
        # Exists but errored for some other reason (a real bug, bad data) —
        # that still means the migration is applied.
        return True


def _build_migration_drift() -> Dict[str, Any]:
    migrations = _discover_recent_migrations()
    if not migrations:
        return {
            "available": True,
            "checked": 0,
            "inconclusive": 0,
            "unapplied": [],
            "unapplied_count": 0,
        }

    try:
        supa = get_supabase()
    except Exception as exc:
        return {
            "available": False,
            "reason": f"Supabase client unavailable: {exc}",
            "unapplied": [],
            "unapplied_count": 0,
        }

    unapplied: List[Dict[str, Any]] = []
    inconclusive = 0
    for m in migrations:
        try:
            if m["marker_kind"] == "table":
                exists = _probe_table(supa, m["marker_name"])
            else:
                exists = _probe_function(supa, m["marker_name"])
        except Exception:
            exists = None
        if exists is False:
            unapplied.append(
                {
                    "migration": m["number"],
                    "filename": m["filename"],
                    "marker_kind": m["marker_kind"],
                    "marker_name": m["marker_name"],
                }
            )
        elif exists is None:
            inconclusive += 1

    unapplied.sort(key=lambda item: item["migration"])
    return {
        "available": True,
        "checked": len(migrations),
        "inconclusive": inconclusive,
        "unapplied": unapplied,
        "unapplied_count": len(unapplied),
    }


# ---------------------------------------------------------------------------
# Punchlist — synthesises every block above into one ranked list.
# ---------------------------------------------------------------------------


def _punchlist_row(
    *, severity: str, area: str, finding: str, action: str, evidence_count: int, rank_score: float
) -> Dict[str, Any]:
    return {
        "severity": severity,
        "area": area,
        "finding": finding,
        "action": action,
        "evidence_count": evidence_count,
        "rank_score": rank_score,
    }


def _build_punchlist(
    *,
    migration_drift: Dict[str, Any],
    client_errors: Dict[str, Any],
    version_adoption: Dict[str, Any],
    job_health: Dict[str, Any],
    api_health: Dict[str, Any],
    push_funnel: Dict[str, Any],
) -> List[Dict[str, Any]]:
    rows: List[Dict[str, Any]] = []

    # 1. Unapplied migrations always sort first — see RANKING_FORMULA.
    for m in (migration_drift.get("unapplied") or [])[:10]:
        rows.append(
            _punchlist_row(
                severity="critical",
                area="Migrations",
                finding=f"sql/{m['filename']} is not applied to this database "
                f"({m['marker_kind']} `{m['marker_name']}` not found).",
                action=f"Run apps/api/sql/{m['filename']} in the Supabase SQL editor.",
                evidence_count=1,
                rank_score=1_000_000 - m["migration"],
            )
        )

    # 2. Top error signatures, ranked by users affected.
    for e in (client_errors.get("top_errors") or [])[:15]:
        users_affected = int(e.get("users_affected") or 0)
        if users_affected <= 0:
            continue
        severity = "critical" if users_affected >= 50 else "high" if users_affected >= 10 else "medium"
        rows.append(
            _punchlist_row(
                severity=severity,
                area="Client errors",
                finding=(
                    f"{e.get('error_type')} on v{e.get('app_version')}/{e.get('platform')} "
                    f"({e.get('area')}) hit {users_affected} user(s), {e.get('occurrences')} time(s)."
                ),
                action="Reproduce from the message signature + screen area, ship a fix, "
                "confirm it stops appearing in the next window's breakdown.",
                evidence_count=int(e.get("occurrences") or 0),
                rank_score=users_affected * _SEVERITY_WEIGHT[severity],
            )
        )

    # 3. App versions with a large cohort and a disproportionate error share.
    for v in (version_adoption.get("flagged_versions") or [])[:10]:
        users = int(v.get("users") or 0)
        users_affected = int(v.get("error_users_affected") or 0)
        severity = "critical" if users >= 100 else "high"
        rows.append(
            _punchlist_row(
                severity=severity,
                area="Version adoption",
                finding=(
                    f"{users} user(s) are on app version {v.get('app_version')} "
                    f"({v.get('platform')}), of which {users_affected} have hit a "
                    "client error this window."
                ),
                action="Investigate whether this version has a known crash; consider "
                "a forced-update prompt or an expedited hotfix release.",
                evidence_count=int(v.get("error_occurrences") or 0),
                rank_score=users_affected * _SEVERITY_WEIGHT[severity],
            )
        )

    # 4. Job queues in trouble: high failure rate or a long-stuck job.
    for j in job_health.get("job_health") or []:
        if not isinstance(j, dict):
            continue
        queue = j.get("queue")
        failure_rate = _num(j.get("failure_rate_pct"))
        runs = int(j.get("runs") or 0)
        if failure_rate is not None and runs >= 3 and failure_rate >= 20:
            severity = "critical" if failure_rate >= 50 else "high"
            rows.append(
                _punchlist_row(
                    severity=severity,
                    area="Background jobs",
                    finding=f"`{queue}` failed {failure_rate:.0f}% of {runs} run(s) this window.",
                    action=f"Check recent failures in `{queue}` (error_message/error column) "
                    "for a common cause before it silently piles up.",
                    evidence_count=int(j.get("failed") or 0),
                    rank_score=int(j.get("failed") or 0) * _SEVERITY_WEIGHT[severity],
                )
            )
        stuck_hours = _num(j.get("oldest_stuck_hours"))
        if stuck_hours is not None and stuck_hours >= 48:
            severity = "critical" if stuck_hours >= 168 else "high"
            rows.append(
                _punchlist_row(
                    severity=severity,
                    area="Background jobs",
                    finding=f"`{queue}` has a job stuck in a non-terminal state for "
                    f"{stuck_hours:.0f} hours (id {j.get('oldest_stuck_id')}).",
                    action=f"Inspect and manually resolve or requeue that `{queue}` row — "
                    "it is not going to finish on its own.",
                    evidence_count=1,
                    rank_score=stuck_hours * _SEVERITY_WEIGHT[severity],
                )
            )

    # 5. API error rate.
    if api_health.get("available"):
        rate = _num(api_health.get("api_error_rate_pct"))
        requests = int(api_health.get("api_requests_total") or 0)
        if rate is not None and requests >= 20 and rate >= 1.0:
            severity = "critical" if rate >= 5 else "high"
            rows.append(
                _punchlist_row(
                    severity=severity,
                    area="API health",
                    finding=f"API server-error rate is {rate:.2f}% across "
                    f"{requests} request(s) this window.",
                    action="Check recent deploys and error logs for the endpoint(s) "
                    "driving 5xx responses.",
                    evidence_count=int(api_health.get("api_server_errors_total") or 0),
                    rank_score=int(api_health.get("api_server_errors_total") or 0)
                    * _SEVERITY_WEIGHT[severity],
                )
            )

    # 6. Push reachability.
    if push_funnel.get("available"):
        pct = _num(push_funnel.get("push_users_without_token_pct"))
        total = int(push_funnel.get("push_users_total") or 0)
        if pct is not None and total >= 20 and pct >= 40:
            severity = "high" if pct >= 60 else "medium"
            without = round(total * pct / 100)
            rows.append(
                _punchlist_row(
                    severity=severity,
                    area="Push delivery",
                    finding=f"{pct:.0f}% of users ({without} of {total}) have no valid "
                    "push token — they are unreachable for re-engagement pushes.",
                    action="Audit the push-permission prompt flow and re-registration "
                    "on app foreground; an unreachable user is a retention problem.",
                    evidence_count=without,
                    rank_score=without * _SEVERITY_WEIGHT[severity],
                )
            )

    rows.sort(key=lambda r: (-r["rank_score"], _SEVERITY_RANK.get(r["severity"], 9)))
    for row in rows:
        row.pop("rank_score", None)
    return rows[:30]


def get_reliability_board(*, days: int = 30) -> Dict[str, Any]:
    """Reliability & developer punchlist. Never raises.

    Aggregation for most blocks lives in `board_reliability_metrics`
    (sql/222_board_reliability.sql) and goes dark as one unit if that
    migration is not applied. `version_adoption` and `migration_drift` are
    independent of it by design — see the module docstring — so they keep
    working even then, which is the whole point of this section.
    """
    window = normalize_board_days(days)

    row, rpc_error = _call_metrics_rpc(window)

    try:
        client_errors = _build_client_errors(row)
    except Exception:
        logger.exception("board_reliability: client_errors block crashed")
        client_errors = {"available": False}

    try:
        api_health = _build_api_health(row)
    except Exception:
        logger.exception("board_reliability: api_health block crashed")
        api_health = {"available": False}

    try:
        push_funnel = _build_push_funnel(row)
    except Exception:
        logger.exception("board_reliability: push_funnel block crashed")
        push_funnel = {"available": False}

    try:
        job_health = _build_job_health(row)
    except Exception:
        logger.exception("board_reliability: job_health block crashed")
        job_health = {"available": False, "job_health": []}

    try:
        webhook_health = _build_webhook_health(row)
    except Exception:
        logger.exception("board_reliability: webhook_health block crashed")
        webhook_health = {"available": False, "webhook_health": []}

    try:
        version_adoption = _build_version_adoption(window, client_errors.get("errors_by_version") or [])
    except Exception:
        logger.exception("board_reliability: version_adoption block crashed")
        version_adoption = {"available": False, "versions": [], "flagged_versions": []}

    try:
        migration_drift = _build_migration_drift()
    except Exception:
        logger.exception("board_reliability: migration_drift block crashed")
        migration_drift = {"available": False, "unapplied": [], "unapplied_count": 0}

    try:
        punchlist = _build_punchlist(
            migration_drift=migration_drift,
            client_errors=client_errors,
            version_adoption=version_adoption,
            job_health=job_health,
            api_health=api_health,
            push_funnel=push_funnel,
        )
    except Exception:
        logger.exception("board_reliability: punchlist synthesis crashed")
        punchlist = []

    timed_out = bool(rpc_error) and board_rpc.is_timeout_error(rpc_error)
    return {
        "available": True,
        "days": window,
        "source": "supabase",
        "metrics_degraded": row is None,
        "metrics_degraded_reason": rpc_error if row is None else None,
        # Negative-cache timeout so the section cache / warm path does not
        # immediately re-run the heavy RPC after a statement cancel.
        "cache_negative": timed_out,
        "unavailable_reason": rpc_error if timed_out else None,
        "client_errors": client_errors,
        "api_health": api_health,
        "push_funnel": push_funnel,
        "job_health": job_health,
        "webhook_health": webhook_health,
        "version_adoption": version_adoption,
        "migration_drift": migration_drift,
        "data_quality_gaps": DATA_QUALITY_GAPS,
        "punchlist": punchlist,
        "ranking_formula": RANKING_FORMULA,
    }
