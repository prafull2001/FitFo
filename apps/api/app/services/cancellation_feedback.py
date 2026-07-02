"""Helpers for public cancellation + pricing-interview submissions."""

from __future__ import annotations

import re
from datetime import datetime, timedelta, timezone
from typing import Any, Mapping, Optional

_MERGE_WINDOW = timedelta(days=7)


def normalize_phone(phone: str | None) -> str:
    return re.sub(r"\D", "", (phone or "").strip())


def identity_key(row: Mapping[str, Any]) -> str:
    email = (row.get("email") or "").strip().lower()
    if email:
        return f"email:{email}"
    phone = normalize_phone(row.get("phone"))
    if phone:
        return f"phone:{phone}"
    name = (row.get("name") or "").strip().lower()
    row_id = row.get("id")
    return f"name:{name}:{row_id}"


def answer_richness(answers: Any) -> int:
    if not isinstance(answers, dict):
        return 0
    score = 0
    for entry in answers.values():
        if not isinstance(entry, dict):
            continue
        value = entry.get("value")
        if isinstance(value, str) and value.strip():
            score += 2
        values = entry.get("values")
        if isinstance(values, list):
            score += sum(1 for item in values if str(item).strip())
        other = entry.get("other")
        if isinstance(other, str) and other.strip():
            score += 1
    return score


def pick_richer_row(
    left: Mapping[str, Any],
    right: Mapping[str, Any],
) -> dict[str, Any]:
    left_score = answer_richness(left.get("answers"))
    right_score = answer_richness(right.get("answers"))
    if left_score != right_score:
        return dict(left if left_score > right_score else right)

    left_reason = bool((left.get("cancel_reason") or "").strip())
    right_reason = bool((right.get("cancel_reason") or "").strip())
    if left_reason != right_reason:
        return dict(left if left_reason else right)

    left_at = str(left.get("created_at") or "")
    right_at = str(right.get("created_at") or "")
    return dict(left if left_at >= right_at else right)


def merge_answer_maps(
    existing: Any,
    incoming: Any,
) -> dict[str, Any]:
    merged: dict[str, Any] = dict(existing) if isinstance(existing, dict) else {}
    if not isinstance(incoming, dict):
        return merged
    for key, entry in incoming.items():
        if not isinstance(entry, dict):
            continue
        if not entry.get("value") and not entry.get("values") and not entry.get("other"):
            continue
        current = merged.get(key)
        if not isinstance(current, dict):
            merged[key] = entry
            continue
        if answer_richness({key: entry}) >= answer_richness({key: current}):
            merged[key] = entry
    return merged


def merge_submission_payload(
    existing: Mapping[str, Any],
    incoming: Mapping[str, Any],
) -> dict[str, Any]:
    merged_answers = merge_answer_maps(existing.get("answers"), incoming.get("answers"))
    cancel_reason = (incoming.get("cancel_reason") or "").strip() or (
        existing.get("cancel_reason") or ""
    ).strip() or None
    name = (incoming.get("name") or "").strip() or (existing.get("name") or "").strip()
    phone = (incoming.get("phone") or "").strip() or (existing.get("phone") or "").strip() or None
    email = (incoming.get("email") or "").strip().lower() or (
        existing.get("email") or ""
    ).strip().lower() or None
    return {
        "name": name,
        "phone": phone,
        "email": email,
        "wants_cancellation": bool(
            incoming.get("wants_cancellation", existing.get("wants_cancellation", True))
        ),
        "cancel_reason": cancel_reason,
        "answers": merged_answers,
        "user_agent": (incoming.get("user_agent") or existing.get("user_agent") or None),
    }


def dedupe_cancellation_rows(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    grouped: dict[str, dict[str, Any]] = {}
    for row in rows:
        key = identity_key(row)
        current = grouped.get(key)
        grouped[key] = pick_richer_row(current, row) if current else dict(row)
    return sorted(
        grouped.values(),
        key=lambda row: str(row.get("created_at") or ""),
        reverse=True,
    )


def find_recent_duplicate(
    supa: Any,
    *,
    email: str | None,
    phone: str | None,
    window: timedelta = _MERGE_WINDOW,
) -> Optional[dict[str, Any]]:
    cutoff = (datetime.now(timezone.utc) - window).isoformat()
    normalized_email = (email or "").strip().lower()
    if normalized_email:
        rows = (
            supa.table("cancellation_feedback")
            .select("*")
            .eq("email", normalized_email)
            .gte("created_at", cutoff)
            .order("created_at", desc=True)
            .limit(1)
            .execute()
            .data
            or []
        )
        if rows:
            return rows[0]

    normalized_phone = normalize_phone(phone)
    if not normalized_phone:
        return None

    rows = (
        supa.table("cancellation_feedback")
        .select("*")
        .gte("created_at", cutoff)
        .order("created_at", desc=True)
        .limit(50)
        .execute()
        .data
        or []
    )
    for row in rows:
        if normalize_phone(row.get("phone")) == normalized_phone:
            return row
    return None
