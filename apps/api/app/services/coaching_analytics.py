"""Coach business dashboard analytics — money, people, and content rollups."""

from __future__ import annotations

from collections import Counter
from datetime import date, datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

from app.services.coaching_db import get_coaching_supabase

# Legacy client tiers → tier_configs slugs.
_TIER_SLUG: Dict[str, str] = {
    "free": "free",
    "group": "group",
    "one_on_one": "solo",
    "app": "app",
    "app_calls": "app_calls",
    "solo": "solo",
    "solo_calls": "solo_calls",
}


def _safe_rows(build) -> List[Dict[str, Any]]:
    try:
        res = build()
        return list(res.data or [])
    except Exception:
        return []


def _parse_ts(value: Any) -> Optional[datetime]:
    if not value or not isinstance(value, str):
        return None
    try:
        return datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None


def _days_ago(n: int) -> str:
    return (date.today() - timedelta(days=n)).isoformat()


def _client_label(row: Dict[str, Any]) -> str:
    return str(row.get("preferred_name") or row.get("name") or "Unnamed")


def _monthly_price_cents(
    tier: Optional[str],
    tier_prices: Dict[str, int],
    coach: Dict[str, Any],
) -> int:
    slug = _TIER_SLUG.get(str(tier or "free"), str(tier or "free"))
    if slug in tier_prices:
        return int(tier_prices[slug])
    if tier == "group":
        return int(coach.get("steady_price_cents") or coach.get("founder_price_cents") or 9700)
    if tier == "one_on_one":
        return int(coach.get("one_on_one_price_cents") or 50000)
    return 0


def _is_paying_client(row: Dict[str, Any]) -> bool:
    tier = row.get("tier")
    if tier and tier != "free":
        return True
    return bool(row.get("stripe_subscription_id"))


