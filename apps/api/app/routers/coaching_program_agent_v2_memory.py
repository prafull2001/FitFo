"""Coach-authenticated Program Agent V2 memory routes."""

from __future__ import annotations

import logging
from typing import Any, Dict

from datetime import datetime, timezone

from fastapi import APIRouter, Depends, Header, HTTPException, status
from fastapi.encoders import jsonable_encoder
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from app.services.coaching_auth import require_coach
from app.services.coaching_chat import _coach_owns_client
from app.services.program_agent_v2_memory import (
    approve_memory,
    generate_memory_proposals,
    reject_memory,
    supersede_memory,
)
from app.services.program_agent_v2_memory_contracts import (
    ApproveMemoryCommand,
    GenerateMemoryProposalsCommand,
    ProgramAgentV2MemoryAuthorizationError,
    ProgramAgentV2MemoryConcurrencyError,
    ProgramAgentV2MemoryConflictError,
    ProgramAgentV2MemoryError,
    ProgramAgentV2MemoryEvidenceMismatchError,
    ProgramAgentV2MemoryFeatureDisabledError,
    ProgramAgentV2MemoryIdempotencyConflictError,
    ProgramAgentV2MemoryNotFoundError,
    ProgramAgentV2MemoryValidationError,
    RejectMemoryCommand,
    SupersedeMemoryCommand,
    format_contract_validation_issues,
    memory_item_to_client_safe,
)
from app.services.program_agent_v2_memory_context import load_approved_memory_context
from app.services.program_agent_v2_memory_postgres import PostgresProgramAgentV2MemoryRepository
from app.services.program_agent_v2_memory_repository import ProgramAgentV2MemoryRepository
from app.services.program_agent_v2_execution_source import StoredCoachingWeeklyExecutionSource
from app.services.program_agent_v2_lifecycle_postgres import PostgresProgramAgentV2LifecycleRepository
from app.services.program_agent_v2_lifecycle_repository import ProgramAgentV2LifecycleRepository
from app.services.program_agent_v2_next_week_orchestrator import ProgramAgentV2WeeklyExecutionSource
from app.services.program_agent_v2_settings import (
    memory_enabled_from_settings,
    resolve_lifecycle_db_url,
)

_LOG = logging.getLogger(__name__)

router = APIRouter(prefix="/coaching/coach/program-agent-v2/memory", tags=["coaching-program-agent-v2-memory"])

_repo_singleton: PostgresProgramAgentV2MemoryRepository | None = None
_lifecycle_singleton: PostgresProgramAgentV2LifecycleRepository | None = None


def _default_membership_checker(coach_id: str, client_id: str) -> bool:
    return _coach_owns_client(coach_id, client_id)


def get_memory_repository() -> ProgramAgentV2MemoryRepository:
    global _repo_singleton
    if _repo_singleton is None:
        db_url = resolve_lifecycle_db_url()
        if not db_url:
            raise ProgramAgentV2MemoryFeatureDisabledError("memory database not configured")
        _repo_singleton = PostgresProgramAgentV2MemoryRepository(
            db_url,
            membership_checker=_default_membership_checker,
        )
    return _repo_singleton


def get_lifecycle_repository() -> ProgramAgentV2LifecycleRepository:
    global _lifecycle_singleton
    if _lifecycle_singleton is None:
        db_url = resolve_lifecycle_db_url()
        if not db_url:
            raise ProgramAgentV2MemoryFeatureDisabledError("lifecycle database not configured")
        _lifecycle_singleton = PostgresProgramAgentV2LifecycleRepository(
            db_url,
            membership_checker=_default_membership_checker,
        )
    return _lifecycle_singleton


def get_execution_source(
    repository: ProgramAgentV2LifecycleRepository = Depends(get_lifecycle_repository),
) -> ProgramAgentV2WeeklyExecutionSource:
    return StoredCoachingWeeklyExecutionSource(
        client_id_resolver=lambda program_id: repository.load_program_row(program_id).client_id,
    )

def memory_feature_enabled() -> bool:
    return memory_enabled_from_settings()


def require_memory_feature_enabled() -> bool:
    if not memory_feature_enabled():
        raise HTTPException(status_code=404, detail="Program Agent V2 memory is disabled.")
    if not resolve_lifecycle_db_url():
        raise HTTPException(status_code=404, detail="Program Agent V2 memory database is not configured.")
    return True


def _require_idempotency_key(
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
) -> str:
    token = (idempotency_key or "").strip()
    if not token:
        raise HTTPException(status_code=422, detail="Idempotency-Key header is required.")
    if len(token) > 128:
        raise HTTPException(status_code=422, detail="Idempotency-Key is too long.")
    return token


