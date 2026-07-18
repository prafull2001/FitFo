"""Coach-authenticated Program Agent V2 lifecycle routes."""

from __future__ import annotations

import logging
from typing import Any, Dict

from fastapi import APIRouter, Depends, Header, HTTPException, status
from fastapi.encoders import jsonable_encoder
from pydantic import ValidationError

from app.routers.deps import require_profile_id
from app.services.coaching_auth import require_coach
from app.services.coaching_chat import _coach_owns_client
from app.services.program_agent_v2_execution_source import StoredCoachingWeeklyExecutionSource
from app.services.program_agent_v2_lifecycle import (
    activate_program_week,
    approve_program_week,
    complete_program_week,
    create_program_from_reviewed_week,
    reject_program_week,
)
from app.services.program_agent_v2_lifecycle_contracts import (
    ActivateWeekCommand,
    ApproveWeekCommand,
    CompleteWeekCommand,
    CreateInitialProgramCommand,
    GenerateNextWeekCommand,
    ProgramAgentV2LifecycleArtifactMismatchError,
    ProgramAgentV2LifecycleAuthorizationError,
    ProgramAgentV2LifecycleConcurrencyError,
    ProgramAgentV2LifecycleError,
    ProgramAgentV2LifecycleFeatureDisabledError,
    ProgramAgentV2LifecycleGenerationInProgressError,
    ProgramAgentV2LifecycleIdempotencyConflictError,
    ProgramAgentV2LifecycleNotFoundError,
    ProgramAgentV2LifecycleStateTransitionError,
    ProgramAgentV2LifecycleValidationError,
    RejectWeekCommand,
    client_week_proposal_from_artifact,
    coach_week_artifact_response_from_record,
    format_contract_validation_issues,
    program_lifecycle_record_to_dict,
    week_revision_summary_to_dict,
)
from app.services.program_agent_v2_lifecycle_postgres import PostgresProgramAgentV2LifecycleRepository
from app.services.program_agent_v2_lifecycle_repository import ProgramAgentV2LifecycleRepository
from app.services.program_agent_v2_model_adapter import get_preview_model_client
from app.services.program_agent_v2_next_week_orchestrator import (
    ProgramAgentV2WeeklyExecutionSource,
    generate_and_stage_next_week,
)
from app.services.program_agent_v2_planner import (
    ProgramAgentV2ModelUnavailableError,
    ProgramAgentV2PlannerTransportError,
)
from app.services.program_agent_v2_settings import (
    lifecycle_enabled_from_settings,
    next_week_generation_enabled_from_settings,
    resolve_lifecycle_db_url,
)

_LOG = logging.getLogger(__name__)

router = APIRouter(prefix="/coaching/coach/program-agent-v2", tags=["coaching-program-agent-v2"])

_repo_singleton: PostgresProgramAgentV2LifecycleRepository | None = None


def _default_membership_checker(coach_id: str, client_id: str) -> bool:
    return _coach_owns_client(coach_id, client_id)


def get_lifecycle_repository() -> ProgramAgentV2LifecycleRepository:
    global _repo_singleton
    if _repo_singleton is None:
        db_url = resolve_lifecycle_db_url()
        if not db_url:
            raise ProgramAgentV2LifecycleFeatureDisabledError(
                "Program Agent V2 lifecycle requires SUPABASE_DB_URL, DATABASE_URL, or POSTGRES_URL"
            )
        _repo_singleton = PostgresProgramAgentV2LifecycleRepository(
            db_url,
            membership_checker=_default_membership_checker,
        )
    return _repo_singleton


def lifecycle_feature_enabled() -> bool:
    return lifecycle_enabled_from_settings()


def generation_feature_enabled() -> bool:
    return next_week_generation_enabled_from_settings()


def require_lifecycle_feature_enabled() -> bool:
    if not lifecycle_feature_enabled():
        raise HTTPException(status_code=404, detail="Program Agent V2 lifecycle is disabled.")
    if not resolve_lifecycle_db_url():
        raise HTTPException(
            status_code=503,
            detail="Program Agent V2 lifecycle database is not configured.",
        )
    return True


def require_generation_feature_enabled() -> bool:
    if not generation_feature_enabled():
        raise HTTPException(
            status_code=404,
            detail="Program Agent V2 next-week generation is disabled.",
        )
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


