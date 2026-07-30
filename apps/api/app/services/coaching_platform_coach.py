"""FitFo Pro self-serve nutrition — not a human coaching business."""

from __future__ import annotations

from typing import Any, Mapping

FITFO_PRO_NUTRITION_COACH_ID = "a1000000-0000-4000-8000-0000000000f1"
FITFO_PRO_NUTRITION_COACH_HANDLE = "fitfo-pro"
FITFO_PRO_NUTRITION_COACH_EMAIL = "pro-nutrition@fitfo.app"


def is_platform_coach(row: Mapping[str, Any]) -> bool:
    """True for the platform FitFo Pro coach row (not a creator/coach business)."""
    coach_id = str(row.get("coach_id") or row.get("id") or "").strip()
    if coach_id == FITFO_PRO_NUTRITION_COACH_ID:
        return True

    handle = str(row.get("handle") or "").strip().lower()
    if handle == FITFO_PRO_NUTRITION_COACH_HANDLE:
        return True

    email = str(row.get("email") or "").strip().lower()
    if email == FITFO_PRO_NUTRITION_COACH_EMAIL:
        return True

    for key in ("coach_name", "name", "brand_name", "label"):
        name = str(row.get(key) or "").strip().lower()
        if name == "fitfo pro":
            return True

    return False
