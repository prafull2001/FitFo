"""Reconcile webinar RSVPs (coaching_presale_leads) with live attendance."""

from __future__ import annotations

import logging
from typing import Any, Dict, List, Mapping, Optional, Set

from app.services.coaching_db import get_coaching_supabase
from app.services.coaching_live import _get_session, derive_status, list_live_attendees
from app.services.coaching_public import (
    community_member_coach_ids,
    fetch_community_presale_leads,
    is_live_rsvp_source,
)
from app.services.supabase_db import get_profile_by_id, get_profile_by_phone

_LOG = logging.getLogger(__name__)

# Back-compat alias — live landing historically used source=webinar.
WEBINAR_SOURCE = "webinar"


def _normalize_phone(value: Any) -> str:
    return "".join(ch for ch in str(value or "") if ch.isdigit())


def _webinar_signups(coach_id: str) -> List[Mapping[str, Any]]:
    rows = fetch_community_presale_leads(coach_id)
    return [r for r in rows if is_live_rsvp_source(r.get("source"))]


def _audience_attendees(session_id: str, coach_id: str) -> List[Mapping[str, Any]]:
    payload = list_live_attendees(coach_id, session_id)
    rows = payload.get("attendees") or []
    return [r for r in rows if isinstance(r, dict) and str(r.get("role") or "") == "audience"]


def _lead_row(lead: Mapping[str, Any], *, status: str, profile_id: Optional[str] = None) -> Dict[str, Any]:
    return {
        "lead_id": lead.get("id"),
        "name": lead.get("name"),
        "phone": lead.get("phone"),
        "email": lead.get("email"),
        "source": lead.get("source"),
        "signed_up_at": lead.get("created_at"),
        "notified_at": lead.get("notified_at"),
        "profile_id": profile_id,
        "attendance_status": status,
    }


def build_webinar_funnel(*, coach_id: str, session_id: str) -> Dict[str, Any]:
    """Compare webinar signups to audience rows for one live session."""
    session = _get_session(session_id)
    if not session:
        raise LookupError("session_not_found")

    coach_ids = set(community_member_coach_ids(coach_id))
    session_coach = str(session.get("coach_id") or "")
    if session_coach and session_coach not in coach_ids:
        raise PermissionError("session_not_for_coach")

    signups = _webinar_signups(coach_id)
    attendees = _audience_attendees(session_id, coach_id)

    attended_user_ids: Set[str] = set()
    guest_count = 0
    walk_in_rows: List[Dict[str, Any]] = []
    for row in attendees:
        user_id = str(row.get("user_id") or "").strip()
        guest_id = str(row.get("guest_id") or "").strip()
        if user_id:
            attended_user_ids.add(user_id)
        elif guest_id:
            guest_count += 1
            walk_in_rows.append(
                {
                    "guest_id": guest_id,
                    "display_name": row.get("display_name"),
                    "joined_at": row.get("joined_at"),
                    "left_at": row.get("left_at"),
                    "duration_seconds": row.get("duration_seconds"),
                    "attendance_status": "guest",
                }
            )

    signup_phone_keys: Dict[str, Mapping[str, Any]] = {}
    for lead in signups:
        key = _normalize_phone(lead.get("phone"))
        if key and key not in signup_phone_keys:
            signup_phone_keys[key] = lead

    matched_profile_ids: Set[str] = set()
    attended_leads: List[Dict[str, Any]] = []
    no_show_leads: List[Dict[str, Any]] = []
    unmatched_signups: List[Dict[str, Any]] = []

    for lead in signups:
        phone = str(lead.get("phone") or "").strip()
        profile = get_profile_by_phone(phone) if phone else None
        profile_id = str(profile.get("id") or "").strip() if profile else None
        if not profile_id:
            unmatched_signups.append(_lead_row(lead, status="unknown", profile_id=None))
            continue
        matched_profile_ids.add(profile_id)
        if profile_id in attended_user_ids:
            attended_leads.append(_lead_row(lead, status="attended", profile_id=profile_id))
        else:
            no_show_leads.append(_lead_row(lead, status="no_show", profile_id=profile_id))

    member_walk_ins: List[Dict[str, Any]] = []
    for user_id in sorted(attended_user_ids):
        if user_id in matched_profile_ids:
            continue
        profile = get_profile_by_id(user_id)
        member_walk_ins.append(
            {
                "user_id": user_id,
                "display_name": (
                    (profile or {}).get("full_name")
                    or (profile or {}).get("username")
                    or "Member"
                ),
                "phone": (profile or {}).get("phone"),
                "attendance_status": "walk_in",
            }
        )

    return {
        "coach_id": coach_id,
        "session_id": session_id,
        "session_title": session.get("title"),
        "session_status": derive_status(session),
        "session_started_at": session.get("started_at") or session.get("scheduled_start_at"),
        "summary": {
            "signed_up": len(signups),
            "attended": len(attended_leads),
            "no_show": len(no_show_leads),
            "unmatched_signups": len(unmatched_signups),
            "member_walk_ins": len(member_walk_ins),
            "guest_viewers": guest_count,
            "total_audience_rows": len(attendees),
        },
        "signed_up": [_lead_row(l, status="signed_up") for l in signups],
        "attended": attended_leads,
        "no_show": no_show_leads,
        "unmatched_signups": unmatched_signups,
        "walk_ins": member_walk_ins + walk_in_rows,
    }


def resolve_webinar_blast_leads(
    *,
    coach_id: str,
    session_id: Optional[str],
    audience: str,
) -> List[Mapping[str, Any]]:
    """Resolve presale lead rows for a manual webinar SMS blast."""
    audience_key = (audience or "signed_up").strip().lower()
    signups = _webinar_signups(coach_id)
    if audience_key in ("signed_up", "all_webinar", "all"):
        return signups

    if not session_id:
        raise ValueError("session_id_required")

    funnel = build_webinar_funnel(coach_id=coach_id, session_id=session_id)
    if audience_key == "no_show":
        ids = {str(r.get("lead_id") or "") for r in funnel.get("no_show") or []}
    elif audience_key == "attended":
        ids = {str(r.get("lead_id") or "") for r in funnel.get("attended") or []}
    elif audience_key == "unmatched_signups":
        ids = {str(r.get("lead_id") or "") for r in funnel.get("unmatched_signups") or []}
    else:
        raise ValueError("unknown_audience")

    return [lead for lead in signups if str(lead.get("id") or "") in ids]
