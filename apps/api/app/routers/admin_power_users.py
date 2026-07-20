"""Admin power-users list for user-interview outreach (FITFO-472).

Ranks app users by recent completed-workout activity so the founder can see
who the real power users are and reach out (email / Instagram DM / mass push
+ email) to book user interviews.
"""

from __future__ import annotations

import html
import logging
import re
from collections import Counter
from datetime import datetime, timedelta, timezone
from typing import Any, List, Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field

from app.routers.admin_auth import require_admin_users_access
from app.services import admin_managed_codes, email_send, expo_push
from app.services.supabase_db import (
    get_supabase,
    is_placeholder_profile_email,
    list_primary_expo_push_tokens_for_users,
)

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/admin/power-users", tags=["admin-power-users"])

_PAGE_SIZE = 1000
_WORKOUT_ROW_CAP = 500_000
_PUSH_BODY_MAX = 500


def _parse_dt(value: Any) -> Optional[datetime]:
    if not isinstance(value, str) or not value.strip():
        return None
    text = value.strip()
    if text.endswith("Z"):
        text = f"{text[:-1]}+00:00"
    try:
        parsed = datetime.fromisoformat(text)
    except ValueError:
        return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc)


def _page_all(build_query, *, cap: int) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    offset = 0
    while offset < cap:
        page = (
            build_query().range(offset, offset + _PAGE_SIZE - 1).execute().data or []
        )
        if not page:
            break
        rows.extend(page)
        if len(page) < _PAGE_SIZE:
            break
        offset += _PAGE_SIZE
    return rows


def _clean_instagram_handle(value: Any) -> Optional[str]:
    if not isinstance(value, str):
        return None
    handle = value.strip().lower().lstrip("@")
    return handle or None


@router.get("")
def list_power_users(
    days: int = Query(default=30, ge=7, le=365),
    limit: int = Query(default=50, ge=1, le=200),
    min_recent_workouts: int = Query(default=3, ge=1, le=100),
    _: None = Depends(require_admin_users_access),
) -> dict[str, Any]:
    """Top users by workouts completed in the last `days` days, with contact
    info and activity stats for interview outreach."""
    supa = get_supabase()
    now = datetime.now(timezone.utc)
    cutoff = now - timedelta(days=days)

    workout_rows = _page_all(
        lambda: supa.table("completed_workouts")
        .select("user_id, completed_at, created_at")
        .order("created_at", desc=True),
        cap=_WORKOUT_ROW_CAP,
    )

    total_counts: Counter = Counter()
    recent_counts: Counter = Counter()
    active_days: dict[str, set[str]] = {}
    last_workout: dict[str, datetime] = {}
    first_workout: dict[str, datetime] = {}

    for row in workout_rows:
        uid = str(row.get("user_id") or "")
        if not uid:
            continue
        total_counts[uid] += 1
        moment = _parse_dt(row.get("completed_at")) or _parse_dt(row.get("created_at"))
        if moment is None:
            continue
        current_last = last_workout.get(uid)
        if current_last is None or moment > current_last:
            last_workout[uid] = moment
        current_first = first_workout.get(uid)
        if current_first is None or moment < current_first:
            first_workout[uid] = moment
        if moment >= cutoff:
            recent_counts[uid] += 1
            active_days.setdefault(uid, set()).add(moment.date().isoformat())

    ranked_ids = [
        uid
        for uid, count in sorted(
            recent_counts.items(),
            key=lambda kv: (-kv[1], -total_counts.get(kv[0], 0)),
        )
        if count >= min_recent_workouts
    ][:limit]

    profiles_by_id: dict[str, dict[str, Any]] = {}
    if ranked_ids:
        # PostgREST `in` filters cap out on URL length — chunk the id list.
        for start in range(0, len(ranked_ids), 100):
            chunk = ranked_ids[start : start + 100]
            page = (
                supa.table("profiles")
                .select(
                    "id, full_name, username, email, phone, instagram_handle, "
                    "avatar_url, created_at"
                )
                .in_("id", chunk)
                .execute()
                .data
                or []
            )
            for profile in page:
                profiles_by_id[str(profile.get("id") or "")] = profile

    users: list[dict[str, Any]] = []
    for uid in ranked_ids:
        profile = profiles_by_id.get(uid) or {}
        email = str(profile.get("email") or "").strip()
        if email and is_placeholder_profile_email(email):
            email = ""
        handle = _clean_instagram_handle(profile.get("instagram_handle"))
        last = last_workout.get(uid)
        first = first_workout.get(uid)
        users.append(
            {
                "user_id": uid,
                "full_name": profile.get("full_name"),
                "username": profile.get("username"),
                "email": email or None,
                "phone": profile.get("phone"),
                "instagram_handle": handle,
                "instagram_dm_url": f"https://ig.me/m/{handle}" if handle else None,
                "avatar_url": profile.get("avatar_url"),
                "signed_up_at": profile.get("created_at"),
                "recent_workouts": recent_counts.get(uid, 0),
                "total_workouts": total_counts.get(uid, 0),
                "active_days": len(active_days.get(uid) or ()),
                "last_workout_at": last.isoformat() if last else None,
                "first_workout_at": first.isoformat() if first else None,
            }
        )

    return {
        "generated_at": now.isoformat(),
        "window_days": days,
        "min_recent_workouts": min_recent_workouts,
        "total_matching": sum(
            1 for count in recent_counts.values() if count >= min_recent_workouts
        ),
        "users": users,
    }


