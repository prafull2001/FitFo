"""Merge a secondary FitFo profile into the authenticated (target) account."""

from __future__ import annotations

from typing import Any, Dict, Optional

from app.services import supabase_db


class AccountMergeError(Exception):
    """Base error for account merge failures."""


class AccountMergeNotFoundError(AccountMergeError):
    """One of the profiles does not exist."""


class AccountMergeSameAccountError(AccountMergeError):
    """Target and source profiles are the same."""


def merge_profiles(
    target_profile_id: str,
    source_profile_id: str,
) -> Dict[str, Any]:
    """
    Move historical data from ``source_profile_id`` into ``target_profile_id``,
    transfer any sign-in identifiers the target lacks, then delete the source
    account. Target profile settings (username, onboarding, avatar, etc.)
    always win.
    """
    target_id = str(target_profile_id or "").strip()
    source_id = str(source_profile_id or "").strip()
    if not target_id or not source_id:
        raise AccountMergeNotFoundError("Profile not found.")
    if target_id == source_id:
        raise AccountMergeSameAccountError("Cannot merge an account into itself.")

    target = supabase_db.get_profile_by_id(target_id)
    source = supabase_db.get_profile_by_id(source_id)
    if target is None or source is None:
        raise AccountMergeNotFoundError("Profile not found.")

    summary = supabase_db.reassign_profile_owned_data(source_id, target_id)
    auth_transfer = _auth_fields_to_transfer(target, source)
    supabase_db.delete_profile(source_id)
    if auth_transfer:
        supabase_db.apply_profile_auth_transfer(target_id, auth_transfer)

    merged_profile = supabase_db.get_profile_by_id(target_id)
    if merged_profile is None:
        raise AccountMergeNotFoundError("Profile not found after merge.")

    return {
        "profile": merged_profile,
        "summary": summary,
    }


def _auth_fields_to_transfer(
    target: Dict[str, Any],
    source: Dict[str, Any],
) -> Dict[str, Any]:
    """Collect sign-in identifiers from source that target is missing."""
    patch: Dict[str, Any] = {}
    for field in ("phone", "apple_user_id", "google_user_id", "email"):
        if target.get(field):
            continue
        value = source.get(field)
        if isinstance(value, str) and value.strip():
            patch[field] = value.strip()
    if not target.get("password_set_at") and source.get("password_set_at"):
        for field in ("password_hash", "password_set_at", "username"):
            value = source.get(field)
            if value:
                patch[field] = value
    return patch