def _summarize_messages(messages: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Bucket inbound client messages into coarse topics for the content panel."""
    buckets: Counter[str] = Counter()
    for msg in messages:
        body = str(msg.get("body") or "").lower()
        if any(w in body for w in ("macro", "calorie", "protein", "meal", "diet", "nutrition")):
            buckets["Nutrition & macros"] += 1
        elif any(w in body for w in ("form", "pain", "hurt", "injury", "sore")):
            buckets["Form & recovery"] += 1
        elif any(w in body for w in ("program", "swap", "exercise", "workout", "session")):
            buckets["Program & exercises"] += 1
        elif any(w in body for w in ("motivation", "stress", "sleep", "travel", "busy")):
            buckets["Lifestyle & adherence"] += 1
        else:
            buckets["General check-ins"] += 1
    return [
        {"topic": topic, "count": count}
        for topic, count in buckets.most_common(5)
    ]


def build_coach_analytics(
    coach: Dict[str, Any],
    clients: List[Dict[str, Any]],
    enriched: List[Dict[str, Any]],
) -> Dict[str, Any]:
    """Aggregate money, people, and content metrics for the coach dashboard."""
    supa = get_coaching_supabase()
    coach_id = coach["id"]
    is_demo = coach.get("handle") == "demo"
    now = datetime.now(timezone.utc)
    month_ago = _days_ago(30)
    week_ago = _days_ago(7)
    client_ids = [c["id"] for c in clients]

    tier_rows = _safe_rows(
        lambda: supa.table("coaching_tier_configs")
        .select("tier_slug, price_monthly_cents")
        .eq("coach_id", coach_id)
        .execute()
    )
    tier_prices = {
        str(r["tier_slug"]): int(r.get("price_monthly_cents") or 0) for r in tier_rows
    }

    active_clients = [c for c in clients if c.get("status") == "active"]
    paying_active = [c for c in active_clients if _is_paying_client(c)]

    subscribers_by_tier: Dict[str, int] = {}
    mrr_cents = 0
    for c in paying_active:
        tier = str(c.get("tier") or "free")
        subscribers_by_tier[tier] = subscribers_by_tier.get(tier, 0) + 1
        mrr_cents += _monthly_price_cents(tier, tier_prices, coach)

    cancelled_recent = []
    for c in clients:
        if c.get("status") != "cancelled":
            continue
        changed_at = _parse_ts(c.get("tier_changed_at")) or _parse_ts(c.get("created_at"))
        if changed_at and changed_at >= now - timedelta(days=30):
            cancelled_recent.append(c)
    churn_denominator = len(paying_active) + len(cancelled_recent)
    churn_pct_30d = (
        round(len(cancelled_recent) / churn_denominator * 100, 1)
        if churn_denominator
        else 0.0
    )

    def leads_query():
        query = supa.table("coaching_leads").select(
            "id, status, converted_client_id, updated_at, created_at"
        )
        if is_demo:
            query = query.eq("assigned_coach_id", coach_id)
        return query.gte("updated_at", month_ago).execute()

    recent_leads = _safe_rows(leads_query)
    trial_conversions_30d = sum(
        1 for lead in recent_leads if lead.get("status") == "closed_won"
    )

    def programs_query():
        query = supa.table("coaching_programs").select(
            "id, name, client_id, status, is_template, assigned_at, start_date"
        )
        query = query.eq("coach_id", coach_id).eq("is_template", False)
        return query.execute()

    programs = _safe_rows(programs_query)
    program_counts: Counter[str] = Counter()
    program_active_clients: Dict[str, set[str]] = {}
    for program in programs:
        name = str(program.get("name") or "Untitled program")
        cid = program.get("client_id")
        if program.get("status") == "active" and cid:
            program_counts[name] += 1
            program_active_clients.setdefault(name, set()).add(str(cid))

    top_programs = [
        {
            "name": name,
            "active_clients": count,
        }
        for name, count in program_counts.most_common(5)
    ]

    # People buckets derived from enriched roster.
    active_users = [
        {
            "id": c["id"],
            "name": _client_label(c),
            "workouts_this_week": c.get("workouts_this_week", 0),
            "last_activity_at": c.get("last_activity_at"),
        }
        for c in enriched
        if c.get("status") == "active"
        and c.get("last_activity_at")
        and (_parse_ts(c.get("last_activity_at")) or now) >= now - timedelta(days=7)
    ]
    active_users.sort(key=lambda row: row.get("workouts_this_week", 0), reverse=True)

    falling_off = [
        {
            "id": c["id"],
            "name": _client_label(c),
            "reason": (
                c["review_flags"][0]["flag_reason"]
                if c.get("review_flags")
                else "No workouts this week"
            ),
            "adherence_pct": (c.get("adherence") or {}).get("workout_adherence_pct"),
        }
        for c in enriched
        if c.get("status") == "active"
        and (
            c.get("review_flags")
            or (not c.get("hit_yesterday") and (c.get("workouts_this_week") or 0) == 0)
        )
    ]

    crushing_it = [
        {
            "id": c["id"],
            "name": _client_label(c),
            "workouts_this_week": c.get("workouts_this_week", 0),
            "adherence_pct": (c.get("adherence") or {}).get("workout_adherence_pct"),
        }
        for c in enriched
        if c.get("status") == "active"
        and (c.get("workouts_this_week") or 0) >= 3
        and ((c.get("adherence") or {}).get("workout_adherence_pct") or 0) >= 75
    ]
    crushing_it.sort(key=lambda row: row.get("workouts_this_week", 0), reverse=True)

    unread_messages = _safe_rows(
        lambda: supa.table("coaching_messages")
        .select("id, from_client_id, body, created_at, read_at")
        .eq("to_coach_id", coach_id)
        .is_("read_at", "null")
        .order("created_at", desc=True)
        .limit(20)
        .execute()
    )
    client_name_by_id = {c["id"]: _client_label(c) for c in clients}
    questions_needing_attention = [
        {
            "id": str(msg.get("id") or msg.get("created_at") or idx),
            "client_id": msg.get("from_client_id"),
            "client_name": client_name_by_id.get(msg.get("from_client_id"), "Client"),
            "preview": str(msg.get("body") or "")[:140],
            "created_at": msg.get("created_at"),
        }
        for idx, msg in enumerate(unread_messages)
    ]

    hub_pending = _safe_rows(
        lambda: supa.table("coaching_checkins")
        .select(
            "id, client_id, week_start_date, submitted_at, notes, photo_urls, weight"
        )
        .in_("client_id", client_ids or ["00000000-0000-0000-0000-000000000000"])
        .order("submitted_at", desc=True)
        .limit(12)
        .execute()
        if client_ids
        else []
    )
    legacy_pending = _safe_rows(
        lambda: supa.table("coaching_weekly_check_ins")
        .select(
            "id, client_id, week_start, submitted_at, photo_url, what_did_not, coach_reply"
        )
        .in_("client_id", client_ids or ["00000000-0000-0000-0000-000000000000"])
        .not_.is_("submitted_at", "null")
        .is_("coach_reply", "null")
        .order("submitted_at", desc=True)
        .limit(12)
        .execute()
        if client_ids
        else []
    )
    pending_check_ins = hub_pending + legacy_pending
    pending_check_ins.sort(
        key=lambda row: str(row.get("submitted_at") or ""),
        reverse=True,
    )
    pending_check_ins = pending_check_ins[:12]
    check_ins_needing_reply = [
        {
            "id": row["id"],
            "client_id": row.get("client_id"),
            "client_name": client_name_by_id.get(row.get("client_id"), "Client"),
            "week_start": row.get("week_start") or row.get("week_start_date"),
            "has_photo": bool(
                row.get("photo_url")
                or (isinstance(row.get("photo_urls"), list) and row.get("photo_urls"))
            ),
            "preview": str(
                row.get("notes")
                or row.get("what_did_not")
                or "Weekly check-in submitted"
            )[:120],
            "submitted_at": row.get("submitted_at"),
        }
        for row in pending_check_ins
    ]

    recent_photos = _safe_rows(
        lambda: supa.table("coaching_progress_photos")
        .select("id, client_id, taken_at, angle, shareable")
        .in_("client_id", client_ids or ["00000000-0000-0000-0000-000000000000"])
        .gte("taken_at", week_ago)
        .order("taken_at", desc=True)
        .limit(8)
        .execute()
        if client_ids
        else []
    )
    progress_photos = [
        {
            "id": photo["id"],
            "client_id": photo.get("client_id"),
            "client_name": client_name_by_id.get(photo.get("client_id"), "Client"),
            "taken_at": photo.get("taken_at"),
            "angle": photo.get("angle"),
        }
        for photo in recent_photos
        if photo.get("shareable", True)
    ]

    completed_sessions = _safe_rows(
        lambda: supa.table("coaching_workout_sessions")
        .select("id, client_id, day, completed_at, notes")
        .in_("client_id", client_ids or ["00000000-0000-0000-0000-000000000000"])
        .not_.is_("completed_at", "null")
        .gte("completed_at", month_ago)
        .execute()
        if client_ids
        else []
    )
    workout_labels: Counter[str] = Counter()
    for session in completed_sessions:
        label = str(session.get("notes") or "").strip()
        if not label:
            label = f"Day {session.get('day') or '?'}"
        workout_labels[label] += 1
    top_completed_workouts = [
        {"label": label, "completions": count}
        for label, count in workout_labels.most_common(5)
    ]

    skipped_logs = _safe_rows(
        lambda: supa.table("coaching_workout_logs")
        .select("exercise_name, client_id")
        .in_("client_id", client_ids or ["00000000-0000-0000-0000-000000000000"])
        .eq("completed", False)
        .gte("created_at", month_ago)
        .execute()
        if client_ids
        else []
    )
    skip_counts: Counter[str] = Counter()
    for row in skipped_logs:
        skip_counts[str(row.get("exercise_name") or "Unknown")] += 1
    skipped_exercises = [
        {"exercise": name, "skips": count}
        for name, count in skip_counts.most_common(5)
    ]

    program_retention: List[Dict[str, Any]] = []
    for name, active_set in program_active_clients.items():
        assigned = sum(1 for p in programs if str(p.get("name")) == name)
        if assigned == 0:
            continue
        program_retention.append(
            {
                "name": name,
                "retention_pct": round(len(active_set) / assigned * 100),
                "active_clients": len(active_set),
                "assigned_clients": assigned,
            }
        )
    program_retention.sort(key=lambda row: row["retention_pct"], reverse=True)
    program_retention = program_retention[:5]

    inbound_messages = _safe_rows(
        lambda: supa.table("coaching_messages")
        .select("body, created_at")
        .eq("to_coach_id", coach_id)
        .gte("created_at", month_ago)
        .order("created_at", desc=True)
        .limit(100)
        .execute()
    )
    top_topics = _summarize_messages(inbound_messages)

    return {
        "money": {
            "subscribers": len(paying_active),
            "subscribers_by_tier": subscribers_by_tier,
            "mrr_cents": mrr_cents,
            "churn_pct_30d": churn_pct_30d,
            "cancelled_30d": len(cancelled_recent),
            "trial_conversions_30d": trial_conversions_30d,
            "top_programs": top_programs,
        },
        "people": {
            "active_users": active_users[:8],
            "falling_off": falling_off[:8],
            "crushing_it": crushing_it[:8],
            "questions_needing_attention": questions_needing_attention[:8],
            "check_ins_needing_reply": check_ins_needing_reply[:8],
            "progress_photos": progress_photos[:8],
        },
        "content": {
            "top_completed_workouts": top_completed_workouts,
            "skipped_exercises": skipped_exercises,
            "program_retention": program_retention,
            "top_topics": top_topics,
        },
    }
