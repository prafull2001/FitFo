from typing import List, Literal, Optional

from pydantic import BaseModel, Field

ChallengeScope = Literal["micro_friends", "macro_public"]
ChallengeLogicMode = Literal["competitive_race", "collaborative_coop"]
ChallengeMetricType = Literal[
    "workout_count", "exercise_pr", "total_volume", "total_reps"
]
ChallengeStatus = Literal["pending", "active", "completed", "archived"]
ParticipantInviteStatus = Literal["pending", "accepted", "declined", "removed"]
VerificationStatus = Literal["pending_peer_vote", "approved", "rejected"]
VoteValue = Literal["approve", "reject"]


class ChallengeUserSummary(BaseModel):
    user_id: str
    username: Optional[str] = None
    full_name: Optional[str] = None
    avatar_url: Optional[str] = None


class ChallengeParticipantResponse(BaseModel):
    user_id: str
    role: str
    invite_status: str
    current_value: float = 0
    baseline_value: Optional[float] = None
    hit_target: bool = False
    user: Optional[ChallengeUserSummary] = None


class VerificationVoteSummary(BaseModel):
    approve: int = 0
    reject: int = 0
    my_vote: Optional[VoteValue] = None


class VerificationPostResponse(BaseModel):
    id: str
    user_id: str
    media_url: str
    media_type: str
    caption: Optional[str] = None
    claimed_value: Optional[float] = None
    status: VerificationStatus
    votes: VerificationVoteSummary
    created_at: Optional[str] = None
    user: Optional[ChallengeUserSummary] = None


class ChallengeMessageResponse(BaseModel):
    id: str
    user_id: str
    body: str
    verification_post_id: Optional[str] = None
    created_at: Optional[str] = None
    user: Optional[ChallengeUserSummary] = None


class ChallengeResponse(BaseModel):
    id: str
    host_id: str
    title: str
    scope: ChallengeScope
    logic_mode: ChallengeLogicMode
    metric_type: ChallengeMetricType
    # Exercises this challenge tracks. Empty = any/all (best across any lift for
    # exercise_pr; all logged volume for total_volume).
    target_exercises: List[str] = []
    target_value: Optional[float] = None
    start_at: Optional[str] = None
    end_at: Optional[str] = None
    verification_required: bool = False
    consequence_text: Optional[str] = None
    group_progress: float = 0
    status: ChallengeStatus
    winner_user_id: Optional[str] = None
    completed_at: Optional[str] = None
    created_at: Optional[str] = None
    participants: List[ChallengeParticipantResponse] = []
    viewer_role: Optional[str] = None


class ChallengeDetailResponse(ChallengeResponse):
    verification_posts: List[VerificationPostResponse] = []
    messages: List[ChallengeMessageResponse] = []


class ChallengeListResponse(BaseModel):
    challenges: List[ChallengeResponse]
    hosted_count: int
    joined_count: int
    create_limit: Optional[int] = None
    join_limit: Optional[int] = None
    can_create: bool
    can_join: bool


class ChallengeCreateRequest(BaseModel):
    title: str = Field(..., min_length=1, max_length=120)
    logic_mode: ChallengeLogicMode = "competitive_race"
    metric_type: ChallengeMetricType
    target_exercises: List[str] = Field(default_factory=list, max_length=20)
    target_value: Optional[float] = Field(default=None, gt=0, le=1_000_000)
    # Optional scheduled start (ISO datetime). Omitted/past = starts now; a
    # future value creates the challenge as `pending` with a visible start day
    # (the engine promotes it to active once the window opens).
    start_at: Optional[str] = None
    end_at: Optional[str] = None
    verification_required: bool = False
    consequence_text: Optional[str] = Field(default=None, max_length=280)
    participant_user_ids: List[str] = Field(default_factory=list, max_length=50)


class ChallengeMessageCreateRequest(BaseModel):
    body: str = Field(..., min_length=1, max_length=2000)
    verification_post_id: Optional[str] = None


class VerificationVoteRequest(BaseModel):
    vote: VoteValue
