"""Admin business dashboard — GMV, ARR pipeline, and all closable leads."""

from __future__ import annotations

from typing import Any, Dict

from fastapi import APIRouter, Depends, HTTPException

from app.routers.admin_auth import require_admin_users_access
from app.services.admin_business import get_business_overview
from app.services.coaching_db import SupabaseNotConfiguredError

router = APIRouter(
    prefix="/admin/business",
    tags=["admin-business"],
    dependencies=[Depends(require_admin_users_access)],
)


@router.get("")
def business_overview() -> Dict[str, Any]:
    try:
        return get_business_overview()
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Failed to load business overview: {exc}") from exc
