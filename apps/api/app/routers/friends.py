from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, status

from app.routers.deps import require_profile_id
from app.schemas.friends import (
    FriendEntry,
    FriendProfileResponse,
    FriendRequestEntry,
    FriendRequestsResponse,
    FriendSavedWorkoutSummary,
    FriendWorkoutSummary,
    FriendsListResponse,
)
from app.schemas.leaderboard import LiveHopInResponse
from app.schemas.workout_persistence import CompletedWorkoutResponse, SavedWorkoutResponse
from app.services import (
    fitfo_score as fitfo_score_service,
    friend_notifications,
    freemium_limits,
    live_hop_in,
    member_workout_clone,
    schema_migrations,
    supabase_db,
)

router = APIRouter(prefix="/friends", tags=["friends"])

# Covers the 16-week contribution graph with a week of slack.
_PROFILE_HISTORY_DAYS = 120
_PROFILE_RECENT_WORKOUTS = 20
_PROFILE_SAVED_WORKOUTS = 50


def _member_attribution(profile: dict) -> str:
    username = str(profile.get("username") or "").strip().lstrip("@")
    if username:
        return f"@{username}"
    full_name = str(profile.get("full_name") or "").strip()
    if full_name:
        return full_name
    return "Member"


def _avg_session_fitfo_score(recent: list[dict]) -> int | None:
    scores = [
        int(row["fitfo_score"])
        for row in recent
        if row.get("fitfo_score") is not None
    ]
    if not scores:
        return None
    return round(sum(scores) / len(scores))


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


@router.get("/requests", response_model=FriendRequestsResponse)
def list_friend_requests(
    profile_id: str = Depends(require_profile_id),
) -> FriendRequestsResponse:
    try:
        payload = supabase_db.list_friend_requests(profile_id)
        return FriendRequestsResponse(
            incoming=[FriendRequestEntry(**row) for row in payload["incoming"]],
            outgoing=[FriendRequestEntry(**row) for row in payload["outgoing"]],
        )
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        if schema_migrations.is_missing_table_error(exc, "friend_requests"):
            raise HTTPException(
                status_code=503,
                detail=schema_migrations.missing_table_http_detail(
                    "friend_requests",
                    "111_friend_requests.sql",
                ),
            ) from exc
        raise HTTPException(
            status_code=500, detail=f"Failed to load friend requests: {exc}"
        ) from exc


@router.get("/{friend_user_id}/profile", response_model=FriendProfileResponse)
def get_friend_profile(
    friend_user_id: str,
    resolve_live_hop_in: bool = Query(default=False),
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
        saved = supabase_db.list_public_saved_workout_summaries(
            friend_id, limit=_PROFILE_SAVED_WORKOUTS
        )
        workout_dates = supabase_db.list_completed_workout_dates(
            friend_id, since_iso=since_iso
        )
        friend_status = supabase_db.get_friend_relationship_status(profile_id, friend_id)
        fitfo_all_time = 0
        try:
            fitfo_all_time = int(fitfo_score_service.compute_fitfo_score(friend_id).get("score") or 0)
        except Exception:
            fitfo_all_time = 0

        # Best-effort: a scoring hiccup should never break the profile view.
        fitfo_score: int | None = None
        try:
            score_result = fitfo_score_service.compute_fitfo_score(friend_id)
            raw_score = score_result.get("score")
            if raw_score is not None:
                fitfo_score = int(raw_score)
        except Exception:
            fitfo_score = None

        hop_in_payload: LiveHopInResponse | None = None
        if resolve_live_hop_in:
            try:
                hop_in_payload = LiveHopInResponse(
                    **live_hop_in.resolve_live_hop_in(
                        friend_id,
                        viewer_user_id=profile_id,
                    )
                )
            except Exception:
                hop_in_payload = None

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
            is_friend=friend_status == "friends",
            friend_status=friend_status,
            fitfo_score=fitfo_score,
            recent_workouts=[FriendWorkoutSummary(**row) for row in recent],
            saved_workouts=[FriendSavedWorkoutSummary(**row) for row in saved],
            avg_session_fitfo_score=_avg_session_fitfo_score(recent),
            fitfo_score_all_time=fitfo_all_time,
            workout_dates=workout_dates,
            live_hop_in=hop_in_payload,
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
def send_friend_request(
    friend_user_id: str,
    background_tasks: BackgroundTasks,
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
        freemium_limits.assert_can_add_friend(profile_id)
        result = supabase_db.create_friend_request(profile_id, friend_id)
        if result.get("status") == "pending":
            background_tasks.add_task(
                friend_notifications.notify_friend_request_received,
                friend_id,
                from_user_id=profile_id,
            )
    except HTTPException:
        raise
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        if schema_migrations.is_missing_table_error(exc, "friend_requests"):
            raise HTTPException(
                status_code=503,
                detail=schema_migrations.missing_table_http_detail(
                    "friend_requests",
                    "111_friend_requests.sql",
                ),
            ) from exc
        raise HTTPException(
            status_code=500, detail=f"Failed to send friend request: {exc}"
        ) from exc


@router.put("/requests/{from_user_id}/accept", status_code=status.HTTP_204_NO_CONTENT)
def accept_friend_request(
    from_user_id: str,
    profile_id: str = Depends(require_profile_id),
) -> None:
    sender_id = from_user_id.strip()
    if not sender_id:
        raise HTTPException(status_code=400, detail="Invalid friend request.")
    try:
        freemium_limits.assert_can_add_friend(profile_id)
        freemium_limits.assert_can_add_friend(sender_id)
        supabase_db.accept_friend_request(
            to_user_id=profile_id,
            from_user_id=sender_id,
        )
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500, detail=f"Failed to accept friend request: {exc}"
        ) from exc


@router.put("/requests/{from_user_id}/decline", status_code=status.HTTP_204_NO_CONTENT)
def decline_friend_request(
    from_user_id: str,
    profile_id: str = Depends(require_profile_id),
) -> None:
    sender_id = from_user_id.strip()
    if not sender_id:
        raise HTTPException(status_code=400, detail="Invalid friend request.")
    try:
        supabase_db.decline_friend_request(
            to_user_id=profile_id,
            from_user_id=sender_id,
        )
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500, detail=f"Failed to decline friend request: {exc}"
        ) from exc


