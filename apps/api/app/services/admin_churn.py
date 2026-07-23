"""Admin churn board — who left FitFo Pro / coaching, and what we know about why.

Pulls from:
  - subscription_state / revenuecat_users (Pro / IAP)
  - coaching_entitlements (Stripe coaching)
  - cancellation_feedback (public cancel form)

Enriches with profile + lightweight workout activity so ops can see history
without opening every user detail first.
"""

from __future__ import annotations

import logging
from datetime import datetime, timedelta, timezone
from typing import Any, Optional

from app.services.cancellation_feedback import (
    REASON_LABELS,
    dedupe_cancellation_rows,
    normalize_reason_code,
    reason_label,
)
from app.services.supabase_db import get_supabase

logger = logging.getLogger(__name__)

_PRO_CHURN_STATUSES = {"cancelled", "canceled", "expired"}
_COACHING_CHURN_STATUSES = {"cancelled", "canceled", "expired"}
_PROFILE_SELECT = (
    "id, full_name, username, phone, email, avatar_url, instagram_handle, created_at"
)


def _parse_dt(value: Any) -> Optional[datetime]:
    if value is None:
        return None
    if isinstance(value, datetime):
        return value if value.tzinfo else value.replace(tzinfo=timezone.utc)
    text = str(value).strip()
    if not text:
        return None
    try:
        return datetime.fromisoformat(text.replace("Z", "+00:00"))
    except ValueError:
        return None


def _safe_rows(query: Any) -> list[dict[str, Any]]:
    try:
        result = query.execute()
        return list(result.data or [])
    except Exception as exc:  # noqa: BLE001 — admin board must degrade
        logger.warning("admin churn query failed: %s", exc)
        return []


