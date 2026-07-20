from __future__ import annotations

from typing import Literal, Optional

from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from app.services import app_version as app_version_service
from app.services import supabase_db
from app.services import translations as translation_service
from app.services.http_cache import (
    CACHE_COMMUNITY_STATS,
    CACHE_VERSION,
    TtlCache,
    cached_json_response,
)

router = APIRouter(prefix="/app", tags=["app"])

_community_stats_cache: TtlCache[dict[str, int]] = TtlCache(300.0)


class AppVersionRequirementsResponse(BaseModel):
    minimum_supported_version: str
    update_required: bool


class AppCommunityStatsResponse(BaseModel):
    total_users: int


def _load_community_stats() -> dict[str, int]:
    try:
        total_users = supabase_db.fetch_total_user_count()
    except Exception:
        total_users = 0
    return {"total_users": max(0, int(total_users))}


@router.get("/community-stats", response_model=AppCommunityStatsResponse)
def get_community_stats() -> JSONResponse:
    payload = _community_stats_cache.get_or_load(_load_community_stats)
    return cached_json_response(
        payload,
        cache_control=CACHE_COMMUNITY_STATS,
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
