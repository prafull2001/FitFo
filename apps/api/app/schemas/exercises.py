from typing import Any, Optional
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
