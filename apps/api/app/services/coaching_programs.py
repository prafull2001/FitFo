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

import logging
from typing import Any, Callable, Dict, List, Mapping, Optional

from app.services.coaching_db import get_coaching_supabase

_LOG = logging.getLogger(__name__)

PROGRAM_COLS_BASE = (
    "id, coach_id, client_id, name, description, status, is_template, weeks, "
    "assigned_at, start_date, created_at, version, metadata, parent_program_id"
)
PROGRAM_COLS_WITH_UPDATED = f"{PROGRAM_COLS_BASE}, updated_at"
# ``sport`` is the vertical discriminator ('lift' | 'swim'), added by
# 235_swim_vertical.sql. NOT ``program_type`` — that holds the goal taxonomy.
PROGRAM_COLS_WITH_SPORT = f"{PROGRAM_COLS_WITH_UPDATED}, sport"
PROGRAM_COLS = PROGRAM_COLS_WITH_SPORT


def _is_missing_program_column_error(
    exc: Exception,
    column: str = "updated_at",
) -> bool:
    msg = str(exc).lower()
    return "42703" in msg or (
        column.lower() in msg and "does not exist" in msg
    )


def _normalize_program_row(row: Dict[str, Any]) -> Dict[str, Any]:
    out = dict(row)
    out.setdefault("updated_at", out.get("created_at"))
    # Pre-swim rows (and unmigrated DBs) are lift by definition.
    out.setdefault("sport", None)
    return out


