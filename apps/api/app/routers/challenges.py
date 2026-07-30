"""Social challenges API (participant-based).

Supersedes the 1v1 friend_challenges router. Reuses the existing auth dep,
freemium limits, notification, media-storage, and profile services rather than
standing up new infrastructure. Progress is computed by challenge_engine off
already-logged workout data.
"""

from __future__ import annotations

import uuid
from typing import Any, Dict, List, Optional

from fastapi import (
    APIRouter,
    BackgroundTasks,
    Depends,
    File,
    Form,
    HTTPException,
    Query,
    UploadFile,
    status,
)
from fastapi.responses import JSONResponse

from app.routers.deps import require_profile_id
from app.schemas.challenges import (
    ChallengeCreateRequest,
    ChallengeDetailResponse,
    ChallengeListResponse,
    ChallengeMessageCreateRequest,
    ChallengeMessageResponse,
    ChallengeParticipantResponse,
    ChallengeResponse,
    ChallengeUserSummary,
    VerificationPostResponse,
    VerificationVoteRequest,
    VerificationVoteSummary,
)
from app.services import (
    challenge_engine,
    freemium_limits,
    friend_notifications,
    public_challenges,
    supabase_db,
)
from app.services.schema_migrations import (
    is_missing_table_error,
    missing_table_http_detail,
)

router = APIRouter(prefix="/challenges", tags=["challenges"])

_MAX_PROOF_BYTES = supabase_db.CHALLENGE_MEDIA_MAX_BYTES

# Furthest a scheduled challenge start can sit in the future.
MAX_SCHEDULED_START_DAYS_AHEAD = 30

_SOCIAL_MIGRATION_FILE = "210_viral_social_feed.sql"


def _public_guard(exc: Exception) -> None:
    """Turn 'column missing' into a clean 503 pointing at the migration.

    The public-challenge columns (join_policy, is_official, participant_count)
    arrive in 210; without it, browsing would otherwise 500 opaquely.
    """
    for column in ("join_policy", "is_official", "participant_count", "cover_emoji"):
        if is_missing_table_error(exc, column):
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail=missing_table_http_detail(
                    f"challenges.{column}", _SOCIAL_MIGRATION_FILE
                ),
            ) from exc


# --- serialization ---------------------------------------------------------

def _user_summary(user_id: str) -> Optional[ChallengeUserSummary]:
    profile = supabase_db.get_profile_by_id(user_id)
    if profile is None:
        return None
    return ChallengeUserSummary(
        user_id=user_id,
        username=profile.get("username"),
        full_name=profile.get("full_name"),
        avatar_url=profile.get("avatar_url"),
    )


def _f(value: Any) -> float:
    try:
        return float(value) if value is not None else 0.0
    except (TypeError, ValueError):
        return 0.0


def _serialize_participant(row: Dict[str, Any]) -> ChallengeParticipantResponse:
    return ChallengeParticipantResponse(
        user_id=str(row.get("user_id")),
        role=str(row.get("role") or "member"),
        invite_status=str(row.get("invite_status") or "pending"),
        current_value=_f(row.get("current_value")),
        baseline_value=(
            _f(row.get("baseline_value"))
            if row.get("baseline_value") is not None
            else None
        ),
        hit_target=bool(row.get("hit_target")),
        user=_user_summary(str(row.get("user_id"))),
    )


def _verification_required(row: Dict[str, Any]) -> bool:
    rules = row.get("verification_rules")
    return bool(rules.get("is_required")) if isinstance(rules, dict) else False


def _consequence_text(row: Dict[str, Any]) -> Optional[str]:
    matrix = row.get("consequence_matrix")
    if isinstance(matrix, dict):
        text = matrix.get("loser_action")
        return str(text) if text else None
    return None