@router.delete("/requests/{to_user_id}", status_code=status.HTTP_204_NO_CONTENT)
def cancel_friend_request(
    to_user_id: str,
    profile_id: str = Depends(require_profile_id),
) -> None:
    recipient_id = to_user_id.strip()
    if not recipient_id:
        raise HTTPException(status_code=400, detail="Invalid friend request.")
    try:
        supabase_db.cancel_friend_request(
            from_user_id=profile_id,
            to_user_id=recipient_id,
        )
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500, detail=f"Failed to cancel friend request: {exc}"
        ) from exc


@router.get(
    "/{friend_user_id}/completed-workouts/{completed_workout_id}",
    response_model=CompletedWorkoutResponse,
)
def view_member_completed_workout(
    friend_user_id: str,
    completed_workout_id: str,
    profile_id: str = Depends(require_profile_id),
) -> CompletedWorkoutResponse:
    owner_id = friend_user_id.strip()
    workout_id = completed_workout_id.strip()
    if not owner_id or not workout_id:
        raise HTTPException(status_code=404, detail="Workout not found.")
    if owner_id == profile_id:
        raise HTTPException(status_code=400, detail="Open this workout from your logs.")
    try:
        if supabase_db.get_profile_by_id(owner_id) is None:
            raise HTTPException(status_code=404, detail="Member not found.")
        row = supabase_db.get_member_completed_workout(owner_id, workout_id)
        return CompletedWorkoutResponse(**row)
    except HTTPException:
        raise
    except RuntimeError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500, detail=f"Failed to load workout: {exc}"
        ) from exc


@router.get(
    "/{friend_user_id}/saved-workouts/{saved_workout_id}",
    response_model=SavedWorkoutResponse,
)
def view_member_saved_workout(
    friend_user_id: str,
    saved_workout_id: str,
    profile_id: str = Depends(require_profile_id),
) -> SavedWorkoutResponse:
    owner_id = friend_user_id.strip()
    saved_id = saved_workout_id.strip()
    if not owner_id or not saved_id:
        raise HTTPException(status_code=404, detail="Workout not found.")
    if owner_id == profile_id:
        raise HTTPException(status_code=400, detail="Open this workout from your library.")
    try:
        if supabase_db.get_profile_by_id(owner_id) is None:
            raise HTTPException(status_code=404, detail="Member not found.")
        row = supabase_db.get_member_saved_workout(owner_id, saved_id)
        return SavedWorkoutResponse(**row)
    except HTTPException:
        raise
    except RuntimeError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500, detail=f"Failed to load workout: {exc}"
        ) from exc


@router.post(
    "/{friend_user_id}/saved-workouts/{saved_workout_id}/take",
    response_model=SavedWorkoutResponse,
    status_code=status.HTTP_201_CREATED,
)
def take_member_saved_workout(
    friend_user_id: str,
    saved_workout_id: str,
    profile_id: str = Depends(require_profile_id),
) -> SavedWorkoutResponse:
    owner_id = friend_user_id.strip()
    saved_id = saved_workout_id.strip()
    if not owner_id or not saved_id:
        raise HTTPException(status_code=404, detail="Workout not found.")
    if owner_id == profile_id:
        raise HTTPException(status_code=400, detail="This is already your workout.")
    try:
        if supabase_db.get_profile_by_id(owner_id) is None:
            raise HTTPException(status_code=404, detail="Member not found.")
        owner = supabase_db.get_profile_by_id(owner_id) or {}
        row = member_workout_clone.clone_saved_workout_for_user(
            owner_user_id=owner_id,
            saved_workout_id=saved_id,
            target_user_id=profile_id,
            attribution=_member_attribution(owner),
        )
        return SavedWorkoutResponse(**row)
    except HTTPException:
        raise
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500, detail=f"Failed to save workout: {exc}"
        ) from exc


@router.post(
    "/{friend_user_id}/completed-workouts/{completed_workout_id}/take",
    response_model=SavedWorkoutResponse,
    status_code=status.HTTP_201_CREATED,
)
def take_member_completed_workout(
    friend_user_id: str,
    completed_workout_id: str,
    profile_id: str = Depends(require_profile_id),
) -> SavedWorkoutResponse:
    owner_id = friend_user_id.strip()
    workout_id = completed_workout_id.strip()
    if not owner_id or not workout_id:
        raise HTTPException(status_code=404, detail="Workout not found.")
    if owner_id == profile_id:
        raise HTTPException(status_code=400, detail="This is already your workout.")
    try:
        owner = supabase_db.get_profile_by_id(owner_id)
        if owner is None:
            raise HTTPException(status_code=404, detail="Member not found.")
        row = member_workout_clone.clone_completed_workout_for_user(
            owner_user_id=owner_id,
            completed_workout_id=workout_id,
            target_user_id=profile_id,
            attribution=_member_attribution(owner),
        )
        return SavedWorkoutResponse(**row)
    except HTTPException:
        raise
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500, detail=f"Failed to save workout: {exc}"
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
