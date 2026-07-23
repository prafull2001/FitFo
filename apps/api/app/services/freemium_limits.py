"""Server-side Free-tier caps for saved workouts and related persistence."""

from __future__ import annotations

from fastapi import HTTPException, status

from app.services import fitfo_pro_access, supabase_db

# Saving workouts to the library is a Fitfo Pro feature: free users get 0, so
# any new save is blocked with HTTP 402. Pro users bypass the cap entirely.
FREE_SAVED_WORKOUTS = 0
FREE_FRIENDS = 20
FREE_FRIEND_CHALLENGES_SENT = 3
# Social challenges: free users can create (host) 3 and join 5, lifetime. All
# challenge *features* (proof, dashboard, chat) are included for everyone — the
# gate is quantity only. Pro removes both caps.
FREE_CHALLENGE_CREATES = 3
FREE_CHALLENGE_JOINS = 5
FREE_CUSTOM_EXERCISES = 4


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
            detail="Saving workouts is a Fitfo Pro feature.",
        )


def assert_can_add_friend(profile_id: str) -> None:
    """Raise HTTP 402 when a free user would exceed the friend cap."""
    profile = supabase_db.get_profile_by_id(profile_id)
    if profile is None:
        raise HTTPException(status_code=404, detail="Profile not found")

    if fitfo_pro_access.profile_has_fitfo_pro_access(profile):
        return

    count = supabase_db.count_user_friends(profile_id)
    if count >= FREE_FRIENDS:
        raise HTTPException(
            status_code=status.HTTP_402_PAYMENT_REQUIRED,
            detail=(
                f"Free tier allows up to {FREE_FRIENDS} friends. "
                "Upgrade to Pro for unlimited."
            ),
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


def _is_pro(profile_id: str) -> bool:
    profile = supabase_db.get_profile_by_id(profile_id)
    if profile is None:
        raise HTTPException(status_code=404, detail="Profile not found")
    return fitfo_pro_access.profile_has_fitfo_pro_access(profile)


def assert_can_create_challenge(profile_id: str) -> None:
    """Raise HTTP 402 when a free user would exceed the challenge-create cap."""
    if _is_pro(profile_id):
        return
    if supabase_db.count_challenges_hosted(profile_id) >= FREE_CHALLENGE_CREATES:
        raise HTTPException(
            status_code=status.HTTP_402_PAYMENT_REQUIRED,
            detail=(
                f"Free tier allows creating {FREE_CHALLENGE_CREATES} challenges. "
                "Upgrade to Pro for unlimited."
            ),
        )


def assert_can_join_challenge(profile_id: str) -> None:
    """Raise HTTP 402 when a free user would exceed the challenge-join cap."""
    if _is_pro(profile_id):
        return
    if supabase_db.count_challenges_joined(profile_id) >= FREE_CHALLENGE_JOINS:
        raise HTTPException(
            status_code=status.HTTP_402_PAYMENT_REQUIRED,
            detail=(
                f"Free tier allows joining {FREE_CHALLENGE_JOINS} challenges. "
                "Upgrade to Pro for unlimited."
            ),
        )


def assert_workout_together_access(profile_id: str) -> None:
    """Raise HTTP 402 when a free user tries Pro-only workout together features."""
    if _is_pro(profile_id):
        return
    raise HTTPException(
        status_code=status.HTTP_402_PAYMENT_REQUIRED,
        detail="Workout Together is a Pro feature. Upgrade to train live with friends.",
    )


def assert_can_create_custom_exercise(profile_id: str) -> None:
    """Raise HTTP 402 when a free user would exceed the custom-exercise cap."""
    if _is_pro(profile_id):
        return
    count = supabase_db.count_user_custom_exercises(profile_id)
    if count >= FREE_CUSTOM_EXERCISES:
        raise HTTPException(
            status_code=status.HTTP_402_PAYMENT_REQUIRED,
            detail=(
                f"Free tier allows up to {FREE_CUSTOM_EXERCISES} custom exercises. "
                "Upgrade to Pro for unlimited."
            ),
        )
