from __future__ import annotations

from typing import Any, Literal, Optional

from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from app.schemas.leaderboard import LeaderboardEntry
from app.services import app_version as app_version_service
from app.services import leaderboard_showcase
from app.services import supabase_db
from app.services import translations as translation_service
from app.services.http_cache import (
    CACHE_APP_USERS,
    CACHE_COMMUNITY_STATS,
    CACHE_VERSION,
    TtlCache,
    TtlCacheMap,
    cached_json_response,
)

router = APIRouter(prefix="/app", tags=["app"])

_community_stats_cache: TtlCache[dict[str, Any]] = TtlCache(300.0)
_app_users_cache: TtlCacheMap[dict[str, Any]] = TtlCacheMap(300.0)
_PUBLIC_FEATURED_USERS_LIMIT = 12
# Anonymous viewer so the streak RPC returns the global top without a session.
_PUBLIC_STREAK_VIEWER_ID = "00000000-0000-4000-8000-000000000000"
_PUBLIC_TOP_STREAK_LIMIT = 3


class AppVersionRequirementsResponse(BaseModel):
    minimum_supported_version: str
    update_required: bool


class AppTopStreakEntry(BaseModel):
    rank: int
    user_id: str
    username: Optional[str] = None
    full_name: Optional[str] = None
    avatar_url: Optional[str] = None
    current_streak_days: int


class AppCommunityStatsResponse(BaseModel):
    total_users: int
    top_streaks: list[AppTopStreakEntry] = Field(default_factory=list)


class AppPublicUser(BaseModel):
    id: str
    username: Optional[str] = None
    full_name: Optional[str] = None
    avatar_url: str


class AppUsersResponse(BaseModel):
    users: list[AppPublicUser] = Field(default_factory=list)


def _serialize_top_streaks(
    entries: list[LeaderboardEntry],
    *,
    limit: int,
) -> list[dict[str, Any]]:
    return [
        {
            "rank": entry.rank,
            "user_id": entry.user_id,
            "username": entry.username,
            "full_name": entry.full_name,
            "avatar_url": entry.avatar_url,
            "current_streak_days": int(entry.current_streak_days or 0),
        }
        for entry in entries[:limit]
        if int(entry.current_streak_days or 0) > 0
    ]


def _load_top_streaks(*, limit: int = _PUBLIC_TOP_STREAK_LIMIT) -> list[dict[str, Any]]:
    entries: list[LeaderboardEntry] = []
    try:
        rows = supabase_db.fetch_streak_leaderboard(
            _PUBLIC_STREAK_VIEWER_ID,
            limit=limit,
        )
        cleaned_rows = [
            {key: value for key, value in row.items() if key != "total_participants"}
            for row in rows
            if isinstance(row, dict)
        ]
        entries = [
            entry
            for entry in (LeaderboardEntry(**row) for row in cleaned_rows)
            if entry.rank <= limit
        ]
    except Exception:
        entries = []

    entries, _ = leaderboard_showcase.apply_streak_showcase(
        entries,
        None,
        viewer_id=_PUBLIC_STREAK_VIEWER_ID,
        limit=limit,
    )
    return _serialize_top_streaks(entries, limit=limit)


def _load_community_stats() -> dict[str, Any]:
    try:
        total_users = supabase_db.fetch_total_user_count()
    except Exception:
        total_users = 0
    return {
        "total_users": max(0, int(total_users)),
        "top_streaks": _load_top_streaks(),
    }


@router.get("/community-stats", response_model=AppCommunityStatsResponse)
def get_community_stats() -> JSONResponse:
    payload = _community_stats_cache.get_or_load(_load_community_stats)
    return cached_json_response(
        payload,
        cache_control=CACHE_COMMUNITY_STATS,
    )


def _load_app_users(*, limit: int = _PUBLIC_FEATURED_USERS_LIMIT) -> dict[str, Any]:
    try:
        users = supabase_db.fetch_public_featured_users(limit=limit)
    except Exception:
        users = []
    return {"users": users}


@router.get("/users", response_model=AppUsersResponse)
def get_app_users(
    limit: int = Query(
        _PUBLIC_FEATURED_USERS_LIMIT,
        ge=1,
        le=24,
        description="Max public member cards to return",
    ),
) -> JSONResponse:
    """Public member faces for onboarding social proof (no auth required)."""
    capped = max(1, min(int(limit), 24))
    payload = _app_users_cache.get_or_load(
        f"app-users:{capped}",
        lambda: _load_app_users(limit=capped),
    )
    return cached_json_response(
        payload,
        cache_control=CACHE_APP_USERS,
    )


class TranslationBatchRequest(BaseModel):
    target_language: str = Field(..., min_length=2, max_length=16)
    target_language_name: str | None = Field(default=None, max_length=80)
    strings: list[str] = Field(..., min_length=1, max_length=80)


class TranslationBatchResponse(BaseModel):
    target_language: str
    translations: dict[str, str]


@router.get("/version", response_model=AppVersionRequirementsResponse)
def get_version_requirements(
    app_version: Optional[str] = Query(
        None,
        description="Semver reported by the client, e.g. 1.0.6",
    ),
    platform: Optional[Literal["ios", "android"]] = Query(
        None,
        description="Client platform (reserved for future per-platform minimums)",
    ),
) -> JSONResponse:
    minimum = app_version_service.get_effective_minimum_supported_version(platform)
    update_required = False
    if app_version and app_version.strip():
        update_required = app_version_service.is_version_below(
            app_version.strip(),
            minimum,
        )
    return cached_json_response(
        {
            "minimum_supported_version": minimum,
            "update_required": update_required,
        },
        cache_control=CACHE_VERSION,
    )


@router.post("/translations", response_model=TranslationBatchResponse)
async def translate_app_strings(
    request: TranslationBatchRequest,
) -> TranslationBatchResponse:
    try:
        translated = await translation_service.translate_strings(
            request.strings,
            target_language=request.target_language,
            target_language_name=request.target_language_name,
        )
    except translation_service.TranslationError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc

    return TranslationBatchResponse(
        target_language=request.target_language,
        translations=translated,
    )
