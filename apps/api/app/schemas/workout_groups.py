from __future__ import annotations

from typing import Any, Dict, List, Optional

from pydantic import BaseModel, Field


class WorkoutGroupCreateRequest(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    workout_plan: Optional[Dict[str, Any]] = None
    saved_workout_id: Optional[str] = None
    friend_user_ids: List[str] = Field(default_factory=list, max_length=19)


class WorkoutGroupParticipantResponse(BaseModel):
    user_id: str
    username: Optional[str] = None
    full_name: Optional[str] = None
    avatar_url: Optional[str] = None
    joined_at: Optional[str] = None
    current_exercise_name: Optional[str] = None
    current_set_number: Optional[int] = None
    completed_set_count: int = 0
    total_set_count: int = 0
    is_paused: bool = False
    last_seen_at: Optional[str] = None
    is_host: bool = False


class WorkoutGroupMessageResponse(BaseModel):
    id: str
    user_id: str
    username: Optional[str] = None
    full_name: Optional[str] = None
    avatar_url: Optional[str] = None
    body: str
    created_at: str


class WorkoutGroupResponse(BaseModel):
    id: str
    host_user_id: str
    title: str
    status: str
    max_participants: int = 20
    created_at: Optional[str] = None
    workout_plan: Optional[Dict[str, Any]] = None
    saved_workout_id: Optional[str] = None
    participants: List[WorkoutGroupParticipantResponse] = Field(default_factory=list)
    messages: List[WorkoutGroupMessageResponse] = Field(default_factory=list)


class WorkoutGroupPresenceRequest(BaseModel):
    current_exercise_name: Optional[str] = Field(default=None, max_length=200)
    current_set_number: Optional[int] = Field(default=None, ge=1, le=99)
    completed_set_count: int = Field(default=0, ge=0)
    total_set_count: int = Field(default=0, ge=0)
    is_paused: bool = False


class WorkoutGroupMessageCreateRequest(BaseModel):
    body: str = Field(min_length=1, max_length=500)