def _serialize_challenge(
    row: Dict[str, Any],
    *,
    participants: List[Dict[str, Any]],
    viewer_id: str,
) -> ChallengeResponse:
    viewer_role: Optional[str] = None
    if str(row.get("host_id")) == viewer_id:
        viewer_role = "host"
    else:
        for p in participants:
            if str(p.get("user_id")) == viewer_id:
                viewer_role = str(p.get("role") or "member")
                break
    return ChallengeResponse(
        id=str(row["id"]),
        host_id=str(row.get("host_id")),
        title=str(row.get("title") or ""),
        scope=row.get("scope") or "micro_friends",
        logic_mode=row.get("logic_mode") or "competitive_race",
        metric_type=row.get("metric_type"),
        target_exercises=challenge_engine.target_exercises(row),
        target_value=(
            _f(row.get("target_value")) if row.get("target_value") is not None else None
        ),
        start_at=row.get("start_at"),
        end_at=row.get("end_at"),
        verification_required=_verification_required(row),
        consequence_text=_consequence_text(row),
        group_progress=_f(row.get("group_progress")),
        status=row.get("status") or "pending",
        winner_user_id=row.get("winner_user_id"),
        completed_at=row.get("completed_at"),
        created_at=row.get("created_at"),
        participants=[_serialize_participant(p) for p in participants],
        viewer_role=viewer_role,
    )


def _serialize_verification_post(
    post: Dict[str, Any], *, viewer_id: str
) -> VerificationPostResponse:
    my = supabase_db.get_user_verification_vote(str(post["id"]), viewer_id)
    return VerificationPostResponse(
        id=str(post["id"]),
        user_id=str(post.get("user_id")),
        media_url=str(post.get("media_url") or ""),
        media_type=str(post.get("media_type") or "video"),
        caption=post.get("caption"),
        claimed_value=(
            _f(post.get("claimed_value"))
            if post.get("claimed_value") is not None
            else None
        ),
        status=post.get("status") or "pending_peer_vote",
        votes=VerificationVoteSummary(
            approve=int(post.get("approve_votes") or 0),
            reject=int(post.get("reject_votes") or 0),
            my_vote=(str(my.get("vote")) if my else None),  # type: ignore[arg-type]
        ),
        created_at=post.get("created_at"),
        user=_user_summary(str(post.get("user_id"))),
    )


def _serialize_message(row: Dict[str, Any]) -> ChallengeMessageResponse:
    return ChallengeMessageResponse(
        id=str(row["id"]),
        user_id=str(row.get("user_id")),
        body=str(row.get("body") or ""),
        verification_post_id=row.get("verification_post_id"),
        created_at=row.get("created_at"),
        user=_user_summary(str(row.get("user_id"))),
    )


def _require_participant(challenge_id: str, profile_id: str) -> Dict[str, Any]:
    participant = supabase_db.get_challenge_participant(challenge_id, profile_id)
    if participant is None:
        raise HTTPException(status_code=403, detail="You're not in this challenge.")
    return participant


def _load_public_challenges_response(
    profile_id: str, *, limit: int = 40
) -> Dict[str, Any]:
    try:
        return public_challenges.list_public_challenges(profile_id, limit=limit)
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        _public_guard(exc)
        raise HTTPException(
            status_code=500, detail=f"Failed to load challenges: {exc}"
        ) from exc


# --- endpoints -------------------------------------------------------------

@router.get("", response_model=ChallengeListResponse)
def list_challenges(
    profile_id: str = Depends(require_profile_id),
    browse: Optional[str] = Query(
        None,
        description='Set to "public" for the open-challenge shelf (shadow-safe fallback).',
    ),
) -> Any:
    if browse == "public":
        return JSONResponse(content=_load_public_challenges_response(profile_id))
    try:
        challenge_engine.recompute_user_challenges(profile_id)
        rows = supabase_db.list_challenges_for_user(profile_id)
        serialized = [
            _serialize_challenge(
                row,
                participants=supabase_db.list_challenge_participants(str(row["id"])),
                viewer_id=profile_id,
            )
            for row in rows
        ]
        is_pro = freemium_limits._is_pro(profile_id)
        hosted = supabase_db.count_challenges_hosted(profile_id)
        joined = supabase_db.count_challenges_joined(profile_id)
        return ChallengeListResponse(
            challenges=serialized,
            hosted_count=hosted,
            joined_count=joined,
            create_limit=None if is_pro else freemium_limits.FREE_CHALLENGE_CREATES,
            join_limit=None if is_pro else freemium_limits.FREE_CHALLENGE_JOINS,
            can_create=is_pro or hosted < freemium_limits.FREE_CHALLENGE_CREATES,
            can_join=is_pro or joined < freemium_limits.FREE_CHALLENGE_JOINS,
        )
    except HTTPException:
        raise
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500, detail=f"Failed to load challenges: {exc}"
        ) from exc


