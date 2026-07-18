"""Program Agent V2 Step 13 — memory service orchestration."""

from __future__ import annotations

import hashlib
import json
from datetime import datetime, timezone
from typing import Any

from app.services.program_agent_v2_adaptation_contracts import AdaptedWeekTwo
from app.services.program_agent_v2_lifecycle_contracts import (
    ProgramWeekArtifactRecord,
    ProgramWeekLifecycleStatus,
    ProgramWeekOrigin,
    fingerprint_adapted_week,
    fingerprint_reviewed_initial_week,
)
from app.services.program_agent_v2_lifecycle_repository import ProgramAgentV2LifecycleRepository
from app.services.program_agent_v2_memory_contracts import (
    ApproveMemoryCommand,
    ExpireMemoryCommand,
    GenerateMemoryProposalsCommand,
    MemoryEventType,
    MemoryEvidenceObservation,
    MemoryEvidenceType,
    MemoryOperation,
    MemoryProposalBundle,
    MemoryProposalStatus,
    ProgramAgentV2MemoryConflictError,
    ProgramAgentV2MemoryEvidenceMismatchError,
    ProgramAgentV2MemoryFeatureDisabledError,
    ProgramAgentV2MemoryNotFoundError,
    ProgramAgentV2MemoryValidationError,
    RecordMemoryCoachInstructionCommand,
    RejectMemoryCommand,
    SupersedeMemoryCommand,
    memory_requires_acknowledgement,
)
from app.services.program_agent_v2_memory_repository import ProgramAgentV2MemoryRepository
from app.services.program_agent_v2_memory_rules import extract_memory_evidence, propose_memory_updates
from app.services.program_agent_v2_next_week_orchestrator import ProgramAgentV2WeeklyExecutionSource
from app.services.program_agent_v2_quality_contracts import ReviewedInitialWeek
from app.services.program_agent_v2_weekly_results import compile_program_week_results


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _request_fingerprint(payload: Any) -> str:
    encoded = json.dumps(payload, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(encoded.encode("utf-8")).hexdigest()


def _ensure_enabled(*, memory_enabled: bool) -> None:
    if not memory_enabled:
        raise ProgramAgentV2MemoryFeatureDisabledError("memory feature disabled")


def _artifact_fingerprint(artifact: ProgramWeekArtifactRecord) -> str:
    if artifact.origin == ProgramWeekOrigin.INITIAL_GENERATION:
        reviewed = ReviewedInitialWeek.model_validate(artifact.artifact_json)
        return fingerprint_reviewed_initial_week(reviewed)
    adapted = AdaptedWeekTwo.model_validate(artifact.artifact_json)
    return fingerprint_adapted_week(adapted)


def _parse_source_artifact(artifact: ProgramWeekArtifactRecord) -> ReviewedInitialWeek | AdaptedWeekTwo:
    if artifact.origin == ProgramWeekOrigin.INITIAL_GENERATION:
        return ReviewedInitialWeek.model_validate(artifact.artifact_json)
    return AdaptedWeekTwo.model_validate(artifact.artifact_json)


def generate_memory_proposals(
    command: GenerateMemoryProposalsCommand,
    *,
    repository: ProgramAgentV2MemoryRepository,
    lifecycle_repository: ProgramAgentV2LifecycleRepository,
    execution_source: ProgramAgentV2WeeklyExecutionSource,
    memory_enabled: bool,
    coach_id: str,
) -> MemoryProposalBundle:
    _ensure_enabled(memory_enabled=memory_enabled)
    repository.authorize_coach(coach_id=coach_id, client_id=command.client_id)

    request_fp = _request_fingerprint(
        {
            "client_id": command.client_id,
            "relationship_id": command.coaching_relationship_id,
            "through_week_revision_id": command.through_week_revision_id,
            "expected_latest_completed_week_number": command.expected_latest_completed_week_number,
        }
    )
    existing_ref = repository.resolve_idempotency(
        actor_id=command.actor_id,
        client_id=command.client_id,
        operation=MemoryOperation.GENERATE_PROPOSALS,
        idempotency_key=command.idempotency_key,
        request_fingerprint=request_fp,
    )
    if existing_ref:
        cached = repository.load_bundle_by_fingerprint(existing_ref, client_id=command.client_id)
        if cached:
            return cached

    through_row = lifecycle_repository.load_week_revision_by_id(command.through_week_revision_id)
    lifecycle = lifecycle_repository.load_lifecycle(
        through_row.program_id,
        coach_id=coach_id,
    )
    if lifecycle.client_id != command.client_id:
        raise ProgramAgentV2MemoryValidationError("client mismatch")
    if lifecycle.coaching_relationship_id != command.coaching_relationship_id:
        raise ProgramAgentV2MemoryValidationError("coaching relationship mismatch")
    if through_row.week_number != command.expected_latest_completed_week_number:
        raise ProgramAgentV2MemoryValidationError("through week number mismatch")
    if through_row.lifecycle_status != ProgramWeekLifecycleStatus.COMPLETED:
        raise ProgramAgentV2MemoryValidationError("through week must be completed")

    completed_artifacts: list[ProgramWeekArtifactRecord] = []
    compiled_results = []
    source_revision_ids: list[str] = []

    for week in lifecycle.weeks:
        if week.lifecycle_status != ProgramWeekLifecycleStatus.COMPLETED:
            continue
        if week.week_number > command.expected_latest_completed_week_number:
            continue
        artifact = lifecycle_repository.load_artifact(week.week_revision_id, coach_id=coach_id)
        if artifact.completed_at is None:
            artifact = artifact.model_copy(update={"completed_at": week.completed_at})
        if artifact.completed_at is None:
            raise ProgramAgentV2MemoryValidationError(
                f"week {week.week_number} missing canonical completed_at"
            )
        if _artifact_fingerprint(artifact) != week.artifact_fingerprint:
            raise ProgramAgentV2MemoryEvidenceMismatchError("artifact fingerprint mismatch")
        completed_artifacts.append(artifact)
        source_revision_ids.append(week.week_revision_id)
        execution = execution_source.build_weekly_execution_input(
            program_id=lifecycle.program_id,
            source_week_revision=artifact,
        )
        source = _parse_source_artifact(artifact)
        compiled = compile_program_week_results(source_artifact=source, execution=execution)
        compiled_results.append(compiled)

    evidence = extract_memory_evidence(
        lifecycle=lifecycle,
        completed_weeks=tuple(completed_artifacts),
        compiled_results=tuple(compiled_results),
    )
    existing = repository.list_current_memories(client_id=command.client_id, coach_id=coach_id)
    proposed_existing = repository.list_proposals(client_id=command.client_id, coach_id=coach_id)
    all_existing = (*existing, *proposed_existing)

    bundle = propose_memory_updates(
        client_id=command.client_id,
        coach_id=lifecycle.coach_id,
        coaching_relationship_id=command.coaching_relationship_id,
        through_week_number=command.expected_latest_completed_week_number,
        source_week_revision_ids=tuple(source_revision_ids),
        existing_memories=all_existing,
        evidence=evidence,
    )

    with repository.transaction():
        retry = repository.resolve_idempotency(
            actor_id=command.actor_id,
            client_id=command.client_id,
            operation=MemoryOperation.GENERATE_PROPOSALS,
            idempotency_key=command.idempotency_key,
            request_fingerprint=request_fp,
        )
        if retry:
            cached = repository.load_bundle_by_fingerprint(retry, client_id=command.client_id)
            if cached:
                return cached
        if bundle.proposals:
            repository.insert_proposal_bundle(
                bundle=bundle,
                actor_id=command.actor_id,
                coach_id=coach_id,
                coaching_relationship_id=command.coaching_relationship_id,
            )
        if bundle.conflicts:
            for conflict in bundle.conflicts:
                repository.insert_event(
                    memory_item_id=conflict.proposal_ids[0] if conflict.proposal_ids else command.client_id,
                    client_id=command.client_id,
                    program_id=lifecycle.program_id,
                    week_revision_id=None,
                    event_type=MemoryEventType.MEMORY_CONFLICT_DETECTED,
                    actor_id=command.actor_id,
                    actor_type="coach",
                    safe_details_json={
                        "kind": conflict.kind.value,
                        "subject_key": conflict.subject_key,
                        "proposal_ids": list(conflict.proposal_ids),
                    },
                )
        repository.store_idempotency(
            actor_id=command.actor_id,
            client_id=command.client_id,
            operation=MemoryOperation.GENERATE_PROPOSALS,
            idempotency_key=command.idempotency_key,
            request_fingerprint=request_fp,
            result_ref=bundle.bundle_fingerprint,
            bundle_json=bundle.model_dump(mode="json"),
        )
    return bundle


def approve_memory(
    command: ApproveMemoryCommand,
    *,
    repository: ProgramAgentV2MemoryRepository,
    memory_enabled: bool,
    coach_id: str,
):
    _ensure_enabled(memory_enabled=memory_enabled)
    request_fp = _request_fingerprint(
        {
            "memory_id": command.memory_id,
            "version": command.expected_memory_version,
            "note": command.acknowledgement_note,
            "expires_at": command.expires_at.isoformat() if command.expires_at else None,
        }
    )
    with repository.transaction():
        row = repository.load_memory_row(command.memory_id)
        repository.authorize_coach(coach_id=coach_id, client_id=row.client_id)
        existing = repository.resolve_idempotency(
            actor_id=command.actor_id,
            client_id=row.client_id,
            operation=MemoryOperation.APPROVE_MEMORY,
            idempotency_key=command.idempotency_key,
            request_fingerprint=request_fp,
        )
        if existing:
            return repository.load_memory_item(existing, coach_id=coach_id)

        if row.status != MemoryProposalStatus.PROPOSED.value:
            raise ProgramAgentV2MemoryValidationError("only proposed memory may be approved")
        from app.services.program_agent_v2_memory_contracts import MemoryType

        if memory_requires_acknowledgement(MemoryType(row.memory_type)) and not command.acknowledgement_note:
            raise ProgramAgentV2MemoryValidationError("safety memory requires acknowledgement note")

        proposal = repository.load_proposal_for_memory(command.memory_id)
        if proposal and (proposal.needs_review or proposal.conflict_kinds):
            raise ProgramAgentV2MemoryConflictError(
                "memory proposal has unresolved conflicts; resolve or supersede before approval"
            )

        updated = repository.approve_proposed_memory(
            memory_id=command.memory_id,
            expected_version=command.expected_memory_version,
            approved_by=command.actor_id,
            approved_at=_utcnow(),
            expires_at=command.expires_at,
        )
        repository.insert_event(
            memory_item_id=command.memory_id,
            client_id=row.client_id,
            program_id=None,
            week_revision_id=None,
            event_type=MemoryEventType.MEMORY_APPROVED,
            actor_id=command.actor_id,
            actor_type="coach",
        )
        repository.store_idempotency(
            actor_id=command.actor_id,
            client_id=row.client_id,
            operation=MemoryOperation.APPROVE_MEMORY,
            idempotency_key=command.idempotency_key,
            request_fingerprint=request_fp,
            result_ref=command.memory_id,
        )
    from app.services.program_agent_v2_memory_repository import row_to_memory_item

    return row_to_memory_item(updated)


def reject_memory(
    command: RejectMemoryCommand,
    *,
    repository: ProgramAgentV2MemoryRepository,
    memory_enabled: bool,
    coach_id: str,
):
    _ensure_enabled(memory_enabled=memory_enabled)
    request_fp = _request_fingerprint({"memory_id": command.memory_id, "reason": command.reason})
    row = repository.load_memory_row(command.memory_id)
    repository.authorize_coach(coach_id=coach_id, client_id=row.client_id)
    with repository.transaction():
        existing = repository.resolve_idempotency(
            actor_id=command.actor_id,
            client_id=row.client_id,
            operation=MemoryOperation.REJECT_MEMORY,
            idempotency_key=command.idempotency_key,
            request_fingerprint=request_fp,
        )
        if existing:
            return repository.load_memory_item(existing, coach_id=coach_id)
        updated = repository.reject_proposed_memory(
            memory_id=command.memory_id,
            expected_version=command.expected_memory_version,
            rejected_by=command.actor_id,
            rejected_at=_utcnow(),
            rejection_reason=command.reason,
        )
        repository.insert_event(
            memory_item_id=command.memory_id,
            client_id=row.client_id,
            program_id=None,
            week_revision_id=None,
            event_type=MemoryEventType.MEMORY_REJECTED,
            actor_id=command.actor_id,
            actor_type="coach",
            safe_details_json={"reason": command.reason},
        )
        repository.store_idempotency(
            actor_id=command.actor_id,
            client_id=row.client_id,
            operation=MemoryOperation.REJECT_MEMORY,
            idempotency_key=command.idempotency_key,
            request_fingerprint=request_fp,
            result_ref=command.memory_id,
        )
    from app.services.program_agent_v2_memory_repository import row_to_memory_item

    return row_to_memory_item(updated)


def supersede_memory(
    command: SupersedeMemoryCommand,
    *,
    repository: ProgramAgentV2MemoryRepository,
    memory_enabled: bool,
    coach_id: str,
):
    _ensure_enabled(memory_enabled=memory_enabled)
    request_fp = _request_fingerprint(
        {
            "current": command.current_memory_id,
            "replacement": command.replacement_memory_id,
        }
    )
    with repository.transaction():
        existing = repository.resolve_idempotency(
            actor_id=command.actor_id,
            client_id=repository.load_memory_row(command.current_memory_id).client_id,
            operation=MemoryOperation.SUPERSEDE_MEMORY,
            idempotency_key=command.idempotency_key,
            request_fingerprint=request_fp,
        )
        if existing:
            return repository.load_memory_item(existing, coach_id=coach_id)

        current = repository.load_memory_row(command.current_memory_id)
        replacement = repository.load_memory_row(command.replacement_memory_id)
        repository.authorize_coach(coach_id=coach_id, client_id=current.client_id)
        if replacement.status != MemoryProposalStatus.APPROVED.value:
            raise ProgramAgentV2MemoryValidationError("replacement must be approved")
        if (
            current.memory_type != replacement.memory_type
            or current.scope != replacement.scope
            or current.subject_type != replacement.subject_type
            or current.subject_key != replacement.subject_key
        ):
            raise ProgramAgentV2MemoryValidationError("supersede identity mismatch")
        repository.supersede_current_memory(
            current_memory_id=command.current_memory_id,
            expected_current_version=command.expected_current_version,
            replacement_memory_id=command.replacement_memory_id,
            superseded_at=_utcnow(),
        )
        repository.mark_replacement_current(
            replacement_memory_id=command.replacement_memory_id,
            expected_version=replacement.memory_version,
        )
        repository.insert_event(
            memory_item_id=command.current_memory_id,
            client_id=current.client_id,
            program_id=None,
            week_revision_id=None,
            event_type=MemoryEventType.MEMORY_SUPERSEDED,
            actor_id=command.actor_id,
            actor_type="coach",
        )
        repository.store_idempotency(
            actor_id=command.actor_id,
            client_id=current.client_id,
            operation=MemoryOperation.SUPERSEDE_MEMORY,
            idempotency_key=command.idempotency_key,
            request_fingerprint=request_fp,
            result_ref=command.replacement_memory_id,
        )
    return repository.load_memory_item(command.replacement_memory_id, coach_id=coach_id)


def expire_memory(
    command: ExpireMemoryCommand,
    *,
    repository: ProgramAgentV2MemoryRepository,
    memory_enabled: bool,
    coach_id: str,
):
    _ensure_enabled(memory_enabled=memory_enabled)
    request_fp = _request_fingerprint(
        {"memory_id": command.memory_id, "version": command.expected_memory_version}
    )
    with repository.transaction():
        row = repository.load_memory_row(command.memory_id)
        repository.authorize_coach(coach_id=coach_id, client_id=row.client_id)
        existing = repository.resolve_idempotency(
            actor_id=command.actor_id,
            client_id=row.client_id,
            operation=MemoryOperation.EXPIRE_MEMORY,
            idempotency_key=command.idempotency_key,
            request_fingerprint=request_fp,
        )
        if existing:
            return repository.load_memory_item(existing, coach_id=coach_id)
        updated = repository.expire_current_memory(
            memory_id=command.memory_id,
            expected_version=command.expected_memory_version,
            expired_at=_utcnow(),
        )
        repository.insert_event(
            memory_item_id=command.memory_id,
            client_id=row.client_id,
            program_id=None,
            week_revision_id=None,
            event_type=MemoryEventType.MEMORY_EXPIRED,
            actor_id=command.actor_id,
            actor_type="coach",
        )
        repository.store_idempotency(
            actor_id=command.actor_id,
            client_id=row.client_id,
            operation=MemoryOperation.EXPIRE_MEMORY,
            idempotency_key=command.idempotency_key,
            request_fingerprint=request_fp,
            result_ref=command.memory_id,
        )
    from app.services.program_agent_v2_memory_repository import row_to_memory_item

    return row_to_memory_item(updated)


def record_coach_instruction(
    command: RecordMemoryCoachInstructionCommand,
    *,
    repository: ProgramAgentV2MemoryRepository,
    memory_enabled: bool,
    coach_id: str,
) -> MemoryEvidenceObservation:
    _ensure_enabled(memory_enabled=memory_enabled)
    repository.authorize_coach(coach_id=coach_id, client_id=command.client_id)
    request_fp = _request_fingerprint(
        {
            "client_id": command.client_id,
            "relationship_id": command.coaching_relationship_id,
            "coaching_style": command.coaching_style,
            "instruction_text": command.instruction_text,
        }
    )
    existing = repository.resolve_idempotency(
        actor_id=command.actor_id,
        client_id=command.client_id,
        operation=MemoryOperation.GENERATE_PROPOSALS,
        idempotency_key=command.idempotency_key,
        request_fingerprint=request_fp,
    )
    if existing:
        stored = repository.load_coach_instruction_evidence(existing)
        if stored:
            return stored

    occurred = _utcnow()
    observation = MemoryEvidenceObservation(
        evidence_type=MemoryEvidenceType.COACH_EXPLICIT_INSTRUCTION,
        program_id=command.client_id,
        week_revision_id=command.coaching_relationship_id,
        week_number=1,
        evidence_key=f"coach_instruction:{command.coaching_style}",
        evidence_json={
            "coaching_style": command.coaching_style,
            "instruction_text": command.instruction_text,
        },
        occurred_at=occurred,
        coach_confirmed=True,
    )
    with repository.transaction():
        repository.store_coach_instruction_evidence(
            observation=observation,
            client_id=command.client_id,
            actor_id=command.actor_id,
        )
        repository.insert_event(
            memory_item_id=command.client_id,
            client_id=command.client_id,
            program_id=None,
            week_revision_id=None,
            event_type=MemoryEventType.MEMORY_EVIDENCE_ADDED,
            actor_id=command.actor_id,
            actor_type="coach",
            safe_details_json={"coaching_style": command.coaching_style},
        )
        from app.services.program_agent_v2_memory_contracts import fingerprint_memory_evidence

        repository.store_idempotency(
            actor_id=command.actor_id,
            client_id=command.client_id,
            operation=MemoryOperation.GENERATE_PROPOSALS,
            idempotency_key=command.idempotency_key,
            request_fingerprint=request_fp,
            result_ref=fingerprint_memory_evidence(observation),
        )
    return observation


__all__ = [
    "approve_memory",
    "expire_memory",
    "generate_memory_proposals",
    "record_coach_instruction",
    "reject_memory",
    "supersede_memory",
]
