import logging
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, Literal, Optional

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, status

from app.routers.deps import require_profile_id
from app.schemas.leaderboard import (
    ActiveWorkoutPresenceRequest,
    LeaderboardEntry,
    LeaderboardResponse,
    LiveHopInResponse,
    LiveLeaderboardVisibilityRequest,
    LiveLeaderboardVisibilityResponse,
    LiveWorkoutLeaderboardEntry,
    LiveWorkoutLeaderboardResponse,
)
from app.services import friend_notifications, leaderboard_showcase, live_hop_in, supabase_db
from app.services.coaching_entitlements import can_view_community_leaderboard

router = APIRouter(prefix="/leaderboard", tags=["leaderboard"])
_LOG = logging.getLogger(__name__)


def _leaderboard_http_error(exc: BaseException, *, what: str) -> HTTPException:
    """Return a client-safe 500; log the real cause server-side."""
    _LOG.exception("Failed to load %s (%s)", what, exc)
    return HTTPException(
        status_code=500,
        detail=f"Failed to load {what}. Please try again.",
    )

# Mirrors live_workout_leaderboard's staleness rule: a heartbeat this old means
# the previous session ended and the next heartbeat is a fresh one.
_PRESENCE_STALE = timedelta(minutes=20)


def _parse_presence_iso(value: Any) -> Optional[datetime]:
    if not isinstance(value, str) or not value.strip():
        return None
    try:
        parsed = datetime.fromisoformat(value.strip().replace("Z", "+00:00"))
    except ValueError:
        return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed


def _is_new_live_session(
    existing: Optional[Dict[str, Any]],
    new_started_at: str,
) -> bool:
    if existing is None:
        return True
    last_seen = _parse_presence_iso(existing.get("last_seen_at"))
    if last_seen is None or datetime.now(timezone.utc) - last_seen > _PRESENCE_STALE:
        return True
    previous_start = _parse_presence_iso(existing.get("started_at"))
    new_start = _parse_presence_iso(new_started_at)
    if previous_start is None or new_start is None:
        return str(existing.get("started_at") or "") != new_started_at
    return previous_start != new_start


def _split_leaderboard_rows(
    rows: list[dict],
    *,
    limit: int,
    entry_model: type[LeaderboardEntry] | type[LiveWorkoutLeaderboardEntry],
):
    total_participants = 0
    if rows:
        raw_total = rows[0].get("total_participants")
        if raw_total is not None:
            total_participants = int(raw_total)

    cleaned_rows = [
        {key: value for key, value in row.items() if key != "total_participants"}
        for row in rows
    ]
    all_entries = [entry_model(**row) for row in cleaned_rows]
    entries = [entry for entry in all_entries if entry.rank <= limit]
    current_user_entry = next(
        (
            entry
            for entry in all_entries
            if entry.is_current_user and entry.rank > limit
        ),
        None,
    )
    return entries, current_user_entry, total_participants


@router.get("", response_model=LeaderboardResponse)
def get_streak_leaderboard(
    limit: int = Query(default=50, ge=1, le=1000),
    metric: Literal["score", "streak"] = Query(default="score"),
    profile_id: str = Depends(require_profile_id),
) -> LeaderboardResponse:
    try:
        if metric == "streak":
            rows = supabase_db.fetch_streak_leaderboard_with_scores(
                profile_id, limit=limit
            )
        else:
            rows = supabase_db.fetch_fitfo_score_leaderboard(profile_id, limit=limit)
        entries, current_user_entry, total_participants = _split_leaderboard_rows(
            rows,
            limit=limit,
            entry_model=LeaderboardEntry,
        )
        entries, current_user_entry = leaderboard_showcase.apply_streak_showcase(
            entries,
            current_user_entry,
            viewer_id=profile_id,
            limit=limit,
        )
        total_users = supabase_db.fetch_total_user_count()
        return LeaderboardResponse(
            entries=entries,
            current_user_entry=current_user_entry,
            total_participants=total_participants,
            total_users=total_users,
        )
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise _leaderboard_http_error(exc, what="leaderboard") from exc


@router.get("/friends", response_model=LeaderboardResponse)
def get_friends_streak_leaderboard(
    limit: int = Query(default=50, ge=1, le=1000),
    metric: Literal["score", "streak"] = Query(default="score"),
    profile_id: str = Depends(require_profile_id),
) -> LeaderboardResponse:
    try:
        rows = supabase_db.fetch_friends_streak_leaderboard(
            profile_id, limit=limit, metric=metric
        )
        entries, current_user_entry, _total_participants = _split_leaderboard_rows(
            rows,
            limit=limit,
            entry_model=LeaderboardEntry,
        )
        return LeaderboardResponse(
            entries=entries,
            current_user_entry=current_user_entry,
            total_participants=len(rows),
            total_users=len(rows),
        )
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise _leaderboard_http_error(exc, what="friends leaderboard") from exc


