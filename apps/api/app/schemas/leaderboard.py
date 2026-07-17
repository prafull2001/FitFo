from typing import List, Optional

from pydantic import BaseModel, Field


class LeaderboardEntry(BaseModel):
    rank: int
    user_id: str
    username: Optional[str] = None
    full_name: Optional[str] = None
    avatar_url: Optional[str] = None
    current_streak_days: int
    longest_streak_days: int
    total_workouts: int
    # All-time FitFo Score (plan adherence over history; rest days via days_per_week).
    # Returned on every row; ranking uses score or streak based on ?metric=.
    fitfo_score: int = 0
    is_current_user: bool = False
    last_workout_id: Optional[str] = None
    last_workout_title: Optional[str] = None
    last_workout_completed_at: Optional[str] = None
    last_workout_exercise_count: Optional[int] = None
    is_live: bool = False


class LeaderboardResponse(BaseModel):
    entries: List[LeaderboardEntry]
    # The caller's row when they rank outside the returned top list.
    current_user_entry: Optional[LeaderboardEntry] = None
    total_participants: int = 0
    total_users: int = 0


class LiveWorkoutLeaderboardEntry(BaseModel):
    rank: int
    user_id: str
    username: Optional[str] = None
    full_name: Optional[str] = None
    avatar_url: Optional[str] = None
    workout_title: str
    started_at: str
    is_paused: bool = False
    exercise_count: int = 0
    completed_set_count: int = 0
    total_set_count: int = 0
    elapsed_seconds: int = 0
    current_exercise_name: Optional[str] = None
    current_set_number: Optional[int] = None
    is_current_user: bool = False


class LiveWorkoutLeaderboardResponse(BaseModel):
    entries: List[LiveWorkoutLeaderboardEntry]
    current_user_entry: Optional[LiveWorkoutLeaderboardEntry] = None


class LiveLeaderboardVisibilityRequest(BaseModel):
    visible: bool


class LiveLeaderboardVisibilityResponse(BaseModel):
    ok: bool
    show_on_live_leaderboard: bool


class ActiveWorkoutPresenceRequest(BaseModel):
    title: str = Field(..., min_length=1, max_length=200)
    started_at: str
    is_paused: bool = False
    exercise_count: int = Field(default=0, ge=0)
    completed_set_count: int = Field(default=0, ge=0)
    total_set_count: int = Field(default=0, ge=0)
    current_exercise_name: Optional[str] = Field(default=None, max_length=200)
    current_set_number: Optional[int] = Field(default=None, ge=1, le=99)
    paused_seconds: int = Field(default=0, ge=0)


class LiveHopInResponse(BaseModel):
    user_id: str
    workout_title: str
    saved_workout_id: Optional[str] = None
    completed_workout_id: Optional[str] = None
    workout_plan: Optional[dict] = None
    can_hop_in: bool = False
    is_friend: bool = False
    host_group_id: Optional[str] = None
