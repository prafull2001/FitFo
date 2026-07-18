"""Program Agent V2 Step 6 — deterministic initial split selection."""

from __future__ import annotations

from enum import Enum

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.services.program_agent_v2_context import ProgramAgentV2Context
from app.services.program_agent_v2_splits import (
    DEFAULT_SPLIT_BY_DAYS,
    default_split_id_for_days,
    get_split_skeleton,
    resolve_split_id,
)
from app.services.program_agent_v2_taxonomy import SplitId


class SplitSelectionSource(str, Enum):
    CURRENT_SPLIT_EXACT = "current_split_exact"
    CURRENT_SPLIT_IMPROVED = "current_split_improved"
    EXPLICIT_PREFERENCE = "explicit_preference"
    DEFAULT_FOR_DAYS = "default_for_days"


class SplitSelection(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    split_id: SplitId
    source: SplitSelectionSource
    reason: str = Field(min_length=1)
    requires_coach_review: bool = False
    review_reasons: tuple[str, ...] = ()

    @field_validator("reason")
    @classmethod
    def _reason(cls, v: object) -> str:
        if not isinstance(v, str) or not v.strip():
            raise ValueError("reason must be a non-empty string")
        return v.strip()

    @field_validator("review_reasons", mode="before")
    @classmethod
    def _reviews(cls, v: object) -> tuple[str, ...]:
        if v is None:
            return ()
        if not isinstance(v, (list, tuple)):
            raise ValueError("review_reasons must be a list of strings")
        out: list[str] = []
        seen: set[str] = set()
        for item in v:
            if not isinstance(item, str):
                raise ValueError("review_reasons must contain only strings")
            text = item.strip()
            if text and text not in seen:
                seen.add(text)
                out.append(text)
        return tuple(out)

    @model_validator(mode="after")
    def _review_flag(self) -> SplitSelection:
        if self.requires_coach_review and not self.review_reasons:
            raise ValueError("requires_coach_review=true requires review_reasons")
        if not self.requires_coach_review and self.review_reasons:
            raise ValueError("requires_coach_review=false forbids review_reasons")
        return self


def _days_per_week(context: ProgramAgentV2Context) -> int | None:
    missing = set(context.data_quality.missing_fields or [])
    defaulted = set(context.data_quality.defaulted_fields or [])
    if "days_per_week" in missing or "days_per_week" in defaulted:
        return None
    days = context.client.schedule.days_per_week
    if not isinstance(days, int) or isinstance(days, bool):
        return None
    return days


def _supplied_split_tokens(context: ProgramAgentV2Context) -> tuple[str, ...]:
    prefs = context.client.preferences
    tokens: list[str] = []
    if isinstance(prefs.current_split, str) and prefs.current_split.strip():
        tokens.append(prefs.current_split.strip())
    for item in prefs.current_splits or []:
        if isinstance(item, str) and item.strip():
            tokens.append(item.strip())
    return tuple(dict.fromkeys(tokens))


def _has_supplied_split_info(context: ProgramAgentV2Context) -> bool:
    return bool(_supplied_split_tokens(context))


def _try_resolve_current_split(context: ProgramAgentV2Context) -> SplitId | None:
    resolved: list[SplitId] = []
    seen: set[str] = set()
    for raw in _supplied_split_tokens(context):
        try:
            split_id = resolve_split_id(raw)
        except ValueError:
            continue
        if split_id.value not in seen:
            seen.add(split_id.value)
            resolved.append(split_id)
    if len(resolved) == 1:
        return resolved[0]
    return None


def select_initial_split(context: ProgramAgentV2Context) -> SplitSelection:
    days = _days_per_week(context)
    if days is None:
        raise ValueError("missing days_per_week")
    if days not in DEFAULT_SPLIT_BY_DAYS:
        raise ValueError(f"unsupported days_per_week: {days}")

    default_id = default_split_id_for_days(days)
    pref = (context.client.preferences.split_change_preference or "").strip()
    current = _try_resolve_current_split(context)

    if pref in {"", "no_current_split"} or pref == "replace_completely":
        reason = (
            "Default split for available training-day count."
            if pref != "replace_completely"
            else "Replace-completely preference uses the default split for the day count."
        )
        source = SplitSelectionSource.DEFAULT_FOR_DAYS
        if current == SplitId.ARNOLD_6 and days == 6 and pref == "":
            return SplitSelection(
                split_id=SplitId.ARNOLD_6,
                source=SplitSelectionSource.EXPLICIT_PREFERENCE,
                reason="Explicit current split resolves to arnold_6.",
            )
        return SplitSelection(
            split_id=default_id,
            source=source,
            reason=reason,
        )

    if pref == "keep_exactly":
        if current is not None:
            skeleton = get_split_skeleton(current)
            if skeleton.days_per_week == days:
                return SplitSelection(
                    split_id=current,
                    source=SplitSelectionSource.CURRENT_SPLIT_EXACT,
                    reason="keep_exactly preserved the client's current canonical split.",
                )
            return SplitSelection(
                split_id=default_id,
                source=SplitSelectionSource.DEFAULT_FOR_DAYS,
                reason=(
                    "keep_exactly current split day count does not match "
                    f"days_per_week={days}; using default."
                ),
                requires_coach_review=True,
                review_reasons=(
                    f"split: keep_exactly day-count mismatch "
                    f"({current.value} has {skeleton.days_per_week} days)",
                ),
            )
        return SplitSelection(
            split_id=default_id,
            source=SplitSelectionSource.DEFAULT_FOR_DAYS,
            reason="keep_exactly current split missing/unknown; using default.",
            requires_coach_review=True,
            review_reasons=("split: keep_exactly current split unresolved",),
        )

    if pref == "improve_structure":
        if current is not None:
            skeleton = get_split_skeleton(current)
            if skeleton.days_per_week == days:
                return SplitSelection(
                    split_id=current,
                    source=SplitSelectionSource.CURRENT_SPLIT_IMPROVED,
                    reason=(
                        "improve_structure preserved the client's current "
                        "canonical split for continuity."
                    ),
                )
        has_split_info = _has_supplied_split_info(context)
        return SplitSelection(
            split_id=default_id,
            source=SplitSelectionSource.DEFAULT_FOR_DAYS,
            reason=(
                "improve_structure could not resolve a matching current split; "
                "using default."
            ),
            requires_coach_review=has_split_info,
            review_reasons=(
                ("split: improve_structure fell back to default",)
                if has_split_info
                else ()
            ),
        )

    return SplitSelection(
        split_id=default_id,
        source=SplitSelectionSource.DEFAULT_FOR_DAYS,
        reason="Unrecognized split preference; using default for day count.",
        requires_coach_review=True,
        review_reasons=(f"split: unrecognized preference {pref!r}",),
    )


def initial_planning_blockers(context: ProgramAgentV2Context) -> tuple[str, ...]:
    blockers: list[str] = []
    missing = set(context.data_quality.missing_fields or [])
    defaulted = set(context.data_quality.defaulted_fields or [])
    days = context.client.schedule.days_per_week
    if "days_per_week" in missing or "days_per_week" in defaulted or days in (None,):
        blockers.append("missing: days_per_week")
    elif not isinstance(days, int) or isinstance(days, bool) or days not in range(1, 7):
        blockers.append(f"unsupported: days_per_week={days}")

    available = list(context.client.schedule.available_day_indices or [])
    if "available_days" in missing or not available:
        blockers.append("missing: available_days")
    elif isinstance(days, int) and not isinstance(days, bool) and days in range(1, 7):
        unique_available = list(dict.fromkeys(available))
        if len(unique_available) < days:
            blockers.append(
                f"schedule: fewer available days ({len(unique_available)}) than "
                f"days_per_week ({days})"
            )

    if "equipment" in missing or not list(context.client.equipment or []):
        blockers.append("missing: equipment")

    return tuple(dict.fromkeys(blockers))