@router.post("", response_model=ChallengeDetailResponse, status_code=status.HTTP_201_CREATED)
def create_challenge(
    body: ChallengeCreateRequest,
    background_tasks: BackgroundTasks,
    profile_id: str = Depends(require_profile_id),
) -> ChallengeDetailResponse:
    try:
        freemium_limits.assert_can_create_challenge(profile_id)

        if (
            body.metric_type in {"exercise_pr", "total_volume", "total_reps"}
            and body.target_value is None
        ):
            raise HTTPException(status_code=400, detail="Set a target value.")

        # workout_count never tracks exercises; empty list = any/all otherwise.
        exercises = (
            []
            if body.metric_type == "workout_count"
            else [e.strip() for e in body.target_exercises if e and e.strip()][:20]
        )

        now = challenge_engine._utc_now()
        now_iso = now.isoformat()
        # Scheduled starts: a future start_at makes this a visible upcoming
        # challenge (status pending; the engine activates it when the window
        # opens). Anything unparseable, past, or absurdly far out starts now.
        start_iso = now_iso
        initial_status = "active"
        start_dt = challenge_engine._parse_dt(body.start_at)
        if start_dt is not None and start_dt > now:
            if (start_dt - now).days > MAX_SCHEDULED_START_DAYS_AHEAD:
                raise HTTPException(
                    status_code=400,
                    detail=(
                        "Challenges can be scheduled at most "
                        f"{MAX_SCHEDULED_START_DAYS_AHEAD} days ahead."
                    ),
                )
            end_dt = challenge_engine._parse_dt(body.end_at)
            if end_dt is not None and end_dt <= start_dt:
                raise HTTPException(
                    status_code=400, detail="The challenge must end after it starts."
                )
            start_iso = start_dt.isoformat()
            initial_status = "pending"
        payload = {
            "host_id": profile_id,
            "title": body.title.strip(),
            "logic_mode": body.logic_mode,
            "metric_type": body.metric_type,
            "target_exercises": exercises,
            "target_value": body.target_value,
            "start_at": start_iso,
            "end_at": body.end_at,
            "status": initial_status,
            "verification_rules": {
                "is_required": bool(body.verification_required),
                "mod_type": "peer",
            },
            "consequence_matrix": (
                {"loser_action": body.consequence_text.strip()}
                if body.consequence_text and body.consequence_text.strip()
                else None
            ),
        }
        challenge = supabase_db.create_challenge(payload)
        challenge_id = str(challenge["id"])

        # Host joins immediately (accepted), with a baseline snapshot.
        supabase_db.add_challenge_participant(
            {
                "challenge_id": challenge_id,
                "user_id": profile_id,
                "role": "host",
                "invite_status": "accepted",
                "baseline_value": challenge_engine.baseline_value(challenge, profile_id),
                "joined_at": now_iso,
            }
        )

        invited = [
            uid.strip()
            for uid in body.participant_user_ids
            if uid.strip() and uid.strip() != profile_id
        ]
        for uid in dict.fromkeys(invited):  # dedupe, preserve order
            if supabase_db.get_profile_by_id(uid) is None:
                continue
            if not supabase_db.is_user_friend(profile_id, uid):
                continue
            supabase_db.add_challenge_participant(
                {
                    "challenge_id": challenge_id,
                    "user_id": uid,
                    "role": "member",
                    "invite_status": "pending",
                }
            )
            background_tasks.add_task(
                friend_notifications.notify_friend_challenge_received,
                profile_id,
                uid,
                challenge_id,
                body.metric_type,
            )

        supabase_db.create_challenge_event(
            challenge_id,
            event_type="created",
            actor_user_id=profile_id,
            payload={"title": payload["title"], "logic_mode": body.logic_mode},
        )
        challenge = challenge_engine.recompute_challenge(challenge)
        return _build_detail(challenge_id, viewer_id=profile_id)
    except HTTPException:
        raise
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500, detail=f"Failed to create challenge: {exc}"
        ) from exc


