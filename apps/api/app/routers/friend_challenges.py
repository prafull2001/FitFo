from __future__ import annotations

from typing import Any, Dict, List, Optional

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, status

from app.routers.deps import require_profile_id
from app.schemas.friend_challenges import (
    FriendChallengeCreateRequest,
    FriendChallengeListResponse,
    FriendChallengeProgress,
    FriendChallengeResponse,
    FriendChallengeUserSummary,
    WorkoutTogetherInviteRequest,
)
from app.services import (
    fitfo_pro_access,
    freemium_limits,
    friend_challenge_engine,
    friend_notifications,
    supabase_db,
)

router = APIRouter(prefix="/friend-challenges", tags=["friend-challenges"])


def _user_summary(user_id: str) -> Optional[FriendChallengeUserSummary]:
    profile = supabase_db.get_profile_by_id(user_id)
    if profile is None:
        return None
    return FriendChallengeUserSummary(
        user_id=user_id,
        username=profile.get("username"),
        full_name=profile.get("full_name"),
        avatar_url=profile.get("avatar_url"),
    )


def _serialize_challenge(
    row: Dict[str, Any],
    *,
    viewer_id: str,
) -> FriendChallengeResponse:
    challenger_id = str(row.get("challenger_user_id") or "")
    challenged_id = str(row.get("challenged_user_id") or "")
    if viewer_id == challenger_id:
        viewer_role = "challenger"
    elif viewer_id == challenged_id:
        viewer_role = "challenged"
    else:
        viewer_role = "observer"

    return FriendChallengeResponse(
        id=str(row["id"]),
        challenger_user_id=challenger_id,
        challenged_user_id=challenged_id,
        challenge_type=row["challenge_type"],
        status=row["status"],
        exercise_name=row.get("exercise_name"),
        target_weight_lbs=row.get("target_weight_lbs"),
        target_percent_increase=row.get("target_percent_increase"),
        challenger_baseline_weight_lbs=row.get("challenger_baseline_weight_lbs"),
        challenged_baseline_weight_lbs=row.get("challenged_baseline_weight_lbs"),
        challenger_progress=FriendChallengeProgress(
            **friend_challenge_engine.normalize_progress(row.get("challenger_progress"))
        ),
        challenged_progress=FriendChallengeProgress(
            **friend_challenge_engine.normalize_progress(row.get("challenged_progress"))
        ),
        winner_user_id=row.get("winner_user_id"),
        message=row.get("message"),
        starts_at=row.get("starts_at"),
        ends_at=row.get("ends_at"),
        completed_at=row.get("completed_at"),
        created_at=row.get("created_at"),
        updated_at=row.get("updated_at"),
        challenger=_user_summary(challenger_id),
        challenged=_user_summary(challenged_id),
        viewer_role=viewer_role,
    )


def _can_send_more(profile_id: str) -> tuple[int, Optional[int], bool]:
    sent_count = supabase_db.count_friend_challenges_sent(profile_id)
    profile = supabase_db.get_profile_by_id(profile_id)
    if profile and fitfo_pro_access.profile_has_fitfo_pro_access(profile):
        return sent_count, None, True
    limit = freemium_limits.FREE_FRIEND_CHALLENGES_SENT
    return sent_count, limit, sent_count < limit


@router.get("", response_model=FriendChallengeListResponse)
def list_friend_challenges(
    profile_id: str = Depends(require_profile_id),
) -> FriendChallengeListResponse:
    try:
        friend_challenge_engine.refresh_user_challenges(profile_id)
        rows = supabase_db.list_friend_challenges_for_user(profile_id)
        sent_count, sent_limit, can_send_more = _can_send_more(profile_id)
        return FriendChallengeListResponse(
            challenges=[_serialize_challenge(row, viewer_id=profile_id) for row in rows],
            sent_count=sent_count,
            sent_limit=sent_limit,
            can_send_more=can_send_more,
        )
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500,
            detail=f"Failed to load friend challenges: {exc}",
        ) from exc


