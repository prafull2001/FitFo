"""Swim intake, program creation and session logging — swim clients only.

Every entry point resolves the caller's roster row AND asserts their coach sells
the swim vertical, so a lift client hitting these endpoints gets 403 rather than
a swim surface. See docs/swim-vertical.md.
"""

from __future__ import annotations

import logging
from datetime import date, datetime, timezone
from typing import Any, Dict, List, Mapping, Optional

from app.services import coaching_client, coaching_programs, swim_program
from app.services.coaching_db import get_coaching_supabase

_LOG = logging.getLogger(__name__)

INTAKE_VERSION = 1

#: Steps the mobile intake walks, in order. Kept server-side so the recap and
#: any later web/coach view agree on what was asked.
INTAKE_STEPS = (
    "units",
    "ability",
    "times",
    "weakness",
    "goal",
    "strokes",
    "availability",
    "environment",
    "equipment",
    "recap",
)

_REQUIRED_FOR_COMPLETE = ("ability", "goal", "sessions_per_week")


class NotSwimClientError(PermissionError):
    """Raised when a non-swim client touches a swim endpoint."""


# ── Resolution / gating ───────────────────────────────────────────────────


def _coach_row(coach_id: Optional[str]) -> Optional[Dict[str, Any]]:
    if not coach_id:
        return None
    supa = get_coaching_supabase()
    for cols in ("id, name, handle, sport", "id, name, handle"):
        try:
            rows = (
                supa.table("coaching_coaches")
                .select(cols)
                .eq("id", coach_id)
                .limit(1)
                .execute()
                .data
                or []
            )
            return rows[0] if rows else None
        except Exception:  # noqa: BLE001 — `sport` migration may be pending
            if "sport" not in cols:
                raise
    return None


def coach_sport(coach_id: Optional[str]) -> str:
    """Vertical for a coach id. Unknown/unmigrated resolves to lift."""
    return swim_program.normalize_sport((_coach_row(coach_id) or {}).get("sport"))


def require_swim_client(profile_id: str) -> Dict[str, Any]:
    """The caller's roster row, or raise unless their coach sells swim."""
    client = coaching_client.get_client_by_profile(profile_id)
    if not client:
        raise PermissionError("not_linked")
    if coach_sport(client.get("coach_id")) != swim_program.SPORT_SWIM:
        raise NotSwimClientError("not_swim_client")
    return client


# ── Intake ────────────────────────────────────────────────────────────────


def get_swim_intake(client_id: str) -> Optional[Dict[str, Any]]:
    rows = (
        get_coaching_supabase()
        .table("coaching_swim_intake")
        .select("id, client_id, payload, completed_at, created_at, updated_at")
        .eq("client_id", client_id)
        .limit(1)
        .execute()
        .data
        or []
    )
    return rows[0] if rows else None


def _normalize_environments(raw: Any) -> List[str]:
    """Accept a legacy string or a list; return unique pool/open_water values."""
    if isinstance(raw, str):
        values = [raw] if raw.strip() else []
    elif isinstance(raw, (list, tuple)):
        values = [str(v) for v in raw]
    else:
        values = []
    out: List[str] = []
    for value in values:
        clean = value.strip().lower().replace(" ", "_").replace("-", "_")
        if clean in ("openwater",):
            clean = "open_water"
        if clean in ("pool", "open_water") and clean not in out:
            out.append(clean)
    return out or ["pool"]


def primary_environment(intake: Mapping[str, Any]) -> str:
    """Session builder uses one label; prefer pool when both are selected."""
    envs = _normalize_environments(intake.get("environment"))
    if envs == ["open_water"]:
        return "open_water"
    return "pool"