# --- open public challenges ------------------------------------------------
#
# Registered before the `/{challenge_id}` routes below so literal path segments
# win the match instead of being read as a challenge id.
#
# IMPORTANT: `GET /challenges/public` is ambiguous on deployments where
# `GET /{challenge_id}` was registered first — FastAPI treats "public" as the
# id and Postgres throws `invalid input syntax for type uuid: "public"`. The
# canonical browse path is therefore `/browse/public` (two segments, never
# shadowed). `/public` remains as a backward-compatible alias.
#
# Joining a public challenge is deliberately NOT metered against the freemium
# join cap (freemium_limits.FREE_CHALLENGE_JOINS). That cap exists to bound
# private friend challenges; public challenges are the discovery surface, and
# gating them would throttle the thing that brings people in.


@router.get("/browse/public")
def browse_public_challenges(
    profile_id: str = Depends(require_profile_id),
    limit: int = 40,
) -> Dict[str, Any]:
    """Canonical shelf URL — safe even when `/{challenge_id}` shadowed `/public`."""
    return _load_public_challenges_response(profile_id, limit=limit)


@router.get("/public")
def list_public_challenges_route(
    profile_id: str = Depends(require_profile_id),
    limit: int = 40,
) -> Dict[str, Any]:
    """Backward-compatible alias for `/browse/public`."""
    return _load_public_challenges_response(profile_id, limit=limit)


@router.get("/public/{challenge_id}")
def get_public_challenge(
    challenge_id: str,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    """Detail + leaderboard. Readable before joining so people can browse in."""
    try:
        return public_challenges.get_public_challenge(
            profile_id, challenge_id.strip()
        )
    except public_challenges.ChallengeNotFound as exc:
        raise HTTPException(status_code=404, detail="Challenge not found.") from exc
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        _public_guard(exc)
        raise HTTPException(
            status_code=500, detail=f"Failed to load challenge: {exc}"
        ) from exc


@router.put("/public/{challenge_id}/join")
def join_public_challenge(
    challenge_id: str,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    try:
        return public_challenges.join_public_challenge(
            profile_id, challenge_id.strip()
        )
    except public_challenges.ChallengeNotFound as exc:
        raise HTTPException(status_code=404, detail="Challenge not found.") from exc
    except public_challenges.NotJoinable as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        _public_guard(exc)
        raise HTTPException(
            status_code=500, detail=f"Failed to join challenge: {exc}"
        ) from exc


@router.put("/public/{challenge_id}/leave")
def leave_public_challenge(
    challenge_id: str,
    profile_id: str = Depends(require_profile_id),
) -> Dict[str, Any]:
    try:
        return public_challenges.leave_public_challenge(
            profile_id, challenge_id.strip()
        )
    except public_challenges.ChallengeNotFound as exc:
        raise HTTPException(status_code=404, detail="Challenge not found.") from exc
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        _public_guard(exc)
        raise HTTPException(
            status_code=500, detail=f"Failed to leave challenge: {exc}"
        ) from exc


def _build_detail(challenge_id: str, *, viewer_id: str) -> ChallengeDetailResponse:
    challenge = supabase_db.get_challenge(challenge_id)
    if challenge is None:
        raise HTTPException(status_code=404, detail="Challenge not found.")
    participants = supabase_db.list_challenge_participants(challenge_id)
    base = _serialize_challenge(challenge, participants=participants, viewer_id=viewer_id)
    posts = [
        _serialize_verification_post(p, viewer_id=viewer_id)
        for p in supabase_db.list_verification_posts(challenge_id)
    ]
    messages = [
        _serialize_message(m)
        for m in reversed(supabase_db.list_challenge_messages(challenge_id))
    ]
    return ChallengeDetailResponse(
        **base.model_dump(),
        verification_posts=posts,
        messages=messages,
    )


@router.get("/{challenge_id}", response_model=ChallengeDetailResponse)
def get_challenge_detail(
    challenge_id: str,
    profile_id: str = Depends(require_profile_id),
) -> ChallengeDetailResponse:
    try:
        challenge_id = challenge_id.strip()
        if challenge_id in {"public", "browse"}:
            raise HTTPException(
                status_code=404,
                detail="Use GET /challenges/browse/public for the open-challenge shelf.",
            )
        _require_participant(challenge_id, profile_id)
        challenge = supabase_db.get_challenge(challenge_id)
        if challenge is None:
            raise HTTPException(status_code=404, detail="Challenge not found.")
        challenge_engine.recompute_challenge(challenge)
        return _build_detail(challenge_id, viewer_id=profile_id)
    except HTTPException:
        raise
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500, detail=f"Failed to load challenge: {exc}"
        ) from exc


@router.put("/{challenge_id}/accept", response_model=ChallengeDetailResponse)
def accept_challenge(
    challenge_id: str,
    profile_id: str = Depends(require_profile_id),
) -> ChallengeDetailResponse:
    try:
        challenge_id = challenge_id.strip()
        participant = supabase_db.get_challenge_participant(challenge_id, profile_id)
        if participant is None:
            raise HTTPException(status_code=404, detail="No invite to this challenge.")
        if str(participant.get("invite_status")) != "pending":
            raise HTTPException(status_code=400, detail="This invite is no longer pending.")

        freemium_limits.assert_can_join_challenge(profile_id)
        challenge = supabase_db.get_challenge(challenge_id)
        if challenge is None:
            raise HTTPException(status_code=404, detail="Challenge not found.")

        now_iso = challenge_engine._utc_now().isoformat()
        supabase_db.update_challenge_participant(
            str(participant["id"]),
            {
                "invite_status": "accepted",
                "joined_at": now_iso,
                "baseline_value": challenge_engine.baseline_value(challenge, profile_id),
            },
        )
        supabase_db.create_challenge_event(
            challenge_id,
            event_type="joined",
            actor_user_id=profile_id,
            payload={},
        )
        challenge_engine.recompute_challenge(challenge)
        return _build_detail(challenge_id, viewer_id=profile_id)
    except HTTPException:
        raise
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500, detail=f"Failed to accept challenge: {exc}"
        ) from exc


