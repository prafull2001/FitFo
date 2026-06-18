from typing import Optional
from pydantic import BaseModel


class ExerciseResponse(BaseModel):
    id: str
    name: str
    coarse_group: str
    primary_muscles: list[str]
    secondary_muscles: list[str]
    equipment: list[str]
    movement: str
    default_sets: int
    default_reps: int
    default_rest_sec: int
    default_duration_sec: Optional[int]
    unilateral: bool
    image_key: Optional[str]
    updated_at: Optional[str]

    model_config = {"from_attributes": True}
