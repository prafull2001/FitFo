"""Coach spreadsheet migration endpoints (roster import wizard).

All endpoints are coach-authenticated via ``require_coach`` and scoped to the
authenticated coach. Endpoints are sync (`def`) so FastAPI runs them in the
threadpool — the service uses ``asyncio.run`` internally for AI mapping.
"""

import logging
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from pydantic import BaseModel, Field

from app.services import coaching_client_migration as migration
from app.services.coaching_auth import require_coach
from app.services.supabase_db import SupabaseNotConfiguredError

_LOG = logging.getLogger(__name__)

router = APIRouter(prefix="/coaching", tags=["coaching-migrations"])


class MappingsRequest(BaseModel):
    # { "<source column>": "<fitfo field>" } — "skip" drops a column.
    mappings: Dict[str, str] = Field(default_factory=dict)


class InvitationsRequest(BaseModel):
    row_ids: Optional[List[str]] = None


def _wrap(fn, *args, **kwargs):
    try:
        return fn(*args, **kwargs)
    except migration.MigrationError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except LookupError as exc:
        raise HTTPException(status_code=404, detail="Migration not found.") from exc
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.get("/migrations")
def list_migrations(coach: Dict[str, Any] = Depends(require_coach)) -> Dict[str, Any]:
    return {"jobs": _wrap(migration.list_migration_jobs, str(coach["id"]))}


@router.post("/migrations", status_code=201)
async def create_migration(
    file: UploadFile = File(...),
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    raw = await file.read()
    if not raw:
        raise HTTPException(status_code=400, detail="Empty file.")

    import anyio

    def _create() -> Dict[str, Any]:
        return _wrap(
            migration.create_migration_job,
            str(coach["id"]),
            raw=raw,
            filename=file.filename or "",
        )

    # Parsing + AI mapping can take a few seconds; keep the event loop free.
    return await anyio.to_thread.run_sync(_create)


@router.get("/migrations/{job_id}")
def get_migration(
    job_id: str, coach: Dict[str, Any] = Depends(require_coach)
) -> Dict[str, Any]:
    return _wrap(migration.get_migration_job, str(coach["id"]), job_id)


@router.put("/migrations/{job_id}/mappings")
def save_mappings(
    job_id: str,
    body: MappingsRequest,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    return _wrap(
        migration.save_mappings_and_validate, str(coach["id"]), job_id, body.mappings
    )


@router.post("/migrations/{job_id}/commit")
def commit_migration(
    job_id: str, coach: Dict[str, Any] = Depends(require_coach)
) -> Dict[str, Any]:
    return _wrap(migration.commit_migration, str(coach["id"]), job_id)


@router.post("/migrations/{job_id}/invitations")
def send_invitations(
    job_id: str,
    body: InvitationsRequest,
    coach: Dict[str, Any] = Depends(require_coach),
) -> Dict[str, Any]:
    return _wrap(
        migration.send_invitations, str(coach["id"]), job_id, row_ids=body.row_ids
    )


@router.get("/migrations/meta/fields")
def list_fields(coach: Dict[str, Any] = Depends(require_coach)) -> Dict[str, Any]:
    """Supported FitFo destination fields for the mapping UI."""
    return {
        "fields": [
            {"field": field, "label": label}
            for field, (label, _aliases) in migration.FIELD_DEFS.items()
        ]
    }
