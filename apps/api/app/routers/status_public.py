"""Public system status + client error reporting."""

from __future__ import annotations

from typing import Any, Dict, Optional

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field

from app.services import app_error_reports
from app.services.supabase_db import SupabaseNotConfiguredError

router = APIRouter(tags=["status"])


class AppErrorReportRequest(BaseModel):
    error_type: str = Field(..., min_length=1, max_length=120)
    error_message: Optional[str] = Field(None, max_length=2000)
    error_stack: Optional[str] = Field(None, max_length=8000)
    app_version: Optional[str] = Field(None, max_length=40)
    platform: Optional[str] = Field(None, max_length=20)
    device_model: Optional[str] = Field(None, max_length=120)
    device_os_version: Optional[str] = Field(None, max_length=80)
    approximate_area: Optional[str] = Field(None, max_length=160)
    user_id: Optional[str] = Field(None, max_length=64)
    user_email: Optional[str] = Field(None, max_length=254)
    user_name: Optional[str] = Field(None, max_length=160)
    notify_support: bool = False


@router.get("/status/public")
def public_status() -> Dict[str, Any]:
    try:
        return app_error_reports.get_public_status()
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.post("/feedback/app-error")
def submit_app_error(body: AppErrorReportRequest, request: Request) -> Dict[str, Any]:
    try:
        return app_error_reports.submit_app_error_report(
            error_type=body.error_type,
            error_message=body.error_message,
            error_stack=body.error_stack,
            app_version=body.app_version,
            platform=body.platform,
            device_model=body.device_model,
            device_os_version=body.device_os_version,
            approximate_area=body.approximate_area,
            user_id=body.user_id,
            user_email=body.user_email,
            user_name=body.user_name,
            user_agent=(request.headers.get("user-agent") or "")[:500] or None,
            notify_support=body.notify_support,
        )
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500,
            detail="Could not submit error report right now.",
        ) from exc
