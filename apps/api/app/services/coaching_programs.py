"""Coach program assignment — the MVP "give a client a plan" surface.

A program row (coaching_programs) is either a reusable template (is_template=true,
client_id null) or a client-assigned plan (is_template=false, client_id set). The
plan content lives in the ``weeks`` jsonb:

    weeks: [
      { "week": 1, "label": "Foundation", "workouts": [
        { "day": 1, "name": "Lower body", "exercises": [
          { "name": "Back Squat", "sets": "4", "reps": "6-8", "notes": "RPE 7" }
        ] }
      ] }
    ]

A DB unique index enforces one active non-template program per client, so we
archive any existing active plan before activating a new one.
"""

from __future__ import annotations

from typing import Any, Dict, List, Optional

from app.services.coaching_db import get_coaching_supabase

PROGRAM_COLS = (
    "id, coach_id, client_id, name, description, status, is_template, weeks, "
    "assigned_at, start_date, created_at, version, metadata"
)


def list_client_programs(client_id: str) -> List[Dict[str, Any]]:
    """All non-template programs for a client (active first, newest first)."""
    res = (
        get_coaching_supabase()
        .table("coaching_programs")
        .select(PROGRAM_COLS)
        .eq("client_id", client_id)
        .eq("is_template", False)
        .order("created_at", desc=True)
        .execute()
    )
    rows = list(res.data or [])
    rows.sort(key=lambda r: (r.get("status") != "active", r.get("created_at") or ""), reverse=False)
    return rows


def list_templates(coach_id: str) -> List[Dict[str, Any]]:
    res = (
        get_coaching_supabase()
        .table("coaching_programs")
        .select(PROGRAM_COLS)
        .eq("coach_id", coach_id)
        .eq("is_template", True)
        .order("created_at", desc=True)
        .execute()
    )
    return list(res.data or [])


def get_program(program_id: str) -> Optional[Dict[str, Any]]:
    res = (
        get_coaching_supabase()
        .table("coaching_programs")
        .select(PROGRAM_COLS)
        .eq("id", program_id)
        .limit(1)
        .execute()
    )
    rows = res.data or []
    return rows[0] if rows else None


def _archive_active_for_client(client_id: str) -> None:
    """Keep the one-active-program-per-client invariant before activating a new one."""
    get_coaching_supabase().table("coaching_programs").update(
        {"status": "archived"}
    ).eq("client_id", client_id).eq("is_template", False).eq("status", "active").execute()


def create_program(
    coach_id: str,
    *,
    name: str,
    weeks: List[Dict[str, Any]],
    client_id: Optional[str] = None,
    is_template: bool = False,
    status: str = "active",
    description: Optional[str] = None,
    start_date: Optional[str] = None,
    metadata: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    is_assigned = bool(client_id) and not is_template
    if is_assigned and status == "active":
        _archive_active_for_client(client_id)  # type: ignore[arg-type]

    payload: Dict[str, Any] = {
        "coach_id": coach_id,
        "name": name,
        "weeks": weeks,
        "is_template": is_template,
        "status": "draft" if is_template else status,
    }
    if client_id and not is_template:
        payload["client_id"] = client_id
        payload["assigned_at"] = "now()"
    if description is not None:
        payload["description"] = description
    if start_date:
        payload["start_date"] = start_date
    if metadata is not None:
        payload["metadata"] = metadata

    res = get_coaching_supabase().table("coaching_programs").insert(payload).execute()
    if not res.data:
        raise RuntimeError("Failed to create program")
    return res.data[0]


def update_program(program_id: str, patch: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    """Patch an existing program. If activating it, archive the client's other actives."""
    if patch.get("status") == "active":
        existing = get_program(program_id)
        if existing and existing.get("client_id") and not existing.get("is_template"):
            _archive_active_for_client(existing["client_id"])

    res = (
        get_coaching_supabase()
        .table("coaching_programs")
        .update(patch)
        .eq("id", program_id)
        .execute()
    )
    rows = res.data or []
    return rows[0] if rows else None
