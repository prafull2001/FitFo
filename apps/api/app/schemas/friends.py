from typing import List, Optional

from pydantic import BaseModel

from app.schemas.leaderboard import LiveHopInResponse


class FriendEntry(BaseModel):
    user_id: str
    username: Optional[str] = None
    full_name: Optional[str] = None
    avatar_url: Optional[str] = None
    created_at: Optional[str] = None


class FriendsListResponse(BaseModel):
    friends: List[FriendEntry]


class FriendRequestEntry(BaseModel):
    from_user_id: str
    to_user_id: str
    username: Optional[str] = None
    full_name: Optional[str] = None
    avatar_url: Optional[str] = None
    status: str = "pending"
    created_at: Optional[str] = None


class FriendRequestsResponse(BaseModel):
    incoming: List[FriendRequestEntry]
    outgoing: List[FriendRequestEntry]


class FriendRelationshipStatus(BaseModel):
    status: str
    # none | friends | request_sent | request_received


class FriendWorkoutSummary(BaseModel):
    id: str
    title: str
    completed_at: Optional[str] = None
    exercise_count: int = 0
    fitfo_score: Optional[int] = None


class FriendSavedWorkoutSummary(BaseModel):
    id: str
    title: str
    saved_at: Optional[str] = None
    exercise_count: int = 0
    source_url: Optional[str] = None


class FriendProfileResponse(BaseModel):
    user_id: str
    username: Optional[str] = None
    full_name: Optional[str] = None
    avatar_url: Optional[str] = None
    rank: Optional[int] = None
    total_participants: int = 0
    current_streak_days: int = 0
    longest_streak_days: int = 0
    total_workouts: int = 0
    is_friend: bool = False
    friend_status: str = "none"
    # All-time FitFo Score (plan adherence). None when it can't be computed.
    fitfo_score: Optional[int] = None
    recent_workouts: List[FriendWorkoutSummary] = []
    saved_workouts: List[FriendSavedWorkoutSummary] = []
    avg_session_fitfo_score: Optional[int] = None
    fitfo_score_all_time: int = 0
    # completed_at timestamps for the contribution graph (recent first).
    workout_dates: List[str] = []
    live_hop_in: Optional[LiveHopInResponse] = None
