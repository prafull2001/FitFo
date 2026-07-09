"""Server-side Free-tier caps for saved workouts and related persistence."""

from __future__ import annotations

from fastapi import HTTPException, status

from app.services import fitfo_pro_access, supabase_db

FREE_SAVED_WORKOUTS = 5
FREE_FRIEND_CHALLENGES_SENT = 3


def assert_can_save_new_workout(profile_id: str, *, workout_id: str | None) -> None:
    """Raise HTTP 402 when a free user would exceed the saved-workout cap.

    Updates to an existing saved row (matched by ``workout_id``) are always
    allowed. Pro users bypass the cap entirely.
    """
    profile = supabase_db.get_profile_by_id(profile_id)
    if profile is None:
        raise HTTPException(status_code=404, detail="Profile not found")

    if fitfo_pro_access.profile_has_fitfo_pro_access(profile):
        return

    if workout_id and supabase_db.saved_import_exists_for_workout(profile_id, workout_id):
        return

    count = supabase_db.count_saved_workouts(profile_id)
    if count >= FREE_SAVED_WORKOUTS:
        raise HTTPException(
            status_code=status.HTTP_402_PAYMENT_REQUIRED,
            detail=f"Free tier allows up to {FREE_SAVED_WORKOUTS} saved workouts.",
        )


def assert_can_send_friend_challenge(profile_id: str) -> None:
    """Raise HTTP 402 when a free user would exceed the friend-challenge send cap."""
    profile = supabase_db.get_profile_by_id(profile_id)
    if profile is None:
        raise HTTPException(status_code=404, detail="Profile not found")

    if fitfo_pro_access.profile_has_fitfo_pro_access(profile):
        return

    count = supabase_db.count_friend_challenges_sent(profile_id)
    if count >= FREE_FRIEND_CHALLENGES_SENT:
        raise HTTPException(
            status_code=status.HTTP_402_PAYMENT_REQUIRED,
            detail=(
                f"Free tier allows sending {FREE_FRIEND_CHALLENGES_SENT} friend "
                "challenges. Upgrade to Pro for unlimited."
            ),
        )
