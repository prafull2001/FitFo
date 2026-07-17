"""Pull WHOOP records into our tables — initial backfill + webhook-driven sync.

Mappers (``map_recovery`` / ``map_sleep`` / ``map_cycle``) are pure functions
from a WHOOP API record to a DB column dict, so they're unit-testable against the
example payloads in the WHOOP OpenAPI spec.

WHOOP emits ``recovery.updated`` / ``sleep.updated`` webhooks but NOT a cycle
event, and a v2 ``recovery.updated`` carries the *sleep* UUID as its id. So on a
recovery event we resolve sleep → cycle and refresh recovery + that cycle
together, which keeps daily strain fresh without a dedicated cycle webhook.
"""

from __future__ import annotations

import logging
from datetime import datetime, timedelta, timezone
from typing import Any, Callable, Dict, Optional

from app.services import supabase_db, whoop_client, whoop_oauth

logger = logging.getLogger(__name__)

_BACKFILL_DAYS = 14


# ── Mappers: WHOOP API record → DB column dict ──────────────────────────────

def map_recovery(record: Dict[str, Any]) -> Dict[str, Any]:
    score = record.get("score") or {}
    return {
        "cycle_id": record.get("cycle_id"),
        "sleep_id": record.get("sleep_id"),
        "recovery_score": score.get("recovery_score"),
        "resting_heart_rate": score.get("resting_heart_rate"),
        "hrv_rmssd_milli": score.get("hrv_rmssd_milli"),
        "score_state": record.get("score_state"),
        "whoop_updated_at": record.get("updated_at"),
        "raw": record,
    }


def map_sleep(record: Dict[str, Any]) -> Dict[str, Any]:
    score = record.get("score") or {}
    stages = score.get("stage_summary") or {}
    return {
        "sleep_id": record.get("id"),
        "cycle_id": record.get("cycle_id"),
        "start_at": record.get("start"),
        "end_at": record.get("end"),
        "nap": bool(record.get("nap", False)),
        "score_state": record.get("score_state"),
        "sleep_performance_pct": score.get("sleep_performance_percentage"),
        "sleep_efficiency_pct": score.get("sleep_efficiency_percentage"),
        "sleep_consistency_pct": score.get("sleep_consistency_percentage"),
        "respiratory_rate": score.get("respiratory_rate"),
        "total_in_bed_time_milli": stages.get("total_in_bed_time_milli"),
        "total_awake_time_milli": stages.get("total_awake_time_milli"),
        "total_light_sleep_time_milli": stages.get("total_light_sleep_time_milli"),
        "total_slow_wave_sleep_time_milli": stages.get(
            "total_slow_wave_sleep_time_milli"
        ),
        "total_rem_sleep_time_milli": stages.get("total_rem_sleep_time_milli"),
        "sleep_cycle_count": stages.get("sleep_cycle_count"),
        "disturbance_count": stages.get("disturbance_count"),
        "whoop_updated_at": record.get("updated_at"),
        "raw": record,
    }


def map_cycle(record: Dict[str, Any]) -> Dict[str, Any]:
    score = record.get("score") or {}
    return {
        "cycle_id": record.get("id"),
        "start_at": record.get("start"),
        "end_at": record.get("end"),
        "score_state": record.get("score_state"),
        "strain": score.get("strain"),
        "kilojoule": score.get("kilojoule"),
        "average_heart_rate": score.get("average_heart_rate"),
        "max_heart_rate": score.get("max_heart_rate"),
        "whoop_updated_at": record.get("updated_at"),
        "raw": record,
    }


# ── Token helper: proactive refresh + one retry on an unexpected 401 ────────

def _authed_call(profile_id: str, fn: Callable[[str], Any]) -> Any:
    token = whoop_oauth.get_valid_access_token(profile_id)
    try:
        return fn(token)
    except whoop_client.WhoopUnauthorizedError:
        token = whoop_oauth.force_refresh_access_token(profile_id)
        return fn(token)


def _backfill_start() -> str:
    return (datetime.now(timezone.utc) - timedelta(days=_BACKFILL_DAYS)).isoformat()


# ── Backfill (on connect) ───────────────────────────────────────────────────

def backfill(profile_id: str) -> None:
    """Pull the last ~2 weeks of cycles, recovery, and sleep for a new connection.

    Each section is independent: one failing (e.g. a scope not granted) must not
    prevent the others from populating.
    """
    start = _backfill_start()

    def _section(label: str, list_fn, mapper, upsert_fn) -> None:
        try:
            records = _authed_call(profile_id, lambda t: list_fn(t, start=start))
            for record in records:
                upsert_fn(profile_id, mapper(record))
        except whoop_oauth.WhoopNotConnectedError:
            raise
        except Exception:  # noqa: BLE001 - one section failing is non-fatal
            logger.exception("whoop backfill %s failed for profile %s", label, profile_id)

    _section("cycles", whoop_client.list_cycles, map_cycle, supabase_db.upsert_whoop_cycle)
    _section(
        "recovery", whoop_client.list_recovery, map_recovery, supabase_db.upsert_whoop_recovery
    )
    _section("sleep", whoop_client.list_sleep, map_sleep, supabase_db.upsert_whoop_sleep)


# ── Webhook-driven sync ─────────────────────────────────────────────────────

def _sync_sleep(profile_id: str, sleep_id: str) -> None:
    record = _authed_call(profile_id, lambda t: whoop_client.get_sleep_by_id(t, sleep_id))
    supabase_db.upsert_whoop_sleep(profile_id, map_sleep(record))


def _sync_cycle(profile_id: str, cycle_id: int) -> None:
    record = _authed_call(profile_id, lambda t: whoop_client.get_cycle_by_id(t, cycle_id))
    supabase_db.upsert_whoop_cycle(profile_id, map_cycle(record))


def _sync_recovery_from_sleep(profile_id: str, sleep_id: str) -> None:
    # v2 recovery events give the sleep UUID; resolve sleep → cycle, then pull
    # recovery + that cycle (finalized strain) together.
    sleep = _authed_call(profile_id, lambda t: whoop_client.get_sleep_by_id(t, sleep_id))
    supabase_db.upsert_whoop_sleep(profile_id, map_sleep(sleep))
    cycle_id = sleep.get("cycle_id")
    if cycle_id is None:
        return
    recovery = _authed_call(
        profile_id, lambda t: whoop_client.get_recovery_for_cycle(t, cycle_id)
    )
    supabase_db.upsert_whoop_recovery(profile_id, map_recovery(recovery))
    _sync_cycle(profile_id, cycle_id)


def handle_webhook_event(profile_id: str, event_type: str, whoop_id: Any) -> None:
    """Apply a single WHOOP webhook event to this profile's stored data.

    ``whoop_id`` is the event's ``id`` field: a sleep UUID for sleep and (v2)
    recovery events. Workout events are ignored (out of scope for v1).
    """
    whoop_id = str(whoop_id)
    if event_type == "sleep.updated":
        _sync_sleep(profile_id, whoop_id)
    elif event_type == "sleep.deleted":
        supabase_db.delete_whoop_sleep(profile_id, whoop_id)
    elif event_type == "recovery.updated":
        _sync_recovery_from_sleep(profile_id, whoop_id)
    elif event_type == "recovery.deleted":
        supabase_db.delete_whoop_recovery_by_sleep_id(profile_id, whoop_id)
    else:
        logger.debug("whoop webhook: ignoring event_type=%s", event_type)
