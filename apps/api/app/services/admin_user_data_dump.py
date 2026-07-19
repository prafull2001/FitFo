"""Aggregate every user-linked row we store for admin "data overload" views."""

from __future__ import annotations

import csv
import io
import json
import logging
from datetime import datetime, timezone
from typing import Any, Optional

from app.services.coaching_db import get_coaching_supabase
from app.services.supabase_db import get_supabase, is_placeholder_profile_email

_LOG = logging.getLogger(__name__)

_ROW_LIMIT = 500


def _safe_rows(query: Any) -> list[dict[str, Any]]:
    try:
        return query.execute().data or []
    except Exception as exc:
        _LOG.warning("admin user data dump query failed: %s", exc)
        return []


def _strip_secrets(row: dict[str, Any]) -> dict[str, Any]:
    return {k: v for k, v in row.items() if k not in {"password_hash"}}


def _match_presale_leads(
    supa_coaching: Any,
    *,
    email: str,
    phone: str,
) -> dict[str, Any]:
    out: dict[str, Any] = {}
    email_norm = email.strip().lower()
    phone_norm = phone.strip()

    for table in ("coaching_presale_leads", "coaching_2on1_presale_leads"):
        rows: list[dict[str, Any]] = []
        if email_norm:
            rows.extend(
                _safe_rows(
                    supa_coaching.table(table)
                    .select("*")
                    .ilike("email", email_norm)
                    .order("created_at", desc=True)
                    .limit(20)
                )
            )
        if phone_norm:
            rows.extend(
                _safe_rows(
                    supa_coaching.table(table)
                    .select("*")
                    .eq("phone", phone_norm)
                    .order("created_at", desc=True)
                    .limit(20)
                )
            )
        seen: set[str] = set()
        deduped: list[dict[str, Any]] = []
        for row in rows:
            rid = str(row.get("id") or "")
            if rid and rid not in seen:
                seen.add(rid)
                deduped.append(row)
        if deduped:
            out[table] = deduped
    return out


def _coaching_data(profile_id: str, email: str, phone: str) -> dict[str, Any]:
    try:
        supa = get_coaching_supabase()
    except Exception:
        return {"_error": "coaching database unavailable"}

    clients = _safe_rows(
        supa.table("coaching_clients")
        .select("*")
        .eq("profile_id", profile_id)
        .order("created_at", desc=True)
        .limit(50)
    )
    client_ids = [str(row["id"]) for row in clients if row.get("id")]

    intake: list[dict[str, Any]] = []
    if client_ids:
        intake = _safe_rows(
            supa.table("coaching_intake_responses")
            .select("*")
            .in_("client_id", client_ids)
            .order("created_at", desc=True)
            .limit(20)
        )

    entitlements = _safe_rows(
        supa.table("coaching_entitlements")
        .select("*")
        .eq("profile_id", profile_id)
        .order("created_at", desc=True)
        .limit(50)
    )
    community_members = _safe_rows(
        supa.table("coaching_community_members")
        .select("*")
        .eq("profile_id", profile_id)
        .order("created_at", desc=True)
        .limit(50)
    )

    return {
        "coaching_clients": clients,
        "coaching_intake_responses": intake,
        "coaching_entitlements": entitlements,
        "coaching_community_members": community_members,
        "presale_leads": _match_presale_leads(supa, email=email, phone=phone),
    }


