"""Admin tooling — find and repair coaching roster links that block chat."""

from __future__ import annotations

import logging
from typing import Any, Dict, List, Optional, Set, Tuple

from app.services.coaching_db import get_coaching_supabase

_LOG = logging.getLogger(__name__)

_ISSUE_NOT_LINKED = "not_linked"
_ISSUE_EMAIL_CONFLICT = "email_conflict"
_ISSUE_PARTIAL_JN = "partial_jacob_nuno"


def _profile_brief(profile_id: str) -> Dict[str, Any]:
    try:
        from app.services.supabase_db import get_profile_by_id

        prof = get_profile_by_id(profile_id) or {}
    except Exception:
        prof = {}
    return {
        "id": profile_id,
        "full_name": prof.get("full_name"),
        "username": prof.get("username"),
        "email": prof.get("email"),
        "phone": prof.get("phone"),
    }


def _coach_ids_for_profile(profile_id: str) -> Set[str]:
    """Coach ids this profile should have roster rows for."""
    pid = str(profile_id or "").strip()
    if not pid:
        return set()
    supa = get_coaching_supabase()
    coach_ids: Set[str] = set()
    try:
        members = (
            supa.table("coaching_community_members")
            .select("community_id")
            .eq("profile_id", pid)
            .eq("status", "active")
            .execute()
            .data
            or []
        )
        community_ids = [
            str(row["community_id"])
            for row in members
            if isinstance(row, dict) and row.get("community_id")
        ]
        if community_ids:
            communities = (
                supa.table("coaching_communities")
                .select("coach_id")
                .in_("id", community_ids)
                .execute()
                .data
                or []
            )
            for row in communities:
                cid = str(row.get("coach_id") or "").strip()
                if cid:
                    coach_ids.add(cid)
    except Exception:
        _LOG.warning("link_health: community lookup failed profile=%s", pid, exc_info=True)

    try:
        entitlements = (
            supa.table("coaching_entitlements")
            .select("coach_id")
            .eq("profile_id", pid)
            .eq("access_active", True)
            .execute()
            .data
            or []
        )
        for row in entitlements:
            cid = str(row.get("coach_id") or "").strip()
            if cid:
                coach_ids.add(cid)
    except Exception:
        _LOG.warning("link_health: entitlement lookup failed profile=%s", pid, exc_info=True)

    return coach_ids


def _client_link_issue(
    profile_id: str, coach_id: str
) -> Tuple[Optional[str], Optional[Dict[str, Any]]]:
    from app.services.coaching_client import (
        get_client_by_coach_email,
        get_client_by_profile,
    )

    existing = get_client_by_profile(profile_id, coach_id=coach_id)
    if existing:
        return None, existing

    prof_email = ""
    try:
        from app.services.supabase_db import get_profile_by_id

        prof = get_profile_by_id(profile_id) or {}
        prof_email = str(prof.get("email") or "").strip().lower()
    except Exception:
        prof_email = ""

    for email in {prof_email, f"{profile_id}@app.fitfo"}:
        if not email:
            continue
        ghost = get_client_by_coach_email(coach_id, email)
        if not ghost:
            continue
        ghost_profile = ghost.get("profile_id")
        if ghost_profile and str(ghost_profile) != str(profile_id):
            from app.services.coaching_client import _profile_exists

            if _profile_exists(str(ghost_profile)):
                return _ISSUE_EMAIL_CONFLICT, ghost

    return _ISSUE_NOT_LINKED, None


