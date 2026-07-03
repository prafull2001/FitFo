from typing import List, Optional

from pydantic import BaseModel


class LeaderboardEntry(BaseModel):
    rank: int
    user_id: str
    username: Optional[str] = None
    full_name: Optional[str] = None
    avatar_url: Optional[str] = None
    exercise_name: str
    weight_lbs: float
    reps: Optional[int] = None
    estimated_one_rm_lbs: float
    recorded_at: str
    is_current_user: bool = False


class LeaderboardResponse(BaseModel):
    entries: List[LeaderboardEntry]
    # The caller's row when they rank outside the returned top list.
    current_user_entry: Optional[LeaderboardEntry] = None
