"""Client-facing coaching data for the FitFo mobile app.

The mobile user is a FitFo *profile* (phone-OTP JWT). A coach links that profile
to a coaching_clients row from the dashboard; here we resolve the coaching data
for the authenticated profile and accept write-backs (workout complete / daily
check-in) that the coach dashboard already reads.
"""

from __future__ import annotations

import json
import logging
import os
from datetime import date, datetime, timezone
from typing import Any, Dict, List, Mapping, Optional, Tuple

from app.services.coaching_db import get_coaching_supabase
from app.services import client_training_profile, coaching_plan_delivery, coaching_programs

_LOG = logging.getLogger(__name__)

CLIENT_COLS = (
    "id, coach_id, name, preferred_name, email, status, tier, profile_id, "
    "baseline, schedule, intake_completed_at, source, created_at"
)

_RELEASED_EMAIL_SUFFIX = "@released.fitfo.local"
_ACTIVE_ROSTER_STATUSES = frozenset({"waitlist", "active", "paused"})


def _released_email(client_id: str) -> str:
    return f"{client_id}{_RELEASED_EMAIL_SUFFIX}".lower()


def get_client_by_profile(
    profile_id: str, *, coach_id: Optional[str] = None
) -> Optional[Dict[str, Any]]:
    """Return a roster row for a FitFo profile.

    A member can buy coaching from more than one coach. Callers that know the
    coach (entitlement, checkout, and roster flows) must therefore scope this
    lookup to that coach; the unscoped form remains for the legacy single-coach
    client endpoints.

    For Jacob & Nuno members who have roster rows under both coaches, prefer
    the launch owner (Jacob) so /me and intake always resolve the same coach.
    """
    query = (
        get_coaching_supabase()
        .table("coaching_clients")
        .select(CLIENT_COLS)
        .eq("profile_id", profile_id)
    )
    if coach_id:
        query = query.eq("coach_id", coach_id)
        res = query.limit(1).execute()
        for row in res.data or []:
            if row.get("status") in _ACTIVE_ROSTER_STATUSES:
                return row
        return None

    res = query.execute()
    active = [
        row
        for row in (res.data or [])
        if row.get("status") in _ACTIVE_ROSTER_STATUSES
    ]
    if not active:
        return None
    if len(active) == 1:
        return active[0]

    try:
        from app.services.coaching_cohort import _jacob_nuno_coach_ids
        from app.services.coaching_2on1_launch import get_launch_owner_coach

        jn_ids = _jacob_nuno_coach_ids()
        jn_rows = [row for row in active if str(row.get("coach_id") or "") in jn_ids]
        if jn_rows:
            owner = get_launch_owner_coach()
            owner_id = str((owner or {}).get("id") or "")
            if owner_id:
                for row in jn_rows:
                    if str(row.get("coach_id") or "") == owner_id:
                        return row
            return jn_rows[0]
    except Exception:
        pass

    # Multi-coach: prefer a paid plan roster row that still needs intake so
    # /me + intake copy match the coach the member just joined.
    pool = active
    try:
        from app.services.coaching_entitlements import get_active_entitlements

        entitled_ids = {
            str(ent.get("coach_id") or "").strip()
            for ent in get_active_entitlements(profile_id)
            if str(ent.get("coach_id") or "").strip()
        }
        # Keep FitFo Pro self-serve nutrition from stealing the coaching /me coach.
        entitled_ids.discard(_FITFO_PRO_NUTRITION_COACH_ID)
        entitled = [
            row
            for row in active
            if str(row.get("coach_id") or "").strip() in entitled_ids
        ]
        if entitled:
            pool = entitled
    except Exception:
        pass

    incomplete = [row for row in pool if not row.get("intake_completed_at")]
    if incomplete:
        return incomplete[0]
    return pool[0]


def get_client_by_id(client_id: str) -> Optional[Dict[str, Any]]:
    """Look up a roster row by primary key (any coach, any status)."""
    cid = str(client_id or "").strip()
    if not cid:
        return None
    res = (
        get_coaching_supabase()
        .table("coaching_clients")
        .select(CLIENT_COLS)
        .eq("id", cid)
        .limit(1)
        .execute()
    )
    rows = res.data or []
    return rows[0] if rows else None


def get_client_by_coach_email(
    coach_id: str, email: str
) -> Optional[Dict[str, Any]]:
    """Look up a roster row by coach + email (any status)."""
    normalized = str(email or "").strip().lower()
    if not coach_id or not normalized:
        return None
    res = (
        get_coaching_supabase()
        .table("coaching_clients")
        .select(CLIENT_COLS)
        .eq("coach_id", coach_id)
        .eq("email", normalized)
        .limit(1)
        .execute()
    )
    rows = res.data or []
    return rows[0] if rows else None


def _revoke_entitlements_for_client(
    supa,
    *,
    client_id: str,
    coach_id: Optional[str] = None,
    profile_id: Optional[str] = None,
) -> None:
    """End paid access so dashboard delete isn't undone by entitlement reattach."""
    now = datetime.now(timezone.utc).isoformat()
    patch = {
        "access_active": False,
        "status": "cancelled",
        "revoked_at": now,
        "updated_at": now,
    }
    try:
        (
            supa.table("coaching_entitlements")
            .update(patch)
            .eq("client_id", client_id)
            .eq("access_active", True)
            .execute()
        )
    except Exception:
        _LOG.warning(
            "entitlement revoke by client_id failed for %s",
            client_id,
            exc_info=True,
        )
    # Also revoke by profile+coach — some rows keep access after client_id drifts.
    if profile_id and coach_id:
        try:
            (
                supa.table("coaching_entitlements")
                .update(patch)
                .eq("profile_id", profile_id)
                .eq("coach_id", coach_id)
                .eq("access_active", True)
                .execute()
            )
        except Exception:
            _LOG.warning(
                "entitlement revoke by profile failed profile=%s coach=%s",
                profile_id,
                coach_id,
                exc_info=True,
            )


def release_client_roster_slot(client_id: str) -> None:
    """Remove a client from the coach roster and free their email for rejoin."""
    supa = get_coaching_supabase()
    res = (
        supa.table("coaching_clients")
        .select("id, status, email, profile_id, coach_id")
        .eq("id", client_id)
        .limit(1)
        .execute()
    )
    rows = res.data or []
    if not rows:
        return
    row = rows[0]
    if (
        row.get("status") == "cancelled"
        and str(row.get("email") or "").endswith(_RELEASED_EMAIL_SUFFIX)
    ):
        return
    profile_id = str(row.get("profile_id") or "").strip()
    coach_id = str(row.get("coach_id") or "").strip()
    if profile_id and coach_id:
        try:
            from app.services import coaching_community

            coaching_community.release_community_membership_for_client(
                profile_id,
                coach_id=coach_id,
                client_id=str(client_id),
            )
        except Exception:
            _LOG.warning(
                "community release failed for client %s",
                client_id,
                exc_info=True,
            )
    _revoke_entitlements_for_client(
        supa,
        client_id=str(client_id),
        coach_id=coach_id or None,
        profile_id=profile_id or None,
    )
    try:
        supa.table("coaching_clients").update(
            {
                "status": "cancelled",
                "profile_id": None,
                "linked_at": None,
                "email": _released_email(str(client_id)),
            }
        ).eq("id", client_id).execute()
    except Exception:
        # linked_at may be missing on older DBs — still cancel the roster row.
        _LOG.warning(
            "full client release update failed for %s; retrying minimal cancel",
            client_id,
            exc_info=True,
        )
        supa.table("coaching_clients").update(
            {
                "status": "cancelled",
                "profile_id": None,
                "email": _released_email(str(client_id)),
            }
        ).eq("id", client_id).execute()


def remove_client_for_coach(coach_id: str, client_id: str) -> None:
    """Remove a client from the coach roster and archive their programs.

    Cancels the roster row first so a failure while archiving programs can't
    leave the client visible. Also cancels duplicate/sibling rows for the same
    person under this coach (and JN partner coaches when applicable).
    """
    supa = get_coaching_supabase()
    rows = (
        supa.table("coaching_clients")
        .select("id, coach_id, status, profile_id, email")
        .eq("id", client_id)
        .limit(1)
        .execute()
        .data
        or []
    )
    if not rows:
        raise LookupError("client_not_found")
    row = rows[0]
    if str(row.get("coach_id") or "") != str(coach_id):
        raise PermissionError("not_your_client")

    profile_id = str(row.get("profile_id") or "").strip()
    email = str(row.get("email") or "").strip().lower()
    if email.endswith(_RELEASED_EMAIL_SUFFIX):
        email = ""

    # Cancel first — this is what hides them from the Clients list.
    release_client_roster_slot(client_id)

    related_ids = {str(client_id)}
    try:
        extras: List[Dict[str, Any]] = []

        def _active_for_coach(cid: str, **eq: str) -> List[Dict[str, Any]]:
            q = (
                supa.table("coaching_clients")
                .select("id, coach_id, status")
                .eq("coach_id", cid)
                .in_("status", list(_ACTIVE_ROSTER_STATUSES))
            )
            for key, val in eq.items():
                q = q.eq(key, val)
            return [r for r in (q.execute().data or []) if str(r.get("id")) != client_id]

        if profile_id:
            extras.extend(_active_for_coach(coach_id, profile_id=profile_id))
        if email and "@" in email:
            extras.extend(_active_for_coach(coach_id, email=email))

        # Jacob & Nuno shared roster: deleting on one coach must drop the twin.
        try:
            from app.services.coaching_cohort import (
                _is_jacob_nuno_coach,
                _jacob_nuno_coach_ids,
            )

            coach_row = (
                supa.table("coaching_coaches")
                .select("id, handle, email")
                .eq("id", coach_id)
                .limit(1)
                .execute()
                .data
                or [None]
            )[0]
            if coach_row and _is_jacob_nuno_coach(coach_row):
                for partner_id in _jacob_nuno_coach_ids():
                    if partner_id == coach_id:
                        continue
                    if profile_id:
                        extras.extend(
                            _active_for_coach(partner_id, profile_id=profile_id)
                        )
                    if email and "@" in email:
                        extras.extend(_active_for_coach(partner_id, email=email))
        except Exception:
            _LOG.warning(
                "JN sibling cancel lookup failed for client %s",
                client_id,
                exc_info=True,
            )

        for extra in extras:
            eid = str(extra.get("id") or "")
            if not eid or eid in related_ids:
                continue
            related_ids.add(eid)
            try:
                release_client_roster_slot(eid)
            except Exception:
                _LOG.warning(
                    "failed to cancel sibling client %s",
                    eid,
                    exc_info=True,
                )
    except Exception:
        _LOG.warning(
            "sibling client cancel failed for %s",
            client_id,
            exc_info=True,
        )

    for cid in related_ids:
        try:
            coaching_plan_delivery.supersede_pending_plan_jobs(cid)
        except Exception:
            _LOG.warning(
                "supersede plan jobs failed for client %s",
                cid,
                exc_info=True,
            )
        try:
            (
                supa.table("coaching_programs")
                .update({"status": "archived"})
                .eq("client_id", cid)
                .neq("status", "archived")
                .execute()
            )
        except Exception:
            _LOG.warning(
                "archive programs failed for client %s",
                cid,
                exc_info=True,
            )


def release_clients_for_profile(profile_id: str, *, email: Optional[str] = None) -> None:
    """Drop every active roster row tied to a deleted FitFo profile."""
    supa = get_coaching_supabase()
    seen: set[str] = set()

    rows = (
        supa.table("coaching_clients")
        .select("id, status")
        .eq("profile_id", profile_id)
        .execute()
        .data
        or []
    )
    for row in rows:
        client_id = str(row["id"])
        if client_id in seen:
            continue
        if row.get("status") in _ACTIVE_ROSTER_STATUSES:
            seen.add(client_id)
            release_client_roster_slot(client_id)

    normalized_email = str(email or "").strip().lower()
    if normalized_email and "@" in normalized_email:
        email_rows = (
            supa.table("coaching_clients")
            .select("id, status")
            .eq("email", normalized_email)
            .execute()
            .data
            or []
        )
        for row in email_rows:
            client_id = str(row["id"])
            if client_id in seen:
                continue
            if row.get("status") in _ACTIVE_ROSTER_STATUSES:
                seen.add(client_id)
                release_client_roster_slot(client_id)


