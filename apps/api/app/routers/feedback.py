from __future__ import annotations

"""
Public feedback capture (no auth).

Backs the apps/web `/cancel` page: a cancellation request + pricing interview.
Writes one row to `public.cancellation_feedback` via the service-role client.
Kept deliberately small and dependency-light so the public form can't be a
denial-of-service foothold — single insert, validated payload, no fan-out.
"""

import logging
from typing import Any, Optional

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field

from app.services.cancellation_feedback import (
    find_recent_duplicate,
    merge_submission_payload,
)
from app.services.supabase_db import get_supabase

_log = logging.getLogger(__name__)

router = APIRouter(prefix="/feedback", tags=["feedback"])


class CancellationFeedbackRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=200)
    phone: Optional[str] = Field(None, max_length=60)
    email: Optional[str] = Field(None, max_length=320)
    wants_cancellation: bool = Field(True)
    cancel_reason: Optional[str] = Field(None, max_length=200)
    # Free-form Q1-Q10 responses keyed by question id.
    answers: dict[str, Any] = Field(default_factory=dict)


@router.post("/cancellation")
async def submit_cancellation_feedback(
    body: CancellationFeedbackRequest, request: Request
) -> dict[str, Any]:
    """Store one cancellation + pricing-interview submission."""
    payload = {
        "name": body.name.strip(),
        "phone": (body.phone or "").strip() or None,
        "email": (body.email or "").strip().lower() or None,
        "wants_cancellation": body.wants_cancellation,
        "cancel_reason": (body.cancel_reason or "").strip() or None,
        "answers": body.answers or {},
        "user_agent": (request.headers.get("user-agent") or "")[:500] or None,
    }
    try:
        supa = get_supabase()
        existing = find_recent_duplicate(
            supa,
            email=payload["email"],
            phone=payload["phone"],
        )
        if existing:
            merged = merge_submission_payload(existing, payload)
            result = (
                supa.table("cancellation_feedback")
                .update(merged)
                .eq("id", existing["id"])
                .execute()
            )
        else:
            result = supa.table("cancellation_feedback").insert(payload).execute()
    except Exception as exc:  # noqa: BLE001 - surface a clean error to the form
        _log.exception("cancellation feedback insert failed")
        raise HTTPException(
            status_code=500, detail="Could not submit right now. Please try again."
        ) from exc

    row = (result.data or [{}])[0] if result.data else {}
    return {"ok": True, "id": row.get("id")}