def normalize_intake_payload(body: Mapping[str, Any]) -> Dict[str, Any]:
    """Coerce the tap-driven answers into the stored shape.

    Unknown keys are preserved — the intake is editable later and we would
    rather keep an answer we don't yet read than drop it.
    """
    payload: Dict[str, Any] = {
        k: v for k, v in body.items() if k not in ("version", "completed")
    }
    payload["version"] = INTAKE_VERSION

    payload["unit"] = "m" if str(body.get("unit") or "").lower() in ("m", "meters", "metric") else "yd"
    try:
        payload["pool_length"] = int(body.get("pool_length") or 25)
    except (TypeError, ValueError):
        payload["pool_length"] = 25
    try:
        payload["sessions_per_week"] = max(1, min(6, int(body.get("sessions_per_week") or 3)))
    except (TypeError, ValueError):
        payload["sessions_per_week"] = 3
    try:
        payload["session_minutes"] = max(20, min(120, int(body.get("session_minutes") or 45)))
    except (TypeError, ValueError):
        payload["session_minutes"] = 45

    payload["environment"] = _normalize_environments(body.get("environment"))

    for key in ("strokes", "equipment", "weakness"):
        raw = body.get(key)
        if isinstance(raw, str):
            payload[key] = [raw] if raw.strip() else []
        elif isinstance(raw, (list, tuple)):
            payload[key] = [str(v).strip() for v in raw if str(v or "").strip()]
        else:
            payload[key] = []

    times = body.get("times")
    payload["times"] = (
        {str(k): str(v).strip() for k, v in times.items() if str(v or "").strip()}
        if isinstance(times, Mapping)
        else {}
    )
    return payload


def _is_complete(payload: Mapping[str, Any]) -> bool:
    return all(str(payload.get(key) or "").strip() for key in _REQUIRED_FOR_COMPLETE)


def save_swim_intake(
    client_id: str,
    body: Mapping[str, Any],
    *,
    now: Optional[datetime] = None,
) -> Dict[str, Any]:
    """Insert or update the client's swim intake. Returns the stored row."""
    payload = normalize_intake_payload(body)
    stamp = (now or datetime.now(timezone.utc)).isoformat()
    complete = _is_complete(payload) and bool(body.get("completed", True))

    record: Dict[str, Any] = {
        "client_id": client_id,
        "payload": payload,
        "updated_at": stamp,
    }
    if complete:
        record["completed_at"] = stamp

    supa = get_coaching_supabase()
    existing = get_swim_intake(client_id)
    if existing:
        res = (
            supa.table("coaching_swim_intake")
            .update(record)
            .eq("client_id", client_id)
            .execute()
        )
    else:
        res = supa.table("coaching_swim_intake").insert(record).execute()
    rows = res.data or []
    return rows[0] if rows else {**record, "id": (existing or {}).get("id")}


# ── Program ───────────────────────────────────────────────────────────────


def _program_name(intake: Mapping[str, Any]) -> str:
    goal = str(intake.get("goal") or "").strip()
    return f"Swim block — {goal}" if goal else "Swim block"


def ensure_swim_program(
    client_id: str,
    coach_id: str,
    intake: Mapping[str, Any],
    *,
    start_date: Optional[str] = None,
) -> Optional[Dict[str, Any]]:
    """Build and assign the client's 4-week swim block if they don't have one.

    Week 1 is revealed; weeks 2–4 persist locked and unlock one at a time
    through the existing week-reveal mechanics.
    """
    existing = coaching_programs._active_program(client_id)
    if existing and swim_program.is_swim_program(existing):
        return existing

    block = swim_program.build_swim_block(intake)
    return coaching_programs.create_program(
        coach_id,
        name=_program_name(intake),
        weeks=block["weeks"],
        client_id=client_id,
        status="active",
        start_date=start_date or date.today().isoformat(),
        metadata=block["metadata"],
        sport=swim_program.SPORT_SWIM,
    )


def submit_swim_intake(
    profile_id: str,
    body: Mapping[str, Any],
) -> Dict[str, Any]:
    """Save intake and, once complete, build the client's first swim block."""
    client = require_swim_client(profile_id)
    client_id = str(client["id"])
    row = save_swim_intake(client_id, body)

    program: Optional[Dict[str, Any]] = None
    if row.get("completed_at"):
        # Mirror lift intake so app gates (blocking intake, coach-tab tip) clear.
        if not client.get("intake_completed_at"):
            try:
                get_coaching_supabase().table("coaching_clients").update(
                    {
                        "intake_completed_at": row["completed_at"],
                        "source": "swim_intake",
                    }
                ).eq("id", client_id).execute()
            except Exception:  # noqa: BLE001 — intake row is already saved
                _LOG.exception(
                    "swim intake: failed to stamp intake_completed_at client=%s",
                    client_id,
                )
        payload = row.get("payload") if isinstance(row.get("payload"), Mapping) else {}
        try:
            program = ensure_swim_program(client_id, str(client["coach_id"]), payload)
        except Exception:  # noqa: BLE001 — intake must persist even if build fails
            _LOG.exception("swim program build failed client=%s", client_id)

    return {
        "ok": True,
        "client_id": client_id,
        "intake": row,
        "program_id": str(program["id"]) if program else None,
    }