def _map_lifecycle_error(exc: ProgramAgentV2LifecycleError) -> HTTPException:
    if isinstance(exc, ProgramAgentV2LifecycleFeatureDisabledError):
        return HTTPException(status_code=404, detail=exc.message)
    if isinstance(exc, ProgramAgentV2LifecycleNotFoundError):
        return HTTPException(status_code=404, detail=exc.message)
    if isinstance(exc, ProgramAgentV2LifecycleAuthorizationError):
        return HTTPException(status_code=403, detail=exc.message)
    if isinstance(exc, ProgramAgentV2LifecycleArtifactMismatchError):
        return HTTPException(status_code=409, detail=exc.message)
    if isinstance(
        exc,
        (
            ProgramAgentV2LifecycleConcurrencyError,
            ProgramAgentV2LifecycleIdempotencyConflictError,
            ProgramAgentV2LifecycleGenerationInProgressError,
            ProgramAgentV2LifecycleStateTransitionError,
        ),
    ):
        return HTTPException(status_code=409, detail=exc.message)
    if isinstance(exc, ProgramAgentV2LifecycleValidationError):
        return HTTPException(status_code=422, detail=exc.message)
    return HTTPException(status_code=400, detail=exc.message)


def _coach_actor(coach: Dict[str, Any]) -> str:
    return str(coach.get("id") or "")


def _assert_coach_owns_program(
    repository: ProgramAgentV2LifecycleRepository,
    program_id: str,
    coach_id: str,
) -> None:
    lifecycle = repository.load_lifecycle(program_id, coach_id=coach_id)
    if lifecycle.coach_id != coach_id and not _default_membership_checker(
        coach_id, lifecycle.client_id
    ):
        raise ProgramAgentV2LifecycleAuthorizationError("coach does not own program")


@router.post("/programs", status_code=status.HTTP_201_CREATED)
def create_program_route(
    body: dict[str, Any],
    coach: Dict[str, Any] = Depends(require_coach),
    _: bool = Depends(require_lifecycle_feature_enabled),
    idempotency_key: str = Depends(_require_idempotency_key),
    repository: ProgramAgentV2LifecycleRepository = Depends(get_lifecycle_repository),
) -> dict[str, Any]:
    forbidden = {"activate", "publish", "save", "calendar_sync", "approve"}
    present = sorted(k for k in forbidden if k in body)
    if present:
        raise HTTPException(status_code=422, detail=f"Unsupported fields: {', '.join(present)}")
    try:
        command = CreateInitialProgramCommand.model_validate(
            {
                **body,
                "coach_id": _coach_actor(coach),
                "actor_id": _coach_actor(coach),
                "idempotency_key": idempotency_key,
            }
        )
    except ValidationError as exc:
        raise HTTPException(status_code=422, detail=jsonable_encoder(exc.errors())) from exc
    try:
        record = create_program_from_reviewed_week(
            command,
            repository=repository,
            lifecycle_enabled=True,
        )
    except ProgramAgentV2LifecycleError as exc:
        raise _map_lifecycle_error(exc) from exc
    return program_lifecycle_record_to_dict(record)


@router.get("/programs/{program_id}")
def get_program_route(
    program_id: str,
    coach: Dict[str, Any] = Depends(require_coach),
    _: bool = Depends(require_lifecycle_feature_enabled),
    repository: ProgramAgentV2LifecycleRepository = Depends(get_lifecycle_repository),
) -> dict[str, Any]:
    try:
        record = repository.load_lifecycle(program_id, coach_id=_coach_actor(coach))
    except ProgramAgentV2LifecycleError as exc:
        raise _map_lifecycle_error(exc) from exc
    return program_lifecycle_record_to_dict(record)


@router.get("/programs/{program_id}/weeks")
def list_weeks_route(
    program_id: str,
    coach: Dict[str, Any] = Depends(require_coach),
    _: bool = Depends(require_lifecycle_feature_enabled),
    repository: ProgramAgentV2LifecycleRepository = Depends(get_lifecycle_repository),
) -> dict[str, Any]:
    try:
        record = repository.load_lifecycle(program_id, coach_id=_coach_actor(coach))
    except ProgramAgentV2LifecycleError as exc:
        raise _map_lifecycle_error(exc) from exc
    return {
        "program_id": record.program_id,
        "weeks": [week_revision_summary_to_dict(week) for week in record.weeks],
    }


