from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query

from app.routers.deps import require_profile_id
from app.schemas.leaderboard import LeaderboardEntry, LeaderboardResponse
from app.services import supabase_db

router = APIRouter(prefix="/leaderboard", tags=["leaderboard"])


@router.get("", response_model=LeaderboardResponse)
def get_lift_leaderboard(
    exercise: Optional[str] = Query(default=None, max_length=80),
    limit: int = Query(default=50, ge=1, le=100),
    profile_id: str = Depends(require_profile_id),
) -> LeaderboardResponse:
    try:
        exercise_query = exercise.strip() if exercise and exercise.strip() else None
        rows = supabase_db.fetch_lift_leaderboard(
            profile_id, exercise_query=exercise_query, limit=limit
        )
        all_entries = [LeaderboardEntry(**row) for row in rows]
        entries = [entry for entry in all_entries if entry.rank <= limit]
        current_user_entry = next(
            (
                entry
                for entry in all_entries
                if entry.is_current_user and entry.rank > limit
            ),
            None,
        )
        return LeaderboardResponse(
            entries=entries, current_user_entry=current_user_entry
        )
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500, detail=f"Failed to load leaderboard: {exc}"
        ) from exc
