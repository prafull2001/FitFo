"""Coach-authenticated coaching endpoints (read-only slice).

Ports `me-cohort` (the coach dashboard hydrator). Gated by the X-Coach-Passcode
header via `require_coach`. GET or POST (the SPA uses both); `?client_id=` switches
to the single-client deep dive.
"""

from typing import Any, Dict, Optional

from fastapi import APIRouter, Depends, HTTPException, Query

from app.services import coaching_cohort
from app.services.coaching_auth import require_coach
from app.services.coaching_db import SupabaseNotConfiguredError

router = APIRouter(prefix="/coaching", tags=["coaching"])


@router.api_route("/me-cohort", methods=["GET", "POST"])
def me_cohort(
    coach: Dict[str, Any] = Depends(require_coach),
    client_id: Optional[str] = Query(default=None),
    q: Optional[str] = Query(default=None),
    limit: int = Query(default=0),
) -> Dict[str, Any]:
    try:
        if client_id:
            deep = coaching_cohort.get_client_deep_dive(coach, client_id)
            if deep is None:
                raise HTTPException(status_code=404, detail="client_not_found")
            return deep
        return coaching_cohort.get_cohort_overview(coach, q=q, limit=limit)
    except HTTPException:
        raise
    except SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500, detail=f"me_cohort_handler_crash: {exc}"
        ) from exc
