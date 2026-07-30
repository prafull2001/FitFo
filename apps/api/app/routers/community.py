"""Free community API — the app-wide social layer.

Thin HTTP layer over `services.community`. Every route requires an authenticated
FitFo profile and auto-joins the caller on first touch, so the mobile client can
open the community with zero setup. See sql/152_free_community.sql.
"""

from __future__ import annotations

from typing import Any, Dict, List, Optional

from fastapi import (
    APIRouter,
    BackgroundTasks,
    Depends,
    File,
    HTTPException,
    Query,
    UploadFile,
    status,
)
from pydantic import BaseModel, Field

from app.routers.deps import require_profile_id
from app.services import (
    community,
    community_chat,
    community_notifications,
    member_locations,
    posthog_server,
    supabase_db,
)
from app.services.schema_migrations import (
    is_missing_table_error,
    missing_table_http_detail,
)

router = APIRouter(prefix="/community", tags=["community"])

_MIGRATION_FILE = "152_free_community.sql"
_CHAT_MIGRATION_FILE = "176_community_chat.sql"
_SOCIAL_MIGRATION_FILE = "210_viral_social_feed.sql"


def _guard(exc: Exception) -> None:
    """Re-raise DB 'table missing' as a clean 503 with the migration hint."""
    if is_missing_table_error(exc, "community_"):
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=missing_table_http_detail("community_*", _MIGRATION_FILE),
        ) from exc


# --- request models --------------------------------------------------------

class JoinRequest(BaseModel):
    interests: List[str] = Field(default_factory=list)


class PostPlace(BaseModel):
    """Optional general location pin on a post. Coordinates are coarsened
    server-side before storage — see app/services/geo.py."""

    label: Optional[str] = Field(default=None, max_length=80)
    lat: Optional[float] = Field(default=None, ge=-90, le=90)
    lng: Optional[float] = Field(default=None, ge=-180, le=180)


class CreatePostRequest(BaseModel):
    channel: str = "general"
    kind: str = "text"
    body: str = ""
    media_urls: List[str] = Field(default_factory=list)
    workout_summary: Optional[Dict[str, Any]] = None
    seed_key: Optional[str] = None
    place: Optional[PostPlace] = None


class ReactRequest(BaseModel):
    kind: str = "fire"


class CreateCommentRequest(BaseModel):
    body: str = Field(..., min_length=1, max_length=2000)
    parent_comment_id: Optional[str] = None


class CommentReactRequest(BaseModel):
    kind: str = "fire"


class SetLocationRequest(BaseModel):
    """A general location pin. Send `lat`/`lng` from the device, a typed `city`,
    or both — coordinates are coarsened server-side before storage."""

    label: Optional[str] = Field(default=None, max_length=80)
    city: Optional[str] = Field(default=None, max_length=60)
    region: Optional[str] = Field(default=None, max_length=60)
    country: Optional[str] = Field(default=None, max_length=60)
    lat: Optional[float] = Field(default=None, ge=-90, le=90)
    lng: Optional[float] = Field(default=None, ge=-180, le=180)
    precision: str = "city"
    visibility: str = "community"


class SetLocationVisibilityRequest(BaseModel):
    visibility: str = Field(..., description="off | friends | community")


class TrackRequest(BaseModel):
    name: str
    meta: Dict[str, Any] = Field(default_factory=dict)


class ChatMessageRequest(BaseModel):
    body: str = Field(..., min_length=1, max_length=1000)


class ChatReportRequest(BaseModel):
    reason: str = "other"
    note: Optional[str] = None


class ChatMuteRequest(BaseModel):
    status: str = Field(default="muted", description="active | muted | banned")


def _chat_guard(exc: Exception) -> None:
    if is_missing_table_error(exc, "community_chat"):
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=missing_table_http_detail(
                "community_chat_messages", _CHAT_MIGRATION_FILE
            ),
        ) from exc
    _guard(exc)


def _comment_guard(exc: Exception) -> None:
    if is_missing_table_error(exc, "community_post_comments"):
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=missing_table_http_detail(
                "community_post_comments", _SOCIAL_MIGRATION_FILE
            ),
        ) from exc
    if is_missing_table_error(exc, "community_comment_reactions"):
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=missing_table_http_detail(
                "community_comment_reactions", _SOCIAL_MIGRATION_FILE
            ),
        ) from exc
    _guard(exc)


# --- routes ----------------------------------------------------------------

@router.get("/channels")
def get_channels(_: str = Depends(require_profile_id)) -> Dict[str, Any]:
    try:
        return {"channels": community.list_channels()}
    except Exception as exc:  # noqa: BLE001
        _guard(exc)
        raise


