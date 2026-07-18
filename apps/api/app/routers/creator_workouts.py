from __future__ import annotations

"""
Public (mobile-facing) creator workout feed.

Returns approved + ready library workouts grouped by creator, plus every
coach in the ``creators`` table (even before their first workout is approved).
"""

from fastapi import APIRouter
from fastapi.responses import JSONResponse

from app.services import creator_library_db
from app.services.http_cache import CACHE_CREATOR_WORKOUTS, cached_json_response

router = APIRouter(tags=["creator-workouts"])


@router.get("/creator-workouts")
async def get_creator_workouts() -> JSONResponse:
    return cached_json_response(
        {"creators": creator_library_db.list_approved_grouped_by_creator()},
        cache_control=CACHE_CREATOR_WORKOUTS,
    )