def coaching_status_for_profile(profile_id: str) -> Dict[str, Any]:
    """Coaching link summary for a single FitFo profile (admin user detail)."""
    pid = str(profile_id or "").strip()
    if not pid:
        return {"linked": False, "coaches": [], "communities": [], "issues": []}

    from app.services.coaching_client import get_client_by_profile
    from app.services.coaching_entitlements import (
        community_coach_ids_for_profile,
        get_active_entitlements,
        is_community_member_for_coach,
    )

    supa = get_coaching_supabase()
    coach_ids = _coach_ids_for_profile(pid)
    for ent in get_active_entitlements(pid):
        cid = str(ent.get("coach_id") or "").strip()
        if cid:
            coach_ids.add(cid)
    for cid in community_coach_ids_for_profile(pid):
        coach_ids.add(str(cid))

    communities: List[Dict[str, Any]] = []
    try:
        members = (
            supa.table("coaching_community_members")
            .select("community_id, role, status")
            .eq("profile_id", pid)
            .eq("status", "active")
            .execute()
            .data
            or []
        )
        comm_ids = [str(m["community_id"]) for m in members if m.get("community_id")]
        comm_rows: Dict[str, Dict[str, Any]] = {}
        if comm_ids:
            for row in (
                supa.table("coaching_communities")
                .select("id, name, coach_id")
                .in_("id", comm_ids)
                .execute()
                .data
                or []
            ):
                comm_rows[str(row["id"])] = row
        for member in members:
            comm = comm_rows.get(str(member.get("community_id") or ""))
            if comm:
                communities.append(
                    {
                        "id": comm.get("id"),
                        "name": comm.get("name"),
                        "coach_id": comm.get("coach_id"),
                        "role": member.get("role"),
                    }
                )
    except Exception:
        _LOG.warning("link_health: communities failed profile=%s", pid, exc_info=True)

    coaches_out: List[Dict[str, Any]] = []
    issues: List[Dict[str, Any]] = []
    for coach_id in sorted(coach_ids):
        client = get_client_by_profile(pid, coach_id=coach_id)
        coach_name = None
        try:
            row = (
                supa.table("coaching_coaches")
                .select("id, name, brand_name, handle")
                .eq("id", coach_id)
                .limit(1)
                .execute()
                .data
                or []
            )
            if row:
                coach_name = row[0].get("brand_name") or row[0].get("name")
        except Exception:
            pass

        can_chat = bool(client)
        issue = None
        if not client and is_community_member_for_coach(pid, coach_id):
            issue = _ISSUE_NOT_LINKED
            issues.append(
                {
                    "coach_id": coach_id,
                    "coach_name": coach_name,
                    "issue": issue,
                    "blocks_chat": True,
                }
            )
        elif not client:
            ent_rows = (
                supa.table("coaching_entitlements")
                .select("id")
                .eq("profile_id", pid)
                .eq("coach_id", coach_id)
                .eq("access_active", True)
                .limit(1)
                .execute()
                .data
                or []
            )
            if ent_rows:
                issue = _ISSUE_NOT_LINKED
                issues.append(
                    {
                        "coach_id": coach_id,
                        "coach_name": coach_name,
                        "issue": issue,
                        "blocks_chat": True,
                    }
                )

        coaches_out.append(
            {
                "coach_id": coach_id,
                "coach_name": coach_name,
                "client_id": (client or {}).get("id"),
                "linked": bool(client),
                "can_chat": can_chat,
                "issue": issue,
            }
        )

    try:
        from app.services.coaching_cohort import _jacob_nuno_coach_ids

        jn_ids = set(_jacob_nuno_coach_ids())
        jn_linked = [c for c in coaches_out if c["coach_id"] in jn_ids and c["linked"]]
        if jn_ids and communities and len(jn_linked) > 0 and len(jn_linked) < len(jn_ids):
            issues.append(
                {
                    "coach_id": None,
                    "coach_name": "Jacob & Nuno",
                    "issue": _ISSUE_PARTIAL_JN,
                    "blocks_chat": True,
                }
            )
    except Exception:
        pass

    return {
        "linked": any(c["linked"] for c in coaches_out),
        "profile": _profile_brief(pid),
        "communities": communities,
        "coaches": coaches_out,
        "issues": issues,
        "has_chat_blocker": bool(issues),
    }