@router.get("/programs/{program_id}/weeks/{week_number}")
def get_week_route(
    program_id: str,
    week_number: int,
    coach: Dict[str, Any] = Depends(require_coach),
    _: bool = Depends(require_lifecycle_feature_enabled),
    repository: ProgramAgentV2LifecycleRepository = Depends(get_lifecycle_repository),
) -> dict[str, Any]:
    try:
        _assert_coach_owns_program(repository, program_id, _coach_actor(coach))
        row = repository.load_current_week_revision(program_id, week_number)
        artifact = repository.load_artifact(row.id, coach_id=_coach_actor(coach))
    except ProgramAgentV2LifecycleError as exc:
        raise _map_lifecycle_error(exc) from exc
    return coach_week_artifact_response_from_record(artifact).model_dump(mode="json")


client_router = APIRouter(prefix="/coaching/client/program-agent-v2", tags=["coaching-client-program-agent-v2"])


@client_router.get("/programs/{program_id}/weeks/{week_number}")
def client_get_week_route(
    program_id: str,
    week_number: int,
    profile_id: str = Depends(require_profile_id),
    _: bool = Depends(require_lifecycle_feature_enabled),
    repository: ProgramAgentV2LifecycleRepository = Depends(get_lifecycle_repository),
) -> dict[str, Any]:
    try:
        repository.load_lifecycle(program_id, client_id=profile_id)
        row = repository.load_current_week_revision(program_id, week_number)
        artifact = repository.load_artifact(row.id, client_id=profile_id)
    except ProgramAgentV2LifecycleError as exc:
        raise _map_lifecycle_error(exc) from exc
    return client_week_proposal_from_artifact(artifact).model_dump(mode="json")


@router.post("/programs/{program_id}/weeks/{week_number}/approve")
def approve_week_route(
    program_id: str,
    week_number: int,
    body: dict[str, Any],
    coach: Dict[str, Any] = Depends(require_coach),
    _: bool = Depends(require_lifecycle_feature_enabled),
    idempotency_key: str = Depends(_require_idempotency_key),
    repository: ProgramAgentV2LifecycleRepository = Depends(get_lifecycle_repository),
) -> dict[str, Any]:
    try:
        _assert_coach_owns_program(repository, program_id, _coach_actor(coach))
        row = repository.load_current_week_revision(program_id, week_number)
        command = ApproveWeekCommand.model_validate(
            {
                **body,
                "program_id": program_id,
                "week_revision_id": row.id,
                "actor_id": _coach_actor(coach),
                "idempotency_key": idempotency_key,
            }
        )
        result = approve_program_week(
            command,
            repository=repository,
            lifecycle_enabled=True,
        )
    except ValidationError as exc:
        raise HTTPException(
            status_code=422,
            detail=format_contract_validation_issues(exc),
        ) from exc
    except ProgramAgentV2LifecycleError as exc:
        raise _map_lifecycle_error(exc) from exc
    return week_revision_summary_to_dict(result)


@router.post("/programs/{program_id}/weeks/{week_number}/reject")
def reject_week_route(
    program_id: str,
    week_number: int,
    body: dict[str, Any],
    coach: Dict[str, Any] = Depends(require_coach),
    _: bool = Depends(require_lifecycle_feature_enabled),
    idempotency_key: str = Depends(_require_idempotency_key),
    repository: ProgramAgentV2LifecycleRepository = Depends(get_lifecycle_repository),
) -> dict[str, Any]:
    try:
        _assert_coach_owns_program(repository, program_id, _coach_actor(coach))
        row = repository.load_current_week_revision(program_id, week_number)
        command = RejectWeekCommand.model_validate(
            {
                **body,
                "program_id": program_id,
                "week_revision_id": row.id,
                "actor_id": _coach_actor(coach),
                "idempotency_key": idempotency_key,
            }
        )
        result = reject_program_week(
            command,
            repository=repository,
            lifecycle_enabled=True,
        )
    except ValidationError as exc:
        raise HTTPException(status_code=422, detail=format_contract_validation_issues(exc)) from exc
    except ProgramAgentV2LifecycleError as exc:
        raise _map_lifecycle_error(exc) from exc
    return week_revision_summary_to_dict(result)