@router.get("/community", response_model=LeaderboardResponse)
def get_community_streak_leaderboard(
    community_id: str = Query(..., min_length=1),
    limit: int = Query(default=50, ge=1, le=1000),
    metric: Literal["score", "streak"] = Query(default="score"),
    profile_id: str = Depends(require_profile_id),
) -> LeaderboardResponse:
    if not can_view_community_leaderboard(profile_id, community_id):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Not a member of this community",
        )
    try:
        rows = supabase_db.fetch_community_streak_leaderboard(
            profile_id,
            community_id,
            limit=limit,
            metric=metric,
        )
        entries, current_user_entry, _total_participants = _split_leaderboard_rows(
            rows,
            limit=limit,
            entry_model=LeaderboardEntry,
        )
        return LeaderboardResponse(
            entries=entries,
            current_user_entry=current_user_entry,
            total_participants=len(rows),
            total_users=len(rows),
        )
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise _leaderboard_http_error(exc, what="community leaderboard") from exc


@router.get("/live", response_model=LiveWorkoutLeaderboardResponse)
def get_live_workout_leaderboard(
    limit: int = Query(default=50, ge=1, le=1000),
    profile_id: str = Depends(require_profile_id),
) -> LiveWorkoutLeaderboardResponse:
    try:
        rows = supabase_db.fetch_live_workout_leaderboard(profile_id, limit=limit)
        entries, current_user_entry, _total_participants = _split_leaderboard_rows(
            rows,
            limit=limit,
            entry_model=LiveWorkoutLeaderboardEntry,
        )
        return LiveWorkoutLeaderboardResponse(
            entries=entries, current_user_entry=current_user_entry
        )
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise _leaderboard_http_error(exc, what="live workout board") from exc


@router.get("/live/{target_user_id}/hop-in", response_model=LiveHopInResponse)
def get_live_hop_in_preview(
    target_user_id: str,
    profile_id: str = Depends(require_profile_id),
) -> LiveHopInResponse:
    target_id = target_user_id.strip()
    if not target_id:
        raise HTTPException(status_code=404, detail="User not found.")
    if target_id == profile_id:
        raise HTTPException(status_code=400, detail="You are already training.")
    try:
        payload = live_hop_in.resolve_live_hop_in(
            target_id,
            viewer_user_id=profile_id,
        )
        return LiveHopInResponse(**payload)
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500,
            detail=f"Failed to resolve hop-in workout: {exc}",
        ) from exc


@router.put("/live-visibility", response_model=LiveLeaderboardVisibilityResponse)
def update_live_leaderboard_visibility(
    body: LiveLeaderboardVisibilityRequest,
    profile_id: str = Depends(require_profile_id),
) -> LiveLeaderboardVisibilityResponse:
    try:
        visible = supabase_db.update_profile_show_on_live_leaderboard(
            profile_id,
            visible=body.visible,
        )
        return LiveLeaderboardVisibilityResponse(
            ok=True,
            show_on_live_leaderboard=visible,
        )
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500,
            detail=f"Failed to update live leaderboard visibility: {exc}",
        ) from exc


@router.put("/presence", status_code=status.HTTP_204_NO_CONTENT)
def upsert_active_workout_presence(
    body: ActiveWorkoutPresenceRequest,
    background_tasks: BackgroundTasks,
    profile_id: str = Depends(require_profile_id),
) -> None:
    try:
        went_live = _is_new_live_session(
            supabase_db.fetch_active_workout_presence(profile_id),
            body.started_at,
        )
        supabase_db.upsert_active_workout_presence(
            profile_id,
            title=body.title.strip(),
            started_at=body.started_at,
            is_paused=body.is_paused,
            exercise_count=body.exercise_count,
            completed_set_count=body.completed_set_count,
            total_set_count=body.total_set_count,
            current_exercise_name=body.current_exercise_name,
            current_set_number=body.current_set_number,
            paused_seconds=body.paused_seconds,
        )
        if went_live:
            background_tasks.add_task(
                friend_notifications.notify_friends_workout_started,
                profile_id,
                workout_title=body.title.strip(),
                started_at=body.started_at,
            )
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500, detail=f"Failed to update workout presence: {exc}"
        ) from exc


@router.delete("/presence", status_code=status.HTTP_204_NO_CONTENT)
def clear_active_workout_presence(
    profile_id: str = Depends(require_profile_id),
) -> None:
    try:
        supabase_db.clear_active_workout_presence(profile_id)
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500, detail=f"Failed to clear workout presence: {exc}"
        ) from exc
