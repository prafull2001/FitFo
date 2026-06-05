from __future__ import annotations

from typing import Literal, Optional

from fastapi import APIRouter, Depends
from pydantic import BaseModel

from app.routers.deps import require_profile_id
from app.services import creator_codes

router = APIRouter(prefix="/billing", tags=["billing"])


class CreatorCodeValidateRequest(BaseModel):
    code: str


class CreatorCodeValidateResponse(BaseModel):
    valid: bool
    code: str
    offering_id: Optional[str] = None
    expires_at: Optional[str] = None
    reason: Optional[Literal["expired", "unknown", "not_configured"]] = None


@router.post("/creator-code/validate", response_model=CreatorCodeValidateResponse)
def validate_creator_code(
    body: CreatorCodeValidateRequest,
    profile_id: str = Depends(require_profile_id),
) -> CreatorCodeValidateResponse:
    _ = profile_id
    result = creator_codes.validate_creator_code(body.code)
    return CreatorCodeValidateResponse(
        valid=result.valid,
        code=result.code,
        offering_id=result.offering_id,
        expires_at=result.expires_at,
        reason=result.reason,
    )