@router.post("/programs/{program_id}/weeks/{week_number}/activate")
def activate_week_route(
    program_id: str,
    week_number: int,
    body: dict[str, Any],
    coach: Dict[str, Any] = Depends(require_coach),
    _: bool = Depends(require_lifecycle_feature_enabled),
    idempotency_key: str = Depends(_require_idempotency_key),
    repository: ProgramAgentV2LifecycleRepository = Depends(get_lifecycle_repository),
) -> dict[str, Any]:
    try:
        _assert_coach_owns_program(repository, program_id, _coach_actor(coach))
        row = repository.load_current_week_revision(program_id, week_number)
        command = ActivateWeekCommand.model_validate(
            {
                **body,
                "program_id": program_id,
                "week_revision_id": row.id,
                "actor_id": _coach_actor(coach),
                "idempotency_key": idempotency_key,
            }
        )
        result = activate_program_week(
            command,
            repository=repository,
            lifecycle_enabled=True,
        )
    except ValidationError as exc:
        raise HTTPException(status_code=422, detail=format_contract_validation_issues(exc)) from exc
    except ProgramAgentV2LifecycleError as exc:
        raise _map_lifecycle_error(exc) from exc
    return week_revision_summary_to_dict(result)


@router.post("/programs/{program_id}/weeks/{week_number}/complete")
def complete_week_route(
    program_id: str,
    week_number: int,
    body: dict[str, Any],
    coach: Dict[str, Any] = Depends(require_coach),
    _: bool = Depends(require_lifecycle_feature_enabled),
    idempotency_key: str = Depends(_require_idempotency_key),
    repository: ProgramAgentV2LifecycleRepository = Depends(get_lifecycle_repository),
) -> dict[str, Any]:
    try:
        _assert_coach_owns_program(repository, program_id, _coach_actor(coach))
        row = repository.load_current_week_revision(program_id, week_number)
        command = CompleteWeekCommand.model_validate(
            {
                **body,
                "program_id": program_id,
                "week_revision_id": row.id,
                "actor_id": _coach_actor(coach),
                "idempotency_key": idempotency_key,
            }
        )
        result = complete_program_week(
            command,
            repository=repository,
            lifecycle_enabled=True,
        )
    except ValidationError as exc:
        raise HTTPException(status_code=422, detail=format_contract_validation_issues(exc)) from exc
    except ProgramAgentV2LifecycleError as exc:
        raise _map_lifecycle_error(exc) from exc
    return week_revision_summary_to_dict(result)


def get_execution_source(
    repository: ProgramAgentV2LifecycleRepository = Depends(get_lifecycle_repository),
) -> ProgramAgentV2WeeklyExecutionSource:
    return StoredCoachingWeeklyExecutionSource(
        client_id_resolver=lambda program_id: repository.load_program_row(program_id).client_id,
    )


@router.post("/programs/{program_id}/weeks/{week_number}/generate-next")
def generate_next_week_route(
    program_id: str,
    week_number: int,
    body: dict[str, Any],
    coach: Dict[str, Any] = Depends(require_coach),
    _lifecycle: bool = Depends(require_lifecycle_feature_enabled),
    _generation: bool = Depends(require_generation_feature_enabled),
    idempotency_key: str = Depends(_require_idempotency_key),
    repository: ProgramAgentV2LifecycleRepository = Depends(get_lifecycle_repository),
    execution_source: ProgramAgentV2WeeklyExecutionSource = Depends(get_execution_source),
) -> dict[str, Any]:
    if set(body) - {"expected_program_lock_version"}:
        extra = sorted(set(body) - {"expected_program_lock_version"})
        raise HTTPException(status_code=422, detail=f"Unsupported fields: {', '.join(extra)}")
    try:
        command = GenerateNextWeekCommand.model_validate(body)
    except ValidationError as exc:
        raise HTTPException(
            status_code=422,
            detail=format_contract_validation_issues(exc),
        ) from exc
    try:
        _assert_coach_owns_program(repository, program_id, _coach_actor(coach))
        source = repository.load_current_week_revision(program_id, week_number)
        model_client = get_preview_model_client()
        memory_context = None
        from app.services.program_agent_v2_settings import memory_enabled_from_settings

        if memory_enabled_from_settings():
            from datetime import datetime, timezone

            from app.routers.coaching_program_agent_v2_memory import get_memory_repository
            from app.services.program_agent_v2_memory_context import load_approved_memory_context

            program_row = repository.load_program_row(program_id)
            memory_context = load_approved_memory_context(
                client_id=program_row.client_id,
                coaching_relationship_id=program_row.coaching_relationship_id,
                as_of=datetime.now(timezone.utc),
                repository=get_memory_repository(),
                coach_id=_coach_actor(coach),
            )
        result = generate_and_stage_next_week(
            program_id=program_id,
            source_week_revision_id=source.id,
            expected_program_lock_version=command.expected_program_lock_version,
            idempotency_key=idempotency_key,
            actor_id=_coach_actor(coach),
            repository=repository,
            execution_source=execution_source,
            model_client=model_client,
            lifecycle_enabled=True,
            generation_enabled=True,
            memory_context=memory_context,
        )
    except ProgramAgentV2ModelUnavailableError:
        raise HTTPException(status_code=503, detail="model unavailable") from None
    except ProgramAgentV2PlannerTransportError:
        raise HTTPException(status_code=502, detail="planner transport failure") from None
    except ProgramAgentV2LifecycleError as exc:
        raise _map_lifecycle_error(exc) from exc
    except Exception:  # noqa: BLE001
        _LOG.exception("program_agent_v2 generate-next unexpected failure")
        raise HTTPException(
            status_code=500,
            detail="Program Agent V2 generate-next failed unexpectedly.",
        ) from None

    if hasattr(result, "block_reasons"):
        return {"status": "blocked", "block_reasons": list(result.block_reasons)}
    return week_revision_summary_to_dict(result)


