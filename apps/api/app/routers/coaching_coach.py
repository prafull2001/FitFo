"""Coach-authenticated coaching endpoints (read-only slice).

Ports `me-cohort` (the coach dashboard hydrator). Gated by the X-Coach-Passcode
header via `require_coach`. GET or POST (the SPA uses both); `?client_id=` switches
to the single-client deep dive.
"""

from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field

from app.services import coaching_cohort, coaching_programs
from app.services.coaching_auth import require_coach
from app.services.coaching_db import SupabaseNotConfiguredError

router = APIRouter(prefix="/coaching", tags=["coaching"])


class ProgramCreateRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=200)
    weeks: List[Dict[str, Any]] = Field(default_factory=list)
    client_id: Optional[str] = None
    is_template: bool = False
    status: str = Field(default="active")
    description: Optional[str] = Field(default=None, max_length=2000)
    start_date: Optional[str] = None


class ProgramUpdateRequest(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=200)
    weeks: Optional[List[Dict[str, Any]]] = None
    status: Optional[str] = None
    description: Optional[str] = Field(default=None, max_length=2000)


@router.api_route("/me-cohort", methods=["GET", "POST"])
def me_cohort(
    coach: Dict[str, Any] = Depends(require_coach),
    client_id: Optional[str] = Query(default=None),
    q: Optional[str] = Query(default=None),
    limit: int = Query(default=0),
) -> Dict[str, Any]:
    try:
        if client_id:
            deep = coaching_cohort.get_client_deep_dive(coach, client_id)
            if deep is None:
                raise HTTPException(status_code=404, detail="client_not_found")
            return deep
        return coaching_cohort.get_cohort_overview(coach, q=q, limit=limit)
    except HTTPException:
        raise
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500, detail=f"me_cohort_handler_crash: {exc}"
        ) from exc


# ─── Program / workout assignment ───────────────────────────────────────


@router.get("/programs")
def list_programs(
    coach: Dict[str, Any] = Depends(require_coach),
    client_id: Optional[str] = Query(default=None),
    templates: bool = Query(default=False),
) -> Dict[str, Any]:
    try:
        if templates:
            return {"templates": coaching_programs.list_templates(coach["id"])}
        if not client_id:
            raise HTTPException(status_code=400, detail="client_id is required")
        return {"programs": coaching_programs.list_client_programs(client_id)}
    except HTTPException:
        raise
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Failed to load programs: {exc}") from exc


@router.post("/programs", status_code=201)
def create_program(
    body: ProgramCreateRequest,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    if not body.client_id and not body.is_template:
        raise HTTPException(status_code=400, detail="client_id or is_template required")
    try:
        return coaching_programs.create_program(
            coach["id"],
            name=body.name.strip(),
            weeks=body.weeks,
            client_id=body.client_id,
            is_template=body.is_template,
            status=body.status,
            description=body.description,
            start_date=body.start_date,
        )
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not create program: {exc}") from exc


@router.patch("/programs/{program_id}")
def update_program(
    program_id: str,
    body: ProgramUpdateRequest,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    patch = {k: v for k, v in body.model_dump(exclude_unset=True).items() if v is not None}
    if "name" in patch:
        patch["name"] = str(patch["name"]).strip()
    if not patch:
        raise HTTPException(status_code=400, detail="No fields to update.")
    try:
        updated = coaching_programs.update_program(program_id, patch)
        if updated is None:
            raise HTTPException(status_code=404, detail="Program not found.")
        return updated
    except HTTPException:
        raise
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not update program: {exc}") from exc
