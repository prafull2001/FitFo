"""Request/response contracts for /fitfo/v1/goals and /fitfo/v1/plans.

FitFo owns meal count/slots — we never invent meal objects. See the plan's
"Input / output (contract)" section for the shape this mirrors.
"""

from typing import Any, Dict, List, Optional

from pydantic import BaseModel, Field, model_validator


# ---------------------------------------------------------------------------
# Shared client identity
# ---------------------------------------------------------------------------

class ClientTargets(BaseModel):
    """Precomputed targets FitFo may supply instead of asking us to compute them."""

    calories: float
    protein_g: float
    carbs_g: float
    fat_g: float
    water_oz: Optional[float] = None
    goals_policy_version: str


class ClientBody(BaseModel):
    weight_lbs: Optional[float] = None
    height_inches: Optional[float] = None
    age: Optional[float] = None
    sex: Optional[str] = None
    days_per_week: Optional[int] = None
    goal: Optional[str] = None


class Meal(BaseModel):
    meal_id: str
    slot: str
    notes: Optional[str] = None


class Day(BaseModel):
    day: str
    training_day: Optional[bool] = None
    meals: List[Meal] = Field(default_factory=list)


class WeeklyProgram(BaseModel):
    week_start: str
    days: List[Day] = Field(default_factory=list)


class ClientRequest(BaseModel):
    client_id: str
    body: Optional[ClientBody] = None
    targets: Optional[ClientTargets] = None
    meals_per_day: Optional[int] = None
    food_restrictions: List[str] = Field(default_factory=list)
    health_conditions: List[str] = Field(default_factory=list)
    weekly_programs: List[WeeklyProgram] = Field(default_factory=list)

    @model_validator(mode="after")
    def _require_body_or_targets(self):
        if self.body is None and self.targets is None:
            raise ValueError("client must supply either 'body' or 'targets'")
        return self


# ---------------------------------------------------------------------------
# /fitfo/v1/goals
# ---------------------------------------------------------------------------

class GoalsRequest(BaseModel):
    clients: List[ClientRequest] = Field(..., min_length=1)


class MacroSplit(BaseModel):
    slot: str
    calories: float
    protein_g: float
    carbs_g: float
    fat_g: float


class ClientGoals(BaseModel):
    client_id: str
    calories: float
    protein_g: float
    carbs_g: float
    fat_g: float
    water_oz: float
    bmr: float
    maintenance_calories: float
    activity_multiplier: float
    goals_policy_version: str
    suggested_split: Optional[List[MacroSplit]] = None
    error: Optional[str] = None


class GoalsResponse(BaseModel):
    goals_policy_version: str
    clients: List[ClientGoals]


# ---------------------------------------------------------------------------
# /fitfo/v1/plans
# ---------------------------------------------------------------------------

class PlansRequest(BaseModel):
    clients: List[ClientRequest] = Field(..., min_length=1)
    idempotency_key: Optional[str] = None


class PlansAcceptedResponse(BaseModel):
    job_id: str
    status: str = "queued"


class JobProgress(BaseModel):
    total_clients: int = 0
    completed_clients: int = 0
    total_buckets: int = 0
    completed_buckets: int = 0
    llm_calls_used: int = 0
    llm_calls_budget: int = 0


class JobStatusResponse(BaseModel):
    job_id: str
    status: str
    progress: JobProgress
    created_at: str
    updated_at: str
    completed_at: Optional[str] = None


class JobError(BaseModel):
    client_id: Optional[str] = None
    day: Optional[str] = None
    meal_id: Optional[str] = None
    stage: str
    detail: str


class JobResultResponse(BaseModel):
    job_id: str
    status: str
    clients: List[Dict[str, Any]] = Field(default_factory=list)
    errors: List[JobError] = Field(default_factory=list)
