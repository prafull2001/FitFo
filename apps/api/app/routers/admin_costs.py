"""Admin company costs — track operating spend and burn rate."""

from __future__ import annotations

from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from app.routers.admin_auth import require_admin_users_access
from app.services.admin_costs import (
    COST_CATEGORIES,
    RECURRENCE_TYPES,
    create_company_cost,
    delete_company_cost,
    get_costs_overview,
    update_company_cost,
)

router = APIRouter(
    prefix="/admin/costs",
    tags=["admin-costs"],
    dependencies=[Depends(require_admin_users_access)],
)

CostCategory = Literal[
    "infrastructure",
    "tooling",
    "marketing",
    "payroll",
    "legal",
    "payments",
    "other",
]
RecurrenceType = Literal["one_time", "monthly", "annual"]
CostSource = Literal["manual", "import", "stripe"]


class CompanyCostInput(BaseModel):
    category: CostCategory
    vendor: str | None = None
    description: str = Field(min_length=1, max_length=240)
    amount_cents: int = Field(ge=0)
    currency: str = Field(default="usd", min_length=3, max_length=8)
    cost_date: str = Field(pattern=r"^\d{4}-\d{2}-\d{2}$")
    recurrence: RecurrenceType = "one_time"
    source: CostSource = "manual"
    external_ref: str | None = None
    notes: str | None = None


class CompanyCostPatch(BaseModel):
    category: CostCategory | None = None
    vendor: str | None = None
    description: str | None = Field(default=None, min_length=1, max_length=240)
    amount_cents: int | None = Field(default=None, ge=0)
    currency: str | None = Field(default=None, min_length=3, max_length=8)
    cost_date: str | None = Field(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$")
    recurrence: RecurrenceType | None = None
    source: CostSource | None = None
    external_ref: str | None = None
    notes: str | None = None


@router.get("")
def costs_overview() -> dict[str, Any]:
    try:
        return get_costs_overview()
    except Exception as exc:
        if "company_costs" in str(exc).lower() and "does not exist" in str(exc).lower():
            raise HTTPException(
                status_code=503,
                detail="Run migration 095_company_costs.sql on Supabase first.",
            ) from exc
        raise HTTPException(status_code=500, detail=f"Failed to load costs: {exc}") from exc


@router.post("")
def create_cost(body: CompanyCostInput) -> dict[str, Any]:
    if body.category not in COST_CATEGORIES:
        raise HTTPException(status_code=400, detail="Invalid category")
    if body.recurrence not in RECURRENCE_TYPES:
        raise HTTPException(status_code=400, detail="Invalid recurrence")
    try:
        return create_company_cost(body.model_dump())
    except Exception as exc:
        if "company_costs" in str(exc).lower() and "does not exist" in str(exc).lower():
            raise HTTPException(
                status_code=503,
                detail="Run migration 095_company_costs.sql on Supabase first.",
            ) from exc
        raise HTTPException(status_code=500, detail=f"Failed to create cost: {exc}") from exc


@router.patch("/{cost_id}")
def patch_cost(cost_id: str, body: CompanyCostPatch) -> dict[str, Any]:
    payload = body.model_dump(exclude_unset=True)
    if not payload:
        raise HTTPException(status_code=400, detail="No fields to update")
    try:
        return update_company_cost(cost_id, payload)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Failed to update cost: {exc}") from exc


@router.delete("/{cost_id}")
def remove_cost(cost_id: str) -> dict[str, bool]:
    try:
        delete_company_cost(cost_id)
        return {"ok": True}
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Failed to delete cost: {exc}") from exc