def _days_between(start: Optional[datetime], end: Optional[datetime]) -> Optional[int]:
    if start is None or end is None:
        return None
    return max(0, int((end - start).total_seconds() // 86400))


def _iso(value: Optional[datetime]) -> Optional[str]:
    return value.isoformat() if value else None


def _week_start(value: Optional[datetime]) -> Optional[datetime]:
    """Monday 00:00 UTC of the week containing ``value`` — the trend bucket key."""
    if value is None:
        return None
    dt = value if value.tzinfo else value.replace(tzinfo=timezone.utc)
    dt = dt.astimezone(timezone.utc)
    monday = dt - timedelta(days=dt.weekday())
    return monday.replace(hour=0, minute=0, second=0, microsecond=0)


def _display_name(profile: dict[str, Any], *, fallback: str = "Unknown") -> str:
    for key in ("full_name", "username", "email", "phone"):
        raw = profile.get(key)
        if isinstance(raw, str) and raw.strip():
            return raw.strip()
    return fallback


def _history_hint(
    *,
    workout_count: int,
    days_since_active: Optional[int],
    days_since_workout: Optional[int],
) -> str:
    if workout_count <= 0:
        return "Never logged a workout"
    if workout_count == 1:
        return "One-and-done (single workout)"
    if days_since_active is not None and days_since_active >= 21:
        return f"Went quiet ({days_since_active}d since last open)"
    if days_since_workout is not None and days_since_workout >= 14:
        return f"Stopped training ({days_since_workout}d since last workout)"
    return f"Used the product ({workout_count} workouts) then left"


def _activity_for_users(
    supa: Any, user_ids: list[str]
) -> dict[str, dict[str, Any]]:
    ids = sorted({uid for uid in user_ids if uid})
    out: dict[str, dict[str, Any]] = {
        uid: {
            "workout_count": 0,
            "last_workout_at": None,
            "last_active_at": None,
        }
        for uid in ids
    }
    if not ids:
        return out

    # completed_workouts — count + last
    for offset in range(0, len(ids), 80):
        chunk = ids[offset : offset + 80]
        rows = _safe_rows(
            supa.table("completed_workouts")
            .select("user_id, completed_at")
            .in_("user_id", chunk)
            .order("completed_at", desc=True)
            .limit(2000)
        )
        for row in rows:
            uid = str(row.get("user_id") or "").strip()
            if uid not in out:
                continue
            out[uid]["workout_count"] = int(out[uid]["workout_count"]) + 1
            completed = row.get("completed_at")
            if completed and not out[uid]["last_workout_at"]:
                out[uid]["last_workout_at"] = completed

    # profiles.updated_at as a coarse last-active signal when present
    for offset in range(0, len(ids), 80):
        chunk = ids[offset : offset + 80]
        rows = _safe_rows(
            supa.table("profiles")
            .select("id, updated_at")
            .in_("id", chunk)
        )
        for row in rows:
            uid = str(row.get("id") or "").strip()
            if uid in out and row.get("updated_at"):
                out[uid]["last_active_at"] = row.get("updated_at")

    # Prefer last_workout as last_active when newer / only signal
    for uid, act in out.items():
        lw = _parse_dt(act.get("last_workout_at"))
        la = _parse_dt(act.get("last_active_at"))
        if lw and (la is None or lw > la):
            act["last_active_at"] = act.get("last_workout_at")

    return out


def _profiles_by_id(supa: Any, user_ids: list[str]) -> dict[str, dict[str, Any]]:
    ids = sorted({uid for uid in user_ids if uid})
    out: dict[str, dict[str, Any]] = {}
    for offset in range(0, len(ids), 80):
        chunk = ids[offset : offset + 80]
        for row in _safe_rows(
            supa.table("profiles").select(_PROFILE_SELECT).in_("id", chunk)
        ):
            uid = str(row.get("id") or "").strip()
            if uid:
                out[uid] = row
    return out


def _coach_names(supa: Any, coach_ids: list[str]) -> dict[str, str]:
    ids = sorted({cid for cid in coach_ids if cid})
    out: dict[str, str] = {}
    if not ids:
        return out
    for offset in range(0, len(ids), 80):
        chunk = ids[offset : offset + 80]
        rows = _safe_rows(
            supa.table("coaching_coaches")
            .select("id, brand_name, name, handle")
            .in_("id", chunk)
        )
        for row in rows:
            cid = str(row.get("id") or "").strip()
            if not cid:
                continue
            out[cid] = (
                (row.get("brand_name") or row.get("name") or row.get("handle") or "Coach")
            )
    return out


def _match_feedback(
    feedback_rows: list[dict[str, Any]],
    *,
    email: Optional[str],
    phone: Optional[str],
) -> Optional[dict[str, Any]]:
    email_l = (email or "").strip().lower()
    phone_n = (phone or "").strip()
    for row in feedback_rows:
        row_email = (row.get("email") or "").strip().lower()
        row_phone = (row.get("phone") or "").strip()
        if email_l and row_email and email_l == row_email:
            return row
        if phone_n and row_phone and phone_n == row_phone:
            return row
    return None


def _feedback_snippet(row: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": row.get("id"),
        "cancel_reason": row.get("cancel_reason"),
        "wants_cancellation": bool(row.get("wants_cancellation")),
        "created_at": row.get("created_at"),
        "answers": row.get("answers"),
    }


def _fetch_pro_churn(
    supa: Any, *, since: datetime, fetch_limit: int
) -> list[dict[str, Any]]:
    rows = _safe_rows(
        supa.table("subscription_state")
        .select(
            "id, user_id, status, product_id, period_type, "
            "trial_start_at, trial_end_at, current_period_start_at, "
            "current_period_end_at, cancel_reason, cancelled_at, "
            "last_event_type, last_event_at, updated_at"
        )
        .in_("status", sorted(_PRO_CHURN_STATUSES))
        .order("cancelled_at", desc=True)
        .limit(fetch_limit)
    )
    # Also pull revenuecat_users for people only mirrored there
    rc_rows = _safe_rows(
        supa.table("revenuecat_users")
        .select(
            "supabase_user_id, subscription_status, product_id, "
            "expires_at, trial_started_at, last_event_type, last_event_at, updated_at"
        )
        .in_("subscription_status", sorted(_PRO_CHURN_STATUSES))
        .order("updated_at", desc=True)
        .limit(fetch_limit)
    )

    seen_users: set[str] = set()
    items: list[dict[str, Any]] = []

    for row in rows:
        uid = str(row.get("user_id") or "").strip()
        if not uid:
            continue
        churned_at = (
            _parse_dt(row.get("cancelled_at"))
            or _parse_dt(row.get("current_period_end_at"))
            or _parse_dt(row.get("last_event_at"))
            or _parse_dt(row.get("updated_at"))
        )
        if churned_at and churned_at < since:
            continue
        status = str(row.get("status") or "").lower()
        stage = "expired" if status == "expired" else "cancelled"
        # Cancelled but period not ended yet → still has access
        period_end = _parse_dt(row.get("current_period_end_at"))
        now = datetime.now(timezone.utc)
        if stage == "cancelled" and period_end and period_end > now:
            stage = "pending"
        seen_users.add(uid)
        items.append(
            {
                "source_id": str(row.get("id") or uid),
                "product": "pro",
                "churn_stage": stage,
                "churned_at": churned_at,
                "reason": (row.get("cancel_reason") or "").strip() or None,
                "reason_source": "revenuecat" if row.get("cancel_reason") else None,
                "canceled_by": "subscriber",
                "user_id": uid,
                "product_id": row.get("product_id"),
                "period_end": row.get("current_period_end_at"),
                "granted_at": row.get("trial_start_at")
                or row.get("current_period_start_at"),
                "last_event_type": row.get("last_event_type"),
            }
        )

    for row in rc_rows:
        uid = str(row.get("supabase_user_id") or "").strip()
        if not uid or uid in seen_users:
            continue
        churned_at = (
            _parse_dt(row.get("expires_at"))
            or _parse_dt(row.get("last_event_at"))
            or _parse_dt(row.get("updated_at"))
        )
        if churned_at and churned_at < since:
            continue
        status = str(row.get("subscription_status") or "").lower()
        stage = "expired" if status == "expired" else "cancelled"
        seen_users.add(uid)
        items.append(
            {
                "source_id": f"rc:{uid}",
                "product": "pro",
                "churn_stage": stage,
                "churned_at": churned_at,
                "reason": None,
                "reason_source": None,
                "canceled_by": "subscriber",
                "user_id": uid,
                "product_id": row.get("product_id"),
                "period_end": row.get("expires_at"),
                "granted_at": row.get("trial_started_at"),
                "last_event_type": row.get("last_event_type"),
            }
        )

    return items


def _fetch_coaching_churn(
    supa: Any, *, since: datetime, fetch_limit: int
) -> list[dict[str, Any]]:
    rows = _safe_rows(
        supa.table("coaching_entitlements")
        .select(
            "id, coach_id, offer_id, profile_id, email, access_active, status, "
            "granted_at, revoked_at, current_period_end, cancel_at_period_end, "
            "cancel_requested_at, cancellation_reason, canceled_by, updated_at, created_at"
        )
        .order("updated_at", desc=True)
        .limit(fetch_limit * 2)
    )
    items: list[dict[str, Any]] = []
    now = datetime.now(timezone.utc)
    for row in rows:
        status = str(row.get("status") or "").strip().lower()
        access_active = bool(row.get("access_active"))
        cancel_at_period_end = bool(row.get("cancel_at_period_end"))
        cancel_requested = _parse_dt(row.get("cancel_requested_at"))

        is_status_churn = status in _COACHING_CHURN_STATUSES
        is_inactive_paid = (
            not access_active
            and row.get("granted_at")
            and status not in {"reserved", "pending"}
        )
        is_pending = cancel_at_period_end and access_active

        if not (is_status_churn or is_inactive_paid or is_pending):
            continue

        if is_pending and not is_status_churn and access_active:
            stage = "pending"
            churned_at = cancel_requested or _parse_dt(row.get("updated_at"))
        elif status == "expired" or (
            not access_active and status not in _COACHING_CHURN_STATUSES
        ):
            stage = "expired" if status == "expired" else "cancelled"
            churned_at = (
                _parse_dt(row.get("revoked_at"))
                or _parse_dt(row.get("current_period_end"))
                or cancel_requested
                or _parse_dt(row.get("updated_at"))
            )
        else:
            stage = "cancelled"
            churned_at = (
                cancel_requested
                or _parse_dt(row.get("revoked_at"))
                or _parse_dt(row.get("updated_at"))
            )

        if churned_at and churned_at < since and stage != "pending":
            continue
        # Drop ancient pending noise
        if stage == "pending" and churned_at and churned_at < since:
            continue

        period_end = _parse_dt(row.get("current_period_end"))
        if stage == "pending" and period_end and period_end <= now:
            stage = "cancelled"

        items.append(
            {
                "source_id": str(row.get("id")),
                "product": "coaching",
                "churn_stage": stage,
                "churned_at": churned_at,
                "reason": (row.get("cancellation_reason") or "").strip() or None,
                "reason_source": "coaching" if row.get("cancellation_reason") else None,
                "canceled_by": row.get("canceled_by"),
                "user_id": str(row.get("profile_id") or "").strip() or None,
                "email": row.get("email"),
                "coach_id": row.get("coach_id"),
                "product_id": row.get("offer_id"),
                "period_end": row.get("current_period_end"),
                "granted_at": row.get("granted_at"),
                "last_event_type": None,
            }
        )
        if len(items) >= fetch_limit:
            break

    return items


def _fetch_feedback(supa: Any, *, since: datetime, fetch_limit: int) -> list[dict[str, Any]]:
    rows = _safe_rows(
        supa.table("cancellation_feedback")
        .select(
            "id, name, phone, email, wants_cancellation, cancel_reason, "
            "answers, user_agent, created_at"
        )
        .order("created_at", desc=True)
        .limit(fetch_limit)
    )
    deduped = dedupe_cancellation_rows(rows)
    out: list[dict[str, Any]] = []
    for row in deduped:
        created = _parse_dt(row.get("created_at"))
        if created and created < since:
            continue
        out.append(row)
    return out


def list_churn_board(
    *,
    product: str = "all",
    days: int = 90,
    limit: int = 100,
    offset: int = 0,
    include_pending: bool = True,
) -> dict[str, Any]:
    """Unified churn feed for admin.

    product: all | pro | coaching | feedback
    """
    product = (product or "all").strip().lower()
    if product not in {"all", "pro", "coaching", "feedback"}:
        product = "all"
    days = max(1, min(int(days), 730))
    limit = max(1, min(int(limit), 500))
    offset = max(0, int(offset))

    now = datetime.now(timezone.utc)
    since = now - timedelta(days=days)
    fetch_limit = min(800, max(limit + offset, 200))

    supa = get_supabase()

    pro_items = (
        _fetch_pro_churn(supa, since=since, fetch_limit=fetch_limit)
        if product in {"all", "pro"}
        else []
    )
    coaching_items = (
        _fetch_coaching_churn(supa, since=since, fetch_limit=fetch_limit)
        if product in {"all", "coaching"}
        else []
    )
    feedback_rows = _fetch_feedback(
        supa, since=since, fetch_limit=fetch_limit
    )

    if not include_pending:
        pro_items = [i for i in pro_items if i["churn_stage"] != "pending"]
        coaching_items = [i for i in coaching_items if i["churn_stage"] != "pending"]

    user_ids = [
        str(i["user_id"])
        for i in (*pro_items, *coaching_items)
        if i.get("user_id")
    ]
    profiles = _profiles_by_id(supa, user_ids)
    activity = _activity_for_users(supa, user_ids)
    coach_names = _coach_names(
        supa, [str(i.get("coach_id") or "") for i in coaching_items]
    )

    # Feedback-only rows (form submissions not yet attached to a billing churn event)
    feedback_only: list[dict[str, Any]] = []
    if product in {"all", "feedback"}:
        for row in feedback_rows:
            feedback_only.append(
                {
                    "source_id": f"feedback:{row.get('id')}",
                    "product": "feedback",
                    "churn_stage": "feedback",
                    "churned_at": _parse_dt(row.get("created_at")),
                    "reason": (row.get("cancel_reason") or "").strip() or None,
                    "reason_source": "form",
                    "canceled_by": "form",
                    "user_id": None,
                    "email": row.get("email"),
                    "phone": row.get("phone"),
                    "name": row.get("name"),
                    "feedback_row": row,
                }
            )

    raw_items = [*pro_items, *coaching_items, *feedback_only]
    raw_items.sort(
        key=lambda item: item.get("churned_at") or datetime.min.replace(tzinfo=timezone.utc),
        reverse=True,
    )

    enriched: list[dict[str, Any]] = []
    reason_counts: dict[str, int] = {}
    # Normalized rollup: reason_code -> per-product counts.
    reason_breakdown: dict[str, dict[str, int]] = {}
    # Weekly trend: monday-iso -> per-product churn counts.
    trend_buckets: dict[str, dict[str, Any]] = {}

    def _product_bucket(product: str) -> str:
        if product == "pro":
            return "pro"
        if product == "coaching":
            return "coaching"
        return "feedback"

    for item in raw_items:
        uid = item.get("user_id")
        profile = profiles.get(uid or "") or {}
        act = activity.get(uid or "") or {}
        email = (
            (profile.get("email") or item.get("email") or "")
            if isinstance(profile.get("email") or item.get("email"), str)
            else ""
        ).strip() or None
        phone = (
            (profile.get("phone") or item.get("phone") or "")
            if isinstance(profile.get("phone") or item.get("phone"), str)
            else ""
        ).strip() or None

        feedback = item.get("feedback_row") or _match_feedback(
            feedback_rows, email=email, phone=phone
        )
        reason = item.get("reason")
        reason_source = item.get("reason_source")
        if not reason and feedback and feedback.get("cancel_reason"):
            reason = str(feedback.get("cancel_reason") or "").strip() or None
            reason_source = reason_source or "form"

        workout_count = int(act.get("workout_count") or 0)
        last_active = _parse_dt(act.get("last_active_at"))
        last_workout = _parse_dt(act.get("last_workout_at"))
        days_since_active = _days_between(last_active, now)
        days_since_workout = _days_between(last_workout, now)
        granted_at = _parse_dt(item.get("granted_at")) or _parse_dt(
            profile.get("created_at")
        )
        tenure_days = _days_between(granted_at, item.get("churned_at") or now)

        if item["product"] == "feedback":
            display = (
                (item.get("name") or "").strip()
                or email
                or phone
                or "Form submission"
            )
            history_hint = "Submitted public cancellation / pricing form"
        else:
            display = _display_name(profile, fallback=email or phone or "Unknown user")
            history_hint = _history_hint(
                workout_count=workout_count,
                days_since_active=days_since_active,
                days_since_workout=days_since_workout,
            )

        reason_key = (reason or "Not given").strip() or "Not given"
        reason_counts[reason_key] = reason_counts.get(reason_key, 0) + 1

        bucket = _product_bucket(item["product"])
        code = normalize_reason_code(reason)
        code_counts = reason_breakdown.setdefault(
            code, {"total": 0, "pro": 0, "coaching": 0, "feedback": 0}
        )
        code_counts["total"] += 1
        code_counts[bucket] += 1

        week = _week_start(item.get("churned_at"))
        if week is not None:
            wk_key = week.date().isoformat()
            wk = trend_buckets.setdefault(
                wk_key,
                {"period": wk_key, "pro": 0, "coaching": 0, "feedback": 0, "total": 0},
            )
            wk[bucket] += 1
            wk["total"] += 1

        enriched.append(
            {
                "id": item["source_id"],
                "product": item["product"],
                "churn_stage": item["churn_stage"],
                "churned_at": _iso(item.get("churned_at")),
                "reason": reason,
                "reason_code": code,
                "reason_label": reason_label(code),
                "reason_source": reason_source,
                "canceled_by": item.get("canceled_by"),
                "user_id": uid,
                "display_name": display,
                "email": email,
                "phone": phone,
                "username": profile.get("username"),
                "instagram_handle": profile.get("instagram_handle"),
                "avatar_url": profile.get("avatar_url"),
                "coach_name": coach_names.get(str(item.get("coach_id") or ""))
                if item.get("coach_id")
                else None,
                "history": {
                    "hint": history_hint,
                    "workout_count": workout_count,
                    "last_active_at": _iso(last_active),
                    "last_workout_at": _iso(last_workout),
                    "days_since_active": days_since_active,
                    "days_since_workout": days_since_workout,
                    "tenure_days": tenure_days,
                    "product_id": item.get("product_id"),
                    "period_end": item.get("period_end"),
                    "granted_at": _iso(granted_at),
                    "last_event_type": item.get("last_event_type"),
                    "signed_up_at": profile.get("created_at"),
                },
                "feedback": _feedback_snippet(feedback) if feedback else None,
            }
        )

    total = len(enriched)
    page = enriched[offset : offset + limit]

    pro_churned = sum(
        1
        for i in enriched
        if i["product"] == "pro" and i["churn_stage"] in {"cancelled", "expired"}
    )
    coaching_churned = sum(
        1
        for i in enriched
        if i["product"] == "coaching" and i["churn_stage"] in {"cancelled", "expired"}
    )
    pending = sum(1 for i in enriched if i["churn_stage"] == "pending")
    feedback_count = sum(1 for i in enriched if i["product"] == "feedback")

    reason_tally = sorted(
        [{"reason": k, "count": v} for k, v in reason_counts.items()],
        key=lambda r: (-r["count"], r["reason"]),
    )

    # Normalized breakdown: canonical code + label, sorted by frequency,
    # "not_given" always sinks to the bottom so real reasons lead.
    reason_order = list(REASON_LABELS.keys())
    reason_summary = sorted(
        [
            {
                "code": code,
                "label": reason_label(code),
                "count": counts["total"],
                "pro": counts["pro"],
                "coaching": counts["coaching"],
                "feedback": counts["feedback"],
            }
            for code, counts in reason_breakdown.items()
        ],
        key=lambda r: (
            r["code"] == "not_given",
            -r["count"],
            reason_order.index(r["code"]) if r["code"] in reason_order else 999,
        ),
    )

    with_reason = sum(1 for i in enriched if i.get("reason"))
    coverage_pct = round(with_reason / total * 100) if total else 0

    trend = sorted(trend_buckets.values(), key=lambda b: b["period"])

    return {
        "summary": {
            "days": days,
            "pro_churned": pro_churned,
            "coaching_churned": coaching_churned,
            "pending_cancel": pending,
            "feedback_submissions": feedback_count,
            "with_reason": with_reason,
            "reason_coverage_pct": coverage_pct,
            "reason_tally": reason_tally[:20],
            "reason_breakdown": reason_summary,
            "trend": trend,
        },
        "items": page,
        "total": total,
        "limit": limit,
        "offset": offset,
    }