def release_entitlements_for_profile(profile_id: str) -> None:
    """Clear entitlement claims so the same access code can be redeemed again."""
    get_coaching_supabase().table("coaching_entitlements").update(
        {
            "profile_id": None,
            "client_id": None,
            "claimed_at": None,
            "access_active": False,
            "updated_at": "now()",
        }
    ).eq("profile_id", profile_id).execute()


def _clients_for_profile(profile_id: str) -> List[Dict[str, Any]]:
    res = (
        get_coaching_supabase()
        .table("coaching_clients")
        .select(CLIENT_COLS)
        .eq("profile_id", profile_id)
        .execute()
    )
    return [
        row for row in (res.data or []) if row.get("status") in _ACTIVE_ROSTER_STATUSES
    ]


def _profile_intake_completed_at(profile_id: str) -> Optional[str]:
    completed = [
        str(row["intake_completed_at"])
        for row in _clients_for_profile(profile_id)
        if row.get("intake_completed_at")
    ]
    return max(completed) if completed else None


def _intake_dict_from_row(row: Dict[str, Any], client: Dict[str, Any]) -> Dict[str, Any]:
    extra = row.get("extra") if isinstance(row.get("extra"), dict) else {}
    food_restrictions = extra.get("food_restrictions")
    if isinstance(row.get("food_restrictions"), list) and row["food_restrictions"]:
        food_restrictions = row["food_restrictions"][0]
    photos = _intake_photos_for_intake(str(row.get("id") or ""))
    return {
        "primary_goal": row.get("primary_goal"),
        "goal_detail": extra.get("goal_detail") or row.get("motivation"),
        "goal_timeframe": extra.get("goal_timeframe"),
        "experience_level": row.get("experience_level"),
        "training_days": extra.get("training_days") or [],
        "time_per_session": row.get("time_per_session"),
        "equipment": row.get("equipment") or [],
        "nutrition_support": extra.get("nutrition_support") or "no_nutrition_guidance",
        "food_restrictions": food_restrictions,
        "injuries": row.get("injuries"),
        "extra_notes": extra.get("extra_notes"),
        "extra": {
            key: extra.get(key)
            for key in client_training_profile.PROFILE_EXTRA_KEYS
            if key in extra
        },
        "completed_at": row.get("completed_at") or client.get("intake_completed_at"),
        "photos": photos,
    }


INTAKE_PHOTO_ANGLES = ("front", "side", "back")


class MissingIntakePhotosError(ValueError):
    """Raised when intake is submitted without a required front photo."""


def _intake_photos_for_intake(intake_id: str) -> List[Dict[str, Any]]:
    if not intake_id:
        return []
    try:
        rows = (
            get_coaching_supabase()
            .table("coaching_intake_photos")
            .select("photo_url, angle, taken_at")
            .eq("intake_id", intake_id)
            .execute()
            .data
            or []
        )
    except Exception:
        # Photos are optional decoration on the intake — never let a lookup
        # failure crash intake/target computation.
        return []
    out: List[Dict[str, Any]] = []
    for row in rows:
        url = str(row.get("photo_url") or "").strip()
        angle = str(row.get("angle") or "").strip().lower()
        if not url or angle not in INTAKE_PHOTO_ANGLES:
            continue
        out.append({"url": url, "angle": angle, "taken_at": row.get("taken_at")})
    order = {angle: i for i, angle in enumerate(INTAKE_PHOTO_ANGLES)}
    out.sort(key=lambda item: order.get(str(item.get("angle")), 99))
    return out


def _normalize_intake_photos(raw: Any) -> List[Dict[str, str]]:
    if not isinstance(raw, list):
        return []
    by_angle: Dict[str, str] = {}
    for item in raw:
        if not isinstance(item, dict):
            continue
        url = str(item.get("url") or item.get("photo_url") or "").strip()
        angle = str(item.get("angle") or "").strip().lower()
        if url and angle in INTAKE_PHOTO_ANGLES:
            by_angle[angle] = url
    return [{"angle": angle, "url": by_angle[angle]} for angle in INTAKE_PHOTO_ANGLES if angle in by_angle]


def _require_intake_photos(photos: List[Dict[str, str]]) -> List[Dict[str, str]]:
    """Require front; side and back are optional extras."""
    by_angle = {p["angle"]: p["url"] for p in photos if p.get("angle") and p.get("url")}
    if "front" not in by_angle:
        raise MissingIntakePhotosError("Front photo is required.")
    return [
        {"angle": angle, "url": by_angle[angle]}
        for angle in INTAKE_PHOTO_ANGLES
        if angle in by_angle
    ]


def _replace_intake_photos(
    *,
    intake_id: str,
    client_id: str,
    photos: List[Dict[str, str]],
) -> None:
    supa = get_coaching_supabase()
    supa.table("coaching_intake_photos").delete().eq("intake_id", intake_id).execute()
    today = date.today().isoformat()
    rows = [
        {
            "intake_id": intake_id,
            "client_id": client_id,
            "photo_url": photo["url"],
            "angle": photo["angle"],
            "taken_at": today,
        }
        for photo in photos
    ]
    if rows:
        supa.table("coaching_intake_photos").insert(rows).execute()


def _latest_intake_for_profile(profile_id: str) -> Optional[Dict[str, Any]]:
    clients = _clients_for_profile(profile_id)
    if not clients:
        return None
    client_ids = [str(row["id"]) for row in clients]
    rows = (
        get_coaching_supabase()
        .table("coaching_intake_responses")
        .select("*")
        .in_("client_id", client_ids)
        .order("completed_at", desc=True)
        .limit(1)
        .execute()
        .data
        or []
    )
    if not rows:
        return None
    row = rows[0]
    client = next((item for item in clients if str(item["id"]) == str(row.get("client_id"))), clients[0])
    return _intake_dict_from_row(row, client)


def _upsert_intake_response(
    supa: Any,
    *,
    client_id: str,
    response: Dict[str, Any],
    is_update: bool,
    existing_intake_id: Optional[str],
) -> Dict[str, Any]:
    payload = {key: value for key, value in response.items() if key != "id"}
    payload["client_id"] = client_id
    if is_update and existing_intake_id:
        supa.table("coaching_intake_responses").update(payload).eq("id", existing_intake_id).execute()
        return {**payload, "id": existing_intake_id}
    intake_result = supa.table("coaching_intake_responses").insert(payload).execute()
    if not intake_result.data:
        raise RuntimeError("Failed to save coaching intake")
    return intake_result.data[0]