def _first_name(full_name: Any, username: Any = None) -> str:
    text = str(full_name or "").strip()
    if text:
        return text.split()[0]
    handle = str(username or "").strip().lstrip("@")
    return handle or "there"


def _render_copy(template: str, *, full_name: Any = None, username: Any = None) -> str:
    name = _first_name(full_name, username)
    out = (template or "").strip()
    for token in ("{name}", "{Name}", "{{name}}", "{{Name}}"):
        out = out.replace(token, name)
    return out


@router.get("/outreach-links")
def list_outreach_links(
    _: None = Depends(require_admin_users_access),
) -> dict[str, Any]:
    """Active Pro codes + static links FitFo can drop into mass messages."""
    links: list[dict[str, Any]] = [
        {
            "id": "site",
            "label": "fitfo.app",
            "insert_text": "https://fitfo.app",
            "kind": "link",
        },
        {
            "id": "pro",
            "label": "FitFo Pro",
            "insert_text": "https://fitfo.app — open the app and upgrade to Pro",
            "kind": "link",
        },
    ]
    try:
        codes = admin_managed_codes.list_managed_codes()
    except Exception as exc:  # noqa: BLE001
        logger.info("power-users outreach codes skipped: %s", exc)
        codes = []
    for row in codes:
        if not row.get("active"):
            continue
        code = str(row.get("code") or "").strip()
        if not code:
            continue
        kind = str(row.get("code_type") or "pro_trial")
        label = str(row.get("label") or code).strip() or code
        links.append(
            {
                "id": str(row.get("id") or code),
                "label": code,
                "insert_text": f"use code {code} in the FitFo app for {label}",
                "kind": kind,
                "code": code,
            }
        )
    return {"links": links}


class PowerUsersMessageRequest(BaseModel):
    user_ids: List[str] = Field(..., min_length=1, max_length=200)
    channel: Literal["push", "email", "both"] = "both"
    title: str = Field(default="Message from FitFo", min_length=1, max_length=120)
    subject: Optional[str] = Field(default=None, max_length=200)
    body: str = Field(..., min_length=1, max_length=4000)
    deep_link: Optional[str] = Field(default=None, max_length=300)
    dry_run: bool = False