@router.put("/{challenge_id}/decline", response_model=ChallengeResponse)
def decline_challenge(
    challenge_id: str,
    profile_id: str = Depends(require_profile_id),
) -> ChallengeResponse:
    try:
        challenge_id = challenge_id.strip()
        participant = supabase_db.get_challenge_participant(challenge_id, profile_id)
        if participant is None:
            raise HTTPException(status_code=404, detail="No invite to this challenge.")
        if str(participant.get("invite_status")) != "pending":
            raise HTTPException(status_code=400, detail="This invite is no longer pending.")
        supabase_db.update_challenge_participant(
            str(participant["id"]), {"invite_status": "declined"}
        )
        challenge = supabase_db.get_challenge(challenge_id)
        participants = supabase_db.list_challenge_participants(challenge_id)
        return _serialize_challenge(
            challenge or {}, participants=participants, viewer_id=profile_id
        )
    except HTTPException:
        raise
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500, detail=f"Failed to decline challenge: {exc}"
        ) from exc


@router.post("/{challenge_id}/proof", response_model=VerificationPostResponse, status_code=status.HTTP_201_CREATED)
async def submit_proof(
    challenge_id: str,
    media: UploadFile = File(...),
    media_type: str = Form("video"),
    source_type: str = Form("in_app_camera"),
    caption: Optional[str] = Form(None),
    claimed_value: Optional[float] = Form(None),
    profile_id: str = Depends(require_profile_id),
) -> VerificationPostResponse:
    try:
        challenge_id = challenge_id.strip()
        participant = _require_participant(challenge_id, profile_id)
        if str(participant.get("invite_status")) != "accepted":
            raise HTTPException(status_code=403, detail="Join the challenge first.")

        raw = await media.read()
        if not raw:
            raise HTTPException(status_code=400, detail="Empty media upload.")
        if len(raw) > _MAX_PROOF_BYTES:
            raise HTTPException(status_code=413, detail="Proof media must be under 50 MB.")

        slug = uuid.uuid4().hex
        url = supabase_db.upload_challenge_media_bytes(
            profile_id,
            challenge_id,
            slug,
            raw,
            content_type=media.content_type or "application/octet-stream",
        )
        post = supabase_db.create_verification_post(
            {
                "challenge_id": challenge_id,
                "user_id": profile_id,
                "media_url": url,
                "media_type": "photo" if media_type == "photo" else "video",
                "source_type": (
                    "camera_roll_upload"
                    if source_type == "camera_roll_upload"
                    else "in_app_camera"
                ),
                "caption": (caption or None),
                "claimed_value": claimed_value,
                "status": "pending_peer_vote",
            }
        )
        supabase_db.create_challenge_event(
            challenge_id,
            event_type="proof_submitted",
            actor_user_id=profile_id,
            payload={"verification_post_id": str(post["id"])},
        )
        return _serialize_verification_post(post, viewer_id=profile_id)
    except HTTPException:
        raise
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500, detail=f"Failed to submit proof: {exc}"
        ) from exc


