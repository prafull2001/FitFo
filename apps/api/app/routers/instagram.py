from fastapi import APIRouter, Depends
from fastapi.responses import JSONResponse

from app.routers.deps import require_access_payload
from app.schemas.instagram import InstagramLookupRequest, InstagramLookupResponse
from app.services import instagram_lookup

router = APIRouter(prefix="/instagram", tags=["instagram"])


@router.post("/lookup", response_model=InstagramLookupResponse)
async def lookup_instagram(
    body: InstagramLookupRequest,
    _payload: dict = Depends(require_access_payload),
) -> InstagramLookupResponse | JSONResponse:
    """Check whether an Instagram username exists and return public profile info.

    This validates format + public existence only — it does **not** prove the
    caller owns the account.
    """
    result = await instagram_lookup.lookup_instagram_username(body.username)
    response_status = result.get("status")
    if response_status == "invalid" and result.get("reason") == "invalid_format":
        return JSONResponse(status_code=400, content=result)
    if response_status == "invalid" and result.get("reason") == "account_not_found":
        return JSONResponse(status_code=404, content=result)
    return InstagramLookupResponse(**result)