def _normalize_program_rows(rows: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    return [_normalize_program_row(row) for row in rows]


def _execute_program_select(
    build_query: Callable[[str], Any],
) -> List[Dict[str, Any]]:
    """Select coaching_programs rows, dropping columns that aren't migrated yet."""
    last_exc: Optional[Exception] = None
    for cols in (PROGRAM_COLS_WITH_SPORT, PROGRAM_COLS_WITH_UPDATED, PROGRAM_COLS_BASE):
        try:
            res = build_query(cols).execute()
            return _normalize_program_rows(list(res.data or []))
        except Exception as exc:
            last_exc = exc
            if cols == PROGRAM_COLS_BASE or not _is_missing_program_column_error(exc):
                raise
            _LOG.warning(
                "coaching_programs select: dropping %s (migration pending?)",
                "sport (235)" if cols == PROGRAM_COLS_WITH_SPORT else "updated_at (116)",
            )
    if last_exc:
        raise last_exc
    return []


def _execute_program_select_one(
    build_query: Callable[[str], Any],
) -> Optional[Dict[str, Any]]:
    rows = _execute_program_select(build_query)
    return rows[0] if rows else None


def list_client_programs(client_id: str) -> List[Dict[str, Any]]:
    """All non-template programs for a client (active first, newest first)."""
    supa = get_coaching_supabase()
    rows = _execute_program_select(
        lambda cols: supa.table("coaching_programs")
        .select(cols)
        .eq("client_id", client_id)
        .eq("is_template", False)
        .order("created_at", desc=True)
    )
    rows.sort(key=lambda r: (r.get("status") != "active", r.get("created_at") or ""), reverse=False)
    return rows


def _active_program(client_id: str) -> Optional[Dict[str, Any]]:
    """The client's current assigned plan. Only ``active`` programs count."""
    programs = list_client_programs(client_id)
    return next((p for p in programs if p.get("status") == "active"), None)


def list_templates(coach_id: str) -> List[Dict[str, Any]]:
    """Templates a coach can start from: their own plus the global starter library.

    Global starters (``coach_id IS NULL``) are seeded by migration so a brand-new
    coach always has ready-made plans to assign or customize. They surface first.
    """
    supa = get_coaching_supabase()
    rows = _execute_program_select(
        lambda cols: supa.table("coaching_programs")
        .select(cols)
        .eq("is_template", True)
        .or_(f"coach_id.eq.{coach_id},coach_id.is.null")
        .order("created_at", desc=True)
    )
    # Global starters (coach_id None) first, then the coach's own templates.
    rows.sort(key=lambda r: (r.get("coach_id") is not None, r.get("created_at") or ""))
    return rows


def get_program(program_id: str) -> Optional[Dict[str, Any]]:
    supa = get_coaching_supabase()
    return _execute_program_select_one(
        lambda cols: supa.table("coaching_programs")
        .select(cols)
        .eq("id", program_id)
        .limit(1)
    )


def _archive_active_for_client(client_id: str) -> None:
    """Keep the one-active-program-per-client invariant before activating a new one."""
    get_coaching_supabase().table("coaching_programs").update(
        {"status": "archived"}
    ).eq("client_id", client_id).eq("is_template", False).eq("status", "active").execute()


def _run_post_assignment_hooks(client_id: str, assigned: Dict[str, Any]) -> None:
    """Best-effort side effects after a program row is inserted.

    The assignment itself already succeeded; superseding stale plan jobs and
    calendar sync are decoration and must never fail the assignment (the same
    contract update_program uses). Failures are logged, not raised.
    """
    try:
        from app.services.coaching_plan_delivery import supersede_pending_plan_jobs

        supersede_pending_plan_jobs(str(client_id))
    except Exception:  # noqa: BLE001 — assignment must succeed regardless
        _LOG.warning(
            "supersede_pending_plan_jobs failed for client %s", client_id, exc_info=True
        )
    try:
        from app.services.coaching_program_schedule import sync_calendar_for_client_program

        sync_calendar_for_client_program(str(client_id), assigned)
    except Exception:  # noqa: BLE001 — assignment must succeed regardless
        _LOG.warning(
            "calendar sync failed for client %s", client_id, exc_info=True
        )


def resolve_program_sport(
    *,
    coach_id: Optional[str] = None,
    sport: Optional[str] = None,
    weeks: Optional[List[Dict[str, Any]]] = None,
) -> Optional[str]:
    """Return ``'swim'`` when this program belongs on the swim vertical, else None.

    None means omit the column on insert (lift default). Explicit ``sport``,
    swim-shaped weeks, or a swim coach all stamp swim — so Nirv plans stay
    on SwimPlanScreen even if the editor forgets the field.
    """
    from app.services import swim_program

    if swim_program.normalize_sport(sport) == swim_program.SPORT_SWIM:
        return swim_program.SPORT_SWIM
    for week in weeks or []:
        if not isinstance(week, dict):
            continue
        for workout in week.get("workouts") or []:
            if swim_program.is_swim_workout(workout):
                return swim_program.SPORT_SWIM
    if coach_id:
        try:
            res = (
                get_coaching_supabase()
                .table("coaching_coaches")
                .select("sport")
                .eq("id", coach_id)
                .limit(1)
                .execute()
            )
            row = (res.data or [None])[0]
            if isinstance(row, dict) and swim_program.is_swim_coach(row):
                return swim_program.SPORT_SWIM
        except Exception:  # noqa: BLE001 — column may be unmigrated; treat as lift
            _LOG.debug("resolve_program_sport: coach sport lookup failed", exc_info=True)
    return None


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
    sport: Optional[str] = None,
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
    # Vertical discriminator. Left off entirely for lift so the insert shape is
    # byte-identical to before on every existing caller.
    resolved_sport = resolve_program_sport(coach_id=coach_id, sport=sport, weeks=weeks)
    if resolved_sport:
        payload["sport"] = resolved_sport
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
    assigned = res.data[0]
    if is_assigned:
        _run_post_assignment_hooks(str(client_id), assigned)
    return assigned


def assign_template_to_client(
    coach_id: str,
    *,
    template_id: str,
    client_id: str,
    start_date: Optional[str] = None,
    name: Optional[str] = None,
) -> Dict[str, Any]:
    """Server-side: clone a template into an active program for a client.

    The clone (``weeks`` payload, name) happens here on the backend rather than
    in the browser so assignment scales and stays consistent. We record
    ``parent_program_id`` so the assigned copy keeps lineage back to the
    template. Archives the client's current active program first.
    """
    template = get_program(template_id)
    if template is None or not template.get("is_template"):
        raise LookupError("template_not_found")
    template_coach = template.get("coach_id")
    if template_coach is not None and str(template_coach) != str(coach_id):
        # A coach may assign their own templates or the global starter library
        # (coach_id is null), but never another coach's private templates.
        raise PermissionError("not_your_template")

    weeks = template.get("weeks") or []

    _archive_active_for_client(client_id)

    payload: Dict[str, Any] = {
        "coach_id": coach_id,
        "client_id": client_id,
        "name": (name or template.get("name") or "Program").strip(),
        "description": template.get("description"),
        "weeks": weeks,
        "is_template": False,
        "status": "active",
        "parent_program_id": template_id,
        "assigned_at": "now()",
    }
    resolved_sport = resolve_program_sport(
        coach_id=coach_id,
        sport=template.get("sport"),
        weeks=weeks if isinstance(weeks, list) else None,
    )
    if resolved_sport:
        payload["sport"] = resolved_sport
    if start_date:
        payload["start_date"] = start_date

    res = get_coaching_supabase().table("coaching_programs").insert(payload).execute()
    if not res.data:
        raise RuntimeError("Failed to assign program")
    assigned = res.data[0]
    _run_post_assignment_hooks(client_id, assigned)
    return assigned


def list_active_client_ids(coach_id: str) -> List[str]:
    """The coach's community for broadcast: every roster client that isn't gone.

    We exclude only clients who've clearly left (archived / cancelled / inactive)
    so paused or trialing members still receive a broadcast program.
    """
    res = (
        get_coaching_supabase()
        .table("coaching_clients")
        .select("id, status")
        .eq("coach_id", coach_id)
        .execute()
    )
    gone = {"archived", "cancelled", "canceled", "inactive", "deleted"}
    return [
        r["id"]
        for r in (res.data or [])
        if r.get("id") and (r.get("status") or "active").lower() not in gone
    ]


def bulk_assign(
    coach_id: str,
    *,
    client_ids: List[str],
    template_id: Optional[str] = None,
    name: Optional[str] = None,
    weeks: Optional[List[Dict[str, Any]]] = None,
    description: Optional[str] = None,
    start_date: Optional[str] = None,
    sport: Optional[str] = None,
) -> Dict[str, Any]:
    """Assign one plan to many clients at once — the community broadcast.

    The source is either an existing template (``template_id``, cloned with
    lineage) or an inline plan from the editor (``name`` + ``weeks``). Each
    client's current active program is archived before the new one activates,
    exactly like single assignment. Per-client failures are collected rather
    than aborting the whole broadcast.
    """
    parent_program_id: Optional[str] = None
    template_sport: Optional[str] = None
    if template_id:
        template = get_program(template_id)
        if template is None or not template.get("is_template"):
            raise LookupError("template_not_found")
        template_coach = template.get("coach_id")
        if template_coach is not None and str(template_coach) != str(coach_id):
            raise PermissionError("not_your_template")
        weeks = template.get("weeks") or []
        name = (name or template.get("name") or "Program").strip()
        if description is None:
            description = template.get("description")
        parent_program_id = template_id
        template_sport = template.get("sport")
    else:
        if not name or not name.strip():
            raise ValueError("name_required")
        name = name.strip()
        weeks = weeks or []

    resolved_sport = resolve_program_sport(
        coach_id=coach_id,
        sport=sport or template_sport,
        weeks=weeks if isinstance(weeks, list) else None,
    )

    supa = get_coaching_supabase()
    assigned: List[Dict[str, Any]] = []
    failed: List[str] = []
    for cid in client_ids:
        try:
            _archive_active_for_client(cid)
            payload: Dict[str, Any] = {
                "coach_id": coach_id,
                "client_id": cid,
                "name": name,
                "description": description,
                "weeks": weeks,
                "is_template": False,
                "status": "active",
                "assigned_at": "now()",
            }
            if parent_program_id:
                payload["parent_program_id"] = parent_program_id
            if start_date:
                payload["start_date"] = start_date
            if resolved_sport:
                payload["sport"] = resolved_sport
            res = supa.table("coaching_programs").insert(payload).execute()
            if res.data:
                _run_post_assignment_hooks(str(cid), res.data[0])
                assigned.append(res.data[0])
            else:
                failed.append(cid)
        except Exception:  # noqa: BLE001 — keep broadcasting, report failures
            failed.append(cid)

    return {
        "name": name,
        "assigned_count": len(assigned),
        "failed_count": len(failed),
        "failed_client_ids": failed,
    }


def _is_phone_like_label(value: str) -> bool:
    """True when a stored 'name' is really a phone (common for waitlist leads)."""
    text = (value or "").strip()
    if not text:
        return False
    digits = "".join(ch for ch in text if ch.isdigit())
    if len(digits) < 7 or len(digits) > 15:
        return False
    compact = "".join(ch for ch in text if ch not in " ()-+.")
    return compact.isdigit() and (len(digits) / max(1, len(text.replace(" ", "")))) >= 0.7


_GENERIC_CLIENT_NAMES = frozenset(
    {
        "fitfo user",
        "fitfo client",
        "fitfo member",
        "apple user",
        "icloud user",
        "client",
        "member",
        "user",
    }
)


def _is_generic_client_name(value: str) -> bool:
    return value.strip().lower() in _GENERIC_CLIENT_NAMES


def _client_display_name(
    row: Mapping[str, Any], profile: Optional[Mapping[str, Any]] = None
) -> str:
    """Show a real client name first; a linked FitFo username is the fallback."""
    for key in ("preferred_name", "name"):
        value = str(row.get(key) or "").strip()
        if value and not _is_phone_like_label(value) and not _is_generic_client_name(value):
            return value
    profile = profile or {}
    full_name = str(profile.get("full_name") or "").strip()
    if full_name and not _is_generic_client_name(full_name):
        return full_name
    username = str(
        profile.get("username") or row.get("username") or ""
    ).strip().lstrip("@")
    if username and not _is_generic_client_name(username):
        return username
    email = str(row.get("email") or profile.get("email") or "").strip()
    if email:
        domain = email.split("@", 1)[-1].lower() if "@" in email else ""
        if domain in {"app.fitfo"} or domain.endswith("privaterelay.appleid.com"):
            return "Client"
        local = email.split("@", 1)[0].strip()
        if local and not _is_phone_like_label(local):
            return local.replace(".", " ").replace("_", " ").replace("+", " ")
        return email
    return "Client"


def list_coach_program_library(coach_id: str) -> Dict[str, Any]:
    """Programs this coach created: saved community templates and per-client plans."""
    from collections import defaultdict

    supa = get_coaching_supabase()

    templates = _execute_program_select(
        lambda cols: supa.table("coaching_programs")
        .select(cols)
        .eq("coach_id", coach_id)
        .eq("is_template", True)
        .neq("status", "archived")
        .order("created_at", desc=True)
    )

    client_programs = _execute_program_select(
        lambda cols: supa.table("coaching_programs")
        .select(cols)
        .eq("coach_id", coach_id)
        .eq("is_template", False)
        .neq("status", "archived")
        .order("created_at", desc=True)
    )

    broadcast_groups: Dict[tuple, List[Dict[str, Any]]] = defaultdict(list)
    for program in client_programs:
        created = str(program.get("created_at") or "")[:16]
        key = (str(program.get("name") or "").strip(), created)
        broadcast_groups[key].append(program)

    broadcast_ids: set[str] = set()
    community_broadcasts: List[Dict[str, Any]] = []
    for group in broadcast_groups.values():
        client_ids = {str(p.get("client_id")) for p in group if p.get("client_id")}
        if len(client_ids) < 2:
            continue
        representative = group[0]
        for program in group:
            pid = program.get("id")
            if pid:
                broadcast_ids.add(str(pid))
        community_broadcasts.append(
            {
                **representative,
                "client_count": len(client_ids),
                "is_broadcast": True,
            }
        )

    community_broadcasts.sort(
        key=lambda row: str(row.get("created_at") or ""),
        reverse=True,
    )

    client_ids = sorted(
        {
            str(p.get("client_id"))
            for p in client_programs
            if p.get("client_id") and str(p.get("id")) not in broadcast_ids
        }
    )
    clients_by_id: Dict[str, Dict[str, Any]] = {}
    if client_ids:
        roster = (
            supa.table("coaching_clients")
            .select("id, profile_id, name, preferred_name, email")
            .in_("id", client_ids)
            .execute()
            .data
            or []
        )
        clients_by_id = {str(row["id"]): row for row in roster if row.get("id")}

    profiles_by_id: Dict[str, Dict[str, Any]] = {}
    profile_ids = sorted(
        {
            str(row.get("profile_id"))
            for row in clients_by_id.values()
            if row.get("profile_id")
        }
    )
    if profile_ids:
        try:
            profiles = (
                supa.table("profiles")
                .select("id, full_name, username")
                .in_("id", profile_ids)
                .execute()
                .data
                or []
            )
            profiles_by_id = {
                str(profile["id"]): profile for profile in profiles if profile.get("id")
            }
        except Exception as exc:  # noqa: BLE001 - names still fall back to roster fields
            _LOG.debug("failed to load linked profile labels: %s", exc)

    by_client_map: Dict[str, List[Dict[str, Any]]] = defaultdict(list)
    for program in client_programs:
        pid = str(program.get("id") or "")
        cid = program.get("client_id")
        if not cid or pid in broadcast_ids:
            continue
        by_client_map[str(cid)].append(program)

    client_sections: List[Dict[str, Any]] = []
    nutrition_by_client: Dict[str, Dict[str, Any]] = {}
    if client_ids:
        from app.services import coaching_nutrition_service

        nutrition_by_client = coaching_nutrition_service.list_nutrition_status_for_clients(client_ids)
    for cid, programs in by_client_map.items():
        roster_row = clients_by_id.get(cid, {"id": cid})
        profile = profiles_by_id.get(str(roster_row.get("profile_id") or ""))
        client_sections.append(
            {
                "client_id": cid,
                "client_name": _client_display_name(roster_row, profile),
                "programs": programs,
                "nutrition": nutrition_by_client.get(cid)
                or {
                    "has_targets": False,
                    "has_guidance": False,
                    "has_meal_plan": False,
                    "meal_plan_days": 0,
                    "status": "none",
                },
            }
        )
    client_sections.sort(key=lambda row: str(row.get("client_name") or "").lower())

    return {
        "community": templates + community_broadcasts,
        "clients": client_sections,
    }


def record_program_version(
    program_id: str,
    *,
    weeks: List[Dict[str, Any]],
    source: str = "coach_manual_edit",
    instruction: Optional[str] = None,
    diff: Optional[List[Dict[str, Any]]] = None,
    warnings: Optional[List[str]] = None,
    created_by: Optional[str] = None,
) -> Optional[Dict[str, Any]]:
    """Append a snapshot of ``weeks`` to coaching_program_versions.

    Best-effort and never raises into the caller — version history must not block
    a save. ``source`` is one of ai_generated | coach_ai_edit | coach_manual_edit
    | system_generated.

    TODO: wire this into the apply paths so each save is recorded:
      - coaching_coach.edit_plan_review / update_program (PATCH) → coach_ai_edit
        or coach_manual_edit (thread the AI edit_id/instruction/diff through the
        PATCH request so we can attribute AI edits precisely)
      - coaching_plan_delivery.generate_plan_draft → system_generated
      - create_program (AI wizard publish) → ai_generated
    """
    try:
        supa = get_coaching_supabase()
        existing = (
            supa.table("coaching_program_versions")
            .select("version_number")
            .eq("program_id", program_id)
            .order("version_number", desc=True)
            .limit(1)
            .execute()
        )
        last = (existing.data or [{}])[0].get("version_number") or 0
        payload: Dict[str, Any] = {
            "program_id": program_id,
            "version_number": int(last) + 1,
            "weeks": weeks,
            "source": source,
        }
        if instruction is not None:
            payload["instruction"] = instruction
        if diff is not None:
            payload["diff"] = diff
        if warnings is not None:
            payload["warnings"] = warnings
        if created_by is not None:
            payload["created_by"] = created_by
        res = supa.table("coaching_program_versions").insert(payload).execute()
        return res.data[0] if res.data else None
    except Exception:  # noqa: BLE001 — version history is best-effort
        return None


def _program_ids_to_archive(coach_id: str, program: Mapping[str, Any]) -> List[str]:
    """Archive one program, or every row in a community broadcast group."""
    program_id = str(program["id"])
    if program.get("is_template"):
        return [program_id]

    created = str(program.get("created_at") or "")[:16]
    name = str(program.get("name") or "").strip()
    rows = (
        get_coaching_supabase()
        .table("coaching_programs")
        .select("id, client_id, created_at, name")
        .eq("coach_id", coach_id)
        .eq("is_template", False)
        .eq("name", name)
        .execute()
        .data
        or []
    )
    group = [
        str(row["id"])
        for row in rows
        if str(row.get("created_at") or "")[:16] == created and row.get("id")
    ]
    client_ids = {
        str(row.get("client_id"))
        for row in rows
        if str(row.get("created_at") or "")[:16] == created and row.get("client_id")
    }
    if len(client_ids) >= 2 and program_id in group:
        return group
    return [program_id]


def archive_program_for_coach(coach_id: str, program_id: str) -> None:
    """Soft-delete a saved program (and any linked pending-review job)."""
    from app.services import coaching_plan_delivery

    program = get_program(program_id)
    if not program:
        raise LookupError("program_not_found")
    if str(program.get("coach_id") or "") != str(coach_id):
        raise PermissionError("not_your_program")

    supa = get_coaching_supabase()
    for pid in _program_ids_to_archive(coach_id, program):
        supa.table("coaching_programs").update({"status": "archived"}).eq("id", pid).execute()
        jobs = (
            supa.table("coaching_plan_jobs")
            .select("id")
            .eq("program_id", pid)
            .eq("status", "pending_review")
            .execute()
            .data
            or []
        )
        for job in jobs:
            coaching_plan_delivery.dismiss_plan_review(
                coach_id, str(job["id"]), skip_program_archive=True
            )


def update_program(program_id: str, patch: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    """Patch an existing program. If activating it, archive the client's other actives."""
    activating = patch.get("status") == "active"
    if activating:
        existing = get_program(program_id)
        if existing and existing.get("client_id") and not existing.get("is_template"):
            _archive_active_for_client(existing["client_id"])

    # Advance updated_at on every save so "since last program update" windows
    # (e.g. program message notes) reset once the coach builds the next program.
    attempt = {**patch, "updated_at": "now()"}
    supa = get_coaching_supabase()
    updated: Optional[Dict[str, Any]] = None
    while attempt:
        try:
            res = (
                supa.table("coaching_programs")
                .update(attempt)
                .eq("id", program_id)
                .execute()
            )
            rows = res.data or []
            updated = _normalize_program_row(rows[0]) if rows else None
            break
        except Exception as exc:
            if "updated_at" in attempt and _is_missing_program_column_error(exc):
                _LOG.warning(
                    "coaching_programs update: dropping updated_at (migration 116 pending?)"
                )
                attempt = {k: v for k, v in attempt.items() if k != "updated_at"}
                continue
            raise
    # Activating a pending-review draft (e.g. coach hit "Save changes" instead of
    # Approve) must clear the Needs-review queue entry — before calendar sync, so a
    # schedule failure cannot leave the job stuck on pending_review.
    if activating and updated and updated.get("status") == "active" and not updated.get("is_template"):
        from app.services import coaching_plan_delivery

        coaching_plan_delivery.release_pending_reviews_for_activated_program(updated)
    if (
        updated
        and "weeks" in patch
        and updated.get("client_id")
        and not updated.get("is_template")
        and updated.get("status") == "active"
    ):
        from app.services.coaching_program_schedule import sync_calendar_for_client_program

        try:
            sync_calendar_for_client_program(str(updated["client_id"]), updated)
        except Exception:  # noqa: BLE001 - assignment must succeed even if calendar sync fails
            pass
    return updated