def _map_memory_error(exc: ProgramAgentV2MemoryError) -> HTTPException:
    if isinstance(exc, ProgramAgentV2MemoryFeatureDisabledError):
        return HTTPException(status_code=404, detail=exc.message)
    if isinstance(exc, ProgramAgentV2MemoryNotFoundError):
        return HTTPException(status_code=404, detail=exc.message)
    if isinstance(exc, ProgramAgentV2MemoryAuthorizationError):
        return HTTPException(status_code=403, detail=exc.message)
    if isinstance(
        exc,
        (
            ProgramAgentV2MemoryConcurrencyError,
            ProgramAgentV2MemoryIdempotencyConflictError,
        ),
    ):
        return HTTPException(status_code=409, detail=exc.message)
    if isinstance(exc, (ProgramAgentV2MemoryValidationError, ProgramAgentV2MemoryEvidenceMismatchError)):
        return HTTPException(status_code=422, detail=exc.message)
    if isinstance(exc, ProgramAgentV2MemoryConflictError):
        return HTTPException(status_code=409, detail=exc.message)
    return HTTPException(status_code=400, detail=exc.message)


class GenerateMemoryProposalsRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    client_id: str
    coaching_relationship_id: str
    through_week_revision_id: str
    expected_latest_completed_week_number: int = Field(ge=1)


class ApproveMemoryRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    expected_memory_version: int = Field(ge=1)
    acknowledgement_note: str | None = None
    expires_at: str | None = None


class RejectMemoryRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    expected_memory_version: int = Field(ge=1)
    reason: str


class SupersedeMemoryRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    replacement_memory_id: str
    expected_current_version: int = Field(ge=1)


@router.post("/proposals/generate", status_code=status.HTTP_201_CREATED)
def generate_proposals_route(
    body: GenerateMemoryProposalsRequest,
    _: bool = Depends(require_memory_feature_enabled),
    coach: Dict[str, Any] = Depends(require_coach),
    idempotency_key: str = Depends(_require_idempotency_key),
    repository: ProgramAgentV2MemoryRepository = Depends(get_memory_repository),
    lifecycle_repository: ProgramAgentV2LifecycleRepository = Depends(get_lifecycle_repository),
    execution_source: ProgramAgentV2WeeklyExecutionSource = Depends(get_execution_source),
) -> dict[str, Any]:
    coach_id = str(coach["id"])
    try:
        command = GenerateMemoryProposalsCommand(
            client_id=body.client_id,
            coaching_relationship_id=body.coaching_relationship_id,
            through_week_revision_id=body.through_week_revision_id,
            expected_latest_completed_week_number=body.expected_latest_completed_week_number,
            idempotency_key=idempotency_key,
            actor_id=coach_id,
        )
    except ValidationError as exc:
        raise HTTPException(status_code=422, detail=list(format_contract_validation_issues(exc))) from exc
    try:
        bundle = generate_memory_proposals(
            command,
            repository=repository,
            lifecycle_repository=lifecycle_repository,
            execution_source=execution_source,
            memory_enabled=True,
            coach_id=coach_id,
        )
    except ProgramAgentV2MemoryError as exc:
        raise _map_memory_error(exc) from exc
    return jsonable_encoder(bundle.model_dump(mode="json"))


@router.get("/clients/{client_id}/memory")
def list_approved_memory_route(
    client_id: str,
    _: bool = Depends(require_memory_feature_enabled),
    coach: Dict[str, Any] = Depends(require_coach),
    repository: ProgramAgentV2MemoryRepository = Depends(get_memory_repository),
) -> dict[str, Any]:
    coach_id = str(coach["id"])
    try:
        ctx = load_approved_memory_context(
            client_id=client_id,
            coaching_relationship_id=None,
            as_of=datetime.now(timezone.utc),
            repository=repository,
            coach_id=coach_id,
        )
        items = repository.list_current_memories(client_id=client_id, coach_id=coach_id)
    except ProgramAgentV2MemoryError as exc:
        raise _map_memory_error(exc) from exc
    return jsonable_encoder(
        {
            "context": ctx.model_dump(mode="json"),
            "memories": [memory_item_to_client_safe(i).model_dump(mode="json") for i in items],
        }
    )