@router.put("/proof/{post_id}/vote", response_model=VerificationPostResponse)
def vote_on_proof(
    post_id: str,
    body: VerificationVoteRequest,
    profile_id: str = Depends(require_profile_id),
) -> VerificationPostResponse:
    try:
        post_id = post_id.strip()
        post = supabase_db.get_verification_post(post_id)
        if post is None:
            raise HTTPException(status_code=404, detail="Proof not found.")
        challenge_id = str(post["challenge_id"])
        participant = _require_participant(challenge_id, profile_id)
        if str(participant.get("invite_status")) != "accepted":
            raise HTTPException(status_code=403, detail="Join the challenge first.")
        if str(post.get("user_id")) == profile_id:
            raise HTTPException(status_code=400, detail="You can't vote on your own proof.")
        if str(post.get("status")) != "pending_peer_vote":
            raise HTTPException(status_code=400, detail="Voting on this proof is closed.")

        approve = int(post.get("approve_votes") or 0)
        reject = int(post.get("reject_votes") or 0)
        existing = supabase_db.get_user_verification_vote(post_id, profile_id)
        if existing is None:
            supabase_db.create_verification_vote(
                {
                    "verification_post_id": post_id,
                    "voter_user_id": profile_id,
                    "vote": body.vote,
                }
            )
            if body.vote == "approve":
                approve += 1
            else:
                reject += 1
        elif str(existing.get("vote")) != body.vote:
            # Move the vote across buckets.
            if body.vote == "approve":
                approve += 1
                reject = max(0, reject - 1)
            else:
                reject += 1
                approve = max(0, approve - 1)
            supa = supabase_db.get_supabase()
            supa.table("challenge_verification_votes").update({"vote": body.vote}).eq(
                "verification_post_id", post_id
            ).eq("voter_user_id", profile_id).execute()
        # else: same vote again — idempotent no-op.

        # Eligible voters = accepted participants excluding the poster.
        accepted = [
            p
            for p in supabase_db.list_challenge_participants(challenge_id)
            if str(p.get("invite_status")) == "accepted"
            and str(p.get("user_id")) != str(post.get("user_id"))
        ]
        eligible = len(accepted)
        new_status = "pending_peer_vote"
        resolved_at = None
        if eligible > 0 and approve * 2 > eligible:
            new_status = "approved"
            resolved_at = challenge_engine._utc_now().isoformat()
        elif eligible > 0 and reject * 2 > eligible:
            new_status = "rejected"
            resolved_at = challenge_engine._utc_now().isoformat()

        patch: Dict[str, Any] = {"approve_votes": approve, "reject_votes": reject}
        if new_status != "pending_peer_vote":
            patch["status"] = new_status
            patch["resolved_at"] = resolved_at
        updated = supabase_db.update_verification_post(post_id, patch)

        if new_status == "approved":
            supabase_db.create_challenge_event(
                challenge_id,
                event_type="proof_approved",
                actor_user_id=str(post.get("user_id")),
                payload={"verification_post_id": post_id},
            )
        return _serialize_verification_post(updated, viewer_id=profile_id)
    except HTTPException:
        raise
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500, detail=f"Failed to record vote: {exc}"
        ) from exc


@router.post("/{challenge_id}/messages", response_model=ChallengeMessageResponse, status_code=status.HTTP_201_CREATED)
def post_message(
    challenge_id: str,
    body: ChallengeMessageCreateRequest,
    profile_id: str = Depends(require_profile_id),
) -> ChallengeMessageResponse:
    try:
        challenge_id = challenge_id.strip()
        _require_participant(challenge_id, profile_id)
        text = body.body.strip()
        if not text:
            raise HTTPException(status_code=400, detail="Message can't be empty.")
        row = supabase_db.create_challenge_message(
            {
                "challenge_id": challenge_id,
                "user_id": profile_id,
                "verification_post_id": body.verification_post_id,
                "body": text,
            }
        )
        return _serialize_message(row)
    except HTTPException:
        raise
    except supabase_db.SupabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500, detail=f"Failed to post message: {exc}"
        ) from exc