def require_regenerate_feature_enabled() -> bool:
    from app.services.program_agent_v2_settings import regenerate_v2_pipeline_enabled

    if not regenerate_v2_pipeline_enabled():
        raise HTTPException(
            status_code=404,
            detail="Program Agent V2 regenerate is disabled.",
        )
    if not resolve_lifecycle_db_url():
        raise HTTPException(
            status_code=404,
            detail="Program Agent V2 lifecycle database is not configured.",
        )
    return True


@router.post("/clients/{client_id}/regenerate")
def regenerate_client_program_route(
    client_id: str,
    body: dict[str, Any] | None = None,
    coach: Dict[str, Any] = Depends(require_coach),
    _: bool = Depends(require_regenerate_feature_enabled),
    idempotency_key: str = Depends(_require_idempotency_key),
    repository: ProgramAgentV2LifecycleRepository = Depends(get_lifecycle_repository),
) -> dict[str, Any]:
    from app.services.program_agent_v2_regeneration import (
        ProgramAgentV2RegenerationAuthorizationError,
        ProgramAgentV2RegenerationError,
        ProgramAgentV2RegenerationFeatureDisabledError,
        ProgramAgentV2RegenerationValidationError,
        RegenerateClientProgramV2Command,
        regenerate_client_program_v2,
        relationship_id_for_client,
    )

    payload = body or {}
    if set(payload) - {"plan_review_job_id", "migration_origin"}:
        extra = sorted(set(payload) - {"plan_review_job_id", "migration_origin"})
        raise HTTPException(status_code=422, detail=f"Unsupported fields: {', '.join(extra)}")
    try:
        command = RegenerateClientProgramV2Command(
            client_id=client_id,
            coaching_relationship_id=relationship_id_for_client(client_id),
            idempotency_key=idempotency_key,
            actor_id=_coach_actor(coach),
            plan_review_job_id=payload.get("plan_review_job_id"),
            migration_origin=str(payload.get("migration_origin") or "regenerate"),
        )
        memory_repo = None
        from app.services.program_agent_v2_settings import memory_enabled_from_settings

        if memory_enabled_from_settings():
            from app.routers.coaching_program_agent_v2_memory import get_memory_repository

            memory_repo = get_memory_repository()
        result = regenerate_client_program_v2(
            command,
            coach_id=_coach_actor(coach),
            lifecycle_repository=repository,
            model_client=get_preview_model_client(),
            membership_checker=_default_membership_checker,
            memory_repository=memory_repo,
        )
    except ProgramAgentV2RegenerationFeatureDisabledError as exc:
        raise HTTPException(status_code=404, detail=exc.message) from exc
    except ProgramAgentV2RegenerationAuthorizationError as exc:
        raise HTTPException(status_code=403, detail=exc.message) from exc
    except ProgramAgentV2RegenerationValidationError as exc:
        raise HTTPException(status_code=422, detail=exc.message) from exc
    except ProgramAgentV2ModelUnavailableError:
        raise HTTPException(status_code=503, detail="model unavailable") from None
    except ProgramAgentV2PlannerTransportError:
        raise HTTPException(status_code=502, detail="planner transport failure") from None
    except ProgramAgentV2RegenerationError as exc:
        raise HTTPException(status_code=400, detail=exc.message) from exc
    except Exception:  # noqa: BLE001
        _LOG.exception("program_agent_v2 regenerate unexpected failure")
        raise HTTPException(
            status_code=500,
            detail="Program Agent V2 regenerate failed unexpectedly.",
        ) from None

    return {
        **result.program_view,
        "lifecycle_program_id": result.lifecycle_program_id,
        "week_revision_id": result.week_revision_id,
        "lock_version": result.lock_version,
        "legacy_program_id": result.legacy_program_id,
        "legacy_still_active": result.legacy_still_active,
        "client_still_on_legacy": result.client_still_on_legacy,
        "publish_required": True,
    }