@router.get("/clients/{client_id}/memory/proposals")
def list_proposals_route(
    client_id: str,
    _: bool = Depends(require_memory_feature_enabled),
    coach: Dict[str, Any] = Depends(require_coach),
    repository: ProgramAgentV2MemoryRepository = Depends(get_memory_repository),
) -> dict[str, Any]:
    coach_id = str(coach["id"])
    try:
        proposals = repository.list_proposals(client_id=client_id, coach_id=coach_id)
    except ProgramAgentV2MemoryError as exc:
        raise _map_memory_error(exc) from exc
    return jsonable_encoder({"proposals": [p.model_dump(mode="json") for p in proposals]})


@router.get("/{memory_id}")
def get_memory_route(
    memory_id: str,
    _: bool = Depends(require_memory_feature_enabled),
    coach: Dict[str, Any] = Depends(require_coach),
    repository: ProgramAgentV2MemoryRepository = Depends(get_memory_repository),
) -> dict[str, Any]:
    coach_id = str(coach["id"])
    try:
        item = repository.load_memory_item(memory_id, coach_id=coach_id)
    except ProgramAgentV2MemoryError as exc:
        raise _map_memory_error(exc) from exc
    return jsonable_encoder(item.model_dump(mode="json"))


@router.post("/{memory_id}/approve")
def approve_memory_route(
    memory_id: str,
    body: ApproveMemoryRequest,
    _: bool = Depends(require_memory_feature_enabled),
    coach: Dict[str, Any] = Depends(require_coach),
    idempotency_key: str = Depends(_require_idempotency_key),
    repository: ProgramAgentV2MemoryRepository = Depends(get_memory_repository),
) -> dict[str, Any]:
    coach_id = str(coach["id"])
    expires_at = None
    if body.expires_at:
        expires_at = datetime.fromisoformat(body.expires_at.replace("Z", "+00:00"))
    try:
        command = ApproveMemoryCommand(
            memory_id=memory_id,
            expected_memory_version=body.expected_memory_version,
            acknowledgement_note=body.acknowledgement_note,
            expires_at=expires_at,
            idempotency_key=idempotency_key,
            actor_id=coach_id,
        )
    except ValidationError as exc:
        raise HTTPException(status_code=422, detail=list(format_contract_validation_issues(exc))) from exc
    try:
        item = approve_memory(
            command,
            repository=repository,
            memory_enabled=True,
            coach_id=coach_id,
        )
    except ProgramAgentV2MemoryError as exc:
        raise _map_memory_error(exc) from exc
    return jsonable_encoder(item.model_dump(mode="json"))


@router.post("/{memory_id}/reject")
def reject_memory_route(
    memory_id: str,
    body: RejectMemoryRequest,
    _: bool = Depends(require_memory_feature_enabled),
    coach: Dict[str, Any] = Depends(require_coach),
    idempotency_key: str = Depends(_require_idempotency_key),
    repository: ProgramAgentV2MemoryRepository = Depends(get_memory_repository),
) -> dict[str, Any]:
    coach_id = str(coach["id"])
    try:
        command = RejectMemoryCommand(
            memory_id=memory_id,
            expected_memory_version=body.expected_memory_version,
            reason=body.reason,
            idempotency_key=idempotency_key,
            actor_id=coach_id,
        )
    except ValidationError as exc:
        raise HTTPException(status_code=422, detail=list(format_contract_validation_issues(exc))) from exc
    try:
        item = reject_memory(
            command,
            repository=repository,
            memory_enabled=True,
            coach_id=coach_id,
        )
    except ProgramAgentV2MemoryError as exc:
        raise _map_memory_error(exc) from exc
    return jsonable_encoder(item.model_dump(mode="json"))


@router.post("/{memory_id}/supersede")
def supersede_memory_route(
    memory_id: str,
    body: SupersedeMemoryRequest,
    _: bool = Depends(require_memory_feature_enabled),
    coach: Dict[str, Any] = Depends(require_coach),
    idempotency_key: str = Depends(_require_idempotency_key),
    repository: ProgramAgentV2MemoryRepository = Depends(get_memory_repository),
) -> dict[str, Any]:
    coach_id = str(coach["id"])
    try:
        command = SupersedeMemoryCommand(
            current_memory_id=memory_id,
            replacement_memory_id=body.replacement_memory_id,
            expected_current_version=body.expected_current_version,
            idempotency_key=idempotency_key,
            actor_id=coach_id,
        )
    except ValidationError as exc:
        raise HTTPException(status_code=422, detail=list(format_contract_validation_issues(exc))) from exc
    try:
        item = supersede_memory(
            command,
            repository=repository,
            memory_enabled=True,
            coach_id=coach_id,
        )
    except ProgramAgentV2MemoryError as exc:
        raise _map_memory_error(exc) from exc
    return jsonable_encoder(item.model_dump(mode="json"))