# ── Session logs ──────────────────────────────────────────────────────────


SESSION_STATUSES = ("completed", "modified", "partial", "skipped")


def normalize_session_status(value: Any) -> str:
    """Completion status for a logged session. Unknown/absent reads completed."""
    status = str(value or "").strip().lower()
    return status if status in SESSION_STATUSES else "completed"


def log_swim_session(
    client_id: str,
    body: Mapping[str, Any],
    *,
    program_id: Optional[str] = None,
) -> Dict[str, Any]:
    """Record post-session status, recommended-vs-actual RPE, notes and volume."""

    def _num(value: Any, lo: float, hi: float) -> Optional[float]:
        try:
            return max(lo, min(hi, float(value)))
        except (TypeError, ValueError):
            return None

    status = normalize_session_status(body.get("status"))
    skipped = status == "skipped"

    record: Dict[str, Any] = {
        "client_id": client_id,
        "program_id": program_id,
        "week": int(body.get("week") or 1),
        "day": int(body.get("day") or 1),
        "status": status,
        "session_name": str(body.get("session_name") or "").strip() or None,
        # A missed session has no effort or volume to report — null them so a
        # re-log over an earlier entry can't leave stale numbers behind.
        "recommended_rpe": _num(body.get("recommended_rpe"), 1, 10),
        "actual_rpe": None if skipped else _num(body.get("actual_rpe"), 1, 10),
        "completed_distance": None,
        "distance_unit": None,
        "notes": str(body.get("notes") or "").strip() or None,
        "completed_at": datetime.now(timezone.utc).isoformat(),
    }
    distance = body.get("completed_distance")
    if not skipped and distance is not None:
        try:
            record["completed_distance"] = max(0, int(distance))
        except (TypeError, ValueError):
            pass
    unit = str(body.get("distance_unit") or "").lower()
    if not skipped and unit in ("yd", "m"):
        record["distance_unit"] = unit

    supa = get_coaching_supabase()
    existing = (
        supa.table("coaching_swim_session_logs")
        .select("id")
        .eq("client_id", client_id)
        .eq("week", record["week"])
        .eq("day", record["day"])
        .limit(1)
        .execute()
        .data
        or []
    )
    if existing:
        res = (
            supa.table("coaching_swim_session_logs")
            .update(record)
            .eq("id", existing[0]["id"])
            .execute()
        )
    else:
        res = supa.table("coaching_swim_session_logs").insert(record).execute()
    rows = res.data or []
    return rows[0] if rows else record


_LOG_COLS = (
    "id, program_id, week, day, session_name, recommended_rpe, actual_rpe, "
    "completed_distance, distance_unit, notes, completed_at"
)
# ``status`` ships in 236_swim_session_log_status.sql. Selected behind a
# fallback so an unapplied migration degrades to "completed" rather than
# breaking the plan screen.
_LOG_COLS_WITH_STATUS = f"{_LOG_COLS}, status"


def list_swim_session_logs(client_id: str, *, limit: int = 30) -> List[Dict[str, Any]]:
    supa = get_coaching_supabase()
    rows: List[Dict[str, Any]] = []
    for cols in (_LOG_COLS_WITH_STATUS, _LOG_COLS):
        try:
            rows = (
                supa.table("coaching_swim_session_logs")
                .select(cols)
                .eq("client_id", client_id)
                .order("completed_at", desc=True)
                .limit(limit)
                .execute()
                .data
                or []
            )
            break
        except Exception:  # noqa: BLE001
            if cols == _LOG_COLS:
                raise
    return [{**row, "status": normalize_session_status(row.get("status"))} for row in rows]
