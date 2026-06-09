from __future__ import annotations

from typing import Literal, Optional

from fastapi import APIRouter, Query
from pydantic import BaseModel

from app.services import app_version as app_version_service

router = APIRouter(prefix="/app", tags=["app"])


class AppVersionRequirementsResponse(BaseModel):
    minimum_supported_version: str
    update_required: bool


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
) -> AppVersionRequirementsResponse:
    _ = platform
    minimum = app_version_service.get_minimum_supported_version()
    update_required = False
    if app_version and app_version.strip():
        update_required = app_version_service.is_version_below(
            app_version.strip(),
            minimum,
        )
    return AppVersionRequirementsResponse(
        minimum_supported_version=minimum,
        update_required=update_required,
    )
