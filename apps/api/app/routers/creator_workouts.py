from __future__ import annotations

"""
Public (mobile-facing) creator workout feed.

Returns approved + ready library workouts grouped by creator, plus every
coach in the ``creators`` table (even before their first workout is approved).
"""

from typing import Any

from fastapi import APIRouter

from app.services import creator_library_db

router = APIRouter(tags=["creator-workouts"])


@router.get("/creator-workouts")
async def get_creator_workouts() -> dict[str, Any]:
    return {"creators": creator_library_db.list_approved_grouped_by_creator()}
