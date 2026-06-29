"""Client-submitted coach testimonials from the mobile Coach Hub."""

from __future__ import annotations

from datetime import date, datetime, timezone
from typing import Any, Dict, Optional

from app.services.coaching_db import get_coaching_supabase
from app.services.coaching_entitlements import require_entitlement

MIN_COACHING_DAYS = 14
_MAX_QUOTE_LEN = 500


class TestimonialLockedError(Exception):
    """Raised when the member has not been coached long enough."""

    def __init__(self, *, days_remaining: int) -> None:
        self.days_remaining = days_remaining
        super().__init__("testimonial_locked")


class TestimonialAlreadySubmittedError(Exception):
    pass


def _parse_dt(value: Any) -> Optional[datetime]:
    if not value:
        return None
    if isinstance(value, datetime):
        return value if value.tzinfo else value.replace(tzinfo=timezone.utc)
    try:
        text = str(value).replace("Z", "+00:00")
        dt = datetime.fromisoformat(text)
        return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
    except (TypeError, ValueError):
        return None


def coaching_start_at(
    entitlement: Dict[str, Any],
    *,
    client: Optional[Dict[str, Any]] = None,
) -> Optional[datetime]:
    """Earliest timestamp when this member's coaching relationship began."""
    candidates: list[datetime] = []
    for key in ("granted_at", "claimed_at", "created_at"):
        parsed = _parse_dt(entitlement.get(key))
        if parsed:
            candidates.append(parsed)
    if client:
        parsed = _parse_dt(client.get("created_at"))
        if parsed:
            candidates.append(parsed)
    return min(candidates) if candidates else None


def _days_coached(start: datetime, *, today: date) -> int:
    return max(0, (today - start.date()).days)


def _existing_testimonial(client_id: str, coach_id: str) -> Optional[Dict[str, Any]]:
    res = (
        get_coaching_supabase()
        .table("coaching_client_testimonials")
        .select("id, quote, status, created_at")
        .eq("client_id", client_id)
        .eq("coach_id", coach_id)
        .limit(1)
        .execute()
    )
    rows = res.data or []
    return rows[0] if rows else None


def hub_block(
    entitlement: Dict[str, Any],
    *,
    client: Optional[Dict[str, Any]] = None,
    now: Optional[datetime] = None,
) -> Dict[str, Any]:
    """Testimonial CTA state for one hub entitlement."""
    now = now or datetime.now(timezone.utc)
    today = now.date()
    client_id = entitlement.get("client_id")
    coach_id = entitlement.get("coach_id")

    if not client_id or not coach_id:
        return {
            "canSubmit": False,
            "locked": True,
            "daysRemaining": MIN_COACHING_DAYS,
            "hasSubmitted": False,
            "submittedQuote": None,
        }

    existing = _existing_testimonial(client_id, coach_id)
    if existing:
        return {
            "canSubmit": False,
            "locked": False,
            "daysRemaining": 0,
            "hasSubmitted": True,
            "submittedQuote": existing.get("quote"),
        }

    start = coaching_start_at(entitlement, client=client)
    if not start:
        return {
            "canSubmit": False,
            "locked": True,
            "daysRemaining": MIN_COACHING_DAYS,
            "hasSubmitted": False,
            "submittedQuote": None,
        }

    days = _days_coached(start, today=today)
    if days < MIN_COACHING_DAYS:
        return {
            "canSubmit": False,
            "locked": True,
            "daysRemaining": MIN_COACHING_DAYS - days,
            "hasSubmitted": False,
            "submittedQuote": None,
        }

    return {
        "canSubmit": True,
        "locked": False,
        "daysRemaining": 0,
        "hasSubmitted": False,
        "submittedQuote": None,
    }


def submit(
    profile_id: str,
    coach_id: str,
    *,
    quote: str,
    now: Optional[datetime] = None,
) -> Dict[str, Any]:
    """Persist a client testimonial after the 2-week coaching gate."""
    now = now or datetime.now(timezone.utc)
    ent = require_entitlement(profile_id, coach_id)
    client_id = ent.get("client_id")
    if not client_id:
        raise PermissionError("no_client")

    cleaned = (quote or "").strip()
    if len(cleaned) < 3:
        raise ValueError("quote_too_short")
    if len(cleaned) > _MAX_QUOTE_LEN:
        raise ValueError("quote_too_long")

    if _existing_testimonial(client_id, coach_id):
        raise TestimonialAlreadySubmittedError()

    client_row: Optional[Dict[str, Any]] = None
    client_res = (
        get_coaching_supabase()
        .table("coaching_clients")
        .select("id, created_at")
        .eq("id", client_id)
        .limit(1)
        .execute()
    )
    rows = client_res.data or []
    if rows:
        client_row = rows[0]

    start = coaching_start_at(ent, client=client_row)
    if not start:
        raise TestimonialLockedError(days_remaining=MIN_COACHING_DAYS)

    days = _days_coached(start, today=now.date())
    if days < MIN_COACHING_DAYS:
        raise TestimonialLockedError(days_remaining=MIN_COACHING_DAYS - days)

    payload = {
        "coach_id": coach_id,
        "client_id": client_id,
        "profile_id": profile_id,
        "entitlement_id": ent.get("id"),
        "quote": cleaned,
        "status": "pending",
        "updated_at": now.isoformat(),
    }
    res = get_coaching_supabase().table("coaching_client_testimonials").insert(payload).execute()
    inserted = res.data or []
    if not inserted:
        raise RuntimeError("Failed to save testimonial")
    row = inserted[0]
    return {
        "id": row["id"],
        "quote": row["quote"],
        "status": row.get("status"),
        "createdAt": row.get("created_at"),
    }
