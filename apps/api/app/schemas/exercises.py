from typing import Any, Optional
from pydantic import BaseModel, Field


class ExerciseIdentifyCandidateResponse(BaseModel):
    exercise_id: str
    name: str
    confidence: float = Field(ge=0.0, le=1.0)
    method: str


class ExerciseIdentifyFromPhotoResponse(BaseModel):
    candidates: list[ExerciseIdentifyCandidateResponse]
    equipment_label: Optional[str] = None
    vision_confidence: float = Field(default=0.0, ge=0.0, le=1.0)


class ReadWeightFromPhotoResponse(BaseModel):
    weight: Optional[float] = Field(default=None, gt=0)
    unit: Optional[str] = None
    confidence: float = Field(default=0.0, ge=0.0, le=1.0)
    label: Optional[str] = None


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
    default_duration_sec: Optional[int] = None
    unilateral: bool
    image_key: Optional[str] = None
    updated_at: Optional[str] = None
    # Form guide metadata
    benefits: list[str] = []
    step_instructions: list[dict[str, Any]] = []
    common_mistakes: list[str] = []
    about: Optional[str] = None
    # Media paths (stored in DB)
    poster_path: Optional[str] = None
    animation_path: Optional[str] = None
    # Media URLs (computed by API from EXERCISE_MEDIA_BASE_URL + path)
    poster_url: Optional[str] = None
    animation_url: Optional[str] = None
    media_provider: Optional[str] = None
    media_match_quality: Optional[str] = None
    media_canonical_name: Optional[str] = None
    catalog_source: Optional[str] = None
    catalog_visible: bool = False

    model_config = {"from_attributes": True}