_GENERIC_INTAKE_NAMES = frozenset(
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


def _usable_intake_name(raw: Any) -> Optional[str]:
    value = str(raw or "").strip()
    if len(value) < 2 or len(value) > 80:
        return None
    if value.lower() in _GENERIC_INTAKE_NAMES:
        return None
    return value


def _apply_intake_client_fields(
    supa: Any,
    *,
    client: Dict[str, Any],
    goal_detail: str,
    baseline: Dict[str, Any],
    schedule: Dict[str, Any],
    training_days: List[Any],
    completed_at: str,
    preferred_name: Optional[str] = None,
) -> None:
    patch: Dict[str, Any] = {
        "goal_statement": goal_detail,
        "baseline": baseline,
        "schedule": schedule,
        "training_days": training_days,
        "intake_completed_at": client.get("intake_completed_at") or completed_at,
        "source": "intake",
    }
    clean_name = _usable_intake_name(preferred_name)
    if clean_name:
        # Intake name is authoritative for what coaches see on roster / alerts.
        patch["preferred_name"] = clean_name
        patch["name"] = clean_name
    supa.table("coaching_clients").update(patch).eq("id", client["id"]).execute()


def _synthetic_intake_body(client: Dict[str, Any]) -> Dict[str, Any]:
    """Minimal coaching-survey-shaped payload when the member has not submitted intake."""
    baseline = client.get("baseline") if isinstance(client.get("baseline"), dict) else {}
    schedule = client.get("schedule") if isinstance(client.get("schedule"), dict) else {}
    onboarding: Dict[str, Any] = {}
    profile_id = str(client.get("profile_id") or "").strip()
    if profile_id:
        try:
            from app.services import supabase_db

            onboarding = supabase_db.get_profile_onboarding(profile_id) or {}
        except Exception:  # noqa: BLE001
            onboarding = {}

    goals_raw = onboarding.get("goals")
    goals: List[str] = []
    if isinstance(goals_raw, list):
        goals = [str(g).strip() for g in goals_raw if str(g).strip()]
    elif isinstance(goals_raw, str) and goals_raw.strip():
        goals = [goals_raw.strip()]

    primary_goal = (goals[0] if goals else "general_fitness").replace(" ", "_")[:120]
    goal_detail = str(client.get("goal_statement") or "").strip()
    if not goal_detail:
        goal_detail = " ".join(primary_goal.replace("_", "-").split()) or "Build consistency and progress"

    training_days = schedule.get("training_days") or baseline.get("training_days") or []
    if not isinstance(training_days, list):
        training_days = []
    training_days = [str(d).strip() for d in training_days if str(d).strip()][:7]

    equipment = baseline.get("equipment") or onboarding.get("available_equipment") or []
    if not isinstance(equipment, list):
        equipment = []
    if not equipment:
        equipment = ["dumbbells", "barbell", "machines", "cables"]

    try:
        time_per_session = int(baseline.get("time_per_session") or 0)
    except (TypeError, ValueError):
        time_per_session = 0
    if time_per_session < 15:
        time_per_session = 60

    experience = (
        str(baseline.get("experience_level") or onboarding.get("experience_level") or "intermediate")
        .strip()[:80]
    )

    return {
        "primary_goal": primary_goal,
        "goal_detail": goal_detail[:2000],
        "goal_timeframe": "ongoing",
        "experience_level": experience or "intermediate",
        "training_days": training_days,
        "time_per_session": time_per_session,
        "equipment": equipment[:20],
        "nutrition_support": str(baseline.get("nutrition_support") or "no_nutrition_guidance")[:120],
        "injuries": str(baseline.get("injuries") or "")[:2000],
        "extra_notes": "Auto-generated from profile until the coaching survey is completed.",
    }


def intake_dict_for_plan_generation(
    client: Dict[str, Any],
    stored_intake: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """Latest saved intake, or a profile-derived fallback for plan generation."""
    if stored_intake:
        return stored_intake
    client_id = str(client.get("id") or "")
    if client_id:
        rows = (
            get_coaching_supabase()
            .table("coaching_intake_responses")
            .select("*")
            .eq("client_id", client_id)
            .order("completed_at", desc=True)
            .limit(1)
            .execute()
            .data
            or []
        )
        if rows:
            return rows[0]
    return _build_intake_response(client_id, _synthetic_intake_body(client))


def ensure_initial_plan_queued(
    profile_id: str,
    client: Dict[str, Any],
    *,
    stored_intake: Optional[Dict[str, Any]] = None,
    process_immediately: bool = False,
) -> Optional[str]:
    """Queue an initial automated plan when the client has no active program yet.

    Requires a real coaching survey (``stored_intake`` from submit, or
    ``intake_completed_at`` on the roster row). Profile-derived synthetic intake
    is not enough — those drafts flooded the coach review queue.
    """
    client_id = str(client.get("id") or "")
    if not client_id or not str(profile_id or "").strip():
        return None
    if str(client.get("status") or "active").lower() not in _ACTIVE_ROSTER_STATUSES:
        return None
    if not str(client.get("profile_id") or "").strip():
        return None
    if not stored_intake and not client.get("intake_completed_at"):
        return None
    if coaching_programs._active_program(client_id):
        return None
    # 2:1: partner coach may already have sent — don't queue a second draft.
    if coaching_plan_delivery.profile_has_active_plan(str(profile_id)):
        return None
    if coaching_plan_delivery.has_open_plan_job(client_id):
        return None

    intake = intake_dict_for_plan_generation(client, stored_intake)
    job = coaching_plan_delivery.queue_plan(
        profile_id=str(profile_id),
        client=client,
        intake=intake,
        kind="initial",
    )
    job_id = str(job.get("id") or "")
    if process_immediately and job_id:
        coaching_plan_delivery.process_queued_jobs_for_client(client_id, limit=1)
    return job_id or None


def backfill_missing_plans_for_coach(
    coach: Dict[str, Any],
    *,
    max_queue: int = 200,
    process_immediately: bool = True,
) -> Dict[str, Any]:
    """Queue initial plans for linked clients who never received one."""
    from app.services import coaching_cohort

    supa = get_coaching_supabase()
    coach_id = str(coach["id"])
    coach_full = coaching_cohort._full_coach(coach_id, coach)
    jn_coach = coaching_cohort._is_jacob_nuno_coach(coach_full)
    jn_ids = coaching_cohort._jacob_nuno_coach_ids() if jn_coach else frozenset()

    clients = coaching_cohort._fetch_roster_clients(
        supa,
        coach_id=coach_id,
        jn_coach_ids=jn_ids if jn_coach else frozenset(),
    )
    clients = [
        c
        for c in clients
        if str(c.get("status") or "active").lower() in _ACTIVE_ROSTER_STATUSES
    ]
    if jn_coach:
        clients = coaching_cohort._dedupe_jacob_nuno_clients(
            clients, prefer_coach_id=coach_id
        )

    queued_ids: List[str] = []
    for row in clients:
        if len(queued_ids) >= max(1, max_queue):
            break
        pid = str(row.get("profile_id") or "").strip()
        if not pid:
            continue
        job_id = ensure_initial_plan_queued(
            pid,
            row,
            process_immediately=False,
        )
        if job_id:
            queued_ids.append(job_id)

    processed = 0
    if process_immediately and queued_ids:
        processed = coaching_plan_delivery.process_due_plan_jobs(
            limit=max(10, min(len(queued_ids), 50))
        )

    return {
        "queued": len(queued_ids),
        "processed": processed,
        "job_ids": queued_ids[:30],
    }


def _maybe_queue_plan_for_client(
    profile_id: str,
    client: Dict[str, Any],
    stored_intake: Dict[str, Any],
    *,
    is_update: bool,
) -> None:
    program = _active_program(client["id"])
    delivery = coaching_plan_delivery.get_plan_delivery(client["id"])
    delivery_status = (delivery or {}).get("status")
    client_id = str(client["id"])

    if is_update:
        coaching_plan_delivery.supersede_pending_plan_jobs(client_id)
        has_live_plan = bool(program) or delivery_status == "ready"
        coaching_plan_delivery.queue_plan(
            profile_id=profile_id,
            client=client,
            intake=stored_intake,
            kind="revision" if has_live_plan else "initial",
            revision_of_job_id=(
                coaching_plan_delivery.latest_ready_job_id(client_id) if has_live_plan else None
            ),
        )
    elif not program:
        ensure_initial_plan_queued(
            profile_id,
            client,
            stored_intake=stored_intake,
            process_immediately=False,
        )


def _propagate_intake_to_profile_clients(
    profile_id: str,
    *,
    primary_client_id: str,
    stored_intake: Dict[str, Any],
    goal_detail: str,
    baseline: Dict[str, Any],
    schedule: Dict[str, Any],
    training_days: List[Any],
    completed_at: str,
    is_update: bool,
    preferred_name: Optional[str] = None,
) -> None:
    """Mirror a submitted brief onto every coach roster row for this member."""
    supa = get_coaching_supabase()
    for client in _clients_for_profile(profile_id):
        if str(client["id"]) == str(primary_client_id):
            continue
        _apply_intake_client_fields(
            supa,
            client=client,
            goal_detail=goal_detail,
            baseline=baseline,
            schedule=schedule,
            training_days=training_days,
            completed_at=completed_at,
            preferred_name=preferred_name,
        )
        existing_rows = (
            supa.table("coaching_intake_responses")
            .select("id")
            .eq("client_id", client["id"])
            .order("completed_at", desc=True)
            .limit(1)
            .execute()
            .data
            or []
        )
        sibling_update = bool(client.get("intake_completed_at") and existing_rows)
        sibling_intake = _upsert_intake_response(
            supa,
            client_id=str(client["id"]),
            response=stored_intake,
            is_update=sibling_update,
            existing_intake_id=str(existing_rows[0]["id"]) if existing_rows else None,
        )
        _maybe_queue_plan_for_client(
            profile_id,
            client,
            sibling_intake,
            is_update=sibling_update,
        )


def sync_profile_email_to_coaching(profile_id: str, email: str) -> None:
    """Mirror a saved profile inbox onto roster rows and reset stale Whop ids."""
    clean = (email or "").strip().lower()
    if not clean:
        return
    supa = get_coaching_supabase()
    clients = (
        supa.table("coaching_clients")
        .select("id, email, whop_user_id")
        .eq("profile_id", profile_id)
        .execute()
        .data
        or []
    )
    for client in clients:
        patch: Dict[str, Any] = {"email": clean, "whop_user_id": None}
        supa.table("coaching_clients").update(patch).eq("id", client["id"]).execute()

    supa.table("coaching_entitlements").update({"email": clean}).eq(
        "profile_id", profile_id
    ).execute()


def sync_profile_intake_to_client(profile_id: str, client_id: str) -> None:
    """Copy an existing profile-level brief onto a newly linked coach roster row."""
    clients = _clients_for_profile(profile_id)
    target = next((row for row in clients if str(row["id"]) == str(client_id)), None)
    if not target or target.get("intake_completed_at"):
        return

    source_client = next(
        (
            row
            for row in clients
            if row.get("intake_completed_at") and row.get("goal_statement")
        ),
        next((row for row in clients if row.get("intake_completed_at")), None),
    )
    if not source_client:
        return

    supa = get_coaching_supabase()
    source_rows = (
        supa.table("coaching_intake_responses")
        .select("*")
        .eq("client_id", source_client["id"])
        .order("completed_at", desc=True)
        .limit(1)
        .execute()
        .data
        or []
    )
    if not source_rows:
        return

    source_row = source_rows[0]
    completed_at = str(
        source_row.get("completed_at")
        or source_client.get("intake_completed_at")
        or datetime.now(timezone.utc).isoformat()
    )
    baseline = dict(source_client.get("baseline") or {})
    schedule = dict(source_client.get("schedule") or {})
    training_days = schedule.get("training_days") or []
    goal_detail = str(source_client.get("goal_statement") or "").strip()

    _apply_intake_client_fields(
        supa,
        client=target,
        goal_detail=goal_detail,
        baseline=baseline,
        schedule=schedule,
        training_days=training_days,
        completed_at=completed_at,
    )
    stored_intake = _upsert_intake_response(
        supa,
        client_id=str(target["id"]),
        response=source_row,
        is_update=False,
        existing_intake_id=None,
    )
    _maybe_queue_plan_for_client(profile_id, target, stored_intake, is_update=False)


def ensure_profile_intake_synced(profile_id: str) -> None:
    """Backfill sibling coach roster rows when the member already completed intake once."""
    if not _profile_intake_completed_at(profile_id):
        return
    for client in _clients_for_profile(profile_id):
        if not client.get("intake_completed_at"):
            sync_profile_intake_to_client(profile_id, str(client["id"]))


_COACH_PUBLIC_COLS = "id, name, handle, brand_name, photo_url, bio"
# Vertical discriminator (235_swim_vertical.sql). Selected behind a fallback so
# an unapplied migration degrades to lift instead of breaking /me.
_COACH_PUBLIC_COLS_WITH_SPORT = f"{_COACH_PUBLIC_COLS}, sport"


def _coach_public(coach_id: Optional[str]) -> Optional[Dict[str, Any]]:
    if not coach_id:
        return None
    supa = get_coaching_supabase()
    rows: List[Dict[str, Any]] = []
    for cols in (_COACH_PUBLIC_COLS_WITH_SPORT, _COACH_PUBLIC_COLS):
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
            break
        except Exception:  # noqa: BLE001
            if cols == _COACH_PUBLIC_COLS:
                raise
    if not rows:
        return None
    coach = dict(rows[0])
    from app.services.swim_program import normalize_sport

    coach["sport"] = normalize_sport(coach.get("sport"))
    try:
        from app.services.coaching_cohort import _is_jacob_nuno_coach
        from app.services.coaching_2on1_launch import LAUNCH_COMMUNITY_NAME

        if _is_jacob_nuno_coach(coach):
            coach["name"] = LAUNCH_COMMUNITY_NAME
            coach["brand_name"] = LAUNCH_COMMUNITY_NAME
    except Exception:
        pass
    return coach


def _active_program(client_id: str) -> Optional[Dict[str, Any]]:
    return coaching_programs._active_program(client_id)


def _current_week(program: Optional[Dict[str, Any]]) -> Optional[int]:
    if not program:
        return None
    weeks = program.get("weeks") or []
    if not weeks:
        return None
    start = program.get("start_date")
    if start:
        try:
            elapsed = (date.today() - date.fromisoformat(str(start)[:10])).days
            return max(1, min(len(weeks), elapsed // 7 + 1))
        except Exception:
            return 1
    return 1


def _client_visible_program(client_id: str) -> Optional[Dict[str, Any]]:
    """Program the member may train on. Unapproved drafts stay hidden.

    Prefer an active Program Agent V2 week when the client pointer is switched;
    pending/approved-locked V2 revisions are never returned here.
    """
    try:
        from app.services.program_agent_v2_settings import lifecycle_enabled_from_settings
        from app.services.program_agent_v2_regeneration import get_current_coaching_program

        if lifecycle_enabled_from_settings():
            from app.routers.coaching_program_agent_v2 import get_lifecycle_repository

            v2 = get_current_coaching_program(
                client_id=client_id,
                lifecycle_repository=get_lifecycle_repository(),
                for_client=True,
            )
            if v2 and v2.get("program_agent_version") == 2 and v2.get("status") == "active":
                return v2
    except Exception:  # noqa: BLE001 — never break client /me on V2 read issues
        pass

    delivery = coaching_plan_delivery.get_plan_delivery(client_id)
    program = coaching_programs._active_program(client_id)
    if not program:
        return None
    if not delivery:
        return program
    status = delivery.get("status")
    if status == "ready":
        return program
    if status in ("queued", "generating", "pending_review"):
        if delivery.get("change_pending"):
            return program
        return None
    return program

def ensure_client_for_profile(profile_id: str) -> Optional[Dict[str, Any]]:
    """Ensure a roster row exists when the member already has coaching access.

    Paid entitlements can land on a profile before ``coaching_clients.profile_id``
    is set. Intake and /me flows call this so members are not blocked by a
    transient ``not_linked`` state.
    """
    client = get_client_by_profile(profile_id)
    if client:
        return client

    from app.services.coaching_entitlements import get_active_entitlements

    for ent in get_active_entitlements(profile_id):
        coach_id = ent.get("coach_id")
        try:
            attach_entitlement_to_profile(ent, profile_id)
        except PermissionError:
            continue
        client = get_client_by_profile(
            profile_id, coach_id=str(coach_id) if coach_id else None
        )
        if client:
            return client

    from app.services.coaching_entitlements import community_coach_ids_for_profile

    for coach_id in community_coach_ids_for_profile(profile_id):
        client = ensure_client_for_coach(profile_id, coach_id)
        if client:
            return client

    return get_client_by_profile(profile_id)


# Stable platform coach for FitFo Pro self-serve nutrition (see sql/156_…).
_FITFO_PRO_NUTRITION_COACH_ID = "a1000000-0000-4000-8000-0000000000f1"
_FITFO_PRO_NUTRITION_COACH_HANDLE = "fitfo-pro"
_FITFO_PRO_NUTRITION_COACH_EMAIL = "pro-nutrition@fitfo.app"


def _ensure_fitfo_pro_nutrition_coach_row() -> Optional[str]:
    """Insert/activate the platform FitFo Pro coach used for self-serve Fuel."""
    base = {
        "id": _FITFO_PRO_NUTRITION_COACH_ID,
        "email": _FITFO_PRO_NUTRITION_COACH_EMAIL,
        "name": "FitFo Pro",
        "handle": _FITFO_PRO_NUTRITION_COACH_HANDLE,
        "timezone": "America/Los_Angeles",
        "active": True,
    }
    # Prefer hiding from Discover; fall back if column isn't migrated yet.
    payloads = [
        {**base, "listed_in_discover": False},
        base,
    ]
    for payload in payloads:
        try:
            get_coaching_supabase().table("coaching_coaches").upsert(
                payload,
                on_conflict="email",
            ).execute()
            return _FITFO_PRO_NUTRITION_COACH_ID
        except Exception:
            try:
                get_coaching_supabase().table("coaching_coaches").upsert(
                    payload,
                    on_conflict="id",
                ).execute()
                return _FITFO_PRO_NUTRITION_COACH_ID
            except Exception:
                continue
    return None


def _hide_fitfo_pro_from_discover(coach_id: str) -> None:
    """Best-effort: keep the platform Pro coach out of Discover."""
    try:
        get_coaching_supabase().table("coaching_coaches").update(
            {"listed_in_discover": False}
        ).eq("id", coach_id).execute()
    except Exception:
        pass


def resolve_fitfo_pro_nutrition_coach_id() -> Optional[str]:
    """Return the platform coach id used as roster owner for Pro nutrition."""
    override = (os.environ.get("FITFO_PRO_NUTRITION_COACH_ID") or "").strip()
    if override:
        _hide_fitfo_pro_from_discover(override)
        return override
    try:
        by_id = (
            get_coaching_supabase()
            .table("coaching_coaches")
            .select("id")
            .eq("id", _FITFO_PRO_NUTRITION_COACH_ID)
            .limit(1)
            .execute()
            .data
            or []
        )
        if by_id:
            coach_id = str(by_id[0]["id"])
            _hide_fitfo_pro_from_discover(coach_id)
            return coach_id
        by_handle = (
            get_coaching_supabase()
            .table("coaching_coaches")
            .select("id")
            .eq("handle", _FITFO_PRO_NUTRITION_COACH_HANDLE)
            .limit(1)
            .execute()
            .data
            or []
        )
        if by_handle:
            coach_id = str(by_handle[0]["id"])
            _hide_fitfo_pro_from_discover(coach_id)
            return coach_id
        by_email = (
            get_coaching_supabase()
            .table("coaching_coaches")
            .select("id")
            .eq("email", _FITFO_PRO_NUTRITION_COACH_EMAIL)
            .limit(1)
            .execute()
            .data
            or []
        )
        if by_email:
            coach_id = str(by_email[0]["id"])
            _hide_fitfo_pro_from_discover(coach_id)
            return coach_id
    except Exception:
        pass
    return _ensure_fitfo_pro_nutrition_coach_row()


def _profile_has_paid_coaching(profile_id: str) -> bool:
    try:
        from app.services.coaching_entitlements import get_active_entitlements

        return bool(get_active_entitlements(profile_id))
    except Exception:
        return False


def ensure_nutrition_client_for_profile(profile_id: str) -> Optional[Dict[str, Any]]:
    """Roster row for nutrition APIs — coaching members, or FitFo Pro self-serve.

    Paid coaching keeps their coach roster row. FitFo Pro (without paid coaching)
    gets a lightweight client under the platform ``fitfo-pro`` coach so Fuel
    reuses the same tables without looking like a coach relationship.
    """
    try:
        from app.services import fitfo_pro_access
        from app.services.supabase_db import get_profile_by_id

        profile = get_profile_by_id(profile_id) or {"id": profile_id}
        has_pro = fitfo_pro_access.profile_has_fitfo_pro_access(profile)
    except Exception:
        has_pro = False
        profile = {"id": profile_id}

    paid_coaching = _profile_has_paid_coaching(profile_id)
    if paid_coaching:
        client = ensure_client_for_profile(profile_id)
        if client:
            return client

    if has_pro:
        coach_id = resolve_fitfo_pro_nutrition_coach_id()
        if coach_id:
            # Prefer an existing Pro self-serve row when present.
            existing_pro = get_client_by_profile(profile_id, coach_id=coach_id)
            if existing_pro:
                return existing_pro
            linked = ensure_client_for_coach(profile_id, coach_id)
            if linked:
                if str(linked.get("source") or "") != "fitfo_pro":
                    try:
                        get_coaching_supabase().table("coaching_clients").update(
                            {"source": "fitfo_pro", "status": "active"}
                        ).eq("id", linked["id"]).execute()
                        linked = {
                            **linked,
                            "source": "fitfo_pro",
                            "status": "active",
                        }
                    except Exception:
                        pass
                return linked

    # Community / legacy roster fallback (coaching Fuel tab).
    client = ensure_client_for_profile(profile_id)
    if client:
        return client
    return None


def _adoptable_ghost(
    ghost: Optional[Dict[str, Any]], profile_id: str
) -> Optional[Dict[str, Any]]:
    if not ghost:
        return None
    existing_profile = ghost.get("profile_id")
    if (
        existing_profile
        and str(existing_profile) != str(profile_id)
        and _profile_exists(str(existing_profile))
    ):
        return None
    return ghost


def _entitlement_ghost_for_coach(
    profile_id: str, coach_id: str
) -> Optional[Dict[str, Any]]:
    """Roster row pre-assigned on an entitlement before the member linked their app."""
    pid = str(profile_id or "").strip()
    cid = str(coach_id or "").strip()
    if not pid or not cid:
        return None
    try:
        rows = (
            get_coaching_supabase()
            .table("coaching_entitlements")
            .select("client_id")
            .eq("profile_id", pid)
            .eq("coach_id", cid)
            .eq("access_active", True)
            .limit(1)
            .execute()
            .data
            or []
        )
        if not rows:
            return None
        client_id = rows[0].get("client_id")
        if not client_id:
            return None
        candidate = get_client_by_id(str(client_id))
        if (
            candidate
            and str(candidate.get("coach_id") or "") == cid
            and not candidate.get("profile_id")
        ):
            return candidate
    except Exception:
        return None
    return None


def _jacob_nuno_sibling_client(
    profile_id: str, coach_id: str
) -> Optional[Dict[str, Any]]:
    """Partner-coach roster row for Jacob & Nuno members missing this coach."""
    cid = str(coach_id or "").strip()
    if not cid:
        return None
    try:
        from app.services.coaching_cohort import _jacob_nuno_coach_ids

        jn_ids = _jacob_nuno_coach_ids()
        if cid not in jn_ids:
            return None
        for sibling_id in jn_ids:
            if str(sibling_id) == cid:
                continue
            sibling = get_client_by_profile(profile_id, coach_id=str(sibling_id))
            if sibling:
                return sibling
    except Exception:
        return None
    return None


def _link_client_row(
    *,
    profile_id: str,
    coach_id: str,
    ghost: Optional[Dict[str, Any]],
    resolved_email: str,
    display_name: str,
) -> Optional[Dict[str, Any]]:
    supa = get_coaching_supabase()
    if ghost:
        patch = {
            "coach_id": coach_id,
            "profile_id": profile_id,
            "email": resolved_email,
            "name": display_name,
            "status": "active",
            "linked_at": "now()",
        }
        supa.table("coaching_clients").update(patch).eq("id", ghost["id"]).execute()
        linked = {**ghost, **patch}
        sync_profile_intake_to_client(profile_id, str(ghost["id"]))
        return linked

    try:
        created = (
            supa.table("coaching_clients")
            .insert(
                {
                    "coach_id": coach_id,
                    "profile_id": profile_id,
                    "email": resolved_email,
                    "name": display_name,
                    "status": "active",
                    "linked_at": "now()",
                }
            )
            .execute()
            .data
            or []
        )
        if created:
            linked = created[0]
            sync_profile_intake_to_client(profile_id, str(linked["id"]))
            return linked
    except Exception:
        pass
    return None


def ensure_client_for_coach(
    profile_id: str,
    coach_id: str,
    *,
    email: Optional[str] = None,
    name: Optional[str] = None,
) -> Optional[Dict[str, Any]]:
    """Ensure a roster row exists for a specific coach + profile."""
    cid = str(coach_id or "").strip()
    if not cid:
        return get_client_by_profile(profile_id)

    client = get_client_by_profile(profile_id, coach_id=cid)
    if client:
        return client

    prof = None
    try:
        from app.services.supabase_db import get_profile_by_id

        prof = get_profile_by_id(profile_id)
    except Exception:
        prof = None

    sibling = _jacob_nuno_sibling_client(profile_id, cid)
    resolved_email = str(
        email
        or (prof or {}).get("email")
        or (sibling or {}).get("email")
        or ""
    ).strip().lower()
    if not resolved_email:
        resolved_email = f"{profile_id}@app.fitfo"
    display_name = coaching_programs._client_display_name(
        {
            "name": name,
            "email": resolved_email,
            "username": (prof or {}).get("username"),
        },
        prof,
    )
    if display_name == "Client":
        sibling_name = str((sibling or {}).get("name") or "").strip()
        if sibling_name and not coaching_programs._is_generic_client_name(sibling_name):
            display_name = sibling_name

    ghost = _adoptable_ghost(get_client_by_coach_email(cid, resolved_email), profile_id)
    if ghost is None:
        ghost = _adoptable_ghost(
            _entitlement_ghost_for_coach(profile_id, cid), profile_id
        )
    if ghost is None and sibling:
        sibling_email = str((sibling or {}).get("email") or "").strip().lower()
        if sibling_email and sibling_email != resolved_email:
            ghost = _adoptable_ghost(
                get_client_by_coach_email(cid, sibling_email), profile_id
            )
            if ghost:
                resolved_email = sibling_email

    linked = _link_client_row(
        profile_id=profile_id,
        coach_id=cid,
        ghost=ghost,
        resolved_email=resolved_email,
        display_name=display_name,
    )
    if linked:
        return linked

    return get_client_by_profile(profile_id, coach_id=cid)


def get_me(profile_id: str, *, my_username: Optional[str] = None) -> Dict[str, Any]:
    # Fuel and community chat may mint lightweight roster rows (FitFo Pro self-serve,
    # community-only membership). Coaching tab membership requires paid access.
    if not _profile_has_paid_coaching(profile_id):
        return {"linked": False, "my_username": my_username}

    client = ensure_client_for_profile(profile_id)
    if not client:
        return {"linked": False, "my_username": my_username}

    ensure_profile_intake_synced(profile_id)
    client = get_client_by_profile(profile_id) or client

    try:
        pid = str(client.get("profile_id") or profile_id)
        ensure_initial_plan_queued(pid, client, process_immediately=False)
    except Exception:  # noqa: BLE001
        pass

    cid = client["id"]
    program = _client_visible_program(cid)

    sessions = (
        get_coaching_supabase()
        .table("coaching_workout_sessions")
        .select("id, day, completed_at, notes")
        .eq("client_id", cid)
        .order("completed_at", desc=True)
        .limit(30)
        .execute()
        .data
        or []
    )
    checkins = (
        get_coaching_supabase()
        .table("coaching_daily_checkins")
        .select("id, date, workout_completed, weight, mood, sleep_hours")
        .eq("client_id", cid)
        .order("date", desc=True)
        .limit(14)
        .execute()
        .data
        or []
    )

    # Cheap read of persisted daily targets (no compute here — the Nutrition tab
    # calls /coaching/client/nutrition which lazily computes + persists them).
    nutrition_targets = (
        get_coaching_supabase()
        .table("coaching_nutrition_targets")
        .select("calories, protein_g, carbs_g, fat_g, water_oz, steps, meals_per_day")
        .eq("client_id", cid)
        .limit(1)
        .execute()
        .data
        or []
    )

    cardio_logs: List[Dict[str, Any]] = []
    try:
        from app.services.coaching_cardio_plan import list_recent_cardio_logs

        cardio_logs = list_recent_cardio_logs(cid, limit=60)
    except Exception:  # noqa: BLE001 — never break /me on optional cardio history
        _LOG.debug("get_me: cardio_logs unavailable", exc_info=True)

    return {
        "linked": True,
        "my_username": my_username,
        "coach": _coach_public(client.get("coach_id")),
        "client": {
            "id": client["id"],
            "name": client.get("name"),
            "preferred_name": client.get("preferred_name"),
            "status": client.get("status"),
            "tier": client.get("tier"),
            "intake_completed_at": _profile_intake_completed_at(profile_id)
            or client.get("intake_completed_at"),
        },
        "program": program,
        "plan_delivery": coaching_plan_delivery.get_plan_delivery(cid),
        "current_week": _current_week(program),
        "recent_sessions": sessions,
        "recent_checkins": checkins,
        "cardio_logs": cardio_logs,
        "nutrition_targets": nutrition_targets[0] if nutrition_targets else None,
    }


def _parse_workout_session_meta(notes: Any) -> Dict[str, Any]:
    if not notes:
        return {}
    if isinstance(notes, dict):
        return notes
    text = str(notes).strip()
    if not text.startswith("{"):
        return {"name": text} if text else {}
    try:
        parsed = json.loads(text)
    except (TypeError, ValueError, json.JSONDecodeError):
        return {"name": text}
    return parsed if isinstance(parsed, dict) else {}


def _session_week_day(
    session: Dict[str, Any],
) -> Tuple[Optional[int], Optional[int]]:
    meta = _parse_workout_session_meta(session.get("notes"))
    week_raw = meta.get("week")
    day_raw = meta.get("day")
    if day_raw is None:
        day_raw = session.get("day")
    try:
        week_i = int(week_raw) if week_raw is not None else None
    except (TypeError, ValueError):
        week_i = None
    try:
        day_i = int(day_raw) if day_raw is not None else None
    except (TypeError, ValueError):
        day_i = None
    return week_i, day_i


def find_existing_workout_session(
    client_id: str,
    *,
    week: Optional[int],
    day: Optional[int],
) -> Optional[Dict[str, Any]]:
    """Return an existing session for the same plan week/day, if any.

    Completing the same coaching day twice must not insert a duplicate row —
    Hub "done" / Up next and coach feeds treat one session per day as truth.
    """
    if day is None:
        return None
    rows = (
        get_coaching_supabase()
        .table("coaching_workout_sessions")
        .select("id, day, completed_at, notes, duration_min, started_at")
        .eq("client_id", client_id)
        .order("completed_at", desc=True)
        .limit(40)
        .execute()
        .data
        or []
    )
    for row in rows:
        if not row.get("completed_at"):
            continue
        session_week, session_day = _session_week_day(row)
        if session_day != int(day):
            continue
        if week is not None and session_week is not None and session_week != int(week):
            continue
        if week is not None and session_week is None:
            # Legacy row with day only — treat as match for this week.
            pass
        return row
    return None


def complete_workout(
    profile_id: str,
    *,
    week: Optional[int],
    day: Optional[int],
    name: Optional[str],
    program_id: Optional[str] = None,
    duration_min: Optional[int] = None,
    started_at: Optional[str] = None,
    logs: Optional[List[Dict[str, Any]]] = None,
) -> Dict[str, Any]:
    """Record a finished coaching workout with optional set-by-set logs for the coach.

    Idempotent for the same client + week + day: a second call returns the
    existing session (and can still attach new logs) instead of inserting again.
    """
    client = get_client_by_profile(profile_id)
    if not client:
        raise PermissionError("not_linked")

    client_id = client["id"]
    # Preserve Program Agent V2 binding IDs when the client sends them (never invent).
    v2_meta = {}
    for key in (
        "program_agent_version",
        "lifecycle_program_id",
        "week_revision_id",
        "week_number",
        "workout_id",
    ):
        # Accept either top-level kwargs via logs[0] carrier or program notes later.
        pass
    first_log = (logs or [None])[0] if logs else None
    if isinstance(first_log, dict):
        for key in (
            "program_agent_version",
            "lifecycle_program_id",
            "week_revision_id",
            "week_number",
            "workout_id",
        ):
            if first_log.get(key) is not None:
                v2_meta[key] = first_log.get(key)
    meta = {
        k: v
        for k, v in {
            "week": week,
            "day": day,
            "name": name,
            "program_id": program_id,
            **v2_meta,
        }.items()
        if v is not None
    }
    notes = json.dumps(meta) if meta else (name or None)

    existing = find_existing_workout_session(client_id, week=week, day=day)
    idempotent = False
    if existing:
        session = existing
        session_id = session["id"]
        idempotent = True
        # Refresh notes / duration when the client retries with richer meta.
        patch: Dict[str, Any] = {}
        if notes and not (session.get("notes") or "").strip():
            patch["notes"] = notes
        elif notes and name:
            # Keep week/day stable; prefer a clearer workout name on retry.
            prev = _parse_workout_session_meta(session.get("notes"))
            if not prev.get("name") and name:
                patch["notes"] = notes
        if duration_min is not None and not session.get("duration_min"):
            patch["duration_min"] = max(1, int(duration_min))
        if patch:
            get_coaching_supabase().table("coaching_workout_sessions").update(
                patch
            ).eq("id", session_id).execute()
            session = {**session, **patch}
    else:
        # ISO timestamp — PostgREST rejects the SQL literal ``now()`` inside a JSON body.
        payload: Dict[str, Any] = {
            "client_id": client_id,
            "completed_at": datetime.now(timezone.utc).isoformat(),
            "notes": notes,
        }
        if day is not None:
            payload["day"] = day
        if duration_min is not None:
            payload["duration_min"] = max(1, int(duration_min))
        if started_at:
            payload["started_at"] = started_at

        res = get_coaching_supabase().table("coaching_workout_sessions").insert(payload).execute()
        if not res.data:
            raise RuntimeError("Failed to record workout")
        session = res.data[0]
        session_id = session["id"]

    log_rows: List[Dict[str, Any]] = []
    if not idempotent:
        for entry in logs or []:
            if not isinstance(entry, dict):
                continue
            exercise_name = str(entry.get("exercise_name") or "").strip()
            if not exercise_name:
                continue
            set_number = int(entry.get("set_number") or 1)
            row: Dict[str, Any] = {
                "session_id": session_id,
                "client_id": client_id,
                "exercise_name": exercise_name[:200],
                "set_number": max(1, set_number),
                "completed": True,
            }
            if entry.get("reps") is not None:
                row["reps"] = int(entry["reps"])
            if entry.get("weight_lbs") is not None:
                row["weight_lbs"] = float(entry["weight_lbs"])
            binding = {
                k: entry.get(k)
                for k in ("slot_id", "exercise_id", "role_id", "workout_id", "week_revision_id")
                if entry.get(k) is not None
            }
            if binding:
                payload_notes: Dict[str, Any] = {**binding}
                if entry.get("notes"):
                    payload_notes["text"] = str(entry["notes"])[:400]
                row["notes"] = json.dumps(payload_notes)[:500]
            elif entry.get("notes"):
                row["notes"] = str(entry["notes"])[:500]
            log_rows.append(row)

        if log_rows:
            get_coaching_supabase().table("coaching_workout_logs").insert(log_rows).execute()

    the_date = date.today().isoformat()
    get_coaching_supabase().table("coaching_daily_checkins").upsert(
        {
            "client_id": client_id,
            "date": the_date,
            "workout_completed": "yes",
        },
        on_conflict="client_id,date",
    ).execute()

    if not idempotent:
        try:
            from app.services import coaching_notifications
            from app.services.coaching_cohort import (
                _jacob_nuno_coach_ids,
                _preferred_client_id_for_coach,
            )

            display = client.get("preferred_name") or client.get("name") or "Client"
            workout_label = name or (f"Day {day}" if day else "workout")
            primary_coach_id = str(client.get("coach_id") or "")
            coach_ids = {primary_coach_id} if primary_coach_id else set()
            jn_ids = _jacob_nuno_coach_ids()
            if jn_ids and primary_coach_id in jn_ids:
                coach_ids.update(jn_ids)
            pushed_profiles: set[str] = set()
            for notify_coach_id in coach_ids:
                roster_client_id = _preferred_client_id_for_coach(
                    notify_coach_id, client_id
                )
                coaching_notifications.notify_coach_workout_completed(
                    coach_id=notify_coach_id,
                    client_id=roster_client_id,
                    client_name=str(display),
                    workout_name=str(workout_label),
                    log_count=len(log_rows),
                    push=coaching_notifications.should_push_to_coach_profile(
                        notify_coach_id, already_pushed=pushed_profiles
                    ),
                )
        except Exception:  # noqa: BLE001
            pass

    return {
        **session,
        "logs_recorded": len(log_rows),
        "idempotent": idempotent,
    }


def get_workout_logs_for_session(profile_id: str, session_id: str) -> List[Dict[str, Any]]:
    """Per-set logs for one of the client's own sessions (used by the mobile
    'edit my logged sets' screen — the coach dashboard already has its own
    read path via ClientDeepDive)."""
    client = get_client_by_profile(profile_id)
    if not client:
        raise PermissionError("not_linked")

    session_res = (
        get_coaching_supabase()
        .table("coaching_workout_sessions")
        .select("id, client_id")
        .eq("id", session_id)
        .limit(1)
        .execute()
    )
    session_rows = session_res.data or []
    if not session_rows:
        raise LookupError("session_not_found")
    if str(session_rows[0].get("client_id")) != str(client["id"]):
        raise PermissionError("not_owner")

    logs = (
        get_coaching_supabase()
        .table("coaching_workout_logs")
        .select(
            "id, session_id, exercise_name, set_number, reps, weight_lbs, rpe, "
            "notes, original_weight_lbs, original_reps, edited_at, created_at"
        )
        .eq("session_id", session_id)
        .order("set_number")
        .execute()
        .data
        or []
    )
    return logs


# How far back a client may self-edit a logged set. Unlimited for now per
# product call — set to a real value (e.g. 7) once a policy is decided; the
# check stays in place either way so tightening it later is a one-line change.
WORKOUT_LOG_EDIT_WINDOW_DAYS = 3650  # ~10 years = effectively unlimited


def update_workout_log(
    profile_id: str,
    log_id: str,
    *,
    weight_lbs: Optional[float] = None,
    reps: Optional[int] = None,
) -> Dict[str, Any]:
    """Let a client correct their own logged weight/reps for a set they
    already submitted. Preserves the original value (first edit only) so the
    coach dashboard can show what changed."""
    if weight_lbs is None and reps is None:
        raise ValueError("Nothing to update")

    client = get_client_by_profile(profile_id)
    if not client:
        raise PermissionError("not_linked")

    supa = get_coaching_supabase()
    res = (
        supa.table("coaching_workout_logs")
        .select(
            "id, client_id, exercise_name, weight_lbs, reps, original_weight_lbs, "
            "original_reps, created_at"
        )
        .eq("id", log_id)
        .limit(1)
        .execute()
    )
    rows = res.data or []
    if not rows:
        raise LookupError("log_not_found")
    log_row = rows[0]

    if str(log_row.get("client_id")) != str(client["id"]):
        raise PermissionError("not_owner")

    created_at_raw = log_row.get("created_at")
    if created_at_raw:
        created_at = datetime.fromisoformat(str(created_at_raw).replace("Z", "+00:00"))
        age_days = (datetime.now(timezone.utc) - created_at).days
        if age_days > WORKOUT_LOG_EDIT_WINDOW_DAYS:
            raise PermissionError("edit_window_expired")

    patch: Dict[str, Any] = {"edited_at": "now()"}
    # Only stamp original_* on the FIRST edit, so re-edits don't overwrite the
    # true original value with an already-corrected one.
    if weight_lbs is not None:
        from app.services.lift_weight_limits import validate_lift_weight_lbs

        validate_lift_weight_lbs(
            str(log_row.get("exercise_name") or ""),
            float(weight_lbs),
        )
        if log_row.get("original_weight_lbs") is None:
            patch["original_weight_lbs"] = log_row.get("weight_lbs")
        patch["weight_lbs"] = float(weight_lbs)
    if reps is not None:
        if log_row.get("original_reps") is None:
            patch["original_reps"] = log_row.get("reps")
        patch["reps"] = int(reps)

    updated = supa.table("coaching_workout_logs").update(patch).eq("id", log_id).execute()
    if not updated.data:
        raise RuntimeError("Failed to update workout log")
    return updated.data[0]


def _build_intake_response(client_id: str, body: Dict[str, Any]) -> Dict[str, Any]:
    def clean_list(value: Any, *, limit: int) -> List[str]:
        if not isinstance(value, list):
            return []
        values: List[str] = []
        for item in value:
            if not isinstance(item, str):
                continue
            clean = item.strip()
            if clean and clean not in values:
                values.append(clean[:120])
            if len(values) >= limit:
                break
        return values

    primary_goal = str(body.get("primary_goal") or "").strip()[:120]
    goal_detail = str(body.get("goal_detail") or "").strip()[:2000]
    goal_timeframe = str(body.get("goal_timeframe") or "").strip()[:120]
    experience_level = str(body.get("experience_level") or "").strip()[:80]
    nutrition_support = str(body.get("nutrition_support") or "no_nutrition_guidance").strip()[:120]
    training_days = clean_list(body.get("training_days"), limit=7)
    equipment = clean_list(body.get("equipment"), limit=20)
    food_restrictions = str(body.get("food_restrictions") or "").strip()[:1000]
    injuries = str(body.get("injuries") or "").strip()[:2000]
    extra_notes = str(body.get("extra_notes") or "").strip()[:2000]
    try:
        time_per_session = int(body.get("time_per_session"))
    except (TypeError, ValueError):
        time_per_session = 0

    incoming_extra = body.get("extra") if isinstance(body.get("extra"), dict) else {}
    normalized_extra = client_training_profile.normalize_intake_extra(
        incoming_extra,
        available_days=training_days,
    )
    profile_extra = {
        key: normalized_extra[key]
        for key in client_training_profile.PROFILE_EXTRA_KEYS
        if key in normalized_extra
        and normalized_extra[key] is not None
        and normalized_extra[key] != ""
        and normalized_extra[key] != []
        and normalized_extra[key] != {}
    }

    return {
        "client_id": client_id,
        "goals": [primary_goal],
        "primary_goal": primary_goal,
        "equipment": equipment,
        "time_per_session": time_per_session,
        "sessions_per_week": len(training_days) or None,
        "experience_level": experience_level,
        "injuries": injuries or None,
        "food_restrictions": [food_restrictions] if food_restrictions else [],
        "food_dislikes": None,
        "schedule_notes": None,
        "motivation": goal_detail,
        "extra": {
            "goal_detail": goal_detail,
            "goal_timeframe": goal_timeframe,
            "nutrition_support": nutrition_support,
            "training_days": training_days,
            "food_restrictions": food_restrictions,
            "extra_notes": extra_notes,
            **profile_extra,
        },
    }


def _attach_preferred_name_to_response(
    response: Dict[str, Any], body: Dict[str, Any]
) -> None:
    preferred_name = _usable_intake_name(body.get("preferred_name"))
    if not preferred_name and isinstance(body.get("extra"), Mapping):
        preferred_name = _usable_intake_name(body["extra"].get("preferred_name"))
    if preferred_name:
        extra = response.get("extra")
        if not isinstance(extra, dict):
            extra = {}
            response["extra"] = extra
        extra["preferred_name"] = preferred_name


def _validate_intake_body(body: Dict[str, Any]) -> None:
    primary_goal = str(body.get("primary_goal") or "").strip()
    goal_detail = str(body.get("goal_detail") or "").strip()
    goal_timeframe = str(body.get("goal_timeframe") or "").strip()
    experience_level = str(body.get("experience_level") or "").strip()
    nutrition_support = str(body.get("nutrition_support") or "").strip()
    try:
        time_per_session = int(body.get("time_per_session"))
    except (TypeError, ValueError):
        time_per_session = 0
    if not all(
        (
            primary_goal,
            goal_detail,
            goal_timeframe,
            experience_level,
            nutrition_support,
            15 <= time_per_session <= 240,
        )
    ):
        raise ValueError("invalid_intake")


def get_intake(profile_id: str) -> Optional[Dict[str, Any]]:
    """Return the member's latest intake brief for edit/resume flows."""
    if not ensure_client_for_profile(profile_id):
        raise PermissionError("not_linked")

    return _latest_intake_for_profile(profile_id)


def _normalize_exercise_token(value: str) -> str:
    return " ".join(str(value or "").strip().lower().split())


def add_disliked_exercise(profile_id: str, exercise_name: str) -> Dict[str, Any]:
    """Persist a disliked exercise so future program generations avoid it."""
    client = ensure_client_for_profile(profile_id)
    if not client:
        raise PermissionError("not_linked")

    name = str(exercise_name or "").strip()[:200]
    if len(name) < 2:
        raise ValueError("invalid_exercise_name")

    client_id = str(client["id"])
    supa = get_coaching_supabase()
    rows = (
        supa.table("coaching_intake_responses")
        .select("id, extra")
        .eq("client_id", client_id)
        .order("completed_at", desc=True)
        .limit(1)
        .execute()
        .data
        or []
    )

    target_norm = _normalize_exercise_token(name)

    if rows:
        row = rows[0]
        extra = dict(row.get("extra") or {})
        disliked = [
            str(item).strip()
            for item in (extra.get("disliked_exercises") or [])
            if str(item).strip()
        ]
        if not any(_normalize_exercise_token(item) == target_norm for item in disliked):
            disliked.append(name)
        extra["disliked_exercises"] = disliked[:50]
        supa.table("coaching_intake_responses").update({"extra": extra}).eq(
            "id", row["id"]
        ).execute()
        return {"ok": True, "disliked_exercises": disliked, "stored": "intake"}

    baseline = dict(client.get("baseline") or {})
    prefs = dict(baseline.get("exercise_preferences") or {})
    disliked = [
        str(item).strip()
        for item in (prefs.get("disliked_exercises") or [])
        if str(item).strip()
    ]
    if not any(_normalize_exercise_token(item) == target_norm for item in disliked):
        disliked.append(name)
    prefs["disliked_exercises"] = disliked[:50]
    baseline["exercise_preferences"] = prefs
    supa.table("coaching_clients").update({"baseline": baseline}).eq(
        "id", client_id
    ).execute()
    return {"ok": True, "disliked_exercises": disliked, "stored": "baseline"}


def submit_intake(
    profile_id: str,
    body: Dict[str, Any],
    *,
    angled_photos: Optional[List[Dict[str, str]]] = None,
) -> Dict[str, Any]:
    """Persist a client's training brief and queue their first program when needed."""
    client = ensure_client_for_profile(profile_id)
    if not client:
        raise PermissionError("not_linked")

    _validate_intake_body(body)

    retained = _normalize_intake_photos(body.get("retained_photos") or body.get("photos"))
    uploaded = _normalize_intake_photos(angled_photos or [])
    # Uploaded angles win over retained ones for the same slot.
    merged_by_angle = {p["angle"]: p["url"] for p in retained}
    merged_by_angle.update({p["angle"]: p["url"] for p in uploaded})
    final_photos = _require_intake_photos(
        [{"angle": angle, "url": url} for angle, url in merged_by_angle.items()]
    )

    goal_detail = str(body.get("goal_detail") or "").strip()[:2000]
    nutrition_support = str(body.get("nutrition_support") or "no_nutrition_guidance").strip()[:120]
    injuries = str(body.get("injuries") or "").strip()[:2000]
    try:
        time_per_session = int(body.get("time_per_session"))
    except (TypeError, ValueError):
        time_per_session = 0

    response = _build_intake_response(client["id"], body)
    _attach_preferred_name_to_response(response, body)
    response["completed_at"] = datetime.now(timezone.utc).isoformat()
    training_days = response["extra"].get("training_days") or []
    equipment = response.get("equipment") or []

    # Strip photo fields so they are not written onto intake_responses.
    response.pop("photos", None)

    supa = get_coaching_supabase()
    existing_rows = (
        supa.table("coaching_intake_responses")
        .select("id")
        .eq("client_id", client["id"])
        .order("completed_at", desc=True)
        .limit(1)
        .execute()
        .data
        or []
    )
    is_update = _profile_intake_completed_at(profile_id) is not None
    if is_update and existing_rows:
        supa.table("coaching_intake_responses").update(response).eq(
            "id", existing_rows[0]["id"]
        ).execute()
        stored_intake = {**response, "id": existing_rows[0]["id"]}
    else:
        intake_result = supa.table("coaching_intake_responses").insert(response).execute()
        if not intake_result.data:
            raise RuntimeError("Failed to save coaching intake")
        stored_intake = intake_result.data[0]

    _replace_intake_photos(
        intake_id=str(stored_intake["id"]),
        client_id=str(client["id"]),
        photos=final_photos,
    )

    existing_baseline = client.get("baseline")
    baseline = dict(existing_baseline) if isinstance(existing_baseline, dict) else {}
    baseline.update(
        {
            "experience_level": str(body.get("experience_level") or "").strip()[:80],
            "equipment": equipment,
            "time_per_session": time_per_session,
            "injuries": injuries,
            "nutrition_support": nutrition_support,
        }
    )
    existing_schedule = client.get("schedule")
    schedule = dict(existing_schedule) if isinstance(existing_schedule, dict) else {}
    schedule.update({"training_days": training_days})

    now = datetime.now(timezone.utc).isoformat()
    preferred_name = _usable_intake_name(body.get("preferred_name"))
    if not preferred_name and isinstance(body.get("extra"), Mapping):
        preferred_name = _usable_intake_name(body["extra"].get("preferred_name"))

    _apply_intake_client_fields(
        supa,
        client=client,
        goal_detail=goal_detail,
        baseline=baseline,
        schedule=schedule,
        training_days=training_days,
        completed_at=now,
        preferred_name=preferred_name,
    )

    if preferred_name:
        try:
            from app.services import supabase_db

            supabase_db.update_profile_full_name(profile_id, full_name=preferred_name)
        except Exception:  # noqa: BLE001
            _LOG.debug(
                "intake profile full_name sync failed profile=%s",
                profile_id,
                exc_info=True,
            )

    _propagate_intake_to_profile_clients(
        profile_id,
        primary_client_id=str(client["id"]),
        stored_intake=stored_intake,
        goal_detail=goal_detail,
        baseline=baseline,
        schedule=schedule,
        training_days=training_days,
        completed_at=now,
        is_update=is_update,
        preferred_name=preferred_name,
    )

    _maybe_queue_plan_for_client(profile_id, client, stored_intake, is_update=is_update)

    delivery = coaching_plan_delivery.get_plan_delivery(client["id"])
    return {
        "intake_completed": True,
        "updated": is_update,
        "client_id": str(client["id"]),
        "plan_delivery": delivery,
    }


_NUTRITION_ON_PLAN = frozenset({"yes", "mostly", "no"})
_BORED = frozenset({"yes", "a_bit", "no"})
_WORKOUT_COMPLETED = frozenset({"yes", "modified", "skipped", "rest_day"})
_DAILY_CHECKIN_INT_KEYS = ("mood", "soreness", "hunger", "workout_hardness")
_DAILY_CHECKIN_KEYS = (
    "workout_completed",
    "nutrition_on_plan",
    "weight",
    "mood",
    "sleep_hours",
    "soreness",
    "hunger",
    "workout_hardness",
    "bored",
    "notes",
    "daily_steps",
    "photo_url",
    "photo_urls",
)


def _mirror_daily_checkin_logs(
    client_id: str,
    *,
    the_date: str,
    weight: Any = None,
    daily_steps: Any = None,
    cardio_minutes: Any = None,
    cardio_modality: Any = None,
) -> None:
    """Best-effort mirror of daily objective fields into log tables for Progress."""
    supa = get_coaching_supabase()
    if weight is not None:
        try:
            lbs = float(weight)
        except (TypeError, ValueError):
            lbs = None
        if lbs is not None and lbs > 0:
            try:
                supa.table("coaching_weight_logs").upsert(
                    {
                        "client_id": client_id,
                        "date": the_date,
                        "weight_lbs": lbs,
                    },
                    on_conflict="client_id,date",
                ).execute()
            except Exception:
                _LOG.warning("daily checkin: weight log failed", exc_info=True)
    if daily_steps is not None:
        try:
            steps = max(0, int(daily_steps))
        except (TypeError, ValueError):
            steps = None
        if steps is not None:
            try:
                from app.services import coaching_nutrition_service

                coaching_nutrition_service.sync_steps(
                    client_id, steps, source="manual", on_date=the_date
                )
            except Exception:
                _LOG.warning("daily checkin: steps log failed", exc_info=True)
    if cardio_minutes is not None:
        try:
            mins = max(0, int(cardio_minutes))
        except (TypeError, ValueError):
            mins = 0
        # One mirrored cardio row per day from the daily check-in (replace on edit).
        try:
            (
                supa.table("coaching_cardio_logs")
                .delete()
                .eq("client_id", client_id)
                .eq("date", the_date)
                .eq("notes", "daily_checkin")
                .execute()
            )
        except Exception:
            _LOG.warning("daily checkin: cardio cleanup failed", exc_info=True)
        if mins > 0:
            modality = str(cardio_modality or "other").strip().lower() or "other"
            try:
                supa.table("coaching_cardio_logs").insert(
                    {
                        "client_id": client_id,
                        "date": the_date,
                        "modality": modality[:40],
                        "duration_min": mins,
                        "notes": "daily_checkin",
                    }
                ).execute()
            except Exception:
                _LOG.warning("daily checkin: cardio log failed", exc_info=True)


def _is_missing_checkin_column_error(exc: BaseException) -> bool:
    text = str(exc).lower()
    return "coaching_daily_checkins" in text and (
        "pgrst204" in text
        or "schema cache" in text
        or "could not find the" in text
        or "does not exist" in text
        or "undefined column" in text
    )


def _strip_optional_checkin_columns(payload: Dict[str, Any]) -> Dict[str, Any]:
    """Drop columns that may be missing on older DBs so upsert can still succeed."""
    cleaned = dict(payload)
    for key in ("pulse", "daily_steps", "water_oz", "soreness", "hunger", "workout_hardness", "bored", "photo_urls"):
        cleaned.pop(key, None)
    return cleaned


def upsert_daily_checkin(client_id: str, body: Dict[str, Any]) -> Dict[str, Any]:
    """Upsert the single daily check-in row for ``client_id`` + date (create or edit)."""
    from app.services import daily_checkin_pulse

    cid = str(client_id or "").strip()
    if not cid:
        raise ValueError("client_id_required")
    the_date = body.get("date") or date.today().isoformat()
    payload: Dict[str, Any] = {
        "client_id": cid,
        "date": the_date,
        "submitted_at": datetime.now(timezone.utc).isoformat(),
    }

    questions = daily_checkin_pulse.questions_for_date(the_date)
    allowed_ids = [q["id"] for q in questions]
    if body.get("pulse_answers") is not None or body.get("answers") is not None:
        answers = daily_checkin_pulse.clean_pulse_answers(
            body.get("pulse_answers")
            if body.get("pulse_answers") is not None
            else body.get("answers"),
            allowed_ids=allowed_ids,
        )
        payload["pulse"] = daily_checkin_pulse.build_pulse_payload(
            on_date=the_date,
            questions=questions,
            answers=answers,
        )

    for key in _DAILY_CHECKIN_KEYS:
        if body.get(key) is None:
            continue
        value = body[key]
        if key in _DAILY_CHECKIN_INT_KEYS:
            try:
                n = int(value)
            except (TypeError, ValueError) as exc:
                raise ValueError(f"invalid_{key}") from exc
            if n < 1 or n > 5:
                raise ValueError(f"invalid_{key}")
            payload[key] = n
        elif key == "nutrition_on_plan":
            cleaned = str(value).strip().lower()
            if cleaned not in _NUTRITION_ON_PLAN:
                raise ValueError("invalid_nutrition_on_plan")
            payload[key] = cleaned
        elif key == "bored":
            cleaned = str(value).strip().lower()
            if cleaned not in _BORED:
                raise ValueError("invalid_bored")
            payload[key] = cleaned
        elif key == "workout_completed":
            cleaned = str(value).strip().lower()
            if cleaned not in _WORKOUT_COMPLETED:
                raise ValueError("invalid_workout_completed")
            payload[key] = cleaned
        elif key == "daily_steps":
            try:
                payload[key] = max(0, int(value))
            except (TypeError, ValueError) as exc:
                raise ValueError("invalid_daily_steps") from exc
        elif key == "weight":
            try:
                payload[key] = float(value)
            except (TypeError, ValueError) as exc:
                raise ValueError("invalid_weight") from exc
        elif key == "photo_urls":
            from app.services import coaching_checkins

            normalized = coaching_checkins.normalize_photo_urls(value)
            payload[key] = normalized
            if normalized and not payload.get("photo_url"):
                payload["photo_url"] = normalized[0].get("url")
        elif key == "photo_url":
            cleaned = str(value or "").strip()
            if cleaned:
                payload[key] = cleaned
        else:
            payload[key] = value
    supa = get_coaching_supabase()
    try:
        res = (
            supa.table("coaching_daily_checkins")
            .upsert(payload, on_conflict="client_id,date")
            .execute()
        )
    except Exception as exc:
        if not _is_missing_checkin_column_error(exc):
            raise
        # Older DBs may lack pulse / daily_steps — retry with core columns only.
        _LOG.warning("daily checkin: retrying upsert without optional columns: %s", exc)
        payload = _strip_optional_checkin_columns(payload)
        res = (
            supa.table("coaching_daily_checkins")
            .upsert(payload, on_conflict="client_id,date")
            .execute()
        )
    saved = (res.data or [None])[0]
    if not saved:
        # Some PostgREST configs return no representation on upsert — re-read.
        try:
            saved = (
                supa.table("coaching_daily_checkins")
                .select("*")
                .eq("client_id", cid)
                .eq("date", the_date)
                .limit(1)
                .execute()
                .data
                or [None]
            )[0]
        except Exception:
            saved = None
    if not saved:
        raise RuntimeError("Failed to save check-in")
    try:
        _mirror_daily_checkin_logs(
            cid,
            the_date=the_date,
            weight=payload.get("weight", body.get("weight")),
            daily_steps=payload.get("daily_steps", body.get("daily_steps")),
            cardio_minutes=body.get("cardio_minutes"),
            cardio_modality=body.get("cardio_modality"),
        )
    except Exception:
        _LOG.warning("daily checkin: mirror failed", exc_info=True)
    return saved


def submit_checkin(profile_id: str, body: Dict[str, Any]) -> Dict[str, Any]:
    """Upsert today's daily check-in (objective fields + optional pulse).

    Coaching clients write to ``coaching_daily_checkins`` (and mirror into their
    coach's logs). Everyone else keeps a lightweight self-tracked log in the
    profile-keyed ``daily_checkins`` table so daily check-ins work for all users.
    """
    client = get_client_by_profile(profile_id)
    if not client:
        from app.services import daily_checkin_general

        return daily_checkin_general.submit(profile_id, body)
    return upsert_daily_checkin(str(client["id"]), body)


_CHECKIN_SELECT_FULL = (
    "id, date, pulse, soreness, hunger, nutrition_on_plan, workout_hardness, bored, "
    "workout_completed, mood, sleep_hours, notes, weight, daily_steps, photo_url, photo_urls, "
    "submitted_at"
)
_CHECKIN_SELECT_BASIC = (
    "id, date, workout_completed, nutrition_on_plan, mood, sleep_hours, notes, "
    "weight, submitted_at"
)


def get_today_checkin(profile_id: str, *, on_date: Optional[str] = None) -> Dict[str, Any]:
    """Return today's rotating questions + any saved pulse for the client."""
    from app.services import daily_checkin_pulse

    client = get_client_by_profile(profile_id)
    if not client:
        # Non-coaching users have no coach pulse questions — fall back to the
        # lightweight self-tracked daily log (same response shape).
        from app.services import daily_checkin_general

        return daily_checkin_general.get_today(profile_id, on_date=on_date)
    the_date = (on_date or "").strip() or date.today().isoformat()
    questions = daily_checkin_pulse.questions_for_date(the_date)
    supa = get_coaching_supabase()
    row = None
    try:
        row = (
            supa.table("coaching_daily_checkins")
            .select(_CHECKIN_SELECT_FULL)
            .eq("client_id", client["id"])
            .eq("date", the_date)
            .limit(1)
            .execute()
            .data
            or [None]
        )[0]
    except Exception as exc:
        if not _is_missing_checkin_column_error(exc):
            raise
        _LOG.warning("daily checkin: falling back to basic select: %s", exc)
        row = (
            supa.table("coaching_daily_checkins")
            .select(_CHECKIN_SELECT_BASIC)
            .eq("client_id", client["id"])
            .eq("date", the_date)
            .limit(1)
            .execute()
            .data
            or [None]
        )[0]
    answers: Dict[str, int] = {}
    if row and isinstance(row.get("pulse"), dict):
        answers = daily_checkin_pulse.clean_pulse_answers(
            (row.get("pulse") or {}).get("answers"),
            allowed_ids=[q["id"] for q in questions],
        )
    return {
        "date": the_date,
        "questions": questions,
        "sections": [
            {"id": s, "label": daily_checkin_pulse.section_label(s)}
            for s in daily_checkin_pulse.SECTIONS
        ],
        "answers": answers,
        "checkin": row,
        # One daily check-in per day — completed once vitals (or pulse) exist.
        "completed": bool(row),
    }


def list_daily_checkins(profile_id: str, *, limit: int = 60) -> List[Dict[str, Any]]:
    """Past daily check-ins for the member (newest first).

    Powers the member-facing progress/review screen so their logged weight,
    steps, and readiness never "disappear" after the day rolls over. Reads the
    same ``coaching_daily_checkins`` rows the daily check-in writes, so this is a
    pure read of already-persisted data.
    """
    client = get_client_by_profile(profile_id)
    if not client:
        raise PermissionError("not_linked")
    supa = get_coaching_supabase()
    capped = max(1, min(365, int(limit or 60)))
    try:
        rows = (
            supa.table("coaching_daily_checkins")
            .select(_CHECKIN_SELECT_FULL)
            .eq("client_id", client["id"])
            .order("date", desc=True)
            .limit(capped)
            .execute()
            .data
            or []
        )
    except Exception as exc:
        if not _is_missing_checkin_column_error(exc):
            raise
        _LOG.warning("daily checkin history: falling back to basic select: %s", exc)
        rows = (
            supa.table("coaching_daily_checkins")
            .select(_CHECKIN_SELECT_BASIC)
            .eq("client_id", client["id"])
            .order("date", desc=True)
            .limit(capped)
            .execute()
            .data
            or []
        )
    return list(rows)


def get_entitlement_by_session(session_id: str) -> Optional[Dict[str, Any]]:
    """Look up a paid entitlement by Stripe Checkout session id (success page)."""
    if not session_id:
        return None
    res = (
        get_coaching_supabase()
        .table("coaching_entitlements")
        .select(
            "id, claim_code, claimed_at, status, profile_id, email, coach_id, offer_id, "
            "stripe_subscription_id, stripe_customer_id"
        )
        .eq("stripe_checkout_session_id", session_id)
        .limit(1)
        .execute()
    )
    rows = res.data or []
    return rows[0] if rows else None


def preview_claim_code(profile_id: str, code: str) -> Dict[str, Any]:
    """Resolve a claim code to the coach/community it links to, WITHOUT claiming.

    Used by mobile onboarding so the user can confirm who they're joining before
    redeeming. Raises the same errors as :func:`claim_entitlement`.
    """
    from app.services import coaching_dev_access

    if coaching_dev_access.is_dev_claim_code(code):
        coaching_dev_access.ensure_dev_entitlement()

    normalized = (code or "").strip().upper().replace("-", "").replace(" ", "")
    if not normalized:
        raise ValueError("code_required")

    supa = get_coaching_supabase()
    ent = (
        supa.table("coaching_entitlements")
        .select("id, coach_id, profile_id, access_active, status")
        .eq("claim_code", normalized)
        .limit(1)
        .execute()
        .data
    )
    if not ent:
        raise LookupError("invalid_code")
    entitlement = ent[0]

    existing_profile = entitlement.get("profile_id")
    redeemed_by_me = bool(existing_profile) and existing_profile == profile_id
    # "Already in" only when the entitlement is mine AND still active. A cancelled
    # entitlement (access_active off) reads as "lapsed" so the user isn't falsely
    # told they're a member. Scoped to this specific entitlement, so a lapsed
    # claim never blocks a different code for another coach/community.
    access_active = bool(entitlement.get("access_active"))
    already_mine = redeemed_by_me and access_active
    claim_lapsed = redeemed_by_me and not access_active
    if existing_profile and not redeemed_by_me:
        other = None
        try:
            from app.services.supabase_db import get_profile_by_id

            other = get_profile_by_id(str(existing_profile))
        except Exception:
            other = None
        if other:
            raise PermissionError("code_already_claimed")

    return {
        "coach": _coach_public(entitlement.get("coach_id")),
        "already_claimed_by_me": already_mine,
        "claim_lapsed": claim_lapsed,
        "status": entitlement.get("status"),
    }


def claim_entitlement(
    profile_id: str,
    code: str,
    *,
    invite_code: Optional[str] = None,
) -> Dict[str, Any]:
    """Redeem a claim code: attach the entitlement to this FitFo profile and
    create/link the coach's roster row (coaching_clients). Idempotent for the
    same profile."""
    from app.services import coaching_dev_access

    if coaching_dev_access.is_dev_claim_code(code):
        coaching_dev_access.ensure_dev_entitlement()

    normalized = (code or "").strip().upper().replace("-", "").replace(" ", "")
    if not normalized:
        raise ValueError("code_required")

    supa = get_coaching_supabase()
    ent = (
        supa.table("coaching_entitlements")
        .select(
            "id, coach_id, offer_id, profile_id, client_id, access_active, email, "
            "community_id, status, community_invite_code"
        )
        .eq("claim_code", normalized)
        .limit(1)
        .execute()
        .data
    )
    if not ent:
        raise LookupError("invalid_code")
    entitlement = ent[0]

    # Already claimed?
    existing_profile = entitlement.get("profile_id")
    if existing_profile and existing_profile != profile_id:
        other = None
        try:
            from app.services.supabase_db import get_profile_by_id

            other = get_profile_by_id(str(existing_profile))
        except Exception:
            other = None
        if other:
            raise PermissionError("code_already_claimed")

    coach_id = entitlement.get("coach_id")
    if invite_code and not entitlement.get("community_invite_code"):
        try:
            from app.services import coaching_community_invites

            coaching_community_invites.stamp_entitlement_invite(
                entitlement_id=str(entitlement["id"]),
                invite_code=invite_code,
            )
            entitlement["community_invite_code"] = (
                coaching_community_invites.normalize_invite_code(invite_code)
            )
        except Exception:  # noqa: BLE001
            pass

    attach_entitlement_to_profile(
        entitlement, profile_id, invite_code=invite_code
    )
    coaching_dev_access.maybe_seed_after_dev_claim(profile_id, code, coach_id)
    return {"claimed": True, "coach": _coach_public(coach_id)}


def _profile_exists(profile_id: str) -> bool:
    pid = str(profile_id or "").strip()
    if not pid:
        return False
    try:
        from app.services.supabase_db import get_profile_by_id

        return get_profile_by_id(pid) is not None
    except Exception:
        return False


def attach_entitlement_to_profile(
    entitlement: Dict[str, Any],
    profile_id: str,
    *,
    invite_code: Optional[str] = None,
) -> Optional[str]:
    """Link an entitlement to a FitFo profile and ensure a coaching_clients row.

    Shared by the claim-code redeem flow and the paid auto-link flow (when a
    buyer enters their FitFo @username at checkout). Idempotent for the same
    profile. Returns the resulting coaching_clients.id.
    """
    supa = get_coaching_supabase()
    coach_id = entitlement.get("coach_id")
    now = "now()"

    # Reuse this coach's roster row for the profile, else create one. A profile
    # may legitimately be on more than one coach's roster, so this is always
    # coach-scoped rather than adopting an unrelated coach's client row.
    client = get_client_by_profile(profile_id, coach_id=str(coach_id) if coach_id else None)
    newly_linked = False
    if client is None:
        prof = None
        try:
            from app.services.supabase_db import get_profile_by_id

            prof = get_profile_by_id(profile_id)
        except Exception:
            prof = None
        # coaching_clients.email is NOT NULL + unique per coach. Prefer a real
        # email, else a stable per-profile placeholder so the row is unique.
        email = (
            (prof or {}).get("email")
            or entitlement.get("email")
            or f"{profile_id}@app.fitfo"
        )
        normalized_email = str(email).strip().lower()
        # Entitlements minted for a specific roster row (spreadsheet migration
        # invites) adopt that exact ghost even when the member signs up with a
        # different email than the coach had on file.
        ghost = None
        ent_client_id = entitlement.get("client_id")
        if ent_client_id:
            candidate = get_client_by_id(str(ent_client_id))
            if (
                candidate
                and str(candidate.get("coach_id") or "") == str(coach_id or "")
                and not candidate.get("profile_id")
            ):
                ghost = candidate
                normalized_email = str(
                    candidate.get("email") or normalized_email
                ).strip().lower()
        if ghost is None:
            ghost = (
                get_client_by_coach_email(str(coach_id), normalized_email)
                if coach_id
                else None
            )
        if ghost:
            existing_profile = ghost.get("profile_id")
            if (
                existing_profile
                and str(existing_profile) != str(profile_id)
                and _profile_exists(str(existing_profile))
            ):
                raise PermissionError("email_already_linked")
            roster_name = coaching_programs._client_display_name(
                {
                    "name": ghost.get("name"),
                    "email": normalized_email,
                    "username": (prof or {}).get("username"),
                },
                prof,
            )
            patch = {
                "coach_id": coach_id,
                "profile_id": profile_id,
                "email": normalized_email,
                "name": roster_name,
                "status": "active",
                "linked_at": now,
            }
            supa.table("coaching_clients").update(patch).eq("id", ghost["id"]).execute()
            client = {**ghost, **patch}
            newly_linked = True
            sync_profile_intake_to_client(profile_id, str(ghost["id"]))
        else:
            insert = {
                "coach_id": coach_id,
                "profile_id": profile_id,
                "email": normalized_email,
                "name": coaching_programs._client_display_name(
                    {
                        "email": normalized_email,
                        "username": (prof or {}).get("username"),
                    },
                    prof,
                ),
                "status": "active",
                "linked_at": now,
            }
            created = supa.table("coaching_clients").insert(insert).execute().data
            client = created[0] if created else None
            newly_linked = True
            if client:
                sync_profile_intake_to_client(profile_id, str(client["id"]))
    elif not client.get("coach_id") and coach_id:
        supa.table("coaching_clients").update({"coach_id": coach_id}).eq(
            "id", client["id"]
        ).execute()
        newly_linked = True

    client_id = (client or {}).get("id")

    is_presale_reserved = str(entitlement.get("status") or "") == "reserved"
    entitlement_patch: Dict[str, Any] = {
        "profile_id": profile_id,
        "client_id": client_id,
        "access_active": True,
        "claimed_at": now,
        "updated_at": now,
    }
    if not is_presale_reserved:
        entitlement_patch["status"] = "active"

    supa.table("coaching_entitlements").update(entitlement_patch).eq(
        "id", entitlement["id"]
    ).execute()

    # Send the new client's info to their coach (dashboard bell + push). Only on
    # the first link so a webhook retry / re-claim doesn't re-notify.
    if newly_linked and coach_id:
        try:
            from app.services import coaching_notifications

            coaching_notifications.notify_coach_new_client(
                coach_id=str(coach_id),
                client_id=client_id,
                client_name=(client or {}).get("name"),
                client_email=(client or {}).get("email"),
            )
        except Exception:  # noqa: BLE001 - never fail the link on a notify error
            pass

        try:
            from app.services import coaching_nurture_drafts

            if client_id:
                # Personalized join DMs for the coach to approve — never auto-sent.
                coaching_nurture_drafts.enqueue_join_drafts(
                    str(coach_id), str(client_id)
                )
        except Exception:  # noqa: BLE001
            pass

        try:
            from app.services import coaching_community_invites

            # Friend joined via a member's ?invite= → referrer gets 50% next month.
            coaching_community_invites.qualify_and_reward(
                referred_profile_id=profile_id,
                entitlement=entitlement,
                invite_code=invite_code,
            )
        except Exception:  # noqa: BLE001
            pass

        # Give the new client access to the coach's community (group layer).
        try:
            from app.services import coaching_community

            community = coaching_community.resolve_entitlement_community(
                coach_id=str(coach_id) if coach_id else None,
                community_id=entitlement.get("community_id"),
                offer_id=entitlement.get("offer_id"),
            )
            if community and client_id:
                coaching_community.add_member(
                    str(community["id"]),
                    client_id=str(client_id),
                    profile_id=profile_id,
                    role="client",
                    status="active",
                )
        except Exception:  # noqa: BLE001 - never fail the link on community setup
            pass

        if client_id and profile_id:
            try:
                refreshed = get_client_by_profile(profile_id, coach_id=str(coach_id) if coach_id else None)
                target = refreshed or client
                ensure_initial_plan_queued(
                    str(profile_id),
                    target,
                    process_immediately=True,
                )
            except Exception:  # noqa: BLE001
                _LOG.warning(
                    "initial plan queue failed profile=%s client=%s",
                    profile_id,
                    client_id,
                    exc_info=True,
                )

        if is_presale_reserved and coach_id:
            try:
                from app.services.coaching_client_chat import ensure_shared_chat_room

                ensure_shared_chat_room(str(coach_id), "presale")
            except Exception:  # noqa: BLE001
                pass

    return client_id


# ── Coach-side: link + search ───────────────────────────────────────────


def search_profiles(query: str, limit: int = 10) -> List[Dict[str, Any]]:
    """Typeahead over FitFo profiles by username or full name (coach linking)."""
    q = (query or "").strip()
    if not q:
        return []
    from app.services.supabase_db import get_supabase

    res = (
        get_supabase()
        .rpc(
            "search_fitfo_profiles",
            {"search_query": q, "result_limit": max(1, min(limit, 25))},
        )
        .execute()
    )
    rows = list(res.data or [])
    return [
        {
            "id": row["id"],
            "username": row.get("username"),
            "full_name": row.get("full_name"),
            "avatar_url": row.get("avatar_url"),
        }
        for row in rows
    ]


def link_profile_to_client(
    client_id: str, *, username: Optional[str] = None, profile_id: Optional[str] = None
) -> Dict[str, Any]:
    """Set coaching_clients.profile_id from a FitFo @username or uuid."""
    resolved_id = (profile_id or "").strip() or None
    resolved_username: Optional[str] = None
    if not resolved_id and username:
        from app.services.supabase_db import get_profile_by_username

        prof = get_profile_by_username(username)
        if not prof:
            raise LookupError("profile_not_found")
        resolved_id = prof["id"]
        resolved_username = prof.get("username")
    if not resolved_id:
        raise ValueError("username_or_profile_id_required")

    from app.services.supabase_db import get_profile_by_id

    profile = get_profile_by_id(resolved_id)
    display_name = coaching_programs._client_display_name(
        {
            "name": None,
            "email": (profile or {}).get("email"),
            "username": resolved_username or (profile or {}).get("username"),
        },
        profile,
    )

    patch: Dict[str, Any] = {"profile_id": resolved_id, "linked_at": "now()"}
    if display_name and display_name != "Client":
        patch["name"] = display_name

    res = (
        get_coaching_supabase()
        .table("coaching_clients")
        .update(patch)
        .eq("id", client_id)
        .execute()
    )
    if not res.data:
        raise LookupError("client_not_found")
    row = res.data[0]
    return {"id": row["id"], "profile_id": resolved_id, "linked_username": resolved_username}


def unlink_profile(client_id: str) -> None:
    """Remove a client from the coach roster and free their email slot."""
    release_client_roster_slot(client_id)


def create_client_for_coach(
    coach_id: str,
    *,
    profile_id: Optional[str] = None,
    username: Optional[str] = None,
) -> Dict[str, Any]:
    """Add a FitFo user to the coach's roster from the dashboard."""
    resolved_id = (profile_id or "").strip() or None
    resolved_username: Optional[str] = None
    if not resolved_id and username:
        from app.services.supabase_db import get_profile_by_username

        prof = get_profile_by_username(username)
        if not prof:
            raise LookupError("profile_not_found")
        resolved_id = prof["id"]
        resolved_username = prof.get("username")
    if not resolved_id:
        raise ValueError("username_or_profile_id_required")

    supa = get_coaching_supabase()
    existing = get_client_by_profile(resolved_id, coach_id=coach_id)
    if existing:
        return {
            "id": existing["id"],
            "profile_id": resolved_id,
            "linked_username": resolved_username,
            "already_on_roster": True,
        }

    prof = None
    try:
        from app.services.supabase_db import get_profile_by_id

        prof = get_profile_by_id(resolved_id)
        if prof and not resolved_username:
            resolved_username = prof.get("username")
    except Exception:
        prof = None

    email = (
        (prof or {}).get("email")
        or f"{resolved_id}@app.fitfo"
    )
    insert = {
        "coach_id": coach_id,
        "profile_id": resolved_id,
        "email": str(email).strip().lower(),
        "name": coaching_programs._client_display_name(
            {
                "email": email,
                "username": resolved_username or (prof or {}).get("username"),
            },
            prof,
        ),
        "status": "active",
        "linked_at": datetime.now(timezone.utc).isoformat(),
    }
    created = supa.table("coaching_clients").insert(insert).execute().data
    if not created:
        raise RuntimeError("client_create_failed")
    row = created[0]
    sync_profile_intake_to_client(resolved_id, str(row["id"]))

    try:
        from app.services import coaching_community

        community = coaching_community.ensure_default_community(str(coach_id))
        if community:
            coaching_community.add_member(
                str(community["id"]),
                client_id=str(row["id"]),
                profile_id=resolved_id,
                role="client",
                status="active",
            )
    except Exception:  # noqa: BLE001 — never fail the add on side effects
        pass

    try:
        from app.services import coaching_notifications, coaching_nurture_drafts

        coaching_notifications.notify_coach_new_client(
            coach_id=str(coach_id),
            client_id=str(row["id"]),
            client_name=row.get("name"),
            client_email=row.get("email"),
        )
        coaching_nurture_drafts.enqueue_join_drafts(str(coach_id), str(row["id"]))
    except Exception:  # noqa: BLE001
        pass

    return {
        "id": row["id"],
        "profile_id": resolved_id,
        "linked_username": resolved_username,
        "already_on_roster": False,
    }
