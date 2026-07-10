from fastapi import APIRouter, Depends, HTTPException

from app.routers.deps import require_profile_id
from app.services import fitfo_score as fitfo_score_service
from app.services import supabase_db

router = APIRouter(prefix="/fitfo-score", tags=["fitfo-score"])


@router.get("")
def get_fitfo_score(profile_id: str = Depends(require_profile_id)) -> dict:
    """All-time FitFo Score with a recent-week breakdown (no UI consumes this yet)."""
    try:
        return fitfo_score_service.compute_fitfo_score(profile_id)
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500, detail=f"Failed to compute FitFo Score: {exc}"
        ) from exc
