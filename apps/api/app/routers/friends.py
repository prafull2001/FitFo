from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, status

from app.routers.deps import require_profile_id
from app.schemas.friends import (
    FriendEntry,
    FriendProfileResponse,
    FriendsListResponse,
    FriendWorkoutSummary,
)
from app.services import supabase_db

router = APIRouter(prefix="/friends", tags=["friends"])

# Covers the 16-week contribution graph with a week of slack.
_PROFILE_HISTORY_DAYS = 120
_PROFILE_RECENT_WORKOUTS = 20


@router.get("", response_model=FriendsListResponse)
def list_friends(
    profile_id: str = Depends(require_profile_id),
) -> FriendsListResponse:
    try:
        rows = supabase_db.list_user_friends(profile_id)
        return FriendsListResponse(friends=[FriendEntry(**row) for row in rows])
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500, detail=f"Failed to load friends: {exc}"
        ) from exc


@router.get("/{friend_user_id}/profile", response_model=FriendProfileResponse)
def get_friend_profile(
    friend_user_id: str,
    profile_id: str = Depends(require_profile_id),
) -> FriendProfileResponse:
    """Public profile summary for another member: streak stats, rank, and
    recent workout history — the view behind leaderboard/friend-list taps."""
    friend_id = friend_user_id.strip()
    if not friend_id:
        raise HTTPException(status_code=404, detail="Member not found.")
    try:
        profile = supabase_db.get_profile_by_id(friend_id)
        if profile is None:
            raise HTTPException(status_code=404, detail="Member not found.")

        rank = None
        total_participants = 0
        current_streak = 0
        longest_streak = 0
        total_workouts = 0
        # The leaderboard RPC always includes the requested user's own row,
        # so limit=1 gives their rank + streak stats in one call. Users with
        # no completed workouts simply have no row.
        for row in supabase_db.fetch_streak_leaderboard(friend_id, limit=1):
            if not row.get("is_current_user"):
                continue
            rank = int(row.get("rank") or 0) or None
            total_participants = int(row.get("total_participants") or 0)
            current_streak = int(row.get("current_streak_days") or 0)
            longest_streak = int(row.get("longest_streak_days") or 0)
            total_workouts = int(row.get("total_workouts") or 0)
            break

        since_iso = (
            datetime.now(timezone.utc) - timedelta(days=_PROFILE_HISTORY_DAYS)
        ).isoformat()
        recent = supabase_db.list_completed_workout_summaries(
            friend_id, limit=_PROFILE_RECENT_WORKOUTS
        )
        workout_dates = supabase_db.list_completed_workout_dates(
            friend_id, since_iso=since_iso
        )

        return FriendProfileResponse(
            user_id=friend_id,
            username=profile.get("username"),
            full_name=profile.get("full_name"),
            avatar_url=profile.get("avatar_url"),
            rank=rank,
            total_participants=total_participants,
            current_streak_days=current_streak,
            longest_streak_days=longest_streak,
            total_workouts=total_workouts,
            is_friend=supabase_db.is_user_friend(profile_id, friend_id),
            recent_workouts=[FriendWorkoutSummary(**row) for row in recent],
            workout_dates=workout_dates,
        )
    except HTTPException:
        raise
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500, detail=f"Failed to load member profile: {exc}"
        ) from exc


@router.put("/{friend_user_id}", status_code=status.HTTP_204_NO_CONTENT)
def add_friend(
    friend_user_id: str,
    profile_id: str = Depends(require_profile_id),
) -> None:
    friend_id = friend_user_id.strip()
    if not friend_id or friend_id == profile_id:
        raise HTTPException(
            status_code=400, detail="Pick another member to add as a friend."
        )
    try:
        if supabase_db.get_profile_by_id(friend_id) is None:
            raise HTTPException(status_code=404, detail="Member not found.")
        supabase_db.add_user_friend(profile_id, friend_id)
    except HTTPException:
        raise
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500, detail=f"Failed to add friend: {exc}"
        ) from exc


@router.delete("/{friend_user_id}", status_code=status.HTTP_204_NO_CONTENT)
def remove_friend(
    friend_user_id: str,
    profile_id: str = Depends(require_profile_id),
) -> None:
    try:
        supabase_db.remove_user_friend(profile_id, friend_user_id.strip())
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500, detail=f"Failed to remove friend: {exc}"
        ) from exc