@router.post("/clients/{client_id}/publish")
def publish_regenerated_program_route(
    client_id: str,
    body: dict[str, Any],
    coach: Dict[str, Any] = Depends(require_coach),
    _: bool = Depends(require_regenerate_feature_enabled),
    idempotency_key: str = Depends(_require_idempotency_key),
    repository: ProgramAgentV2LifecycleRepository = Depends(get_lifecycle_repository),
) -> dict[str, Any]:
    from app.services.program_agent_v2_regeneration import (
        ProgramAgentV2RegenerationAuthorizationError,
        ProgramAgentV2RegenerationError,
        ProgramAgentV2RegenerationFeatureDisabledError,
        ProgramAgentV2RegenerationValidationError,
        PublishRegeneratedProgramV2Command,
        publish_regenerated_program_v2,
    )

    try:
        command = PublishRegeneratedProgramV2Command.model_validate(
            {
                **body,
                "client_id": client_id,
                "idempotency_key": idempotency_key,
                "actor_id": _coach_actor(coach),
            }
        )
        result = publish_regenerated_program_v2(
            command,
            coach_id=_coach_actor(coach),
            lifecycle_repository=repository,
            membership_checker=_default_membership_checker,
        )
    except ValidationError as exc:
        raise HTTPException(
            status_code=422,
            detail=format_contract_validation_issues(exc),
        ) from exc
    except ProgramAgentV2RegenerationFeatureDisabledError as exc:
        raise HTTPException(status_code=404, detail=exc.message) from exc
    except ProgramAgentV2RegenerationAuthorizationError as exc:
        raise HTTPException(status_code=403, detail=exc.message) from exc
    except ProgramAgentV2RegenerationValidationError as exc:
        raise HTTPException(status_code=422, detail=exc.message) from exc
    except ProgramAgentV2LifecycleError as exc:
        raise _map_lifecycle_error(exc) from exc
    except ProgramAgentV2RegenerationError as exc:
        raise HTTPException(status_code=400, detail=exc.message) from exc
    except Exception:  # noqa: BLE001
        _LOG.exception("program_agent_v2 publish unexpected failure")
        raise HTTPException(
            status_code=500,
            detail="Program Agent V2 publish failed unexpectedly.",
        ) from None

    return {
        **result.program_view,
        "lifecycle_program_id": result.lifecycle_program_id,
        "week_revision_id": result.week_revision_id,
        "lock_version": result.lock_version,
        "legacy_program_id": result.legacy_program_id,
        "legacy_archived": result.legacy_archived,
        "status": "active",
    }


@router.get("/clients/{client_id}/current-program")
def get_current_program_route(
    client_id: str,
    coach: Dict[str, Any] = Depends(require_coach),
    _: bool = Depends(require_lifecycle_feature_enabled),
    repository: ProgramAgentV2LifecycleRepository = Depends(get_lifecycle_repository),
) -> dict[str, Any]:
    from app.services.program_agent_v2_regeneration import get_current_coaching_program

    if not _default_membership_checker(_coach_actor(coach), client_id):
        raise HTTPException(status_code=403, detail="coach cannot access client")
    program = get_current_coaching_program(
        client_id=client_id,
        lifecycle_repository=repository,
        coach_id=_coach_actor(coach),
        for_client=False,
    )
    if program is None:
        raise HTTPException(status_code=404, detail="program_not_found")
    return {"program": program}


__all__ = [
    "client_router",
    "generation_feature_enabled",
    "get_lifecycle_repository",
    "lifecycle_feature_enabled",
    "require_generation_feature_enabled",
    "require_lifecycle_feature_enabled",
    "require_regenerate_feature_enabled",
    "router",
]