@router.post("", response_model=FriendChallengeResponse, status_code=status.HTTP_201_CREATED)
def create_friend_challenge(
    body: FriendChallengeCreateRequest,
    background_tasks: BackgroundTasks,
    profile_id: str = Depends(require_profile_id),
) -> FriendChallengeResponse:
    challenged_id = body.challenged_user_id.strip()
    if not challenged_id or challenged_id == profile_id:
        raise HTTPException(
            status_code=400,
            detail="Pick a friend to challenge.",
        )
    try:
        if supabase_db.get_profile_by_id(challenged_id) is None:
            raise HTTPException(status_code=404, detail="Member not found.")
        if not supabase_db.is_user_friend(profile_id, challenged_id):
            raise HTTPException(
                status_code=400,
                detail="Add them as a friend before sending a challenge.",
            )

        freemium_limits.assert_can_send_friend_challenge(profile_id)

        payload = body.model_dump(exclude_none=True)
        payload["challenger_user_id"] = profile_id
        payload["challenged_user_id"] = challenged_id
        payload["status"] = "pending"
        friend_challenge_engine.validate_create_payload(payload)

        row = supabase_db.create_friend_challenge(payload)
        background_tasks.add_task(
            friend_notifications.notify_friend_challenge_received,
            profile_id,
            challenged_id,
            str(row["id"]),
            body.challenge_type,
        )
        return _serialize_challenge(row, viewer_id=profile_id)
    except HTTPException:
        raise
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500,
            detail=f"Failed to create friend challenge: {exc}",
        ) from exc


@router.put("/{challenge_id}/accept", response_model=FriendChallengeResponse)
def accept_friend_challenge(
    challenge_id: str,
    profile_id: str = Depends(require_profile_id),
) -> FriendChallengeResponse:
    try:
        row = supabase_db.get_friend_challenge(challenge_id.strip())
        if row is None:
            raise HTTPException(status_code=404, detail="Challenge not found.")
        if str(row.get("challenged_user_id")) != profile_id:
            raise HTTPException(status_code=403, detail="Only the challenged friend can accept.")
        if str(row.get("status")) != "pending":
            raise HTTPException(status_code=400, detail="This challenge is no longer pending.")

        patch = friend_challenge_engine.build_accept_patch(row)
        updated = supabase_db.update_friend_challenge(str(row["id"]), patch)
        refreshed = friend_challenge_engine.refresh_challenge_row(updated)
        return _serialize_challenge(refreshed, viewer_id=profile_id)
    except HTTPException:
        raise
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500,
            detail=f"Failed to accept friend challenge: {exc}",
        ) from exc


@router.put("/{challenge_id}/decline", response_model=FriendChallengeResponse)
def decline_friend_challenge(
    challenge_id: str,
    profile_id: str = Depends(require_profile_id),
) -> FriendChallengeResponse:
    try:
        row = supabase_db.get_friend_challenge(challenge_id.strip())
        if row is None:
            raise HTTPException(status_code=404, detail="Challenge not found.")
        if str(row.get("challenged_user_id")) != profile_id:
            raise HTTPException(status_code=403, detail="Only the challenged friend can decline.")
        if str(row.get("status")) != "pending":
            raise HTTPException(status_code=400, detail="This challenge is no longer pending.")

        updated = supabase_db.update_friend_challenge(
            str(row["id"]),
            {"status": "declined"},
        )
        return _serialize_challenge(updated, viewer_id=profile_id)
    except HTTPException:
        raise
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500,
            detail=f"Failed to decline friend challenge: {exc}",
        ) from exc


@router.post("/workout-together/invite", status_code=status.HTTP_204_NO_CONTENT)
def invite_friends_workout_together(
    body: WorkoutTogetherInviteRequest,
    background_tasks: BackgroundTasks,
    profile_id: str = Depends(require_profile_id),
) -> None:
    try:
        friend_ids = [friend_id.strip() for friend_id in body.friend_user_ids if friend_id.strip()]
        if not friend_ids:
            raise HTTPException(status_code=400, detail="Pick at least one friend.")
        valid_ids: List[str] = []
        for friend_id in friend_ids:
            if friend_id == profile_id:
                continue
            if not supabase_db.is_user_friend(profile_id, friend_id):
                continue
            valid_ids.append(friend_id)
        if not valid_ids:
            raise HTTPException(
                status_code=400,
                detail="Pick friends you've already added.",
            )
        background_tasks.add_task(
            friend_notifications.notify_friends_workout_together_invite,
            profile_id,
            valid_ids,
            body.workout_title,
        )
    except HTTPException:
        raise
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500,
            detail=f"Failed to invite friends: {exc}",
        ) from exc
