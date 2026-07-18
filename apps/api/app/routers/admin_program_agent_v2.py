"""Admin-only Program Agent V2 preview route.

POST /admin/program-agent-v2/preview

Preview-only: never persists, activates, syncs calendars, or charges clients.

The handler is a synchronous ``def`` so FastAPI runs it in the default
threadpool and the event loop is never blocked by the sync preview pipeline
or model adapter.
"""

from __future__ import annotations

import logging
import os
from typing import Any

from fastapi import APIRouter, Depends, HTTPException
from fastapi.encoders import jsonable_encoder
from pydantic import ValidationError

from app.routers.admin_auth import require_admin_users_access
from app.services.program_agent_v2_model_adapter import get_preview_model_client
from app.services.program_agent_v2_planner import (
    ProgramAgentV2ModelUnavailableError,
    ProgramAgentV2PlannerTransportError,
)
from app.services.program_agent_v2_preview import run_program_agent_v2_preview
from app.services.program_agent_v2_preview_contracts import (
    PreviewErrorType,
    PreviewResultStatus,
    ProgramAgentV2PreviewRequest,
    ProgramAgentV2PreviewResponse,
    program_agent_v2_preview_response_to_dict,
)

_LOG = logging.getLogger(__name__)

_FEATURE_FLAG = "PROGRAM_AGENT_V2_PREVIEW_ENABLED"

router = APIRouter(
    prefix="/admin/program-agent-v2",
    tags=["admin-program-agent-v2"],
    dependencies=[Depends(require_admin_users_access)],
)


def _feature_enabled() -> bool:
    raw = (os.environ.get(_FEATURE_FLAG) or "").strip().lower()
    return raw in {"1", "true", "yes", "on"}


def require_preview_feature_enabled() -> None:
    if not _feature_enabled():
        raise HTTPException(
            status_code=503,
            detail=(
                "Program Agent V2 preview is disabled. "
                f"Set {_FEATURE_FLAG}=true to enable."
            ),
        )


def jsonable_error_detail(exc: ValidationError) -> Any:
    """Convert pydantic errors into JSON-safe detail payloads."""
    return jsonable_encoder(exc.errors())


@router.post(
    "/preview",
    response_model=ProgramAgentV2PreviewResponse,
    response_model_exclude_none=False,
)
def preview_program_agent_v2(
    body: dict[str, Any],
    _: None = Depends(require_preview_feature_enabled),
) -> dict[str, Any]:
    """Run the safe end-to-end Week 1 preview for an explicit snapshot.

    Synchronous handler: FastAPI executes this in a worker thread so the
    sync preview + model adapter cannot block the asyncio event loop.
    """
    # Reject persistence/activation flags at the HTTP boundary.
    forbidden_top = {
        "client_id",
        "coaching_program_id",
        "activate",
        "activation",
        "save",
        "publish",
        "approve",
        "approval",
        "calendar_sync",
        "sync_calendar",
    }
    present = sorted(k for k in forbidden_top if k in body)
    if present:
        raise HTTPException(
            status_code=422,
            detail=f"Unsupported preview fields: {', '.join(present)}",
        )

    try:
        request = ProgramAgentV2PreviewRequest.model_validate(body)
    except ValidationError as exc:
        raise HTTPException(
            status_code=422,
            detail=jsonable_error_detail(exc),
        ) from exc

    try:
        model_client = get_preview_model_client()
    except ProgramAgentV2ModelUnavailableError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc

    try:
        response = run_program_agent_v2_preview(request, model_client=model_client)
    except ProgramAgentV2ModelUnavailableError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except ProgramAgentV2PlannerTransportError as exc:
        raise HTTPException(status_code=502, detail="planner transport failure") from exc
    except Exception:  # noqa: BLE001
        _LOG.exception("program_agent_v2 preview route unexpected failure")
        raise HTTPException(
            status_code=500,
            detail="Program Agent V2 preview failed unexpectedly.",
        ) from None

    # Typed pipeline errors are already converted into safe ERROR responses.
    if (
        response.status == PreviewResultStatus.ERROR
        and response.error is not None
        and response.error.type == PreviewErrorType.MODEL_UNAVAILABLE
    ):
        raise HTTPException(status_code=503, detail=response.error.message)
    if (
        response.status == PreviewResultStatus.ERROR
        and response.error is not None
        and response.error.type == PreviewErrorType.PLANNER_TRANSPORT_ERROR
    ):
        raise HTTPException(status_code=502, detail=response.error.message)

    dumped = program_agent_v2_preview_response_to_dict(response)
    # Hard safety: never echo raw snapshot.
    dumped.pop("snapshot", None)
    return dumped


__all__ = ["require_preview_feature_enabled", "router"]
