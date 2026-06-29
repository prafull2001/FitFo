from typing import Literal, Optional

from pydantic import BaseModel, Field

InstagramLookupStatus = Literal["valid", "invalid", "unavailable"]
InstagramProfileStatus = Literal["none", "valid", "invalid", "unavailable"]


class InstagramLookupRequest(BaseModel):
    username: str = Field(..., min_length=1, max_length=120)


class InstagramLookupResponse(BaseModel):
    status: InstagramLookupStatus
    username: str
    reason: Optional[str] = None
    display_name: Optional[str] = None
    profile_picture_url: Optional[str] = None
    followers_count: Optional[int] = None
    following_count: Optional[int] = None
    posts_count: Optional[int] = None
    bio: Optional[str] = None
    is_private: Optional[bool] = None
    is_verified_on_instagram: Optional[bool] = None
    source: Optional[str] = None
