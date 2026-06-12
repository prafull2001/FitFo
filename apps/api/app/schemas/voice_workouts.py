"""Response schema for POST /workouts/voice-draft.

The ``draft`` payload is a native ``WorkoutPlan`` (same shape the mobile app
already edits/persists), surfaced here as a free-form dict so we don't duplicate
the plan schema. ``difficulty`` and ``estimatedDurationMinutes`` are display-only
metadata — the app does not persist them on saved workouts today.
"""

from __future__ import annotations

from typing import Any, Dict, List, Optional

from pydantic import BaseModel, Field


class VoiceDraftPayload(BaseModel):
    plan: Dict[str, Any]
    difficulty: Optional[str] = None
    estimatedDurationMinutes: Optional[int] = None
    warnings: List[str] = Field(default_factory=list)
    missingInfo: List[str] = Field(default_factory=list)


class VoiceDraftResponse(BaseModel):
    success: bool
    transcript: str
    # Present when success is True.
    draft: Optional[VoiceDraftPayload] = None
    # Present when success is False (e.g. unclear request).
    reason: Optional[str] = None
    message: Optional[str] = None