def fetch_user_data_dump(user_id: str) -> dict[str, Any]:
    """Return every user-linked slice we can load, grouped by source table."""
    pid = str(user_id or "").strip()
    if not pid:
        return {"_error": "missing user_id"}

    supa = get_supabase()
    profile_rows = _safe_rows(
        supa.table("profiles").select("*").eq("id", pid).limit(1)
    )
    if not profile_rows:
        return {"_error": "user not found"}

    profile = _strip_secrets(profile_rows[0])
    email = str(profile.get("email") or "").strip()
    phone = str(profile.get("phone") or "").strip()
    if is_placeholder_profile_email(email):
        email = ""

    def table(name: str, *, order: str = "created_at", limit: int = _ROW_LIMIT) -> list:
        return _safe_rows(
            supa.table(name)
            .select("*")
            .eq("user_id", pid)
            .order(order, desc=True)
            .limit(limit)
        )

    def table_profile(name: str, *, limit: int = _ROW_LIMIT) -> list:
        return _safe_rows(
            supa.table(name)
            .select("*")
            .eq("profile_id", pid)
            .order("created_at", desc=True)
            .limit(limit)
        )

    onboarding = _safe_rows(
        supa.table("profile_onboarding").select("*").eq("user_id", pid).limit(1)
    )
    subscription = _safe_rows(
        supa.table("subscription_state").select("*").eq("user_id", pid).limit(1)
    )
    revenuecat = _safe_rows(
        supa.table("revenuecat_users").select("*").eq("supabase_user_id", pid).limit(1)
    )

    cancellation: list[dict[str, Any]] = []
    if email:
        cancellation.extend(
            _safe_rows(
                supa.table("cancellation_feedback")
                .select("*")
                .ilike("email", email)
                .order("created_at", desc=True)
                .limit(20)
            )
        )
    if phone:
        cancellation.extend(
            _safe_rows(
                supa.table("cancellation_feedback")
                .select("*")
                .eq("phone", phone)
                .order("created_at", desc=True)
                .limit(20)
            )
        )
    seen_cancel: set[str] = set()
    cancellation_deduped: list[dict[str, Any]] = []
    for row in cancellation:
        rid = str(row.get("id") or "")
        if rid and rid not in seen_cancel:
            seen_cancel.add(rid)
            cancellation_deduped.append(row)

    friend_requests = _safe_rows(
        supa.table("friend_requests")
        .select("*")
        .or_(f"from_user_id.eq.{pid},to_user_id.eq.{pid}")
        .order("created_at", desc=True)
        .limit(100)
    )

    def optional_table(name: str, *, order: str = "created_at", limit: int = _ROW_LIMIT) -> list:
        try:
            return table(name, order=order, limit=limit)
        except Exception:
            return []

    sections: dict[str, Any] = {
        "profile": profile,
        "profile_onboarding": onboarding[0] if onboarding else None,
        "app_quick_quiz": _app_quick_quiz_summary(onboarding[0] if onboarding else None),
        "profile_username_aliases": table_profile("profile_username_aliases", limit=50),
        "profile_login_credentials": [
            _strip_secrets(row)
            for row in table_profile("profile_login_credentials", limit=20)
        ],
        "subscription_state": subscription[0] if subscription else None,
        "revenuecat_users": revenuecat[0] if revenuecat else None,
        "completed_workouts": table("completed_workouts", order="completed_at"),
        "saved_workouts": table("saved_workouts", order="saved_at"),
        "ingestion_jobs": table("ingestion_jobs"),
        "scheduled_workouts": table("scheduled_workouts", order="scheduled_for"),
        "active_workout_sessions": table("active_workout_sessions", limit=5),
        "user_push_tokens": table("user_push_tokens", limit=20),
        "ai_coach_usage": table("ai_coach_usage", limit=50),
        "user_friends": table("user_friends", limit=200),
        "friend_requests": friend_requests,
        "referrals_as_referrer": _safe_rows(
            supa.table("referrals")
            .select("*")
            .eq("referrer_id", pid)
            .order("created_at", desc=True)
            .limit(100)
        ),
        "referrals_as_referred": _safe_rows(
            supa.table("referrals")
            .select("*")
            .eq("referred_id", pid)
            .order("created_at", desc=True)
            .limit(20)
        ),
        "cancellation_feedback": cancellation_deduped,
        "body_weight_entries": table("body_weight_entries", order="recorded_at"),
        "body_waist_entries": optional_table("body_waist_entries", order="recorded_at"),
        "body_progress_goals": optional_table("body_progress_goals"),
        "cardio_logs": optional_table("cardio_logs", order="started_at"),
        "community_members": _safe_rows(
            supa.table("community_members")
            .select("*")
            .eq("profile_id", pid)
            .limit(10)
        ),
        "workout_posts": optional_table("workout_posts", limit=100),
        "user_custom_exercises": optional_table("user_custom_exercises", limit=200),
        "freemium_usage": optional_table("freemium_usage", limit=50),
        "coaching": _coaching_data(pid, email, phone),
    }

    return {
        "user_id": pid,
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "sections": sections,
        "section_counts": {
            key: _section_count(value) for key, value in sections.items()
        },
    }


