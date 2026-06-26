"""Dev-only coaching access for Coach Hub UI work.

Set ``COACHING_DEV_ACCESS_ENABLED=1`` and optionally override:

    COACHING_DEV_CLAIM_CODE=FITFOHUB1
    COACHING_DEV_CLAIM_COACH_HANDLE=arjunkulkarni

Then redeem ``FITFO-HUB1`` in the mobile app (Join Community or Coaching).
"""

from __future__ import annotations

import logging
import os
from datetime import date, datetime, timedelta, timezone
from typing import Any, Dict, Optional

from app.services.coaching_db import get_coaching_supabase

_LOG = logging.getLogger(__name__)

DEFAULT_DEV_CLAIM_CODE = "FITF0001"
DEFAULT_DEV_COACH_HANDLE = "arjunkulkarni"


def normalize_claim_code(code: str) -> str:
    return (code or "").strip().upper().replace("-", "").replace(" ", "")


def dev_access_enabled() -> bool:
    return os.getenv("COACHING_DEV_ACCESS_ENABLED", "").strip().lower() in (
        "1",
        "true",
        "yes",
    )


def configured_dev_claim_code() -> str:
    raw = (os.getenv("COACHING_DEV_CLAIM_CODE") or DEFAULT_DEV_CLAIM_CODE).strip()
    return normalize_claim_code(raw)


def configured_dev_coach_handle() -> str:
    return (
        os.getenv("COACHING_DEV_CLAIM_COACH_HANDLE") or DEFAULT_DEV_COACH_HANDLE
    ).strip().lower()


def is_dev_claim_code(code: str) -> bool:
    if not dev_access_enabled():
        return False
    return normalize_claim_code(code) == configured_dev_claim_code()


def format_dev_claim_code(code: Optional[str] = None) -> str:
    """Human-friendly ``XXXX-XXXX`` display for the dev code."""
    raw = normalize_claim_code(code or configured_dev_claim_code())
    if len(raw) == 8:
        return f"{raw[:4]}-{raw[4:]}"
    return raw


def _coach_by_handle(handle: str) -> Optional[Dict[str, Any]]:
    rows = (
        get_coaching_supabase()
        .table("coaching_coaches")
        .select("id, handle, name, brand_name, active")
        .eq("handle", handle.strip().lower())
        .limit(1)
        .execute()
        .data
        or []
    )
    return rows[0] if rows else None


def ensure_dev_entitlement(
    *,
    coach_handle: Optional[str] = None,
    claim_code: Optional[str] = None,
    reset_claim: bool = False,
) -> Dict[str, Any]:
    """Upsert an unclaimed dev entitlement. Safe to re-run."""
    handle = (coach_handle or configured_dev_coach_handle()).strip().lower()
    code = normalize_claim_code(claim_code or configured_dev_claim_code())
    coach = _coach_by_handle(handle)
    if not coach:
        raise LookupError(f"coach_not_found:{handle}")
    if not coach.get("active", True):
        raise ValueError(f"coach_inactive:{handle}")

    supa = get_coaching_supabase()
    coach_id = str(coach["id"])
    now = datetime.now(timezone.utc).isoformat()

    existing = (
        supa.table("coaching_entitlements")
        .select("id, claim_code, profile_id, client_id")
        .eq("claim_code", code)
        .limit(1)
        .execute()
        .data
        or []
    )

    payload: Dict[str, Any] = {
        "coach_id": coach_id,
        "email": "dev-hub@fitfo.app",
        "access_active": True,
        "status": "active",
        "claim_code": code,
        "granted_at": now,
        "updated_at": now,
    }

    if existing:
        ent_id = existing[0]["id"]
        if reset_claim:
            payload["profile_id"] = None
            payload["client_id"] = None
            payload["claimed_at"] = None
        supa.table("coaching_entitlements").update(payload).eq("id", ent_id).execute()
        row = {**existing[0], **payload, "id": ent_id}
    else:
        payload["created_at"] = now
        inserted = supa.table("coaching_entitlements").insert(payload).execute().data
        if not inserted:
            raise RuntimeError("dev_entitlement_insert_failed")
        row = inserted[0]

    return {
        "claim_code": code,
        "claim_code_display": format_dev_claim_code(code),
        "coach_id": coach_id,
        "coach_handle": handle,
        "coach_name": coach.get("brand_name") or coach.get("name") or handle,
        "entitlement_id": row["id"],
        "profile_id": row.get("profile_id"),
    }


