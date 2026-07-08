from typing import List, Optional

from pydantic import BaseModel


class FriendEntry(BaseModel):
    user_id: str
    username: Optional[str] = None
    full_name: Optional[str] = None
    avatar_url: Optional[str] = None
    created_at: Optional[str] = None


class FriendsListResponse(BaseModel):
    friends: List[FriendEntry]


class FriendWorkoutSummary(BaseModel):
    id: str
    title: str
    completed_at: Optional[str] = None
    exercise_count: int = 0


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
    recent_workouts: List[FriendWorkoutSummary] = []
    # completed_at timestamps for the contribution graph (recent first).
    workout_dates: List[str] = []
