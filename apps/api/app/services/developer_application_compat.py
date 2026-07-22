"""Compatibility helpers for developer applications created before SQL 190 was rerun."""

from __future__ import annotations

import json
from typing import Any, Mapping

_METADATA_PREFIX = "[fitfo-application-metadata]"


def split_legacy_metadata(notes: Any) -> tuple[dict[str, Any], str | None]:
    """Return hidden compatibility metadata and reviewer-visible notes."""
    text = str(notes or "").strip()
    if not text.startswith(_METADATA_PREFIX):
        return {}, text or None

    first_line, _, remainder = text.partition("\n")
    raw = first_line[len(_METADATA_PREFIX) :].strip()
    try:
        parsed = json.loads(raw)
    except (TypeError, ValueError):
        return {}, text or None
    metadata = dict(parsed) if isinstance(parsed, Mapping) else {}
    return metadata, remainder.strip() or None


def join_legacy_metadata(
    metadata: Mapping[str, Any], notes: str | None = None
) -> str:
    """Store compatibility metadata without exposing it in the admin notes UI."""
    clean_metadata = {
        str(key): value
        for key, value in metadata.items()
        if value not in (None, "", [], {})
    }
    encoded = json.dumps(clean_metadata, separators=(",", ":"), sort_keys=True)
    clean_notes = (notes or "").strip()
    return f"{_METADATA_PREFIX}{encoded}" + (
        f"\n{clean_notes}" if clean_notes else ""
    )


def is_missing_developer_application_column(exc: Exception) -> bool:
    text = str(exc).lower()
    if "developer_applications" not in text or "column" not in text:
        return False
    return any(
        marker in text
        for marker in (
            "does not exist",
            "could not find",
            "schema cache",
            "pgrst204",
            "42703",
        )
    )


__all__ = [
    "is_missing_developer_application_column",
    "join_legacy_metadata",
    "split_legacy_metadata",
]
