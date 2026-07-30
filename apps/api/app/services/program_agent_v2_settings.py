"""Program Agent V2 feature flags — read from environment with safe defaults."""

from __future__ import annotations

import os

_PREVIEW_FLAG = "PROGRAM_AGENT_V2_PREVIEW_ENABLED"
_MEMORY_FLAG = "PROGRAM_AGENT_V2_MEMORY_ENABLED"
_LIFECYCLE_FLAG = "PROGRAM_AGENT_V2_LIFECYCLE_ENABLED"
_GENERATION_FLAG = "PROGRAM_AGENT_V2_NEXT_WEEK_GENERATION_ENABLED"
_REGENERATE_FLAG = "PROGRAM_AGENT_V2_REGENERATE_ENABLED"
_VOLUME_LEDGER_FLAG = "PROGRAM_AGENT_V2_VOLUME_LEDGER_ENFORCED"


def _truthy(raw: str | None) -> bool:
    return (raw or "").strip().lower() in {"1", "true", "yes", "on"}


def preview_enabled_from_settings() -> bool:
    return _truthy(os.environ.get(_PREVIEW_FLAG))


def memory_enabled_from_settings() -> bool:
    return _truthy(os.environ.get(_MEMORY_FLAG))


def lifecycle_enabled_from_settings() -> bool:
    return _truthy(os.environ.get(_LIFECYCLE_FLAG))


def next_week_generation_enabled_from_settings() -> bool:
    return _truthy(os.environ.get(_GENERATION_FLAG))


def regenerate_enabled_from_settings() -> bool:
    return _truthy(os.environ.get(_REGENERATE_FLAG))


def volume_ledger_enforced_from_settings() -> bool:
    """When true, an unmet weekly volume floor is a hard failure.

    Enforced by default. The floors are calibrated against what the split
    skeletons actually deliver, so a program can only trip this by being
    genuinely under-dosed. Set the flag to a falsy value to downgrade the
    finding to INFO if a rollout needs an escape hatch.
    """
    raw = os.environ.get(_VOLUME_LEDGER_FLAG)
    if raw is None or not raw.strip():
        return True
    return _truthy(raw)


def regenerate_v2_pipeline_enabled() -> bool:
    """Regenerate product path requires preview + lifecycle + regenerate flags."""
    return (
        preview_enabled_from_settings()
        and lifecycle_enabled_from_settings()
        and regenerate_enabled_from_settings()
    )


def resolve_lifecycle_db_url() -> str | None:
    for key in ("SUPABASE_DB_URL", "DATABASE_URL", "POSTGRES_URL"):
        value = (os.environ.get(key) or "").strip()
        if value:
            return value
    return None


__all__ = [
    "lifecycle_enabled_from_settings",
    "memory_enabled_from_settings",
    "next_week_generation_enabled_from_settings",
    "preview_enabled_from_settings",
    "regenerate_enabled_from_settings",
    "regenerate_v2_pipeline_enabled",
    "resolve_lifecycle_db_url",
    "volume_ledger_enforced_from_settings",
]