def _section_count(value: Any) -> int | str:
    if value is None:
        return 0
    if isinstance(value, list):
        return len(value)
    if isinstance(value, dict):
        if "_error" in value:
            return value["_error"]
        if "presale_leads" in value:
            nested = value.get("presale_leads") or {}
            return sum(len(v) for v in nested.values() if isinstance(v, list))
        return len(value)
    return 1


def _app_quick_quiz_summary(onboarding: Optional[dict[str, Any]]) -> Optional[dict[str, Any]]:
    """Human-readable summary of the in-app fitness profile / quick quiz."""
    if not onboarding:
        return None
    goals = onboarding.get("goals")
    if isinstance(goals, str):
        goals = [goals]
    primary_goal = goals[0] if isinstance(goals, list) and goals else None
    return {
        "primary_goal": primary_goal,
        "all_goals": goals,
        "sex": onboarding.get("sex"),
        "experience_level": onboarding.get("experience_level"),
        "days_per_week": onboarding.get("days_per_week"),
        "training_split": onboarding.get("training_split"),
        "training_splits": onboarding.get("training_splits"),
        "available_equipment": onboarding.get("available_equipment"),
        "weight_lbs": onboarding.get("weight_lbs"),
        "height_inches": onboarding.get("height_inches"),
        "age": onboarding.get("age"),
        "birth_date": onboarding.get("birth_date"),
        "completed_at": onboarding.get("completed_at"),
    }


def _json_safe(value: Any) -> Any:
    if isinstance(value, datetime):
        return value.isoformat()
    if isinstance(value, dict):
        return {str(k): _json_safe(v) for k, v in value.items()}
    if isinstance(value, list):
        return [_json_safe(v) for v in value]
    return value


def _flatten(prefix: str, value: Any, rows: list[tuple[str, str]]) -> None:
    value = _json_safe(value)
    if value is None:
        rows.append((prefix, ""))
        return
    if isinstance(value, dict):
        if not value:
            rows.append((prefix, "{}"))
            return
        for key, nested in value.items():
            path = f"{prefix}.{key}" if prefix else str(key)
            _flatten(path, nested, rows)
        return
    if isinstance(value, list):
        if not value:
            rows.append((prefix, "[]"))
            return
        for index, item in enumerate(value):
            _flatten(f"{prefix}[{index}]", item, rows)
        return
    if isinstance(value, (str, int, float, bool)):
        rows.append((prefix, str(value)))
        return
    rows.append((prefix, json.dumps(value, default=str)))


def dump_to_csv(payload: dict[str, Any]) -> str:
    """Flatten the data dump to path,value CSV rows."""
    buffer = io.StringIO()
    writer = csv.writer(buffer)
    writer.writerow(["path", "value"])
    rows: list[tuple[str, str]] = []
    _flatten("user_id", payload.get("user_id"), rows)
    _flatten("generated_at", payload.get("generated_at"), rows)
    sections = payload.get("sections") or {}
    for section, data in sections.items():
        _flatten(f"sections.{section}", data, rows)
    for path, value in rows:
        writer.writerow([path, value])
    return buffer.getvalue()