@router.post("/message")
def message_power_users(
    body: PowerUsersMessageRequest,
    _: None = Depends(require_admin_users_access),
) -> dict[str, Any]:
    """Mass-message selected power users via Expo push and/or email.

    Personalizes ``{name}``. There is no FitFo-staff in-app DM for general
    users — push + email is the admin outreach channel.
    """
    user_ids = [str(uid).strip() for uid in body.user_ids if str(uid).strip()]
    # Preserve order, drop dupes.
    user_ids = list(dict.fromkeys(user_ids))
    if not user_ids:
        raise HTTPException(status_code=400, detail="user_ids_required")

    template = body.body.strip()
    if not template:
        raise HTTPException(status_code=400, detail="message_required")

    supa = get_supabase()
    profiles_by_id: dict[str, dict[str, Any]] = {}
    for start in range(0, len(user_ids), 100):
        chunk = user_ids[start : start + 100]
        page = (
            supa.table("profiles")
            .select("id, full_name, username, email")
            .in_("id", chunk)
            .execute()
            .data
            or []
        )
        for profile in page:
            profiles_by_id[str(profile.get("id") or "")] = profile

    send_push = body.channel in ("push", "both")
    send_email = body.channel in ("email", "both")
    token_map = (
        list_primary_expo_push_tokens_for_users(user_ids) if send_push else {}
    )

    push_candidates = 0
    email_candidates = 0
    for uid in user_ids:
        profile = profiles_by_id.get(uid) or {}
        if send_push and token_map.get(uid):
            push_candidates += 1
        email = str(profile.get("email") or "").strip()
        if (
            send_email
            and email
            and not is_placeholder_profile_email(email)
        ):
            email_candidates += 1

    if body.dry_run:
        return {
            "dry_run": True,
            "requested": len(user_ids),
            "push_candidates": push_candidates,
            "email_candidates": email_candidates,
            "push_sent": 0,
            "email_sent": 0,
            "push_failed": 0,
            "email_failed": 0,
        }

    push_sent = 0
    push_failed = 0
    email_sent = 0
    email_failed = 0
    subject_template = (body.subject or body.title or "Message from FitFo").strip()
    deep_link = (body.deep_link or "").strip() or None

    for uid in user_ids:
        profile = profiles_by_id.get(uid) or {}
        content = _render_copy(
            template,
            full_name=profile.get("full_name"),
            username=profile.get("username"),
        )
        subject = _render_copy(
            subject_template,
            full_name=profile.get("full_name"),
            username=profile.get("username"),
        )

        if send_push:
            token = token_map.get(uid)
            if token:
                try:
                    push_body = content
                    if len(push_body) > _PUSH_BODY_MAX:
                        push_body = push_body[: _PUSH_BODY_MAX - 1].rstrip() + "…"
                    data: dict[str, Any] = {"kind": "admin_power_users"}
                    if deep_link:
                        data["deepLink"] = deep_link
                    expo_push.send_push(
                        expo_push_tokens=[token],
                        title=body.title.strip(),
                        body=push_body,
                        data=data,
                        log_label=f"power-users:{uid[:8]}",
                    )
                    push_sent += 1
                except Exception:  # noqa: BLE001
                    logger.exception("power-users push failed user=%s", uid)
                    push_failed += 1

        if send_email:
            email = str(profile.get("email") or "").strip()
            if email and not is_placeholder_profile_email(email):
                try:
                    if not email_send.email_configured():
                        email_failed += 1
                        continue
                    html_body = (
                        "<p style='white-space:pre-wrap;font-family:sans-serif;"
                        "font-size:15px;line-height:1.5;color:#111'>"
                        f"{html.escape(content)}</p>"
                    )
                    # Collapse excessive blank lines for HTML readability.
                    html_body = re.sub(r"\n{3,}", "\n\n", html_body)
                    email_send.send_email(
                        to=email,
                        subject=subject,
                        html=html_body,
                        text=content,
                        reply_to="arjun@fitfo.app",
                    )
                    email_sent += 1
                except Exception:  # noqa: BLE001
                    logger.exception("power-users email failed user=%s", uid)
                    email_failed += 1

    return {
        "dry_run": False,
        "requested": len(user_ids),
        "push_candidates": push_candidates,
        "email_candidates": email_candidates,
        "push_sent": push_sent,
        "email_sent": email_sent,
        "push_failed": push_failed,
        "email_failed": email_failed,
    }