def seed_hub_fixtures(profile_id: str, *, coach_id: Optional[str] = None) -> None:
    """Rich Coach Hub demo data for a linked profile (program, check-in, live)."""
    from app.services import coaching_checkins, coaching_client, coaching_community
    from app.services import coaching_live, coaching_programs

    supa = get_coaching_supabase()
    coach_id = coach_id or _coach_by_handle(configured_dev_coach_handle())["id"]  # type: ignore[index]
    coach_id = str(coach_id)

    client = coaching_client.get_client_by_profile(profile_id, coach_id=coach_id)
    if not client:
        raise LookupError("profile_not_linked_to_coach")

    client_id = str(client["id"])
    today = datetime.now(timezone.utc).date()

    if not client.get("intake_completed_at"):
        supa.table("coaching_clients").update(
            {"intake_completed_at": datetime.now(timezone.utc).isoformat()}
        ).eq("id", client_id).execute()

    active = coaching_programs.list_client_programs(client_id)
    has_active = any(p.get("status") == "active" for p in active)
    if not has_active:
        templates = coaching_programs.list_templates(coach_id)
        starter = next(
            (
                t
                for t in templates
                if "starter" in str(t.get("name") or "").lower()
                or "full body" in str(t.get("name") or "").lower()
            ),
            templates[0] if templates else None,
        )
        if starter:
            coaching_programs.assign_template_to_client(
                coach_id,
                template_id=str(starter["id"]),
                client_id=client_id,
                start_date=today.isoformat(),
            )

    ws = coaching_checkins.week_start(today)
    existing_checkin = (
        supa.table("coaching_checkins")
        .select("id")
        .eq("client_id", client_id)
        .eq("week_start_date", ws.isoformat())
        .limit(1)
        .execute()
        .data
        or []
    )
    if not existing_checkin:
        ent_rows = (
            supa.table("coaching_entitlements")
            .select("id")
            .eq("client_id", client_id)
            .eq("coach_id", coach_id)
            .limit(1)
            .execute()
            .data
            or []
        )
        ent_id = ent_rows[0]["id"] if ent_rows else None
        supa.table("coaching_checkins").insert(
            {
                "entitlement_id": ent_id,
                "client_id": client_id,
                "coach_id": coach_id,
                "profile_id": profile_id,
                "weight": 180,
                "notes": "Dev hub seed — feeling strong this week.",
                "week_start_date": ws.isoformat(),
                "submitted_at": datetime.now(timezone.utc).isoformat(),
            }
        ).execute()

    sessions = (
        supa.table("coaching_live_sessions")
        .select("id")
        .eq("coach_id", coach_id)
        .in_("status", ["scheduled", "live"])
        .limit(1)
        .execute()
        .data
        or []
    )
    if not sessions:
        start = datetime.now(timezone.utc) + timedelta(days=2)
        coaching_live.create_session(
            coach_id,
            title="Weekly Q&A (dev seed)",
            description="Sample live session for Coach Hub UI.",
            scheduled_start_at=start.isoformat(),
            scheduled_end_at=(start + timedelta(hours=1)).isoformat(),
            status="scheduled",
        )

    try:
        community = coaching_community.ensure_default_community(coach_id)
        if community and client_id:
            coaching_community.add_member(str(community["id"]), client_id)
    except Exception as exc:  # noqa: BLE001
        _LOG.info("dev hub community seed skipped: %s", exc)

    recent = (
        supa.table("coaching_workout_sessions")
        .select("id")
        .eq("client_id", client_id)
        .limit(1)
        .execute()
        .data
        or []
    )
    if not recent:
        supa.table("coaching_workout_sessions").insert(
            {
                "client_id": client_id,
                "day": 1,
                "notes": "Full Body A (dev seed)",
                "completed_at": datetime.now(timezone.utc).isoformat(),
            }
        ).execute()


def maybe_seed_after_dev_claim(profile_id: str, code: str, coach_id: Optional[str]) -> None:
    if not is_dev_claim_code(code):
        return
    try:
        seed_hub_fixtures(profile_id, coach_id=coach_id)
    except Exception as exc:  # noqa: BLE001
        _LOG.warning("dev hub fixture seed failed (%s): %s", profile_id, exc)
