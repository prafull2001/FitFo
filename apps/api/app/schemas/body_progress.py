from typing import Literal, Optional

from pydantic import BaseModel, Field

BodyProgressMetric = Literal["weight", "waist", "bmi"]


class BodyWaistEntryCreateRequest(BaseModel):
    waist_in: float = Field(..., gt=0, le=100)


class BodyWaistEntryResponse(BaseModel):
    id: str
    user_id: str
    waist_in: float
    source: str
    recorded_at: str
    created_at: Optional[str] = None
    updated_at: Optional[str] = None


class BodyProgressGoalUpsertRequest(BaseModel):
    metric: BodyProgressMetric
    target_value: float = Field(..., gt=0, le=1000)


class BodyProgressGoalResponse(BaseModel):
    id: str
    user_id: str
    metric: BodyProgressMetric
    target_value: float
    created_at: Optional[str] = None
    updated_at: Optional[str] = None
