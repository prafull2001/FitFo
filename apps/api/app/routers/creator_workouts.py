from __future__ import annotations

"""
Public (mobile-facing) creator workout feed.

Returns approved + ready library workouts grouped by creator. Unlike the
/admin/library/* routes this is unauthenticated and always available — it only
ever exposes content an admin has explicitly approved. All reads go through the
service role (the library_workouts table is RLS deny-all for anon).
"""

from typing import Any

from fastapi import APIRouter

from app.services import creator_library_db

router = APIRouter(tags=["creator-workouts"])


@router.get("/creator-workouts")
async def get_creator_workouts() -> dict[str, Any]:
    return {"creators": creator_library_db.list_approved_grouped_by_creator()}