@router.get("/me")
def get_me(profile_id: str = Depends(require_profile_id)) -> Dict[str, Any]:
    try:
        return community.get_me(profile_id)
    except Exception as exc:  # noqa: BLE001
        _guard(exc)
        raise


@router.post("/join")
def join(
    payload: JoinRequest, profile_id: str = Depends(require_profile_id)
) -> Dict[str, Any]:
    try:
        community.ensure_member(profile_id, interests=payload.interests)
        return community.get_me(profile_id)
    except Exception as exc:  # noqa: BLE001
        _guard(exc)
        raise


@router.get("/feed")
def get_feed(
    profile_id: str = Depends(require_profile_id),
    channel: str = Query(
        "general",
        description='Channel key, or "home" for the blended Feed + Wins stream.',
    ),
    limit: int = Query(40, ge=1, le=100),
    before: Optional[str] = Query(
        None,
        max_length=64,
        description="created_at cursor — return posts strictly older than this (infinite scroll).",
    ),
) -> Dict[str, Any]:
    try:
        return {
            "posts": community.get_feed(
                profile_id, channel, limit=limit, before=before
            )
        }
    except community.ChannelNotFound as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        _guard(exc)
        raise


@router.post("/posts", status_code=status.HTTP_201_CREATED)
def create_post(
    payload: CreatePostRequest, profile_id: str = Depends(require_profile_id)
) -> Dict[str, Any]:
    body = (payload.body or "").strip()
    if not body and not payload.media_urls:
        raise HTTPException(status_code=422, detail="Post can't be empty.")
    try:
        post = community.create_post(
            profile_id,
            channel_key=payload.channel,
            kind=payload.kind,
            body=body,
            media_urls=payload.media_urls,
            workout_summary=payload.workout_summary,
            seed_key=payload.seed_key,
            place=payload.place.model_dump() if payload.place else None,
        )
        return {"post": post}
    except community.ChannelNotFound as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except community.ForbiddenPost as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        _guard(exc)
        raise


@router.post("/photo")
async def upload_post_photo(
    file: UploadFile = File(...),
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    """Store one feed-post image and return its public URL for `media_urls`.

    Reuses the workout-post photo bucket and its magic-byte validation — the
    client MIME type is never trusted.
    """
    try:
        raw = await file.read()
        if len(raw) > supabase_db.WORKOUT_POST_PHOTO_MAX_UPLOAD_BYTES:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Photo must be smaller than 5 MB.",
            )
        return {"photo_url": supabase_db.upload_workout_post_photo_bytes(profile_id, raw)}
    except HTTPException:
        raise
    except KeyError as exc:
        # detect_profile_image_payload returned an unsupported content type.
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Use a JPEG, PNG, or WebP image.",
        ) from exc
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)
        ) from exc
    except Exception as exc:  # noqa: BLE001
        _guard(exc)
        raise HTTPException(
            status_code=500, detail=f"Failed to upload photo: {exc}"
        ) from exc


