from typing import Literal, Optional

from pydantic import BaseModel, Field

FriendChallengeType = Literal[
    "workout_count_week",
    "exercise_pr_percent",
    "exercise_weight",
    "workout_together",
]
FriendChallengeStatus = Literal[
    "pending",
    "active",
    "completed",
    "declined",
    "expired",
    "cancelled",
]


class FriendChallengeUserSummary(BaseModel):
    user_id: str
    username: Optional[str] = None
    full_name: Optional[str] = None
    avatar_url: Optional[str] = None


class FriendChallengeProgress(BaseModel):
    workout_count: int = 0
    best_weight_lbs: Optional[float] = None
    target_weight_lbs: Optional[float] = None
    hit_target: bool = False


class FriendChallengeResponse(BaseModel):
    id: str
    challenger_user_id: str
    challenged_user_id: str
    challenge_type: FriendChallengeType
    status: FriendChallengeStatus
    exercise_name: Optional[str] = None
    target_weight_lbs: Optional[float] = None
    target_percent_increase: Optional[float] = None
    challenger_baseline_weight_lbs: Optional[float] = None
    challenged_baseline_weight_lbs: Optional[float] = None
    challenger_progress: FriendChallengeProgress
    challenged_progress: FriendChallengeProgress
    winner_user_id: Optional[str] = None
    message: Optional[str] = None
    starts_at: Optional[str] = None
    ends_at: Optional[str] = None
    completed_at: Optional[str] = None
    created_at: Optional[str] = None
    updated_at: Optional[str] = None
    challenger: Optional[FriendChallengeUserSummary] = None
    challenged: Optional[FriendChallengeUserSummary] = None
    viewer_role: Optional[Literal["challenger", "challenged", "observer"]] = None


class FriendChallengeListResponse(BaseModel):
    challenges: list[FriendChallengeResponse]
    sent_count: int
    sent_limit: Optional[int] = None
    can_send_more: bool


class FriendChallengeCreateRequest(BaseModel):
    challenged_user_id: str = Field(..., min_length=1)
    challenge_type: FriendChallengeType
    exercise_name: Optional[str] = Field(default=None, max_length=120)
    target_weight_lbs: Optional[float] = Field(default=None, gt=0, le=1500)
    target_percent_increase: Optional[float] = Field(default=None, gt=0, le=200)
    message: Optional[str] = Field(default=None, max_length=280)


class WorkoutTogetherInviteRequest(BaseModel):
    friend_user_ids: list[str] = Field(..., min_length=1, max_length=20)
    workout_title: Optional[str] = Field(default=None, max_length=120)