def find_unlinked_members(
    *,
    limit: int = 50,
    offset: int = 0,
    coach_id: Optional[str] = None,
) -> Dict[str, Any]:
    """Members in a community (or with entitlements) missing a roster link."""
    supa = get_coaching_supabase()
    from app.services.coaching_client import get_client_by_profile

    try:
        query = (
            supa.table("coaching_community_members")
            .select("profile_id, community_id, created_at")
            .eq("status", "active")
            .not_.is_("profile_id", "null")
        )
        members = query.execute().data or []
    except Exception as exc:
        _LOG.warning("link_health: member scan failed", exc_info=True)
        return {"items": [], "total": 0, "limit": limit, "offset": offset, "error": str(exc)}

    comm_ids = list(
        {str(m["community_id"]) for m in members if m.get("community_id")}
    )
    comm_by_id: Dict[str, Dict[str, Any]] = {}
    if comm_ids:
        try:
            for row in (
                supa.table("coaching_communities")
                .select("id, name, coach_id")
                .in_("id", comm_ids)
                .execute()
                .data
                or []
            ):
                comm_by_id[str(row["id"])] = row
        except Exception:
            pass

    seen: Set[Tuple[str, str]] = set()
    stuck: List[Dict[str, Any]] = []
    for member in members:
        profile_id = str(member.get("profile_id") or "").strip()
        comm = comm_by_id.get(str(member.get("community_id") or ""))
        if not profile_id or not comm:
            continue
        cid = str(comm.get("coach_id") or "").strip()
        if not cid:
            continue
        if coach_id and cid != str(coach_id).strip():
            continue
        key = (profile_id, cid)
        if key in seen:
            continue
        seen.add(key)
        if get_client_by_profile(profile_id, coach_id=cid):
            continue
        stuck.append(
            {
                "profile_id": profile_id,
                "profile": _profile_brief(profile_id),
                "coach_id": cid,
                "coach_name": comm.get("name"),
                "community_id": comm.get("id"),
                "community_name": comm.get("name"),
                "issue": _ISSUE_NOT_LINKED,
                "member_since": member.get("created_at"),
            }
        )

    stuck.sort(key=lambda row: str(row.get("member_since") or ""), reverse=True)
    total = len(stuck)
    page = stuck[offset : offset + limit]
    return {"items": page, "total": total, "limit": limit, "offset": offset}


def repair_profile_links(profile_id: str) -> Dict[str, Any]:
    """Best-effort repair for one profile — returns per-coach results."""
    pid = str(profile_id or "").strip()
    if not pid:
        return {"ok": False, "error": "missing_profile_id", "results": []}

    from app.services.coaching_client import ensure_client_for_coach

    coach_ids = _coach_ids_for_profile(pid)
    try:
        from app.services.coaching_2on1_launch import launch_coach_ids, sync_launch_client_for_all_coaches
        from app.services.coaching_entitlements import community_coach_ids_for_profile

        coach_ids |= set(community_coach_ids_for_profile(pid))
        coach_ids |= set(launch_coach_ids())
        if coach_ids & set(launch_coach_ids()):
            try:
                supa = get_coaching_supabase()
                lead = (
                    supa.table("coaching_2on1_presale_leads")
                    .select("id, name, email")
                    .eq("redeemed_profile_id", pid)
                    .limit(1)
                    .execute()
                    .data
                    or []
                )
                if lead:
                    sync_launch_client_for_all_coaches(profile_id=pid, lead=lead[0])
            except Exception:
                _LOG.warning("link_health: JN sync failed profile=%s", pid, exc_info=True)
    except Exception:
        pass

    results: List[Dict[str, Any]] = []
    for coach_id in sorted(coach_ids):
        before_issue, _ = _client_link_issue(pid, coach_id)
        client = ensure_client_for_coach(pid, coach_id)
        after_issue, _ = _client_link_issue(pid, coach_id) if not client else (None, client)
        results.append(
            {
                "coach_id": coach_id,
                "client_id": (client or {}).get("id"),
                "linked": bool(client),
                "before_issue": before_issue,
                "after_issue": after_issue,
                "repaired": bool(client) and bool(before_issue),
            }
        )

    repaired_count = sum(1 for r in results if r.get("repaired"))
    still_blocked = [r for r in results if not r.get("linked")]
    return {
        "ok": repaired_count > 0 or not still_blocked,
        "profile_id": pid,
        "repaired_count": repaired_count,
        "still_blocked": len(still_blocked),
        "results": results,
        "status": coaching_status_for_profile(pid),
    }


def repair_unlinked_batch(*, limit: int = 100) -> Dict[str, Any]:
    """Repair the first ``limit`` stuck community members."""
    scan = find_unlinked_members(limit=limit, offset=0)
    items = scan.get("items") or []
    profile_ids = list(dict.fromkeys(str(i["profile_id"]) for i in items if i.get("profile_id")))
    outcomes: List[Dict[str, Any]] = []
    repaired = 0
    for pid in profile_ids:
        result = repair_profile_links(pid)
        if result.get("repaired_count", 0) > 0:
            repaired += 1
        outcomes.append(
            {
                "profile_id": pid,
                "repaired_count": result.get("repaired_count", 0),
                "still_blocked": result.get("still_blocked", 0),
            }
        )
    return {
        "scanned": len(items),
        "profiles_repaired": repaired,
        "outcomes": outcomes,
        "remaining_total": max(0, int(scan.get("total") or 0) - repaired),
    }