@router.post("/posts/{post_id}/react")
def react(
    post_id: str,
    payload: ReactRequest,
    background_tasks: BackgroundTasks,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    try:
        result = community.toggle_reaction(profile_id, post_id, payload.kind)
    except community.PostNotFound as exc:
        raise HTTPException(status_code=404, detail="Post not found.") from exc
    except Exception as exc:  # noqa: BLE001
        _guard(exc)
        raise

    # Push after the response is on the wire — same idiom as
    # routers/direct_messages.py:send_message. The service already applied
    # the self-notify guard (notify is False on un-react and self-react); we
    # also gate on it here so the intent is obvious at the call site.
    if result.get("notify"):
        background_tasks.add_task(
            community_notifications.notify_post_reaction,
            result["post_author_id"],
            actor_id=profile_id,
            post_id=post_id,
            kind=payload.kind,
        )
    if result.get("reacted"):
        # Growth event fires on the ADD path only — un-reacting isn't engagement.
        background_tasks.add_task(
            posthog_server.capture,
            "community_reaction_given",
            distinct_id=profile_id,
            properties={
                "post_id": post_id,
                "kind": payload.kind,
                "is_own_post": str(result.get("post_author_id")) == str(profile_id),
            },
            insert_id=(
                f"community_reaction_given:{profile_id}:{post_id}:"
                f"{payload.kind}:{result.get('reaction_count')}"
            ),
        )
    return result


@router.get("/posts/{post_id}/comments")
def get_comments(
    post_id: str,
    profile_id: str = Depends(require_profile_id),
    limit: int = Query(50, ge=1, le=200),
) -> Dict[str, Any]:
    try:
        return community.list_comments(profile_id, post_id, limit=limit)
    except community.PostNotFound as exc:
        raise HTTPException(status_code=404, detail="Post not found.") from exc
    except Exception as exc:  # noqa: BLE001
        _comment_guard(exc)
        raise


@router.post("/posts/{post_id}/comments", status_code=status.HTTP_201_CREATED)
def create_comment(
    post_id: str,
    payload: CreateCommentRequest,
    background_tasks: BackgroundTasks,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    try:
        result = community.create_comment(
            profile_id,
            post_id,
            body=payload.body,
            parent_comment_id=payload.parent_comment_id,
        )
    except community.PostNotFound as exc:
        raise HTTPException(status_code=404, detail="Post not found.") from exc
    except community.CommentNotFound as exc:
        raise HTTPException(status_code=404, detail="Comment not found.") from exc
    except community.ForbiddenComment as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except community.CommentValidation as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        _comment_guard(exc)
        raise

    post_author_id = result.get("post_author_id")
    parent_author_id = result.get("parent_author_id")
    comment_id = result.get("comment_id")
    preview = (result.get("comment") or {}).get("body") or payload.body
    is_reply = parent_author_id is not None

    # Push after the response is on the wire — same idiom as
    # routers/direct_messages.py:send_message. A reply notifies the person
    # actually replied to (the immediate parent, even for a reply-to-a-reply);
    # the post's author is notified separately, unless they're the same
    # person, so replying on your own post fires exactly one push.
    if parent_author_id and str(parent_author_id) != str(profile_id):
        background_tasks.add_task(
            community_notifications.notify_comment_reply,
            parent_author_id,
            actor_id=profile_id,
            post_id=post_id,
            comment_id=comment_id,
            preview=preview,
        )
    if (
        post_author_id
        and str(post_author_id) != str(profile_id)
        and str(post_author_id) != str(parent_author_id)
    ):
        background_tasks.add_task(
            community_notifications.notify_post_comment,
            post_author_id,
            actor_id=profile_id,
            post_id=post_id,
            comment_id=comment_id,
            preview=preview,
        )

    background_tasks.add_task(
        posthog_server.capture,
        "community_comment_posted",
        distinct_id=profile_id,
        properties={
            "post_id": post_id,
            "is_own_post": str(post_author_id) == str(profile_id),
            "is_reply": is_reply,
        },
        insert_id=f"community_comment_posted:{comment_id}",
    )
    return result


@router.delete("/comments/{comment_id}")
def delete_comment(
    comment_id: str,
    profile_id: str = Depends(require_profile_id),
    reason: Optional[str] = Query(default=None),
) -> Dict[str, Any]:
    try:
        return community.delete_comment(profile_id, comment_id, reason=reason)
    except community.CommentNotFound as exc:
        raise HTTPException(status_code=404, detail="Comment not found.") from exc
    except community.ForbiddenComment as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        _comment_guard(exc)
        raise


@router.post("/comments/{comment_id}/react")
def react_to_comment(
    comment_id: str,
    payload: CommentReactRequest,
    background_tasks: BackgroundTasks,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    try:
        result = community.toggle_comment_reaction(profile_id, comment_id, payload.kind)
    except community.CommentNotFound as exc:
        raise HTTPException(status_code=404, detail="Comment not found.") from exc
    except Exception as exc:  # noqa: BLE001
        _comment_guard(exc)
        raise

    # Push after the response is on the wire — same idiom as
    # routers/direct_messages.py:send_message.
    if result.get("notify"):
        background_tasks.add_task(
            community_notifications.notify_comment_reaction,
            result["comment_author_id"],
            actor_id=profile_id,
            post_id=result.get("post_id"),
            comment_id=comment_id,
            kind=payload.kind,
        )
    if result.get("reacted"):
        # Growth event fires on the ADD path only — un-reacting isn't engagement.
        background_tasks.add_task(
            posthog_server.capture,
            "community_comment_reaction_given",
            distinct_id=profile_id,
            properties={
                "post_id": result.get("post_id"),
                "comment_id": comment_id,
                "kind": payload.kind,
                "is_own_comment": (
                    str(result.get("comment_author_id")) == str(profile_id)
                ),
            },
            insert_id=(
                f"community_comment_reaction_given:{profile_id}:{comment_id}:"
                f"{payload.kind}:{result.get('reaction_count')}"
            ),
        )
    return result


@router.get("/events")
def get_events(_: str = Depends(require_profile_id)) -> Dict[str, Any]:
    try:
        return {"events": community.list_events()}
    except Exception as exc:  # noqa: BLE001
        _guard(exc)
        raise


@router.post("/track", status_code=status.HTTP_202_ACCEPTED)
def track(
    payload: TrackRequest, profile_id: str = Depends(require_profile_id)
) -> Dict[str, Any]:
    community.track(profile_id, payload.name, payload.meta)
    return {"ok": True}


# --- location pin + nearby -------------------------------------------------
#
# Location lives on the community router because it exists to serve the social
# feed: a pin is only ever used to connect members, never to target them.


def _location_guard(exc: Exception) -> None:
    if is_missing_table_error(exc, "location_visibility") or is_missing_table_error(
        exc, "location_lat"
    ):
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=missing_table_http_detail(
                "profiles.location_*", _SOCIAL_MIGRATION_FILE
            ),
        ) from exc
    _guard(exc)


@router.get("/location")
def get_my_location(profile_id: str = Depends(require_profile_id)) -> Dict[str, Any]:
    try:
        return member_locations.get_my_location(profile_id)
    except Exception as exc:  # noqa: BLE001
        _location_guard(exc)
        raise


@router.put("/location")
def set_my_location(
    payload: SetLocationRequest,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    try:
        return member_locations.set_my_location(
            profile_id,
            label=payload.label,
            city=payload.city,
            region=payload.region,
            country=payload.country,
            lat=payload.lat,
            lng=payload.lng,
            precision=payload.precision,
            visibility=payload.visibility,
        )
    except member_locations.LocationValidation as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        _location_guard(exc)
        raise


@router.post("/location/visibility")
def set_location_visibility(
    payload: SetLocationVisibilityRequest,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    try:
        return member_locations.set_visibility(profile_id, payload.visibility)
    except member_locations.LocationValidation as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        _location_guard(exc)
        raise


@router.delete("/location")
def clear_my_location(profile_id: str = Depends(require_profile_id)) -> Dict[str, Any]:
    try:
        return member_locations.clear_my_location(profile_id)
    except Exception as exc:  # noqa: BLE001
        _location_guard(exc)
        raise


@router.post("/location/dismiss-prompt", status_code=status.HTTP_202_ACCEPTED)
def dismiss_location_prompt(
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    try:
        return member_locations.dismiss_prompt(profile_id)
    except Exception as exc:  # noqa: BLE001
        _location_guard(exc)
        raise


@router.get("/nearby")
def get_nearby(
    profile_id: str = Depends(require_profile_id),
    lat: Optional[float] = Query(default=None, ge=-90, le=90),
    lng: Optional[float] = Query(default=None, ge=-180, le=180),
    radius_km: float = Query(
        default=member_locations.DEFAULT_RADIUS_KM,
        ge=1,
        le=member_locations.MAX_RADIUS_KM,
    ),
    limit: int = Query(default=40, ge=1, le=member_locations.MAX_RESULTS),
) -> Dict[str, Any]:
    """Members with a visible pin near a point (defaults to the caller's pin)."""
    try:
        result = member_locations.find_nearby(
            profile_id, lat=lat, lng=lng, radius_km=radius_km, limit=limit
        )
        result["cities"] = member_locations.top_cities()
        return result
    except Exception as exc:  # noqa: BLE001
        _location_guard(exc)
        raise


@router.get("/chat/messages")
def get_chat_messages(
    profile_id: str = Depends(require_profile_id),
    before: Optional[str] = Query(default=None),
    limit: int = Query(80, ge=1, le=100),
) -> Dict[str, Any]:
    try:
        return community_chat.list_messages(profile_id, before=before, limit=limit)
    except Exception as exc:  # noqa: BLE001
        _chat_guard(exc)
        raise


@router.post("/chat/messages", status_code=status.HTTP_201_CREATED)
def post_chat_message(
    payload: ChatMessageRequest,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    try:
        return community_chat.send_message(profile_id, payload.body)
    except community_chat.ChatForbidden as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except community_chat.ChatValidation as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        _chat_guard(exc)
        raise


@router.delete("/chat/messages/{message_id}")
def delete_chat_message(
    message_id: str,
    profile_id: str = Depends(require_profile_id),
    reason: Optional[str] = Query(default=None),
) -> Dict[str, Any]:
    try:
        return community_chat.hide_message(profile_id, message_id, reason=reason)
    except community_chat.ChatNotFound as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except community_chat.ChatForbidden as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        _chat_guard(exc)
        raise


@router.post("/chat/messages/{message_id}/report", status_code=status.HTTP_201_CREATED)
def report_chat_message(
    message_id: str,
    payload: ChatReportRequest,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    try:
        return community_chat.report_message(
            profile_id,
            message_id,
            reason=payload.reason,
            note=payload.note,
        )
    except community_chat.ChatNotFound as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except community_chat.ChatValidation as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        _chat_guard(exc)
        raise


@router.post("/chat/members/{target_profile_id}/status")
def set_chat_member_status(
    target_profile_id: str,
    payload: ChatMuteRequest,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    try:
        return community_chat.set_member_chat_status(
            profile_id,
            target_profile_id,
            status=payload.status,
        )
    except community_chat.ChatForbidden as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except community_chat.ChatValidation as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        _chat_guard(exc)
        raise
