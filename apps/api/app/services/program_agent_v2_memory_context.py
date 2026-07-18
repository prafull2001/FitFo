"""Program Agent V2 Step 13 — approved memory context provider."""

from __future__ import annotations

import hashlib
import json
from datetime import datetime
from typing import Any

from pydantic import BaseModel, ConfigDict, Field

from app.services.program_agent_v2_memory_contracts import MemoryItem, MemoryProposalStatus, MemoryScope, MemoryType
from app.services.program_agent_v2_memory_repository import ProgramAgentV2MemoryRepository


class MemoryProvenanceRef(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    memory_id: str
    memory_type: MemoryType
    subject_key: str
    effect: str


class ApprovedMemoryContext(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    exercise_likes: tuple[str, ...] = ()
    exercise_dislikes: tuple[str, ...] = ()
    keep_preferences: tuple[str, ...] = ()
    replace_preferences: tuple[str, ...] = ()
    successful_substitutions: tuple[str, ...] = ()
    approved_exercise_pain_triggers: tuple[str, ...] = ()
    movement_family_pain_triggers: tuple[str, ...] = ()
    pain_region_cautions: tuple[str, ...] = ()
    preferred_training_days: tuple[str, ...] = ()
    low_schedule_fit_patterns: tuple[str, ...] = ()
    session_duration_preferences: tuple[str, ...] = ()
    optional_volume_tolerance: bool = False
    optional_volume_intolerance: bool = False
    confirmed_split_preferences: tuple[str, ...] = ()
    coaching_style_signals: tuple[str, ...] = ()
    memory_ids: tuple[str, ...] = ()
    context_fingerprint: str = Field(min_length=64, max_length=64)
    provenance: tuple[MemoryProvenanceRef, ...] = ()


def _canonical_json(payload: Any) -> str:
    return json.dumps(payload, sort_keys=True, separators=(",", ":"), default=str)


def fingerprint_approved_memory_context(ctx: ApprovedMemoryContext) -> str:
    payload = ctx.model_dump(mode="json", exclude={"context_fingerprint"})
    return hashlib.sha256(_canonical_json(payload).encode("utf-8")).hexdigest()


def _build_from_items(items: tuple[MemoryItem, ...]) -> ApprovedMemoryContext:
    likes: list[str] = []
    dislikes: list[str] = []
    keep: list[str] = []
    replace: list[str] = []
    subs: list[str] = []
    pain_triggers: list[str] = []
    family_triggers: list[str] = []
    regions: list[str] = []
    training_days: list[str] = []
    low_schedule: list[str] = []
    durations: list[str] = []
    splits: list[str] = []
    coaching: list[str] = []
    ids: list[str] = []
    provenance: list[MemoryProvenanceRef] = []
    vol_tol = False
    vol_intol = False

    for item in items:
        ids.append(item.memory_id)
        ex = item.canonical_value.get("exercise_id") or item.subject_key.split(":")[0]
        if item.memory_type == MemoryType.EXERCISE_LIKED:
            likes.append(ex)
            provenance.append(MemoryProvenanceRef(memory_id=item.memory_id, memory_type=item.memory_type, subject_key=item.subject_key, effect="positive_rank"))
        elif item.memory_type == MemoryType.EXERCISE_DISLIKED:
            dislikes.append(ex)
            provenance.append(MemoryProvenanceRef(memory_id=item.memory_id, memory_type=item.memory_type, subject_key=item.subject_key, effect="negative_rank"))
        elif item.memory_type == MemoryType.EXERCISE_KEEP_PREFERENCE:
            keep.append(ex)
            provenance.append(MemoryProvenanceRef(memory_id=item.memory_id, memory_type=item.memory_type, subject_key=item.subject_key, effect="positive_rank"))
        elif item.memory_type == MemoryType.EXERCISE_REPLACE_PREFERENCE:
            replace.append(ex)
            provenance.append(MemoryProvenanceRef(memory_id=item.memory_id, memory_type=item.memory_type, subject_key=item.subject_key, effect="negative_rank"))
        elif item.memory_type == MemoryType.SUCCESSFUL_SUBSTITUTION_PREFERENCE:
            subs.append(ex)
            provenance.append(MemoryProvenanceRef(memory_id=item.memory_id, memory_type=item.memory_type, subject_key=item.subject_key, effect="positive_rank"))
        elif item.memory_type == MemoryType.EXERCISE_PAIN_TRIGGER:
            pain_triggers.append(item.subject_key)
            provenance.append(MemoryProvenanceRef(memory_id=item.memory_id, memory_type=item.memory_type, subject_key=item.subject_key, effect="exclusion"))
        elif item.memory_type == MemoryType.MOVEMENT_FAMILY_PAIN_TRIGGER:
            family_triggers.append(item.subject_key)
            provenance.append(MemoryProvenanceRef(memory_id=item.memory_id, memory_type=item.memory_type, subject_key=item.subject_key, effect="exclusion"))
        elif item.memory_type == MemoryType.PAIN_REGION_CAUTION:
            regions.append(item.subject_key)
            provenance.append(MemoryProvenanceRef(memory_id=item.memory_id, memory_type=item.memory_type, subject_key=item.subject_key, effect="caution"))
        elif item.memory_type == MemoryType.PREFERRED_TRAINING_DAYS:
            training_days.append(item.subject_key)
        elif item.memory_type == MemoryType.LOW_SCHEDULE_FIT_PATTERN:
            low_schedule.append(item.subject_key)
        elif item.memory_type == MemoryType.SESSION_DURATION_PREFERENCE:
            durations.append(item.subject_key)
        elif item.memory_type == MemoryType.SPLIT_PREFERENCE_CONFIRMED:
            splits.append(item.subject_key)
        elif item.memory_type in {
            MemoryType.REQUIRES_EXTRA_EXPLANATION,
            MemoryType.PREFERS_MINIMAL_CHANGES,
            MemoryType.PREFERS_EXERCISE_VARIETY,
        }:
            coaching.append(item.subject_key)
        elif item.memory_type == MemoryType.OPTIONAL_VOLUME_TOLERANCE:
            vol_tol = True
        elif item.memory_type == MemoryType.OPTIONAL_VOLUME_INTOLERANCE:
            vol_intol = True

    ctx = ApprovedMemoryContext(
        exercise_likes=tuple(sorted(set(likes))),
        exercise_dislikes=tuple(sorted(set(dislikes))),
        keep_preferences=tuple(sorted(set(keep))),
        replace_preferences=tuple(sorted(set(replace))),
        successful_substitutions=tuple(sorted(set(subs))),
        approved_exercise_pain_triggers=tuple(sorted(set(pain_triggers))),
        movement_family_pain_triggers=tuple(sorted(set(family_triggers))),
        pain_region_cautions=tuple(sorted(set(regions))),
        preferred_training_days=tuple(sorted(set(training_days))),
        low_schedule_fit_patterns=tuple(sorted(set(low_schedule))),
        session_duration_preferences=tuple(sorted(set(durations))),
        optional_volume_tolerance=vol_tol,
        optional_volume_intolerance=vol_intol,
        confirmed_split_preferences=tuple(sorted(set(splits))),
        coaching_style_signals=tuple(sorted(set(coaching))),
        memory_ids=tuple(ids),
        context_fingerprint="0" * 64,
        provenance=tuple(provenance),
    )
    return ctx.model_copy(update={"context_fingerprint": fingerprint_approved_memory_context(ctx)})


def load_approved_memory_context(
    *,
    client_id: str,
    coaching_relationship_id: str | None,
    as_of: datetime,
    repository: ProgramAgentV2MemoryRepository,
    coach_id: str | None = None,
) -> ApprovedMemoryContext:
    items = repository.list_current_memories(client_id=client_id, coach_id=coach_id, as_of=as_of)
    filtered: list[MemoryItem] = []
    for item in items:
        if item.scope == MemoryScope.CLIENT:
            filtered.append(item)
        elif item.scope == MemoryScope.CLIENT_COACH_RELATIONSHIP:
            if coaching_relationship_id is not None and item.coaching_relationship_id == coaching_relationship_id:
                filtered.append(item)
    return _build_from_items(tuple(filtered))


def memory_ignored_due_to_current_input(
    *,
    memory_context: ApprovedMemoryContext,
    current_avoid_exercise_ids: frozenset[str] = frozenset(),
    current_pain_exercise_ids: frozenset[str] = frozenset(),
) -> tuple[str, ...]:
    ignored: list[str] = []
    for ex_id in memory_context.exercise_likes:
        if ex_id in current_avoid_exercise_ids or ex_id in current_pain_exercise_ids:
            ignored.append(f"memory_ignored_due_to_current_input:liked:{ex_id}")
    for ex_id in memory_context.keep_preferences:
        if ex_id in current_avoid_exercise_ids:
            ignored.append(f"memory_ignored_due_to_current_input:keep:{ex_id}")
    return tuple(ignored)


def current_input_overrides_memory(
    exercise_id: str,
    *,
    current_avoid_exercise_ids: frozenset[str],
    current_pain_exercise_ids: frozenset[str],
    memory_context: ApprovedMemoryContext | None,
) -> bool:
    if exercise_id in current_avoid_exercise_ids or exercise_id in current_pain_exercise_ids:
        return True
    if memory_context is None:
        return False
    if exercise_id in memory_context.approved_exercise_pain_triggers:
        return True
    return False


EMPTY_APPROVED_MEMORY_CONTEXT = _build_from_items(())


def memory_candidate_signals(
    exercise_id: str,
    memory_context: ApprovedMemoryContext | None,
) -> tuple[str, ...]:
    if memory_context is None:
        return ()
    signals: list[str] = []
    if exercise_id in memory_context.exercise_likes:
        signals.append(f"approved_memory_liked:{exercise_id}")
    if exercise_id in memory_context.keep_preferences:
        signals.append(f"approved_memory_keep:{exercise_id}")
    if exercise_id in memory_context.successful_substitutions:
        signals.append(f"approved_memory_successful_substitution:{exercise_id}")
    if exercise_id in memory_context.exercise_dislikes:
        signals.append(f"approved_memory_disliked:{exercise_id}")
    if exercise_id in memory_context.replace_preferences:
        signals.append(f"approved_memory_replace:{exercise_id}")
    for trigger in memory_context.approved_exercise_pain_triggers:
        if trigger.startswith(f"{exercise_id}:"):
            signals.append(f"approved_memory_pain_exclusion:{trigger}")
    return tuple(signals)


__all__ = [
    "ApprovedMemoryContext",
    "EMPTY_APPROVED_MEMORY_CONTEXT",
    "current_input_overrides_memory",
    "fingerprint_approved_memory_context",
    "load_approved_memory_context",
    "memory_candidate_signals",
    "memory_ignored_due_to_current_input",
]
